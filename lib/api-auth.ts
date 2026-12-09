import { NextRequest, NextResponse } from "next/server";
import { authOrigin, hasSession, isChargeJob, sessionCookie } from "./auth";

export function authenticated<Args extends unknown[]>(
  handler: (request: NextRequest, ...args: Args) => Promise<Response>,
  chargeJob = false,
) {
  return async (request: NextRequest, ...args: Args) => {
    const origin = authOrigin();
    const scheduled = chargeJob && request.method === "POST" && !request.nextUrl.search &&
      isChargeJob(request.headers.get("authorization"));
    if (!origin || (!scheduled && !hasSession(request.cookies.get(sessionCookie())?.value))) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    if (!scheduled && !["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== origin) {
      return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
    }
    const response = await handler(request, ...args);
    response.headers.set("Cache-Control", "private, no-store");

    return response;
  };
}
