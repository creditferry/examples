# Node.js + TypeScript + Stripe Checkout + CreditFerry

Minimal zero-framework TypeScript server (Node.js 20+) demonstrating **Stripe Checkout** wallet funding and idempotent usage metering with the official [`creditferry`](https://github.com/creditferry/sdks) TypeScript SDK.

## What this example covers

- `POST /users/:userId/wallet` — Create (or idempotently retrieve) a CreditFerry wallet
- `GET /users/:userId/balance` — Read available credits, debt, and net balance
- `POST /users/:userId/checkout` — Create a Stripe Checkout Session with `sdk.stripe.checkoutMetadata(...)`
- `GET /users/:userId/purchases/:paymentId` — Check Stripe purchase fulfillment status
- `POST /users/:userId/jobs/:jobId/run` — Charge credits with `allowOverdraft: false` (returns HTTP `402` on insufficient credits)
- `POST /users/:userId/charges/:chargeId/refund` — Refund a usage charge
- `POST /webhooks/creditferry` — Verify optional outbound `credits.granted` notifications with `sdk.webhooks.verify(...)`

## Setup

1. Create a workspace and Stripe connection in the [CreditFerry Console](https://creditferry.dev/console).
2. Install dependencies and copy `.env.example`:

```bash
npm install
cp .env.example .env
```

3. Fill in `.env` with your CreditFerry API key, Stripe secret key, Stripe Price ID, and CreditFerry Stripe connection ID.
4. Build and run:

```bash
npm run build
node --env-file=.env dist/server.js
```

## Run tests (no live keys required)

```bash
npm run typecheck
npm test
```
