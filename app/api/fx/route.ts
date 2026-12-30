import { authenticated } from "@/lib/api-auth";
import { NextRequest, NextResponse } from "next/server";
import { getConverter, refreshRates } from "@/lib/fx";

export const dynamic = "force-dynamic";

// GET /api/fx           -> { base, rates } (auto-refreshes if stale)
// POST /api/fx?force=1  -> force refresh from the upstream API
export const GET = authenticated(async (_request: NextRequest) => {
  const { base, rates } = await getConverter();
  
  return NextResponse.json({ base, rates });
});

export const POST = authenticated(async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const force = searchParams.get("force") != null;
  const rates = await refreshRates(force);
  
  return NextResponse.json({ ok: true, rates });
});
