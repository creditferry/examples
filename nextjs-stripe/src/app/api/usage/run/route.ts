import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { InsufficientCreditsError, runMeteredAction } from "@/lib/billing";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      actionId?: string;
      credits?: number;
    };
    const userId = body.userId?.trim() || "demo_user_1";
    const actionId = body.actionId?.trim() || `job_${randomUUID()}`;
    const credits = Number.isInteger(body.credits) && (body.credits ?? 0) > 0 ? body.credits! : 10;

    const result = await runMeteredAction(userId, actionId, credits);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof InsufficientCreditsError) {
      return NextResponse.json({ error: err.message }, { status: 402 });
    }
    const message = err instanceof Error ? err.message : "Failed to charge credits";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
