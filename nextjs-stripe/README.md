# Next.js App Router + Stripe + CreditFerry Example

A runnable **Next.js 16 (App Router + TypeScript)** starter showing how to add prepaid credit wallets to an app while keeping your own **Stripe Checkout** (0% revenue share).

> **Step-by-step walkthrough:** [How to Build a Stripe Prepaid Credits System in Next.js 16](https://creditferry.dev/blog/stripe-prepaid-credits-nextjs)

## What it demonstrates

- **Lazy wallet creation** (`GET /api/wallet`) with deterministic `idempotencyKey: "wallet:${userId}"`
- **Stripe Checkout top-ups** (`POST /api/billing/checkout`) using `sdk.stripe.checkoutMetadata(...)` — your Stripe secret key never leaves your Next.js server
- **Post-checkout fulfillment polling** (`/billing/success` → `GET /api/billing/status`) checking `sdk.purchases.getStatus(...)`
- **Idempotent usage metering** (`POST /api/usage/run`) with `allowOverdraft: false` and HTTP `402` handling when credits run low
- **Usage charge refunds** (`POST /api/usage/refund`) restoring credits to their original buckets
- **Outbound webhook verification** (`POST /api/webhooks/creditferry`) reading raw bytes via `request.arrayBuffer()` and verifying `CreditFerry-Signature`
- **Interactive UI** (`src/components/credits-dashboard.tsx`) showing live balance and append-only ledger rows

## Quickstart (5 minutes)

### 1. Configure CreditFerry & Stripe

1. Sign in at [creditferry.dev/console](https://creditferry.dev/console).
2. In your workspace, open **API keys** and copy a workspace API key (`CREDITFERRY_API_KEY`).
3. Open **Connections → Add Stripe connection** (Test mode), paste the generated CreditFerry **Webhook URL** into your Stripe Dashboard (listening for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and refund events), and paste Stripe's signing secret (`whsec_...`) back into CreditFerry.
4. Copy the CreditFerry **Connection ID** (`STRIPE_CONNECTION_ID`) and a one-time Stripe **Price ID** (`STRIPE_TOPUP_PRICE_ID`).

### 2. Install & run locally

```bash
cd nextjs-stripe
cp .env.example .env.local
# Fill in .env.local with your CreditFerry and Stripe Test credentials

npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the wallet dashboard, buy test credits via Stripe Checkout, run metered actions, and refund charges.

### 3. Run typecheck, build, and tests

```bash
npm run typecheck
npm run build
npm test
```

## File structure

```text
src/
  lib/
    billing.ts               # Server-side CreditFerry + Stripe billing service
    wallet-store.ts          # Demo in-memory store (swap for Prisma / Drizzle / Supabase)
  components/
    credits-dashboard.tsx    # Interactive wallet balance, actions, and ledger UI
  app/
    page.tsx                 # Main wallet dashboard
    billing/
      success/page.tsx       # Polls Stripe fulfillment after Checkout return
      cancel/page.tsx        # Checkout canceled page
    api/
      wallet/route.ts        # GET balance + ledger
      billing/checkout/route.ts
      billing/status/route.ts
      usage/run/route.ts     # POST idempotent charge (402 on insufficient balance)
      usage/refund/route.ts  # POST charge refund
      webhooks/creditferry/route.ts  # Raw-body HMAC verification
tests/
  billing.test.ts            # Unit tests with mocked CreditFerry & Stripe adapters
```

## Production checklist

- Replace `src/lib/wallet-store.ts` with your real database (`users.creditferry_wallet_id` column + unique index on processed webhook event IDs).
- Resolve `userId` from your authenticated session (NextAuth / Clerk / Supabase Auth) instead of accepting `userId` from request inputs.
- Using an AI coding agent (Cursor, Claude Code, Codex)? Point it at [https://creditferry.dev/SKILL.md](https://creditferry.dev/SKILL.md).
