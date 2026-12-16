import { CreditFerry, CreditFerryError, WebhookSignatureError } from "creditferry";
import Stripe from "stripe";

import { defaultWalletStore, type WalletStore } from "./wallet-store";

export interface BillingConfig {
  creditferryApiKey: string;
  creditferryBaseUrl: string;
  creditferryWebhookSecret: string;
  stripeSecretKey: string;
  stripeConnectionId: string;
  stripeTopupPriceId: string;
  stripeTopupCredits: number;
  appUrl: string;
}

export interface StripeCheckoutAdapter {
  createSession(params: {
    priceId: string;
    metadata: Record<string, string>;
    successUrl: string;
    cancelUrl: string;
    idempotencyKey: string;
  }): Promise<{ sessionId: string; checkoutUrl: string }>;
  retrievePaymentIntentId(sessionId: string): Promise<string | null>;
}

export interface BillingDeps {
  config?: BillingConfig;
  sdk?: CreditFerry;
  stripe?: StripeCheckoutAdapter;
  store?: WalletStore;
}

export class InsufficientCreditsError extends Error {
  readonly statusCode = 402;
  constructor(message = "Insufficient credits. Top up your wallet to continue.") {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

export function loadConfig(): BillingConfig {
  return {
    creditferryApiKey: process.env.CREDITFERRY_API_KEY ?? "",
    creditferryBaseUrl: process.env.CREDITFERRY_BASE_URL ?? "https://creditferry.dev",
    creditferryWebhookSecret: process.env.CREDITFERRY_WEBHOOK_SECRET ?? "",
    stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
    stripeConnectionId: process.env.STRIPE_CONNECTION_ID ?? "",
    stripeTopupPriceId: process.env.STRIPE_TOPUP_PRICE_ID ?? "",
    stripeTopupCredits: Number(process.env.STRIPE_TOPUP_CREDITS ?? "100"),
    appUrl: (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  };
}

function createStripeAdapter(secretKey: string): StripeCheckoutAdapter {
  const client = new Stripe(secretKey);
  return {
    async createSession({ priceId, metadata, successUrl, cancelUrl, idempotencyKey }) {
      const session = await client.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [{ price: priceId, quantity: 1 }],
          metadata,
          success_url: successUrl,
          cancel_url: cancelUrl,
        },
        { idempotencyKey },
      );
      if (!session.url) {
        throw new Error("Stripe Checkout Session did not return a redirect URL.");
      }
      return { sessionId: session.id, checkoutUrl: session.url };
    },
    async retrievePaymentIntentId(sessionId: string): Promise<string | null> {
      const session = await client.checkout.sessions.retrieve(sessionId);
      if (!session.payment_intent) return null;
      return typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent.id;
    },
  };
}

function resolveDeps(deps?: BillingDeps) {
  const config = deps?.config ?? loadConfig();
  const sdk =
    deps?.sdk ??
    new CreditFerry({
      apiKey: config.creditferryApiKey,
      baseUrl: config.creditferryBaseUrl,
    });
  const stripe = deps?.stripe ?? createStripeAdapter(config.stripeSecretKey);
  const store = deps?.store ?? defaultWalletStore;
  return { config, sdk, stripe, store };
}

/**
 * Lazily creates (or fetches) a CreditFerry wallet for the given user.
 * Deterministic `idempotencyKey` makes concurrent first-time requests safe.
 */
export async function ensureWalletForUser(userId: string, deps?: BillingDeps): Promise<string> {
  const { sdk, store } = resolveDeps(deps);
  const existing = store.getWalletId(userId);
  if (existing) return existing;

  const wallet = await sdk.wallets.create({
    idempotencyKey: `wallet:${userId}`,
    externalRef: userId,
  });
  store.setWalletId(userId, wallet.walletId);
  return wallet.walletId;
}

export async function getWalletSummary(userId: string, deps?: BillingDeps) {
  const { sdk } = resolveDeps(deps);
  const walletId = await ensureWalletForUser(userId, deps);
  const [balance, ledgerPage] = await Promise.all([
    sdk.wallets.getBalance(walletId),
    sdk.wallets.listLedgerEntries(walletId, { limit: 20 }),
  ]);

  return {
    userId,
    walletId,
    balance,
    ledger: ledgerPage.data,
    hasMoreLedger: ledgerPage.hasMore,
  };
}

export async function createTopupCheckout(
  userId: string,
  orderId: string,
  deps?: BillingDeps,
) {
  const { config, sdk, stripe } = resolveDeps(deps);
  const walletId = await ensureWalletForUser(userId, deps);
  const metadata = sdk.stripe.checkoutMetadata(walletId, {
    amount: config.stripeTopupCredits,
    connectionId: config.stripeConnectionId,
  });

  const session = await stripe.createSession({
    priceId: config.stripeTopupPriceId,
    metadata,
    successUrl: `${config.appUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}&user_id=${encodeURIComponent(userId)}`,
    cancelUrl: `${config.appUrl}/billing/cancel`,
    idempotencyKey: `checkout:${userId}:${orderId}`,
  });

  return {
    walletId,
    credits: config.stripeTopupCredits,
    ...session,
  };
}

export async function getStripeCheckoutFulfillment(
  userId: string,
  sessionId: string,
  deps?: BillingDeps,
) {
  const { config, sdk, stripe } = resolveDeps(deps);
  const walletId = await ensureWalletForUser(userId, deps);
  const paymentId = await stripe.retrievePaymentIntentId(sessionId);

  if (!paymentId) {
    return { status: "pending" as const, paymentId: null, grantId: null, amount: null, reason: null };
  }

  const purchase = await sdk.purchases.getStatus(walletId, {
    connectionId: config.stripeConnectionId,
    paymentId,
  });

  return {
    status: purchase.status,
    paymentId,
    grantId: purchase.grantId ?? null,
    amount: purchase.amount ?? null,
    reason: purchase.reason ?? null,
  };
}

export async function runMeteredAction(
  userId: string,
  actionId: string,
  credits: number,
  deps?: BillingDeps,
) {
  const { sdk } = resolveDeps(deps);
  const walletId = await ensureWalletForUser(userId, deps);

  try {
    const charge = await sdk.wallets.charge(walletId, {
      amount: credits,
      allowOverdraft: false,
      idempotencyKey: `action:${actionId}`,
      externalRef: actionId,
    });
    return {
      actionId,
      walletId,
      chargeId: charge.chargeId,
      charged: charge.charged,
      available: charge.debit.available,
      debt: charge.debit.debt,
      replayed: charge.replayed,
    };
  } catch (err) {
    if (err instanceof CreditFerryError && err.statusCode === 402) {
      throw new InsufficientCreditsError();
    }
    throw err;
  }
}

export async function refundActionCharge(
  userId: string,
  chargeId: string,
  deps?: BillingDeps,
) {
  const { sdk } = resolveDeps(deps);
  const walletId = await ensureWalletForUser(userId, deps);
  const refund = await sdk.wallets.refundCharge(walletId, chargeId, {
    idempotencyKey: `refund:${chargeId}`,
  });

  return {
    walletId,
    refundId: refund.refundId,
    refunded: refund.refunded,
    available: refund.available,
    replayed: refund.replayed,
  };
}

export function handleCreditFerryWebhook(
  rawBody: Uint8Array | string,
  signatureHeader: string | null | undefined,
  deps?: BillingDeps,
) {
  const { config, sdk, store } = resolveDeps(deps);
  try {
    const event = sdk.webhooks.verify(rawBody, signatureHeader ?? undefined, {
      secret: config.creditferryWebhookSecret,
    });
    const duplicate = store.hasSeenWebhookEvent(event.id);
    store.markWebhookEventSeen(event.id);
    return {
      ok: true as const,
      eventId: event.id,
      type: event.type,
      duplicate,
    };
  } catch (err) {
    if (err instanceof WebhookSignatureError || err instanceof Error) {
      return { ok: false as const, error: err.message };
    }
    throw err;
  }
}
