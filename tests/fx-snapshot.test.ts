import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ db: { prepare: vi.fn() } }));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.db }));

const { dailyBaseConverter, snapshotConversion } = await import("../lib/fx-historical.ts");

afterEach(() => {
  mocks.db.prepare.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("snapshotConversion", () => {
  it("uses a cached dated quote without fetching", async () => {
    mocks.db.prepare.mockReturnValue({ get: () => ({ rate: 3.0464, rate_date: "2026-07-20", source: "frankfurter" }) });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(snapshotConversion(11.99, "USD", "ILS", "2026-07-21"))
      .resolves.toEqual({ amount: 36.53, rate: 3.0464, rate_date: "2026-07-20", source: "frankfurter" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("persists the provider's actual quote date after a cache miss", async () => {
    const run = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => (
      sql.startsWith("SELECT") ? { get: () => undefined } : { run }
    ));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ date: "2026-07-20", rates: { ILS: 3.0464 } }), { status: 200 })));

    await expect(snapshotConversion(11.99, "USD", "ILS", "2026-07-21"))
      .resolves.toEqual({ amount: 36.53, rate: 3.0464, rate_date: "2026-07-20", source: "frankfurter" });
    expect(run).toHaveBeenCalledWith("2026-07-21", "USD", "ILS", 3.0464, "2026-07-20", "frankfurter", expect.any(String));
  });

  it("rejects future cross-currency entries before looking up a quote", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    mocks.db.prepare.mockReturnValue({ get: () => undefined, run: vi.fn() });
    const fetchQuote = vi.fn(async () => Response.json({ date: "2026-12-09", rate: 0.00021703 }));
    vi.stubGlobal("fetch", fetchQuote);

    await expect(snapshotConversion(448556.13, "MGA", "USD", "2026-12-10"))
      .rejects.toThrow("Historical FX quote unavailable for future date 2026-12-10");
    expect(mocks.db.prepare).not.toHaveBeenCalled();
    expect(fetchQuote).not.toHaveBeenCalled();
  });

  it("uses the dated MGA quote after local midnight even if UTC is a day behind", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T22:30:00Z"));
    const run = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => (
      sql.startsWith("SELECT") ? { get: () => undefined } : { run }
    ));
    const fetchQuote = vi.fn(async (url: string) => (
      url === "https://api.frankfurter.dev/v2/rate/MGA/USD?date=2026-12-09"
        ? Response.json({ date: "2026-12-09", base: "MGA", quote: "USD", rate: 0.00021703 })
        : new Response(null, { status: 404 })
    ));
    vi.stubGlobal("fetch", fetchQuote);

    await expect(snapshotConversion(448556.13, "MGA", "USD", "2026-12-09"))
      .resolves.toEqual({ amount: 97.35, rate: 0.00021703, rate_date: "2026-12-09", source: "frankfurter-v2" });
    expect(run).toHaveBeenCalledWith("2026-12-09", "MGA", "USD", 0.00021703, "2026-12-09", "frankfurter-v2", expect.any(String));
  });

  it("rejects a prior-day quote while the requested ledger day is still in progress", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T22:30:00Z"));
    const run = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => (
      sql.startsWith("SELECT") ? { get: () => undefined } : { run }
    ));
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ date: "2026-12-09", rate: 0.00021703 }))
      .mockResolvedValueOnce(Response.json({ date: "2026-12-09", mga: { usd: 0.00021703 } }))
      .mockResolvedValueOnce(Response.json({ date: "2026-12-10", rate: 0.000218 })));

    await expect(snapshotConversion(448556.13, "MGA", "USD", "2026-12-10"))
      .rejects.toThrow("Exchange rate for 2026-12-10 is not available yet");
    expect(run).not.toHaveBeenCalled();
    await expect(snapshotConversion(448556.13, "MGA", "USD", "2026-12-10"))
      .resolves.toMatchObject({ rate_date: "2026-12-10" });
    expect(run).toHaveBeenCalledOnce();
  });

  it("tries the dated fallback when Frankfurter only has yesterday’s MGA quote", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T22:30:00Z"));
    const run = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => (
      sql.startsWith("SELECT") ? { get: () => undefined } : { run }
    ));
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ date: "2026-12-09", rate: 0.00021703 }))
      .mockResolvedValueOnce(Response.json({ date: "2026-12-10", mga: { usd: 0.000218 } })));

    await expect(snapshotConversion(448556.13, "MGA", "USD", "2026-12-10"))
      .resolves.toMatchObject({ rate_date: "2026-12-10", source: "currency-api" });
    expect(run).toHaveBeenCalledOnce();
  });

  it("falls back to Currency API for dated MGA quotes", async () => {
    const run = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => (
      sql.startsWith("SELECT") ? { get: () => undefined } : { run }
    ));
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "not found" }), { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ date: "2026-08-28", usd: { mga: 4332.83634349 } }), { status: 200 })));

    await expect(snapshotConversion(11.99, "USD", "MGA", "2026-08-28"))
      .resolves.toEqual({ amount: 51950.71, rate: 4332.83634349, rate_date: "2026-08-28", source: "currency-api" });
    expect(run).toHaveBeenCalledWith("2026-08-28", "USD", "MGA", 4332.83634349, "2026-08-28", "currency-api", expect.any(String));
  });
});

