import { afterEach, expect, it, vi } from "vitest";
import { getJSON, sendJSON } from "@/lib/client";

afterEach(() => vi.unstubAllGlobals());

it.each([
  () => getJSON("/api/transactions"),
  () => sendJSON("/api/subscriptions/charge", "POST"),
])("returns a tab to sign-in when its session is no longer accepted", async (request) => {
  const replace = vi.fn();
  vi.stubGlobal("location", { replace });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("Authentication required", { status: 401 })));

  await expect(request()).rejects.toThrow("Authentication required");
  expect(replace).toHaveBeenCalledWith("/login");
});
