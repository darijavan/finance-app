import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  db: { prepare: vi.fn() },
  logActivity: vi.fn(),
  snapshotConversion: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ getDb: () => mocks.db, logActivity: mocks.logActivity }));
vi.mock("@/lib/fx-historical", () => ({ snapshotConversion: mocks.snapshotConversion }));

const { GET, POST } = await import("../app/api/transfers/route");

function request(body: unknown) {

  return new NextRequest("http://localhost/api/transfers", {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  });
}

describe("GET /api/transfers", () => {
  it("returns transfers where the filtered account is either endpoint", async () => {
    const all = vi.fn(() => []);
    mocks.db.prepare.mockReturnValue({ all });

    const response = await GET(new NextRequest("http://localhost/api/transfers?account_id=7"));

    expect(response.status).toBe(200);
    expect(mocks.db.prepare).toHaveBeenCalledWith(expect.stringContaining("(t.from_account=? OR t.to_account=?)"));
    expect(all).toHaveBeenCalledWith(7, 7, 50);
  });

  it("applies date boundaries with the account endpoint filter", async () => {
    const all = vi.fn(() => []);
    mocks.db.prepare.mockReturnValue({ all });

    const response = await GET(new NextRequest("http://localhost/api/transfers?account_id=7&from=2026-07-01&to=2026-07-31"));

    expect(response.status).toBe(200);
    expect(mocks.db.prepare).toHaveBeenCalledWith(expect.stringContaining("t.date>=? AND t.date<=? AND (t.from_account=? OR t.to_account=?)"));
    expect(all).toHaveBeenCalledWith("2026-07-01", "2026-07-31", 7, 7, 50);
  });
});

describe("POST /api/transfers", () => {
  beforeEach(() => vi.resetAllMocks());

  it("rejects zero amounts and transfers to the same account", async () => {
    const zero = await POST(request({ amount: 0, from_account: 1, to_account: 2, currency: "ILS" }));
    const sameAccount = await POST(request({ amount: 1, from_account: 1, to_account: 1, currency: "ILS" }));

    expect(zero.status).toBe(400);
    expect(sameAccount.status).toBe(400);
  });

  it("stores separate immutable debit and credit snapshots", async () => {
    const insert = vi.fn(() => ({ lastInsertRowid: 11 }));
    mocks.db.prepare.mockImplementation((sql: string) => {
      if (sql.includes("SELECT currency FROM accounts")) {

        return { get: (id: number) => ({ currency: id === 1 ? "ILS" : "USD" }) };
      }
      if (sql.startsWith("INSERT"))

      return { run: insert };

      return { get: () => ({ id: 11 }) };
    });
    mocks.snapshotConversion.mockResolvedValueOnce({ amount: 100, rate: 1, rate_date: "2026-08-10", source: "identity" })
      .mockResolvedValueOnce({ amount: 31.5, rate: 0.315, rate_date: "2026-08-10", source: "frankfurter" });

    const response = await POST(request({ amount: 100, from_account: 1, to_account: 2, date: "2026-08-10", note: "Top up", currency: "ILS" }));

    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledWith(100, "ILS", 1, 2, "2026-08-10", "Top up", 100, "ILS", 31.5, "USD", 1, 0.315, "2026-08-10|2026-08-10", "identity|frankfurter", expect.any(String));
    expect(mocks.logActivity).toHaveBeenCalledWith(mocks.db, "transfer", "create", 11, "Transferred 100 ILS → 31.5 USD on 2026-08-10");
  });

  const receipt = { amount: 100000, from_account: 1, to_account: 2, date: "2026-08-10", note: "Top up", currency: "MGA" };

  function bankAndWallet(fromCurrency = "USD") {
    const insert = vi.fn(() => ({ lastInsertRowid: 11 }));
    mocks.db.prepare.mockImplementation((sql: string) => {
      if (sql.includes("SELECT currency FROM accounts")) {

        return { get: (id: number) => ({ currency: id === 1 ? fromCurrency : "MGA" }) };
      }
      if (sql.startsWith("INSERT")) {

        return { run: insert };
      }

      return { get: () => ({ id: 11 }) };
    });
    mocks.snapshotConversion.mockRejectedValue(new Error("No historical quote"));

    return insert;
  }

  it("records the statement debit and the exact destination credit without asking for a quote", async () => {
    const insert = bankAndWallet();
    const response = await POST(request({ ...receipt, posted_from_amount: 23.57 }));

    expect(response.status).toBe(201);
    expect(mocks.snapshotConversion).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith(100000, "MGA", 1, 2, "2026-08-10", "Top up", 23.57, "USD", 100000, "MGA",
      23.57 / 100000, 1, "2026-08-10|2026-08-10", "provider_statement|identity", expect.any(String));
    expect(mocks.logActivity).toHaveBeenCalledWith(mocks.db, "transfer", "create", 11, "Transferred 23.57 USD → 100000 MGA on 2026-08-10");
  });

  it.each([0, -23.57, null, true, "23.57", "", [23.57], Number.MIN_VALUE].map((value) => [value]))("rejects invalid posted debit %j without writing", async (posted_from_amount) => {
    const insert = bankAndWallet();
    expect((await POST(request({ ...receipt, posted_from_amount }))).status).toBe(400);
    expect(mocks.snapshotConversion).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(mocks.logActivity).not.toHaveBeenCalled();
  });

  it("rejects a boolean credit with a posted debit", async () => {
    const insert = bankAndWallet();
    expect((await POST(request({ ...receipt, amount: true, posted_from_amount: 23.57 }))).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([["USD", "USD"], ["MGA", "MGA"]])("rejects an override for an ineligible %s origin and %s entered currency", async (origin, currency) => {
    const insert = bankAndWallet(origin);
    expect((await POST(request({ ...receipt, currency, posted_from_amount: 23.57 }))).status).toBe(400);
    expect(mocks.snapshotConversion).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });
});
