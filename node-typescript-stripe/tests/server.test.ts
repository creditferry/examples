import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { CreditFerry } from "creditferry";

import { createAppServer, type AppConfig } from "../dist/server.js";

function makeMockSdk(): CreditFerry {
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const method = init?.method ?? "GET";

    if (method === "POST" && url.pathname === "/v1/wallets") {
      return new Response(
        JSON.stringify({ code: 0, message: "ok", data: { wallet_id: "wal_ts_1", external_ref: "user_1", replayed: false } }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && url.pathname === "/v1/wallets/wal_ts_1/charges") {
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
            charge_id: "ch_ts_1",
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

    return new Response(JSON.stringify({ code: 1100, message: "Not found", data: null }), { status: 404 });
  };

  return new CreditFerry({
    apiKey: "cf_test_key",
    baseUrl: "https://creditferry.dev",
    fetch: fakeFetch,
  });
}

test("wallet, Stripe checkout metadata, usage charge, 402 handling, and webhook verification", async () => {
  const capturedMetadata: Record<string, string>[] = [];
  const config: AppConfig = {
    creditferryApiKey: "cf_test_key",
    creditferryBaseUrl: "https://creditferry.dev",
    creditferryWebhookSecret: "whsec_ts_secret",
    stripeConnectionId: "conn_stripe_ts",
    stripeSecretKey: "sk_test_unused",
    stripeTopupPriceId: "price_pack_100",
    stripeTopupCredits: 100,
    appBaseUrl: "http://localhost:3000",
    port: 0,
  };

  const server = createAppServer({
    config,
    sdk: makeMockSdk(),
    createCheckout: async (_cfg, metadata) => {
      capturedMetadata.push(metadata);
      return { sessionId: "cs_ts_123", checkoutUrl: "https://checkout.stripe.com/pay/cs_ts_123" };
    },
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    const w = await fetch(`${base}/users/user_1/wallet`, { method: "POST" });
    assert.equal(w.status, 200);
    assert.equal(((await w.json()) as { walletId: string }).walletId, "wal_ts_1");

    const co = await fetch(`${base}/users/user_1/checkout?order_id=ord_1`, { method: "POST" });
    assert.equal(co.status, 200);
    assert.deepEqual(capturedMetadata, [
      {
        creditferry_wallet_id: "wal_ts_1",
        creditferry_amount: "100",
        creditferry_connection_id: "conn_stripe_ts",
      },
    ]);

    const okJob = await fetch(`${base}/users/user_1/jobs/job_1/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credits: 25 }),
    });
    assert.equal(okJob.status, 200);
    assert.equal(((await okJob.json()) as { available: number }).available, 75);

    const lowJob = await fetch(`${base}/users/user_1/jobs/job_2/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credits: 500 }),
    });
    assert.equal(lowJob.status, 402);

    const rawBody = JSON.stringify({
      id: "evt_ts_1",
      type: "credits.granted",
      workspace_id: "ws_ts",
      wallet_id: "wal_ts_1",
      grant_id: "gr_ts_1",
      amount: 100,
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", config.creditferryWebhookSecret).update(`${ts}.${rawBody}`).digest("hex");

    const wh = await fetch(`${base}/webhooks/creditferry`, {
      method: "POST",
      headers: { "CreditFerry-Signature": `t=${ts},v1=${sig}` },
      body: rawBody,
    });
    assert.equal(wh.status, 200);
    assert.deepEqual(await wh.json(), {
      received: true,
      eventId: "evt_ts_1",
      type: "credits.granted",
      duplicate: false,
    });

    const badWh = await fetch(`${base}/webhooks/creditferry`, {
      method: "POST",
      headers: { "CreditFerry-Signature": `t=${ts},v1=${"0".repeat(64)}` },
      body: rawBody,
    });
    assert.equal(badWh.status, 400);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
