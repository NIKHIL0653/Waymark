"""Layer 4 hotfix tests: permanent Vercel CORS and deferred pre-signup OTP."""

from __future__ import annotations

import hmac
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def _make_app() -> tuple[TestClient, object]:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-layer4-tests-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-layer4-1234",
        cors_origins="https://waymark-app-pi.vercel.app/,https://nikhil0653.github.io,http://localhost:8081",
        database_url="",
    )
    app = create_app(settings)
    return TestClient(app), app


def test_cors_allows_vercel_preflight_and_readyz() -> None:
    client, _ = _make_app()
    origin = "https://waymark-app-pi.vercel.app"

    preflight = client.options(
        "/v1/me/board",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization,Content-Type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == origin

    readyz = client.get("/readyz", headers={"Origin": origin})
    assert readyz.status_code == 200
    assert readyz.headers.get("access-control-allow-origin") == origin


def test_deferred_signup_otp_creates_user_only_after_valid_otp_and_blocks_reuse() -> None:
    client, app = _make_app()
    email = "deferred_user@example.com"
    captured: dict[str, str] = {}

    def _capture_send(to_email: str, code: str, purpose: str, request_id: str) -> None:
        captured["email"] = to_email
        captured["code"] = code

    with patch.object(app.state.auth_service._email_sender, "send_otp", side_effect=_capture_send):  # type: ignore[attr-defined]
        req_res = client.post("/v1/auth/signup/request-otp", json={"email": email})

    assert req_res.status_code == 200
    assert req_res.json()["data"]["sent"] is True
    assert email not in app.state.store.accounts_by_email  # type: ignore[attr-defined]
    assert len(captured["code"]) == 6

    wrong_otp = "000000" if captured["code"] != "000000" else "999999"
    wrong_res = client.post(
        "/v1/auth/signup/verify-otp",
        json={"email": email, "otp": wrong_otp, "password": "StrongPassword1!"},
    )
    assert wrong_res.status_code == 401
    assert email not in app.state.store.accounts_by_email  # type: ignore[attr-defined]

    ok_res = client.post(
        "/v1/auth/signup/verify-otp",
        json={"email": email, "otp": captured["code"], "password": "StrongPassword1!"},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["data"]["verified"] is True
    assert email in app.state.store.accounts_by_email  # type: ignore[attr-defined]
    assert app.state.store.accounts_by_email[email].email_verified is True  # type: ignore[attr-defined]
    assert email not in app.state.store.email_otps  # type: ignore[attr-defined]

    reuse_res = client.post(
        "/v1/auth/signup/verify-otp",
        json={"email": email, "otp": captured["code"], "password": "StrongPassword1!"},
    )
    assert reuse_res.status_code == 401


def test_expired_signup_otp_does_not_create_user() -> None:
    client, app = _make_app()
    email = "expired_otp@example.com"
    captured: dict[str, str] = {}

    def _capture_send(to_email: str, code: str, purpose: str, request_id: str) -> None:
        captured["code"] = code

    with patch.object(app.state.auth_service._email_sender, "send_otp", side_effect=_capture_send):  # type: ignore[attr-defined]
        res = client.post("/v1/auth/signup/request-otp", json={"email": email})
    assert res.status_code == 200

    rec = app.state.store.email_otps[email]  # type: ignore[attr-defined]
    rec.expires_at = datetime.now(UTC) - timedelta(seconds=5)
    assert hmac.compare_digest(
        rec.code_hash,
        app.state.auth_service._hash_otp(email, captured["code"]),  # type: ignore[attr-defined]
    )

    verify_res = client.post(
        "/v1/auth/signup/verify-otp",
        json={"email": email, "otp": captured["code"], "password": "StrongPassword1!"},
    )
    assert verify_res.status_code == 401
    assert email not in app.state.store.accounts_by_email  # type: ignore[attr-defined]
