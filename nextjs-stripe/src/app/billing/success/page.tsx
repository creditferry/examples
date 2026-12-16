"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

interface FulfillmentStatus {
  status: "pending" | "granted" | "failed" | "refunded" | "disputed" | "expired";
  paymentId: string | null;
  grantId: string | null;
  amount: number | null;
  reason: string | null;
  error?: string;
}

function SuccessContent() {
  const params = useSearchParams();
  const sessionId = params.get("session_id");
  const userId = params.get("user_id") ?? "demo_user_1";
  const [state, setState] = useState<FulfillmentStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const res = await fetch(
          `/api/billing/status?session_id=${encodeURIComponent(sessionId!)}&user_id=${encodeURIComponent(userId)}`,
          { cache: "no-store" },
        );
        const data = (await res.json()) as FulfillmentStatus;
        if (!res.ok) {
          throw new Error(data.error ?? "Failed to verify purchase status");
        }
        if (cancelled) return;
        setState(data);
        if (data.status === "pending") {
          timer = setTimeout(() => void poll(), 1500);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to verify purchase");
        }
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, userId]);

  return (
    <section className="card stack">
      <h1>Payment confirmation</h1>
      {!sessionId ? (
        <div className="alert alert-error">Missing Stripe Checkout session_id.</div>
      ) : error ? (
        <div className="alert alert-error">{error}</div>
      ) : !state || state.status === "pending" ? (
        <p>Waiting for Stripe webhook confirmation and CreditFerry credit grant…</p>
      ) : state.status === "granted" ? (
        <div className="alert">
          <strong>+{state.amount} credits granted!</strong> Grant ID:{" "}
          <span className="mono">{state.grantId}</span>
        </div>
      ) : (
        <div className="alert alert-error">
          Status: <strong>{state.status}</strong>
          {state.reason ? ` (${state.reason})` : ""}. Do not charge the customer again — inspect the event in CreditFerry Console.
        </div>
      )}
      <div className="row">
        <Link href="/" className="btn btn-primary">
          Back to wallet
        </Link>
      </div>
    </section>
  );
}

export default function BillingSuccessPage() {
  return (
    <Suspense fallback={<section className="card"><p>Loading confirmation…</p></section>}>
      <SuccessContent />
    </Suspense>
  );
}
