"""Layer 3 auth & onboarding backend contract tests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def _make_client() -> TestClient:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-layer3-tests-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-layer3-1234",
        database_url="",
    )
    return TestClient(create_app(settings))


@pytest.mark.parametrize(
    "weak_password",
    [
        "Short1!",         # < 8 chars
        "alllowercase1!",  # no uppercase
        "NoSymbol1234",    # no symbol
    ],
)
def test_signup_rejects_weak_passwords(weak_password: str) -> None:
    client = _make_client()
    res = client.post(
        "/v1/auth/signup",
        json={"email": "weak@example.com", "password": weak_password, "display_name": "Weak"},
    )
    assert res.status_code == 422


def test_username_availability_case_insensitive_and_duplicate_409() -> None:
    client = _make_client()
    signup1 = client.post(
        "/v1/auth/signup",
        json={"email": "u1@example.com", "password": "StrongPassword1!", "display_name": "User One"},
    )
    assert signup1.status_code == 200
    tok1 = signup1.json()["data"]["access_token"]

    avail = client.get("/v1/users/username-available", params={"username": "  Trail_Runner  "})
    assert avail.status_code == 200
    assert avail.json()["data"] == {"username": "trail_runner", "available": True}

    onboard1 = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {tok1}"},
        json={
            "handle": "Trail_Runner",
            "display_name": "User One",
            "avatar_preset_id": "amber_summit",
            "macro_region": "Himachal Pradesh, IN",
            "terrain_pref": "both",
            "bio": "Loves ridges.",
            "pulse_visibility": "public_buffered",
        },
    )
    assert onboard1.status_code == 200
    assert onboard1.json()["data"]["onboarding_completed"] is True

    taken = client.get("/v1/users/username-available", params={"username": "TRAIL_RUNNER"})
    assert taken.status_code == 200
    assert taken.json()["data"] == {"username": "trail_runner", "available": False}

    signup2 = client.post(
        "/v1/auth/signup",
        json={"email": "u2@example.com", "password": "StrongPassword1!", "display_name": "User Two"},
    )
    assert signup2.status_code == 200
    tok2 = signup2.json()["data"]["access_token"]

    dup = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {tok2}"},
        json={
            "handle": "TRAIL_RUNNER",
            "display_name": "User Two",
            "avatar_preset_id": "amber_summit",
            "macro_region": "Himachal Pradesh, IN",
            "terrain_pref": "both",
            "bio": "Duplicate attempt.",
            "pulse_visibility": "public_buffered",
        },
    )
    assert dup.status_code == 409
