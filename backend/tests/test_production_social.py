"""Tests for production social graph, comments, search, notifications, safety, and refresh tokens."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def _make_client() -> tuple[TestClient, Any]:
    app = create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-social-prod-32bytes",
            log_hash_secret="test-log-hash-secret-for-social-prod",
            email_otp_resend_cooldown_seconds=1,
        )
    )
    return TestClient(app), app


def _create_user(client: TestClient, email: str, handle: str, name: str) -> str:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": name},
    )
    assert res.status_code == 200, res.text
    token = str(res.json()["data"]["access_token"])
    ob = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": name,
            "avatar_preset_id": "pine_compass",
            "macro_region": "Bengaluru, IN",
            "terrain_pref": "both",
            "bio": "",
            "pulse_visibility": "public_buffered",
        },
    )
    assert ob.status_code == 200, ob.text
    return token


def test_follow_comment_notify_search_block_report_and_join_squad() -> None:
    client, _ = _make_client()
    tok_a = _create_user(client, "a@example.com", "alice_pro", "Alice Pro")
    tok_b = _create_user(client, "b@example.com", "bob_pro", "Bob Pro")
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    found = client.get("/v1/users/search", params={"q": "alice"}, headers=hb)
    assert found.status_code == 200
    assert any(u["handle"] == "alice_pro" for u in found.json()["data"])

    flw = client.post("/v1/users/alice_pro/follow", headers=hb)
    assert flw.status_code == 200
    assert flw.json()["data"]["following"] is True
    assert flw.json()["data"]["follower_count"] == 1

    notifs = client.get("/v1/notifications", headers=ha)
    assert notifs.status_code == 200
    assert len(notifs.json()["data"]) == 1
    assert notifs.json()["data"][0]["kind"] == "follow"

    intent = client.post(
        "/v1/check-ins/intent",
        headers=ha,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    done = client.post(
        "/v1/check-ins/complete",
        headers=ha,
        json={
            "nonce": intent.json()["data"]["nonce"],
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "caption": "Hello social network",
            "publish_to_pulse": True,
        },
    )
    assert done.status_code == 200
    post_id = done.json()["data"]["pulse_post"]["id"]

    cmt = client.post(f"/v1/pulse/{post_id}/comments", headers=hb, json={"body": "Great trail!"})
    assert cmt.status_code == 200
    cmt_id = cmt.json()["data"]["id"]
    comments = client.get(f"/v1/pulse/{post_id}/comments", headers=ha)
    assert len(comments.json()["data"]) == 1

    deny = client.delete(f"/v1/pulse/{post_id}/comments/{cmt_id}", headers=ha)
    assert deny.status_code == 403

    rep = client.post(
        "/v1/reports",
        headers=hb,
        json={"target_kind": "post", "target_id": post_id, "reason": "spam"},
    )
    assert rep.status_code == 200

    blk = client.post("/v1/users/alice_pro/block", headers=hb)
    assert blk.status_code == 200
    assert client.get("/v1/pulse", headers=hb).json()["data"] == []
    assert client.get("/v1/users/search", params={"q": "alice"}, headers=hb).json()["data"] == []

    party = client.post(
        "/v1/parties",
        headers=ha,
        json={"title": "Peak Crew", "quest_id": "lisbon-golden-hour-loop", "mode": "async_relay"},
    )
    code = party.json()["data"]["invite_code"]
    joined = client.post("/v1/parties/join", headers=hb, json={"invite_code": code})
    assert joined.status_code == 200
    assert "bob_pro" in joined.json()["data"]["members"]


def test_refresh_token_rotation_and_password_reset() -> None:
    client, app = _make_client()
    _create_user(client, "sec@example.com", "sec_user", "Sec User")
    profile_id = next(iter(app.state.store.profiles_by_id.keys()))
    refresh = app.state.auth_service.issue_refresh_token(profile_id, "ios")

    rot = client.post("/v1/auth/refresh", json={"refresh_token": refresh})
    assert rot.status_code == 200
    new_refresh = rot.json()["data"]["refresh_token"]
    assert new_refresh != refresh

    assert client.post("/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 401
    assert client.post("/v1/auth/logout", json={"refresh_token": new_refresh}).status_code == 200
    assert client.post("/v1/auth/refresh", json={"refresh_token": new_refresh}).status_code == 401

    otp_res = client.post(
        "/v1/auth/email-otp/send",
        json={"email": "sec@example.com", "purpose": "reset_password"},
    )
    assert otp_res.status_code == 200
    code = otp_res.json()["data"]["dev_code"]
    reset_res = client.post(
        "/v1/auth/password/reset",
        json={"email": "sec@example.com", "code": code, "new_password": "BrandNewPassword99!"},
    )
    assert reset_res.status_code == 200

    login_res = client.post(
        "/v1/auth/login",
        json={"email": "sec@example.com", "password": "BrandNewPassword99!"},
    )
    assert login_res.status_code == 200
