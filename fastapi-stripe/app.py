from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from os import environ
from typing import Any

from creditferry import CreditFerry, CreditFerryError
from creditferry.webhooks import WebhookSignatureError
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field
from stripe import StripeClient

load_dotenv()


@dataclass(frozen=True)
class Config:
    creditferry_api_key: str
    creditferry_base_url: str
    creditferry_webhook_secret: str
    stripe_connection_id: str
    stripe_secret_key: str
    stripe_topup_price_id: str
    stripe_topup_credits: int
    app_base_url: str


def load_config() -> Config:
    return Config(
        creditferry_api_key=environ.get("CREDITFERRY_API_KEY", ""),
        creditferry_base_url=environ.get("CREDITFERRY_BASE_URL", "https://creditferry.dev"),
        creditferry_webhook_secret=environ.get("CREDITFERRY_WEBHOOK_SECRET", ""),
        stripe_connection_id=environ.get("STRIPE_CONNECTION_ID", ""),
        stripe_secret_key=environ.get("STRIPE_SECRET_KEY", ""),
        stripe_topup_price_id=environ.get("STRIPE_TOPUP_PRICE_ID", ""),
        stripe_topup_credits=int(environ.get("STRIPE_TOPUP_CREDITS", "100")),
        app_base_url=environ.get("APP_BASE_URL", "http://localhost:3000").rstrip("/"),
    )


class RunJobRequest(BaseModel):
    credits: int = Field(gt=0, description="Whole credits to charge for this completed job.")


class CreateCapRequest(BaseModel):
    cap_limit: int = Field(gt=0, description="Maximum credits allowed for this session.")


class SessionTickRequest(BaseModel):
    cap_id: str = Field(min_length=1)
    tick_number: int = Field(ge=1)
    credits: int = Field(gt=0)


def _create_stripe_checkout_url(
    config: Config,
    metadata: dict[str, str],
    idempotency_key: str,
) -> dict[str, str]:
    stripe_client = StripeClient(config.stripe_secret_key)
    session = stripe_client.v1.checkout.sessions.create(
        {
            "mode": "payment",
            "line_items": [{"price": config.stripe_topup_price_id, "quantity": 1}],
            "metadata": metadata,
            "success_url": f"{config.app_base_url}/billing/success?session_id={{CHECKOUT_SESSION_ID}}",
            "cancel_url": f"{config.app_base_url}/billing/cancel",
        },
        options={"idempotency_key": idempotency_key},
    )
    return {"session_id": session.id, "checkout_url": session.url or ""}


