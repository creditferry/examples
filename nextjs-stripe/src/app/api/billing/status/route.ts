import { NextRequest, NextResponse } from "next/server";

import { getStripeCheckoutFulfillment } from "@/lib/billing";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const sessionId = request.nextUrl.searchParams.get("session_id")?.trim();
  const userId = request.nextUrl.searchParams.get("user_id")?.trim() || "demo_user_1";

  if (!sessionId) {
    return NextResponse.json({ error: "Missing session_id query parameter." }, { status: 400 });
  }

  try {
    const status = await getStripeCheckoutFulfillment(userId, sessionId);
    return NextResponse.json(status);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to check purchase fulfillment";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
