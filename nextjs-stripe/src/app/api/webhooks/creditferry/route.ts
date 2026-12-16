import { NextRequest, NextResponse } from "next/server";

import { handleCreditFerryWebhook } from "@/lib/billing";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  // Always read the exact raw bytes before JSON parsing so HMAC verification matches.
  const rawBody = new Uint8Array(await request.arrayBuffer());
  const signature = request.headers.get("creditferry-signature");

  const result = handleCreditFerryWebhook(rawBody, signature);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({
    received: true,
    eventId: result.eventId,
    type: result.type,
    duplicate: result.duplicate,
  });
}
