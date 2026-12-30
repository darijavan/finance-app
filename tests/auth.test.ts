import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FinanceLayout from "@/app/(finance)/layout";
import { POST as auth } from "@/app/auth/[action]/route";
import { GET as categories, POST as addCategory } from "@/app/api/categories/route";
import { POST as charge } from "@/app/api/subscriptions/charge/route";

vi.unmock("@/lib/api-auth");
vi.mock("@/lib/db", () => ({ getDb: () => db }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

let db: DatabaseSync;
const origin = "https://finance.example.test";
const passphrase = randomBytes(32).toString("hex");
const token = randomBytes(32).toString("hex");
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE TABLE categories (id INTEGER, name TEXT, color TEXT, direction TEXT);
    INSERT INTO categories VALUES (1, 'Private', '', 'expense');
    CREATE TABLE subscriptions (active INTEGER);
    CREATE TABLE transactions (amount, currency, direction, category_id, date, note, account_id, subscription_id,
      account_amount, account_currency, account_fx_rate, account_fx_date, account_fx_source, created_at);`);
  vi.stubEnv("FINANCE_ORIGIN", origin);
  vi.stubEnv("FINANCE_PASSPHRASE_SHA256", hash(passphrase));
  vi.stubEnv("FINANCE_CHARGE_TOKEN_SHA256", hash(token));
});

afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
});

const req = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) => new NextRequest(origin + path, init);
const categoryReq = (cookie: string) => req("/api/categories", { headers: { cookie } });
const action = (name: string, body?: URLSearchParams, headers: Record<string, string> = { origin }) =>
  auth(req(`/auth/${name}`, { method: "POST", headers, body }), { params: Promise.resolve({ action: name }) });
const login = (value = passphrase) => action("login", new URLSearchParams({ passphrase: value }));
const cookieFrom = (response: Response) => response.headers.get("set-cookie")?.split(";")[0] ?? "";

const routes = import.meta.glob<Record<string, (request: NextRequest) => Promise<Response>>>("../app/api/**/route.ts", { eager: true });
const methods = Object.entries(routes).flatMap(([file, exports]) => Object.entries(exports)
  .filter(([method]) => /^(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)$/.test(method))
  .map(([method, handler]) => ({ path: file.replace("../app", "").replace("/route.ts", "").replaceAll("[id]", "1"), method, handler })));

it.each(methods)("requires authentication for $method $path", async ({ method, path, handler }) => {
  expect((await handler(req(path, { method }))).status).toBe(401);
});

it("redirects finance pages to sign-in without a session", async () => {
  await expect(FinanceLayout({ children: null })).rejects.toMatchObject({ digest: expect.stringContaining(";/login;") });
});

it("explains a sign-in rejected for a mismatched or invalid origin", async () => {
  const wrong = await action("login", new URLSearchParams({ passphrase }), { origin: "http://127.0.0.1:3000" });
  expect(wrong.status).toBe(403);
  expect(await wrong.text()).toContain("FINANCE_ORIGIN");
  vi.stubEnv("FINANCE_ORIGIN", `${origin}/`);
  const invalid = await login();
  expect(invalid.status).toBe(403);
  expect(await invalid.text()).toContain("FINANCE_ORIGIN");
});

it("only sets a secure cookie for the configured passphrase and serves data with that session", async () => {
  expect((await login("incorrect")).headers.get("location")).toBe("/login?error=1");
  const response = await login();
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/");
  expect(response.headers.get("set-cookie")).toMatch(/__Host-finance-session=.*Path=\/;.*Secure;.*HttpOnly;.*SameSite=lax/i);
  const session = cookieFrom(response);
  const stored = db.prepare("SELECT token_hash FROM auth_sessions").get();
  expect(stored?.token_hash).not.toBe(session.split("=")[1]);
  const categoriesResponse = await categories(categoryReq(session));
  expect(categoriesResponse.status).toBe(200);
  expect(categoriesResponse.headers.get("cache-control")).toBe("private, no-store");
  expect(await categoriesResponse.json()).toHaveLength(1);
});

it("rejects cross-origin login, logout, and writes even when a session exists", async () => {
  const wrong = { origin: "https://other.example.test" };
  expect((await action("login", new URLSearchParams({ passphrase }), wrong)).status).toBe(403);
  const cookie = cookieFrom(await login());
  const headers = { ...wrong, cookie };
  expect((await action("logout", undefined, headers)).status).toBe(403);
  expect((await addCategory(req("/api/categories", { method: "POST", headers }))).status).toBe(403);
  expect((await categories(categoryReq(cookie))).status).toBe(200);
});

it("revokes a signed-out session server-side", async () => {
  const cookie = cookieFrom(await login());
  const response = await action("logout", undefined, { origin, cookie });
  expect(response.headers.get("location")).toBe("/login");
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  expect((await categories(categoryReq(cookie))).status).toBe(401);
});

it("rejects expired sessions and invalidates current sessions when the configured credential changes", async () => {
  const expired = cookieFrom(await login());
  db.exec("UPDATE auth_sessions SET expires_at = 0");
  expect((await categories(categoryReq(expired))).status).toBe(401);
  const current = cookieFrom(await login());
  vi.stubEnv("FINANCE_PASSPHRASE_SHA256", hash(randomBytes(32).toString("hex")));
  expect((await categories(categoryReq(current))).status).toBe(401);
  vi.stubEnv("FINANCE_PASSPHRASE_SHA256", undefined);
  expect((await login()).headers.get("set-cookie")).toBeNull();
});

it("only accepts the scheduler token for the current-month batch charge", async () => {
  const headers = { authorization: `Bearer ${token}` };
  expect((await categories(req("/api/categories", { headers }))).status).toBe(401);
  expect((await charge(req("/api/subscriptions/charge?month=2026-01", { method: "POST", headers }))).status).toBe(401);
  expect((await login(token)).headers.get("set-cookie")).toBeNull();
  const response = await charge(req("/api/subscriptions/charge", { method: "POST", headers }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ created: 0 });
});
