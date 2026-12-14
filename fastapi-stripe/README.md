# FastAPI + Stripe Checkout + CreditFerry

Minimal Python 3.12 backend showing how to fund customer wallets through **Stripe Checkout** and meter usage against those wallets using the official [`creditferry`](https://pypi.org/project/creditferry/) Python SDK.

## What this example covers

- `POST /users/{user_id}/wallet` — Create (or idempotently retrieve) a CreditFerry wallet for a user
- `GET /users/{user_id}/balance` — Read live available credits, debt, and net balance
- `POST /users/{user_id}/checkout` — Create a Stripe Checkout Session carrying `sdk.stripe.checkout_metadata(...)`
- `GET /users/{user_id}/purchases/{payment_id}` — Poll Stripe purchase fulfillment status (`pending`, `granted`, `failed`)
- `POST /users/{user_id}/jobs/{job_id}/run` — Charge credits for a completed AI/usage job (`allow_overdraft=False` → HTTP `402` if balance is too low)
- `POST /users/{user_id}/sessions/{session_id}/cap` & `POST /users/{user_id}/sessions/{session_id}/tick` — Enforce a per-session spending cap on streaming/multi-step work
- `POST /users/{user_id}/charges/{charge_id}/refund` — Refund a usage charge
- `POST /webhooks/creditferry` — Verify optional outbound `credits.granted` notifications with `sdk.webhooks.verify(...)`

## Setup

1. Create a workspace and Stripe connection in the [CreditFerry Console](https://creditferry.dev/console).
2. Install dependencies and configure `.env`:

```bash
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
```

3. Fill in `.env` with your CreditFerry API key, Stripe secret key, Stripe Price ID, and CreditFerry Stripe connection ID.
4. Start the server:

```bash
uvicorn app:app --reload --port 8080
```

## Run tests (no live keys required)

```bash
pip install -r requirements-dev.txt
ruff check .
pytest -v
```
