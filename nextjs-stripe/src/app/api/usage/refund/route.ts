import { NextRequest, NextResponse } from "next/server";

import { refundActionCharge } from "@/lib/billing";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { userId?: string; chargeId?: string };
    const userId = body.userId?.trim() || "demo_user_1";
    const chargeId = body.chargeId?.trim();

    if (!chargeId) {
      return NextResponse.json({ error: "chargeId is required." }, { status: 400 });
    }

    const refund = await refundActionCharge(userId, chargeId);
    return NextResponse.json(refund);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to refund charge";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