def create_app(
    *,
    config: Config | None = None,
    sdk: CreditFerry | None = None,
    create_checkout: Callable[[Config, dict[str, str], str], dict[str, str]] = _create_stripe_checkout_url,
) -> FastAPI:
    cfg = config or load_config()
    owns_sdk = sdk is None
    # In production, persist user_id -> wallet_id in your own database.
    user_wallets: dict[str, str] = {}
    seen_notifications: set[str] = set()

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        client = sdk or CreditFerry(api_key=cfg.creditferry_api_key, base_url=cfg.creditferry_base_url)
        application.state.sdk = client
        try:
            yield
        finally:
            if owns_sdk:
                await client.aclose()
        return

    app = FastAPI(title="CreditFerry + FastAPI + Stripe Example", lifespan=lifespan)

    def _sdk(request: Request) -> CreditFerry:
        return request.app.state.sdk

    def _require_wallet(user_id: str) -> str:
        wallet_id = user_wallets.get(user_id)
        if not wallet_id:
            raise HTTPException(status_code=404, detail="Wallet not created yet. Call POST /users/{user_id}/wallet.")
        return wallet_id

    @app.post("/users/{user_id}/wallet")
    async def ensure_wallet(user_id: str, request: Request) -> dict[str, Any]:
        wallet = await _sdk(request).wallets.create(
            idempotency_key=f"wallet:{user_id}",
            external_ref=user_id,
        )
        user_wallets[user_id] = wallet.wallet_id
        return {
            "user_id": user_id,
            "wallet_id": wallet.wallet_id,
            "replayed": wallet.replayed,
        }

    @app.get("/users/{user_id}/balance")
    async def get_balance(user_id: str, request: Request) -> dict[str, Any]:
        wallet_id = _require_wallet(user_id)
        balance = await _sdk(request).wallets.get_balance(wallet_id)
        return {
            "wallet_id": balance.wallet_id,
            "available": balance.available,
            "debt": balance.debt,
            "net_available": balance.net_available,
            "below_threshold": balance.below_threshold,
        }

    @app.post("/users/{user_id}/checkout")
    async def start_topup_checkout(user_id: str, order_id: str, request: Request) -> dict[str, Any]:
        wallet_id = _require_wallet(user_id)
        metadata = _sdk(request).stripe.checkout_metadata(
            wallet_id,
            amount=cfg.stripe_topup_credits,
            connection_id=cfg.stripe_connection_id,
        )
        checkout = create_checkout(cfg, metadata, f"checkout:{user_id}:{order_id}")
        return {
            "wallet_id": wallet_id,
            "credits": cfg.stripe_topup_credits,
            **checkout,
        }

    @app.get("/users/{user_id}/purchases/{payment_id}")
    async def check_purchase(user_id: str, payment_id: str, request: Request) -> dict[str, Any]:
        wallet_id = _require_wallet(user_id)
        purchase = await _sdk(request).purchases.get_status(
            wallet_id,
            connection_id=cfg.stripe_connection_id,
            payment_id=payment_id,
        )
        return {
            "payment_id": purchase.payment_id,
            "status": purchase.status,
            "reason": purchase.reason,
            "grant_id": purchase.grant_id,
            "amount": purchase.amount,
        }

    @app.post("/users/{user_id}/jobs/{job_id}/run")
    async def run_ai_job(user_id: str, job_id: str, body: RunJobRequest, request: Request) -> dict[str, Any]:
        wallet_id = _require_wallet(user_id)
        try:
            charge = await _sdk(request).wallets.charge(
                wallet_id,
                amount=body.credits,
                allow_overdraft=False,
                idempotency_key=f"job:{job_id}",
                external_ref=job_id,
            )
        except CreditFerryError as exc:
            if exc.status_code == 402:
                raise HTTPException(
                    status_code=402,
                    detail="Insufficient credits. Please top up your wallet.",
                ) from None
            raise HTTPException(status_code=502, detail=f"CreditFerry error ({exc.code}): {exc.message}") from None
        return {
            "job_id": job_id,
            "charge_id": charge.charge_id,
            "charged": charge.charged,
            "available": charge.debit.available,
            "replayed": charge.replayed,
        }

    @app.post("/users/{user_id}/sessions/{session_id}/cap")
    async def create_session_cap(
        user_id: str,
        session_id: str,
        body: CreateCapRequest,
        request: Request,
    ) -> dict[str, Any]:
        wallet_id = _require_wallet(user_id)
        cap = await _sdk(request).caps.create(
            wallet_id,
            cap_limit=body.cap_limit,
            idempotency_key=f"cap:{session_id}",
            external_ref=session_id,
        )
        return {
            "cap_id": cap.cap_id,
            "cap_limit": cap.cap_limit,
            "cap_remaining": cap.cap_remaining,
            "cap_reached": cap.cap_reached,
        }

    @app.post("/users/{user_id}/sessions/{session_id}/tick")
    async def charge_session_tick(
        user_id: str,
        session_id: str,
        body: SessionTickRequest,
        request: Request,
    ) -> dict[str, Any]:
        wallet_id = _require_wallet(user_id)
        charge = await _sdk(request).wallets.charge(
            wallet_id,
            amount=body.credits,
            cap_id=body.cap_id,
            idempotency_key=f"session:{session_id}:tick:{body.tick_number}",
            external_ref=session_id,
        )
        should_stop = charge.below_threshold or (charge.cap is not None and charge.cap.cap_reached)
        return {
            "charge_id": charge.charge_id,
            "available": charge.debit.available,
            "cap_spent": charge.cap.spent if charge.cap else None,
            "should_stop": should_stop,
        }

    @app.post("/users/{user_id}/charges/{charge_id}/refund")
    async def refund_job_charge(user_id: str, charge_id: str, request: Request) -> dict[str, Any]:
        wallet_id = _require_wallet(user_id)
        refund = await _sdk(request).wallets.refund_charge(
            wallet_id,
            charge_id,
            idempotency_key=f"refund:{charge_id}",
        )
        return {
            "refund_id": refund.refund_id,
            "refunded": refund.refunded,
            "available": refund.available,
        }

    @app.post("/webhooks/creditferry")
    async def receive_creditferry_webhook(request: Request) -> dict[str, Any]:
        raw_body = await request.body()
        signature = request.headers.get("CreditFerry-Signature")
        try:
            event = _sdk(request).webhooks.verify(
                raw_body,
                signature,
                secret=cfg.creditferry_webhook_secret,
            )
        except (WebhookSignatureError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from None

        duplicate = event.id in seen_notifications
        seen_notifications.add(event.id)
        return {"received": True, "event_id": event.id, "type": event.type, "duplicate": duplicate}

    return app


app = create_app()
