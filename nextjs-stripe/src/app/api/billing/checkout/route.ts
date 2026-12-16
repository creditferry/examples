import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { createTopupCheckout } from "@/lib/billing";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { userId?: string; orderId?: string };
    const userId = body.userId?.trim() || "demo_user_1";
    const orderId = body.orderId?.trim() || randomUUID();

    const checkout = await createTopupCheckout(userId, orderId);
    return NextResponse.json(checkout);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create Stripe Checkout session";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
