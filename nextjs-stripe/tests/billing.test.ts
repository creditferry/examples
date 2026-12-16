import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { CreditFerry } from "creditferry";

import {
  createTopupCheckout,
  getStripeCheckoutFulfillment,
  getWalletSummary,
  handleCreditFerryWebhook,
  InsufficientCreditsError,
  refundActionCharge,
  runMeteredAction,
  type BillingConfig,
  type StripeCheckoutAdapter,
} from "../src/lib/billing";
import { createMemoryWalletStore } from "../src/lib/wallet-store";

function makeMockSdk(): CreditFerry {
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const method = init?.method ?? "GET";

    if (method === "POST" && url.pathname === "/v1/wallets") {
      return new Response(
        JSON.stringify({
          code: 0,
          message: "ok",
          data: { wallet_id: "wal_next_1", external_ref: "user_next_1", replayed: false },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "GET" && url.pathname === "/v1/wallets/wal_next_1/balance") {
      return new Response(
        JSON.stringify({
          code: 0,
          message: "ok",
          data: {
            wallet_id: "wal_next_1",
            available: 100,
            debt: 0,
            net_available: 100,
            below_threshold: false,
            as_of: "2026-12-16T00:00:00Z",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "GET" && url.pathname === "/v1/wallets/wal_next_1/ledger") {
      return new Response(
        JSON.stringify({
          code: 0,
          message: "ok",
          data: {
            data: [
              {
                entry_id: 1,
                event_id: "gr_next_1",
                entry_type: "GRANT",
                bucket_id: "bkt_next_1",
                bucket_expires_at: null,
                delta: 100,
                effective_at: "2026-12-16T00:00:00Z",
                recorded_at: "2026-12-16T00:00:00Z",
                external_ref: "topup_100",
                reason_code: null,
              },
            ],
            has_more: false,
            next_cursor: null,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "GET" && url.pathname === "/v1/wallets/wal_next_1/purchases/stripe/conn_stripe_next/pi_next_1") {
      return new Response(
        JSON.stringify({
          code: 0,
          message: "ok",
          data: {
            payment_id: "pi_next_1",
            status: "granted",
            reason: null,
            grant_id: "gr_next_1",
            amount: 100,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && url.pathname === "/v1/wallets/wal_next_1/charges") {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { amount: number };
      if (payload.amount > 100) {
        return new Response(
          JSON.stringify({ code: 1102, message: "Insufficient credits.", data: null }),
          { status: 402, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          code: 0,
          message: "ok",
          data: {
            charge_id: "chg_next_1",
            charged: payload.amount,
            debit: {
              available: 100 - payload.amount,
              debt: 0,
              net_available: 100 - payload.amount,
              bucket_debits: [],
              debt_accrued: 0,
            },
            below_threshold: false,
            replayed: false,
            cap: null,
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && url.pathname === "/v1/wallets/wal_next_1/charges/chg_next_1/refund") {
      return new Response(
        JSON.stringify({
          code: 0,
          message: "ok",
          data: {
            refund_id: "ref_next_1",
            original_charge_id: "chg_next_1",
            refunded: 10,
            expired: 0,
            debt_repaid: 0,
            new_bucket_id: null,
            available: 100,
            debt: 0,
            net_available: 100,
            replayed: false,
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({ code: 1100, message: "Not found", data: null }), { status: 404 });
  };

  return new CreditFerry({
    apiKey: "cf_test_key",
    baseUrl: "https://creditferry.dev",
    fetch: fakeFetch,
  });
}

test("Next.js billing service covers wallet, Stripe checkout metadata, fulfillment, charges, 402, refund, and webhooks", async () => {
  const capturedMetadata: Record<string, string>[] = [];
  const config: BillingConfig = {
    creditferryApiKey: "cf_test_key",
    creditferryBaseUrl: "https://creditferry.dev",
    creditferryWebhookSecret: "whsec_next_secret",
    stripeSecretKey: "sk_test_unused",
    stripeConnectionId: "conn_stripe_next",
    stripeTopupPriceId: "price_pack_100",
    stripeTopupCredits: 100,
    appUrl: "http://localhost:3000",
  };
  const stripe: StripeCheckoutAdapter = {
    async createSession({ metadata }) {
      capturedMetadata.push(metadata);
      return { sessionId: "cs_next_1", checkoutUrl: "https://checkout.stripe.com/pay/cs_next_1" };
    },
    async retrievePaymentIntentId(sessionId) {
      assert.equal(sessionId, "cs_next_1");
      return "pi_next_1";
    },
  };
  const deps = { config, sdk: makeMockSdk(), stripe, store: createMemoryWalletStore() };

  // 1. Lazily create wallet + read balance & ledger
  const summary = await getWalletSummary("user_next_1", deps);
  assert.equal(summary.walletId, "wal_next_1");
  assert.equal(summary.balance.available, 100);
  assert.equal(summary.ledger.length, 1);

  // 2. Stripe Checkout attaches CreditFerry metadata
  const checkout = await createTopupCheckout("user_next_1", "ord_1", deps);
  assert.equal(checkout.sessionId, "cs_next_1");
  assert.deepEqual(capturedMetadata, [
    {
      creditferry_wallet_id: "wal_next_1",
      creditferry_amount: "100",
      creditferry_connection_id: "conn_stripe_next",
    },
  ]);

  // 3. Post-checkout fulfillment check
  const fulfillment = await getStripeCheckoutFulfillment("user_next_1", "cs_next_1", deps);
  assert.equal(fulfillment.status, "granted");
  assert.equal(fulfillment.grantId, "gr_next_1");
  assert.equal(fulfillment.amount, 100);

  // 4. Metered usage charge + 402 insufficient credits
  const charged = await runMeteredAction("user_next_1", "job_1", 10, deps);
  assert.equal(charged.chargeId, "chg_next_1");
  assert.equal(charged.available, 90);

  await assert.rejects(
    () => runMeteredAction("user_next_1", "job_too_big", 500, deps),
    InsufficientCreditsError,
  );

  // 5. Refund failed usage charge
  const refunded = await refundActionCharge("user_next_1", "chg_next_1", deps);
  assert.equal(refunded.refundId, "ref_next_1");
  assert.equal(refunded.available, 100);

  // 6. Outbound CreditFerry webhook verification + duplicate detection
  const rawBody = JSON.stringify({
    id: "evt_next_1",
    type: "credits.granted",
    workspace_id: "ws_next",
    wallet_id: "wal_next_1",
    grant_id: "gr_next_1",
    amount: 100,
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", config.creditferryWebhookSecret).update(`${ts}.${rawBody}`).digest("hex");

  const first = handleCreditFerryWebhook(Buffer.from(rawBody), `t=${ts},v1=${sig}`, deps);
  assert.deepEqual(first, { ok: true, eventId: "evt_next_1", type: "credits.granted", duplicate: false });

  const replay = handleCreditFerryWebhook(Buffer.from(rawBody), `t=${ts},v1=${sig}`, deps);
  assert.deepEqual(replay, { ok: true, eventId: "evt_next_1", type: "credits.granted", duplicate: true });

  const bad = handleCreditFerryWebhook(Buffer.from(rawBody), `t=${ts},v1=${"0".repeat(64)}`, deps);
  assert.equal(bad.ok, false);
});
