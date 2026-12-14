import hmac
import json
from time import time

import httpx
from creditferry import CreditFerry

from app import Config, create_app


def _make_mock_sdk() -> CreditFerry:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if request.method == "POST" and path == "/v1/wallets":
            return httpx.Response(
                201,
                json={
                    "code": 0,
                    "message": "ok",
                    "data": {"wallet_id": "wal_demo_1", "external_ref": "user_1", "replayed": False},
                },
            )
        if request.method == "GET" and path == "/v1/wallets/wal_demo_1/balance":
            return httpx.Response(
                200,
                json={
                    "code": 0,
                    "message": "ok",
                    "data": {
                        "wallet_id": "wal_demo_1",
                        "available": 100,
                        "debt": 0,
                        "net_available": 100,
                        "below_threshold": False,
                        "as_of": "2026-04-12T10:00:00Z",
                    },
                },
            )
        if request.method == "POST" and path == "/v1/wallets/wal_demo_1/charges":
            payload = json.loads(request.content)
            if payload["amount"] > 100:
                return httpx.Response(
                    402,
                    json={"code": 1102, "message": "Insufficient credits.", "data": None},
                )
            return httpx.Response(
                201,
                json={
                    "code": 0,
                    "message": "ok",
                    "data": {
                        "charge_id": "ch_demo_1",
                        "charged": payload["amount"],
                        "debit": {
                            "available": 100 - payload["amount"],
                            "debt": 0,
                            "net_available": 100 - payload["amount"],
                            "bucket_debits": [],
                            "debt_accrued": 0,
                        },
                        "below_threshold": False,
                        "replayed": False,
                        "cap": None,
                    },
                },
            )
        return httpx.Response(404, json={"code": 1100, "message": "Not found", "data": None})

    transport = httpx.MockTransport(handler)
    return CreditFerry(
        api_key="cf_test_key",
        base_url="https://creditferry.dev",
        transport=transport,
    )


async def test_wallet_checkout_charge_and_webhook() -> None:
    captured_metadata: list[dict[str, str]] = []

    def fake_checkout(cfg: Config, metadata: dict[str, str], idem_key: str) -> dict[str, str]:
        captured_metadata.append(metadata)
        return {"session_id": "cs_test_123", "checkout_url": "https://checkout.stripe.com/pay/cs_test_123"}

    cfg = Config(
        creditferry_api_key="cf_test_key",
        creditferry_base_url="https://creditferry.dev",
        creditferry_webhook_secret="whsec_example_secret",
        stripe_connection_id="conn_stripe_test",
        stripe_secret_key="sk_test_unused",
        stripe_topup_price_id="price_pack_100",
        stripe_topup_credits=100,
        app_base_url="http://localhost:3000",
    )
    sdk = _make_mock_sdk()
    app = create_app(config=cfg, sdk=sdk, create_checkout=fake_checkout)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            w = await client.post("/users/user_1/wallet")
            assert w.status_code == 200
            assert w.json()["wallet_id"] == "wal_demo_1"

            checkout = await client.post("/users/user_1/checkout", params={"order_id": "ord_1"})
            assert checkout.status_code == 200
            assert captured_metadata == [
                {
                    "creditferry_wallet_id": "wal_demo_1",
                    "creditferry_amount": "100",
                    "creditferry_connection_id": "conn_stripe_test",
                }
            ]

            ok_job = await client.post("/users/user_1/jobs/job_1/run", json={"credits": 20})
            assert ok_job.status_code == 200
            assert ok_job.json()["available"] == 80

            low_job = await client.post("/users/user_1/jobs/job_2/run", json={"credits": 500})
            assert low_job.status_code == 402

            # Outbound CreditFerry notification verification
            body = json.dumps(
                {
                    "id": "evt_demo_1",
                    "type": "credits.granted",
                    "workspace_id": "ws_demo",
                    "wallet_id": "wal_demo_1",
                    "grant_id": "gr_demo_1",
                    "amount": 100,
                }
            ).encode("utf-8")
            ts = str(int(time()))
            sig = hmac.digest(
                cfg.creditferry_webhook_secret.encode("utf-8"),
                ts.encode("ascii") + b"." + body,
                "sha256",
            ).hex()
            wh = await client.post(
                "/webhooks/creditferry",
                content=body,
                headers={"CreditFerry-Signature": f"t={ts},v1={sig}"},
            )
            assert wh.status_code == 200
            assert wh.json() == {
                "received": True,
                "event_id": "evt_demo_1",
                "type": "credits.granted",
                "duplicate": False,
            }

            bad_wh = await client.post(
                "/webhooks/creditferry",
                content=body,
                headers={"CreditFerry-Signature": f"t={ts},v1={'0' * 64}"},
            )
            assert bad_wh.status_code == 400
    await sdk.aclose()
    return
