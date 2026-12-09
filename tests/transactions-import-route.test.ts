import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  db: { exec: vi.fn(), prepare: vi.fn() },
  logActivity: vi.fn(),
  snapshotConversion: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ getDb: () => mocks.db, logActivity: mocks.logActivity }));
vi.mock("@/lib/fx-historical", () => ({ snapshotConversion: mocks.snapshotConversion }));

afterEach(() => vi.clearAllMocks());

const { POST } = await import("../app/api/transactions/import/route");

function request(body: unknown) {

  return new NextRequest("http://localhost/api/transactions/import", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/transactions/import", () => {
  it("rejects an empty import before writing", async () => {
    const response = await POST(request({ rows: [], currency: "ILS" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "rows required" });
  });

  it("imports valid rows, skips exact duplicates, and records account snapshots", async () => {
    const duplicate = vi.fn((_: string, __: number, ___: string, note: string) => note === "Already there");
    const insert = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => {
      if (sql.includes("SELECT currency FROM accounts"))

      return { get: () => ({ currency: "USD" }) };
      if (sql.includes("SELECT 1 FROM transactions"))

      return { get: duplicate };

      return { run: insert };
    });
    mocks.snapshotConversion.mockResolvedValue({ amount: 3.2, rate: 0.32, rate_date: "2026-08-10", source: "frankfurter" });

    const response = await POST(request({
      currency: "ILS",
      account_id: 7,
      category_id: 3,
      rows: [
        { date: "2026-08-10", amount: 10, direction: "expense", note: "Groceries" },
        { date: "2026-08-10", amount: 10, direction: "expense", note: "Already there" },
        { date: "not-a-date", amount: 2, direction: "income", note: "Bad" },
      ],
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ created: 1, skipped: 1, invalid: 1 });
    expect(mocks.snapshotConversion).toHaveBeenCalledWith(10, "ILS", "USD", "2026-08-10");
    expect(insert).toHaveBeenCalledWith(10, "ILS", "expense", 3, "2026-08-10", "Groceries", 7, 3.2, "USD", 0.32, "2026-08-10", "frankfurter", expect.any(String));
    expect(mocks.logActivity).toHaveBeenCalledWith(mocks.db, "transaction", "create", null, "Imported 1 transaction(s) from CSV");
  });

  it("reports the row without writing if a dated quote is unavailable", async () => {
    const insert = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => ({
      get: () => sql.includes("FROM accounts") ? { currency: "USD" } : undefined,
      run: insert,
    }));
    mocks.snapshotConversion.mockResolvedValueOnce({ amount: 3.2, rate: 0.32, rate_date: "2026-08-10", source: "frankfurter" });
    mocks.snapshotConversion.mockRejectedValueOnce(new Error("Historical FX quote unavailable"));

    const response = await POST(request({ currency: "ILS", account_id: 7, rows: [
      { date: "2026-08-10", amount: 10 }, { date: "2099-01-01", amount: 20 },
    ] }));

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "Import row 2: exchange rate unavailable for ILS/USD on 2099-01-01" });
    expect(insert).not.toHaveBeenCalled();
    expect(mocks.db.exec).not.toHaveBeenCalled();
  });

  it("rolls back every row when an import write fails", async () => {
    const insert = vi.fn(() => { throw new Error("disk full"); });
    mocks.db.prepare.mockImplementation((sql: string) => {
      if (sql.includes("SELECT currency FROM accounts"))

      return { get: () => ({ currency: "ILS" }) };
      if (sql.includes("SELECT 1 FROM transactions"))

      return { get: () => undefined };

      return { run: insert };
    });
    mocks.snapshotConversion.mockResolvedValue({ amount: 10, rate: 1, rate_date: "2026-08-10", source: "identity" });

    const response = await POST(request({
      currency: "ILS",
      account_id: 7,
      rows: [{ date: "2026-08-10", amount: 10, direction: "expense", note: "Groceries" }],
    }));

    expect(response.status).toBe(500);
    expect(mocks.db.exec).toHaveBeenNthCalledWith(1, "BEGIN IMMEDIATE");
    expect(mocks.db.exec).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mocks.logActivity).not.toHaveBeenCalled();
  });
});
