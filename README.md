# CreditFerry Examples

Runnable end-to-end starter apps showing how to integrate [CreditFerry](https://creditferry.dev) with your existing payment checkout and usage metering.

## Examples

| Example | Stack | What it demonstrates |
| --- | --- | --- |
| [`nextjs-stripe/`](./nextjs-stripe) | Next.js 16 (App Router) · TypeScript · `creditferry` · Stripe Checkout | Full-stack credit wallet dashboard, App Router API routes, Stripe Checkout metadata, fulfillment polling, idempotent usage charges (`402` handling), refunds, and raw-body `CreditFerry-Signature` webhook verification. |
| [`fastapi-stripe/`](./fastapi-stripe) | Python 3.12 · FastAPI · `creditferry` (PyPI) · Stripe Checkout | Wallet creation, Stripe Checkout top-up metadata, fulfillment polling, idempotent usage charges (`402` on insufficient credits), session spending caps, charge refunds, and `CreditFerry-Signature` webhook verification. |
| [`node-typescript-stripe/`](./node-typescript-stripe) | Node.js 20+ · TypeScript · `creditferry` · Stripe Checkout | Same end-to-end credit wallet, Stripe Checkout, capped usage metering, refund, and webhook verification flow in zero-framework TypeScript. |

## Links

- **Website & Console:** https://creditferry.dev
- **Next.js 16 + Stripe Prepaid Credits Guide:** https://creditferry.dev/blog/stripe-prepaid-credits-nextjs
- **Integration Docs:** https://creditferry.dev/docs
- **API Reference:** https://creditferry.dev/api
- **Engineering Blog:** https://creditferry.dev/blog
- **AI Agent Skill (`SKILL.md`):** https://creditferry.dev/SKILL.md
- **Official SDKs:** https://github.com/creditferry/sdks

## License

MIT — see [LICENSE](./LICENSE).
