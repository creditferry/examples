import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";

import { CreditFerry, CreditFerryError, WebhookSignatureError } from "creditferry";
import Stripe from "stripe";

export interface AppConfig {
  creditferryApiKey: string;
  creditferryBaseUrl: string;
  creditferryWebhookSecret: string;
  stripeConnectionId: string;
  stripeSecretKey: string;
  stripeTopupPriceId: string;
  stripeTopupCredits: number;
  appBaseUrl: string;
  port: number;
}

export interface CheckoutSessionResult {
  sessionId: string;
  checkoutUrl: string;
}

export type CreateCheckoutFn = (
  config: AppConfig,
  metadata: Record<string, string>,
  idempotencyKey: string,
) => Promise<CheckoutSessionResult>;

export function loadConfig(): AppConfig {
  return {
    creditferryApiKey: process.env.CREDITFERRY_API_KEY ?? "",
    creditferryBaseUrl: process.env.CREDITFERRY_BASE_URL ?? "https://creditferry.dev",
    creditferryWebhookSecret: process.env.CREDITFERRY_WEBHOOK_SECRET ?? "",
    stripeConnectionId: process.env.STRIPE_CONNECTION_ID ?? "",
    stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
    stripeTopupPriceId: process.env.STRIPE_TOPUP_PRICE_ID ?? "",
    stripeTopupCredits: Number(process.env.STRIPE_TOPUP_CREDITS ?? "100"),
    appBaseUrl: (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, ""),
    port: Number(process.env.PORT ?? "8080"),
  };
}

