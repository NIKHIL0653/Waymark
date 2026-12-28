"""Tests for Email OTP send, cooldown, wrong-code rejection, and single-use replay."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def _make_client() -> TestClient:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-otp-tests-32bytes",
        log_hash_secret="test-log-hash-secret-for-otp-tests",
        email_otp_resend_cooldown_seconds=60,
        email_otp_max_attempts=3,
    )
    return TestClient(create_app(settings))


def _signup_user(client: TestClient, email: str = "otp@example.com") -> None:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": "OTP Tester"},
    )
    assert res.status_code == 200, res.text


def test_email_otp_happy_path_and_single_use() -> None:
    client = _make_client()
    _signup_user(client)

    send_res = client.post("/v1/auth/email-otp/send", json={"email": "otp@example.com", "purpose": "login"})
    assert send_res.status_code == 200, send_res.text
    dev_code = send_res.json()["data"]["dev_code"]
    assert len(dev_code) == 6 and dev_code.isdigit()

    verify_res = client.post(
        "/v1/auth/email-otp/verify",
        json={"email": "otp@example.com", "code": dev_code, "purpose": "login"},
    )
    assert verify_res.status_code == 200, verify_res.text
    assert verify_res.json()["data"]["access_token"]

    replay_res = client.post(
        "/v1/auth/email-otp/verify",
        json={"email": "otp@example.com", "code": dev_code, "purpose": "login"},
    )
    assert replay_res.status_code == 401


def test_email_otp_wrong_code_and_cooldown() -> None:
    client = _make_client()
    _signup_user(client, "cooldown@example.com")

    send_res = client.post(
        "/v1/auth/email-otp/send",
        json={"email": "cooldown@example.com", "purpose": "verify_email"},
    )
    assert send_res.status_code == 200
    real_code = send_res.json()["data"]["dev_code"]
    wrong_code = "000000" if real_code != "000000" else "999999"

    cooldown_res = client.post(
        "/v1/auth/email-otp/send",
        json={"email": "cooldown@example.com", "purpose": "verify_email"},
    )
    assert cooldown_res.status_code in (400, 422)

    bad_res = client.post(
        "/v1/auth/email-otp/verify",
        json={"email": "cooldown@example.com", "code": wrong_code, "purpose": "verify_email"},
    )
    assert bad_res.status_code == 401


def test_email_otp_unknown_email_returns_404() -> None:
    client = _make_client()
    res = client.post(
        "/v1/auth/email-otp/send",
        json={"email": "nobody@example.com", "purpose": "login"},
    )
    assert res.status_code == 404


def test_duplicate_signup_rejected_and_preserves_password() -> None:
    client = _make_client()
    _signup_user(client, "unique@example.com")

    dup_res = client.post(
        "/v1/auth/signup",
        json={
            "email": "UNIQUE@example.com",
            "password": "DifferentPassword999!",
            "display_name": "Impostor",
        },
    )
    assert dup_res.status_code == 409
    assert dup_res.json()["error"]["code"] == "email_taken"

    # Original password still works; attacker's password is rejected.
    wrong_login = client.post(
        "/v1/auth/login",
        json={"email": "unique@example.com", "password": "DifferentPassword999!"},
    )
    assert wrong_login.status_code == 401

    good_login = client.post(
        "/v1/auth/login",
        json={"email": "unique@example.com", "password": "StrongPassword123!"},
    )
    assert good_login.status_code == 200


def test_verify_email_otp_blocked_once_already_verified() -> None:
    client = _make_client()
    _signup_user(client, "verified@example.com")

    send_res = client.post(
        "/v1/auth/email-otp/send",
        json={"email": "verified@example.com", "purpose": "verify_email"},
    )
    assert send_res.status_code == 200
    code = send_res.json()["data"]["dev_code"]

    verify_res = client.post(
        "/v1/auth/email-otp/verify",
        json={"email": "verified@example.com", "code": code, "purpose": "verify_email"},
    )
    assert verify_res.status_code == 200

    # Wait not needed: already_verified check runs before cooldown.
    resend_res = client.post(
        "/v1/auth/email-otp/send",
        json={"email": "verified@example.com", "purpose": "verify_email"},
    )
    assert resend_res.status_code == 409
    assert resend_res.json()["error"]["code"] == "email_already_verified"


def test_email_otp_disabled_in_staging_with_supabase() -> None:
    settings = Settings(
        env="staging",
        app_secret_key="test-secret-key-for-otp-staging-32bytes",
        log_hash_secret="test-log-hash-secret-for-otp-staging",
        supabase_url="https://example.supabase.co",
        database_url="",
        sqlite_path="",
        gcs_bucket_name="",
    )
    client = TestClient(create_app(settings))
    res = client.post(
        "/v1/auth/email-otp/send",
        json={"email": "anyone@example.com", "purpose": "login"},
    )
    assert res.status_code == 410
    assert res.json()["error"]["code"] == "legacy_otp_disabled"
