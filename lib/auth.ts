import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getDb } from "./db";

export const sessionAge = 7 * 24 * 60 * 60;
const hexSecret = /^[a-f0-9]{64}$/;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function authOrigin() {
  const value = process.env.FINANCE_ORIGIN ?? "http://localhost:3000";
  const url = URL.parse(value);
  if (url?.origin === value && (url.protocol === "https:" ||
    (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    return value;
  }

  return null;
}

export function secureCookies() {
  return authOrigin()?.startsWith("https:") ?? false;
}

export function sessionCookie() {
  return secureCookies() ? "__Host-finance-session" : "finance-session";
}

function matches(value: unknown, expected: string | undefined) {
  return typeof value === "string" && hexSecret.test(value) && !!expected && hexSecret.test(expected) &&
    timingSafeEqual(Buffer.from(digest(value), "hex"), Buffer.from(expected, "hex"));
}

function sessionKey(token: string | undefined) {
  const credential = process.env.FINANCE_PASSPHRASE_SHA256;
  if (!token || !hexSecret.test(token) || !credential || !hexSecret.test(credential) || !authOrigin()) return null;

  // Rotating the passphrase invalidates existing session tokens.
  return digest(token + credential);
}

export function startSession(passphrase: unknown) {
  if (!authOrigin() || !matches(passphrase, process.env.FINANCE_PASSPHRASE_SHA256)) return null;
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  const db = getDb();
  db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now);
  db.prepare("INSERT INTO auth_sessions (token_hash, expires_at) VALUES (?, ?)")
    .run(sessionKey(token), now + sessionAge * 1000);

  return token;
}

export function hasSession(token: string | undefined) {
  const key = sessionKey(token);

  return key !== null && !!getDb().prepare("SELECT 1 FROM auth_sessions WHERE token_hash = ? AND expires_at > ?")
    .get(key, Date.now());
}

export function endSession(token: string | undefined) {
  const key = sessionKey(token);
  if (key !== null) getDb().prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(key);
}

export function isChargeJob(authorization: string | null) {
  const match = authorization?.match(/^Bearer ([a-f0-9]{64})$/i);

  return !!match && matches(match[1], process.env.FINANCE_CHARGE_TOKEN_SHA256);
}
