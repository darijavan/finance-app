import { NextRequest, NextResponse } from "next/server";
import { authOrigin, endSession, secureCookies, sessionAge, sessionCookie, startSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

function redirectTo(location: string) {
  return new NextResponse(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}

function withCookie(response: NextResponse, value: string, maxAge: number) {
  response.cookies.set(sessionCookie(), value, {
    httpOnly: true, secure: secureCookies(), sameSite: "lax", path: "/", maxAge,
  });

  return response;
}

async function readPassphrase(request: NextRequest) {
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024) {
      await reader.cancel();

      return null;
    }
    body += decoder.decode(value, { stream: true });
  }

  return new URLSearchParams(body + decoder.decode()).get("passphrase");
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const origin = authOrigin();
  if (!origin || request.headers.get("origin") !== origin) {
    return new NextResponse("This address does not match FINANCE_ORIGIN. Set it to the app's exact origin, without a trailing slash, and open the app there.", { status: 403 });
  }
  const { action } = await params;
  const current = request.cookies.get(sessionCookie())?.value;
  if (action === "logout") {
    endSession(current);

    return withCookie(redirectTo("/login"), "", 0);
  }
  if (action !== "login") return new NextResponse(null, { status: 404 });
  const token = startSession(await readPassphrase(request));
  if (!token) return redirectTo("/login?error=1");
  endSession(current);

  return withCookie(redirectTo("/"), token, sessionAge);
}
