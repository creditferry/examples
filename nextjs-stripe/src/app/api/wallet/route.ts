import { NextRequest, NextResponse } from "next/server";

import { getWalletSummary } from "@/lib/billing";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const userId = request.nextUrl.searchParams.get("userId")?.trim() || "demo_user_1";

  try {
    const summary = await getWalletSummary(userId);
    return NextResponse.json(summary);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load wallet";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