describe("dailyBaseConverter", () => {
  it("converts at each pair's dated rate and falls back to today's rate for future dates and failed lookups", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-16T12:00:00Z"));
    const get = vi.fn((date: string) => date === "2026-07-21" ? { rate: 3, rate_date: "2026-07-21", source: "frankfurter" } : undefined);
    mocks.db.prepare.mockReturnValue({ get });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 500 })));
    const today = (amount: number) => amount * 4;

    const toBaseAt = await dailyBaseConverter("ILS", today, [
      { currency: "USD", date: "2026-07-21" },
      { currency: "USD", date: "2026-07-21" },
      { currency: "USD", date: "2026-07-22" },
      { currency: "USD", date: "2026-09-01" },
      { currency: "ILS", date: "2026-07-21" },
    ]);

    expect(toBaseAt(10, "USD", "2026-07-21")).toBe(30);
    expect(toBaseAt(10, "USD", "2026-07-22")).toBe(40); // lookup failed
    expect(toBaseAt(10, "USD", "2026-09-01")).toBe(40); // future: no quote yet
    expect(toBaseAt(10, "ILS", "2026-07-21")).toBe(10);
    expect(toBaseAt(10, null, "2026-07-21")).toBe(10);
    expect(get).toHaveBeenCalledTimes(2); // duplicate pair and base/future pairs skip the lookup
  });

  it("uses only cached rates once the per-call time budget is spent", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-16T12:00:00Z"));
    const quote = { rate: 3, rate_date: "2026-07-21", source: "frankfurter" };
    const get = vi.fn((date: string) => {
      if (date === "2026-07-21")
        vi.setSystemTime(Date.now() + 6_000); // this lookup alone exceeds the budget

      return date === "2026-07-23" ? undefined : quote;
    });
    mocks.db.prepare.mockReturnValue({ get });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const toBaseAt = await dailyBaseConverter("ILS", (amount) => amount * 4, [
      { currency: "USD", date: "2026-07-21" },
      { currency: "USD", date: "2026-07-22" },
      { currency: "USD", date: "2026-07-23" },
    ]);

    expect(toBaseAt(10, "USD", "2026-07-21")).toBe(30);
    expect(toBaseAt(10, "USD", "2026-07-22")).toBe(30); // cached: still its own-date rate
    expect(toBaseAt(10, "USD", "2026-07-23")).toBe(40); // uncached: today's rate for now
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("snapshotConversion provider failures", () => {
  it("falls back to Currency API when the primary request throws", async () => {
    const run = vi.fn();
    mocks.db.prepare.mockImplementation((sql: string) => (
      sql.startsWith("SELECT") ? { get: () => undefined } : { run }
    ));
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ date: "2026-07-21", usd: { ils: 3.1 } }), { status: 200 })));

    await expect(snapshotConversion(10, "USD", "ILS", "2026-07-21"))
      .resolves.toEqual({ amount: 31, rate: 3.1, rate_date: "2026-07-21", source: "currency-api" });
  });
});