async function defaultCreateCheckout(
  config: AppConfig,
  metadata: Record<string, string>,
  idempotencyKey: string,
): Promise<CheckoutSessionResult> {
  const stripe = new Stripe(config.stripeSecretKey);
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      line_items: [{ price: config.stripeTopupPriceId, quantity: 1 }],
      metadata,
      success_url: `${config.appBaseUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.appBaseUrl}/billing/cancel`,
    },
    { idempotencyKey },
  );
  return { sessionId: session.id, checkoutUrl: session.url ?? "" };
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createAppServer(options?: {
  config?: AppConfig;
  sdk?: CreditFerry;
  createCheckout?: CreateCheckoutFn;
}): Server {
  const config = options?.config ?? loadConfig();
  const sdk =
    options?.sdk ??
    new CreditFerry({
      apiKey: config.creditferryApiKey,
      baseUrl: config.creditferryBaseUrl,
    });
  const createCheckout = options?.createCheckout ?? defaultCreateCheckout;

  // In production, persist userId -> walletId in your own database.
  const userWallets = new Map<string, string>();
  const seenNotifications = new Set<string>();

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const method = req.method ?? "GET";
      const path = url.pathname;

      // POST /users/:userId/wallet
      const walletMatch = path.match(/^\/users\/([^/]+)\/wallet$/);
      if (method === "POST" && walletMatch) {
        const userId = decodeURIComponent(walletMatch[1]);
        const wallet = await sdk.wallets.create({
          idempotencyKey: `wallet:${userId}`,
          externalRef: userId,
        });
        userWallets.set(userId, wallet.walletId);
        sendJson(res, 200, { userId, walletId: wallet.walletId, replayed: wallet.replayed });
        return;
      }

      // GET /users/:userId/balance
      const balanceMatch = path.match(/^\/users\/([^/]+)\/balance$/);
      if (method === "GET" && balanceMatch) {
        const walletId = userWallets.get(decodeURIComponent(balanceMatch[1]));
        if (!walletId) {
          sendJson(res, 404, { error: "Wallet not created yet." });
          return;
        }
        const balance = await sdk.wallets.getBalance(walletId);
        sendJson(res, 200, balance);
        return;
      }

      // POST /users/:userId/checkout?order_id=...
      const checkoutMatch = path.match(/^\/users\/([^/]+)\/checkout$/);
      if (method === "POST" && checkoutMatch) {
        const userId = decodeURIComponent(checkoutMatch[1]);
        const walletId = userWallets.get(userId);
        if (!walletId) {
          sendJson(res, 404, { error: "Wallet not created yet." });
          return;
        }
        const orderId = url.searchParams.get("order_id") ?? String(Date.now());
        const metadata = sdk.stripe.checkoutMetadata(walletId, {
          amount: config.stripeTopupCredits,
          connectionId: config.stripeConnectionId,
        });
        const checkout = await createCheckout(config, metadata, `checkout:${userId}:${orderId}`);
        sendJson(res, 200, { walletId, credits: config.stripeTopupCredits, ...checkout });
        return;
      }

      // GET /users/:userId/purchases/:paymentId
      const purchaseMatch = path.match(/^\/users\/([^/]+)\/purchases\/([^/]+)$/);
      if (method === "GET" && purchaseMatch) {
        const walletId = userWallets.get(decodeURIComponent(purchaseMatch[1]));
        if (!walletId) {
          sendJson(res, 404, { error: "Wallet not created yet." });
          return;
        }
        const paymentId = decodeURIComponent(purchaseMatch[2]);
        const status = await sdk.purchases.getStatus(walletId, {
          connectionId: config.stripeConnectionId,
          paymentId,
        });
        sendJson(res, 200, status);
        return;
      }

      // POST /users/:userId/jobs/:jobId/run
      const jobMatch = path.match(/^\/users\/([^/]+)\/jobs\/([^/]+)\/run$/);
      if (method === "POST" && jobMatch) {
        const walletId = userWallets.get(decodeURIComponent(jobMatch[1]));
        if (!walletId) {
          sendJson(res, 404, { error: "Wallet not created yet." });
          return;
        }
        const jobId = decodeURIComponent(jobMatch[2]);
        const body = JSON.parse((await readRawBody(req)).toString("utf8")) as { credits: number };
        try {
          const charge = await sdk.wallets.charge(walletId, {
            amount: body.credits,
            allowOverdraft: false,
            idempotencyKey: `job:${jobId}`,
            externalRef: jobId,
          });
          sendJson(res, 200, {
            jobId,
            chargeId: charge.chargeId,
            charged: charge.charged,
            available: charge.debit.available,
            replayed: charge.replayed,
          });
        } catch (err) {
          if (err instanceof CreditFerryError && err.statusCode === 402) {
            sendJson(res, 402, { error: "Insufficient credits. Please top up your wallet." });
            return;
          }
          throw err;
        }
        return;
      }

      // POST /users/:userId/charges/:chargeId/refund
      const refundMatch = path.match(/^\/users\/([^/]+)\/charges\/([^/]+)\/refund$/);
      if (method === "POST" && refundMatch) {
        const walletId = userWallets.get(decodeURIComponent(refundMatch[1]));
        if (!walletId) {
          sendJson(res, 404, { error: "Wallet not created yet." });
          return;
        }
        const chargeId = decodeURIComponent(refundMatch[2]);
        const refund = await sdk.wallets.refundCharge(walletId, chargeId, {
          idempotencyKey: `refund:${chargeId}`,
        });
        sendJson(res, 200, { refundId: refund.refundId, refunded: refund.refunded, available: refund.available });
        return;
      }

      // POST /webhooks/creditferry
      if (method === "POST" && path === "/webhooks/creditferry") {
        const rawBody = await readRawBody(req);
        const signatureHeader = req.headers["creditferry-signature"];
        const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
        try {
          const event = sdk.webhooks.verify(rawBody, signature, {
            secret: config.creditferryWebhookSecret,
          });
          const duplicate = seenNotifications.has(event.id);
          seenNotifications.add(event.id);
          sendJson(res, 200, { received: true, eventId: event.id, type: event.type, duplicate });
        } catch (err) {
          if (err instanceof WebhookSignatureError || err instanceof Error) {
            sendJson(res, 400, { error: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal server error";
      sendJson(res, 500, { error: message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cfg = loadConfig();
  const server = createAppServer({ config: cfg });
  server.listen(cfg.port, () => {
    console.log(`CreditFerry TypeScript example listening on http://localhost:${cfg.port}`);
  });
}
