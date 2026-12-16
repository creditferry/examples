"use client";

import { useCallback, useEffect, useState } from "react";

interface LedgerEntry {
  entryId: number;
  eventId: string;
  entryType: string;
  delta: number;
  effectiveAt: string;
  externalRef: string | null;
}

interface WalletSummary {
  userId: string;
  walletId: string;
  balance: {
    available: number;
    debt: number;
    netAvailable: number;
    belowThreshold: boolean;
  };
  ledger: LedgerEntry[];
}

export function CreditsDashboard() {
  const [userId] = useState("demo_user_1");
  const [summary, setSummary] = useState<WalletSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastChargeId, setLastChargeId] = useState<string | null>(null);

  const refreshWallet = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/wallet?userId=${encodeURIComponent(userId)}`, { cache: "no-store" });
      const data = (await res.json()) as WalletSummary & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to load wallet");
      }
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load wallet");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void refreshWallet();
  }, [refreshWallet]);

  async function handleCheckout() {
    setBusy("checkout");
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const data = (await res.json()) as { checkoutUrl?: string; error?: string };
      if (!res.ok || !data.checkoutUrl) {
        throw new Error(data.error ?? "Failed to start Stripe Checkout");
      }
      window.location.href = data.checkoutUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
      setBusy(null);
    }
  }

  async function handleRunAction() {
    setBusy("charge");
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/usage/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, credits: 10 }),
      });
      const data = (await res.json()) as { chargeId?: string; charged?: number; available?: number; error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? `Charge failed (HTTP ${res.status})`);
      }
      setLastChargeId(data.chargeId ?? null);
      setMessage(`Charged ${data.charged} credits (${data.chargeId}). Remaining balance: ${data.available}.`);
      await refreshWallet();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Usage charge failed");
    } finally {
      setBusy(null);
    }
  }

  async function handleRefund() {
    if (!lastChargeId) return;
    setBusy("refund");
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/usage/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, chargeId: lastChargeId }),
      });
      const data = (await res.json()) as { refundId?: string; refunded?: number; available?: number; error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Refund failed");
      }
      setMessage(`Refunded ${data.refunded} credits (${data.refundId}). Balance is now ${data.available}.`);
      setLastChargeId(null);
      await refreshWallet();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refund failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      <section className="card stack">
        <div className="row between">
          <div>
            <h2>Customer Wallet</h2>
            <p>
              User <span className="mono">{userId}</span>
              {summary ? (
                <>
                  {" "}
                  &middot; Wallet <span className="mono">{summary.walletId}</span>
                </>
              ) : null}
            </p>
          </div>
          <span className="badge badge-ok">Live ledger</span>
        </div>

        <div>
          <p>Available credits</p>
          <div className="balance">{loading && !summary ? "…" : (summary?.balance.available ?? 0)}</div>
          {summary && summary.balance.debt > 0 ? (
            <p>Outstanding debt: {summary.balance.debt} credits</p>
          ) : null}
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void handleCheckout()}
          >
            {busy === "checkout" ? "Redirecting to Stripe…" : "Buy credits (Stripe Checkout)"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => void handleRunAction()}
          >
            {busy === "charge" ? "Charging…" : "Run AI action (-10 credits)"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null || !lastChargeId}
            onClick={() => void handleRefund()}
          >
            {busy === "refund" ? "Refunding…" : "Refund last charge"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null || loading}
            onClick={() => void refreshWallet()}
          >
            Refresh
          </button>
        </div>

        {message ? <div className="alert">{message}</div> : null}
        {error ? <div className="alert alert-error">{error}</div> : null}
      </section>

      <section className="card">
        <div className="row between" style={{ marginBottom: 12 }}>
          <h2>Recent ledger entries</h2>
          <span className="badge">{summary?.ledger.length ?? 0} rows</span>
        </div>
        {!summary || summary.ledger.length === 0 ? (
          <p>No ledger entries yet. Buy credits via Stripe Checkout or grant starter credits from the CreditFerry Console.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Effective at (UTC)</th>
                <th>Entry type</th>
                <th>Event ID / reference</th>
                <th className="right">Change</th>
              </tr>
            </thead>
            <tbody>
              {summary.ledger.map((entry) => (
                <tr key={entry.entryId}>
                  <td className="mono">{entry.effectiveAt.replace("T", " ").slice(0, 16)}</td>
                  <td>{entry.entryType}</td>
                  <td>
                    <div className="mono">{entry.eventId}</div>
                    {entry.externalRef ? <div style={{ fontSize: 12, color: "var(--muted)" }}>{entry.externalRef}</div> : null}
                  </td>
                  <td className={`right mono ${entry.delta > 0 ? "positive" : ""}`}>
                    {entry.delta > 0 ? `+${entry.delta}` : entry.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
