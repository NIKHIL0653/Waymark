"""M7 tests: push token lifecycle, notification persistence, rate limits, CORS, and seeder idempotency."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.cli.seed_quests import (
    BadgeSeedSpec,
    QuestSeedSpec,
    load_quest_packs,
    upsert_packs_in_memory,
)
from app.core.config import Settings
from app.domain.models import Trip
from app.domain.quest_evaluation import EvaluationResult
from app.main import create_app


def _make_client(**overrides: Any) -> tuple[TestClient, Any]:
    defaults: dict[str, Any] = {
        "env": "test",
        "database_url": "",
        "sqlite_path": "",
        "expo_push_enabled": False,
        "cors_origins": "https://nikhil0653.github.io,http://localhost:8081",
        "rate_limit_requests": 200,
        "auth_rate_limit_requests": 3,
        "presign_rate_limit_requests": 2,
        "comment_rate_limit_requests": 2,
        "report_rate_limit_requests": 2,
    }
    defaults.update(overrides)
    cfg = Settings(**defaults)
    app = create_app(cfg)
    return TestClient(app), app


def _signup_and_onboard(client: TestClient, email: str, handle: str) -> tuple[str, str]:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword!123", "display_name": handle.capitalize()},
    )
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    token: str = data["access_token"]
    user_id: str = data["profile"]["id"]
    onb = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": handle.capitalize(),
            "avatar_preset_id": "pine_compass",
            "macro_region": "Kolkata, IN",
            "terrain_pref": "both",
            "bio": "",
            "pulse_visibility": "public_buffered",
        },
    )
    assert onb.status_code == 200, onb.text
    return token, user_id


def test_push_token_register_and_delete() -> None:
    client, app = _make_client(auth_rate_limit_requests=20)
    token_a, uid_a = _signup_and_onboard(client, "alpha@example.com", "alpha_m7")
    token_b, uid_b = _signup_and_onboard(client, "beta@example.com", "beta_m7")
    push_tok = "ExponentPushToken[test-device-001]"

    reg = client.post(
        "/v1/users/me/push-token",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"expo_push_token": push_tok, "platform": "android"},
    )
    assert reg.status_code == 200, reg.text
    assert reg.json()["data"]["registered"] is True
    assert push_tok in app.state.store.device_push_tokens_by_user[uid_a]

    reg_b = client.post(
        "/v1/users/me/push-token",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"expo_push_token": push_tok, "platform": "ios"},
    )
    assert reg_b.status_code == 200
    assert push_tok not in app.state.store.device_push_tokens_by_user.get(uid_a, {})
    assert push_tok in app.state.store.device_push_tokens_by_user[uid_b]

    deleted = client.request(
        "DELETE",
        "/v1/users/me/push-token",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"expo_push_token": push_tok},
    )
    assert deleted.status_code == 200
    assert deleted.json()["data"]["deleted"] is True
    assert push_tok not in app.state.store.device_push_tokens_by_user.get(uid_b, {})


def test_notifications_persist_and_dispatch_push_for_social_and_badges() -> None:
    client, app = _make_client(auth_rate_limit_requests=20)
    token_a, uid_a = _signup_and_onboard(client, "owner@example.com", "owner_m7")
    token_b, _uid_b = _signup_and_onboard(client, "actor@example.com", "actor_m7")

    push_tok = "ExponentPushToken[owner-device-001]"
    client.post(
        "/v1/users/me/push-token",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"expo_push_token": push_tok, "platform": "android"},
    )

    trip_id = "trip-m7-001"
    now = datetime.now(UTC)
    app.state.store.trips[trip_id] = Trip(
        id=trip_id,
        user_id=uid_a,
        title="Morning Park Loop",
        visibility="public",
        status="published",
        distance_m=3200.0,
        elevation_gain_m=12.0,
        started_at=now,
        ended_at=now,
    )

    assert (
        client.post(
            "/v1/users/owner_m7/follow",
            headers={"Authorization": f"Bearer {token_b}"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/v1/trips/{trip_id}/like",
            headers={"Authorization": f"Bearer {token_b}"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/v1/trips/{trip_id}/comments",
            headers={"Authorization": f"Bearer {token_b}"},
            json={"body": "Great pace!"},
        ).status_code
        == 200
    )
    any_badge_id = next(iter(app.state.store.badges.keys()))
    for hook in app.state.quest_evaluation_service._hooks:
        hook.on_quest_evaluated(
            EvaluationResult(
                user_id=uid_a,
                trip_id=trip_id,
                newly_awarded_badge_ids=[any_badge_id],
            )
        )

    listed = client.get("/v1/notifications", headers={"Authorization": f"Bearer {token_a}"})
    assert listed.status_code == 200
    kinds = {item["kind"] for item in listed.json()["data"]}
    assert {"follow", "like", "comment", "badge_earned"}.issubset(kinds)
    assert len(app.state.push_notifier.sent) >= 4


def test_rate_limits_return_429_on_auth_presign_comment_report() -> None:
    client, _app = _make_client()
    for _ in range(3):
        r = client.post("/v1/auth/login", json={"email": "x@example.com", "password": "badpassword"})
        assert r.status_code != 429
    assert client.post("/v1/auth/login", json={"email": "x@example.com", "password": "badpassword"}).status_code == 429

    for _ in range(2):
        r = client.post("/v1/media/presign", json={"content_type": "image/jpeg", "size_bytes": 100})
        assert r.status_code != 429
    assert client.post("/v1/media/presign", json={"content_type": "image/jpeg", "size_bytes": 100}).status_code == 429

    for _ in range(2):
        r = client.post("/v1/trips/t1/comments", json={"body": "hi"})
        assert r.status_code != 429
    assert client.post("/v1/trips/t1/comments", json={"body": "hi"}).status_code == 429

    for _ in range(2):
        r = client.post("/v1/reports", json={"target_kind": "user", "target_id": "u1", "reason": "spam"})
        assert r.status_code != 429
    assert (
        client.post("/v1/reports", json={"target_kind": "user", "target_id": "u1", "reason": "spam"}).status_code
        == 429
    )


def test_cors_allows_patch_for_allowlisted_origin_and_rejects_evil_origin() -> None:
    client, _app = _make_client()
    ok_preflight = client.options(
        "/v1/trips/trip-1",
        headers={
            "Origin": "https://nikhil0653.github.io",
            "Access-Control-Request-Method": "PATCH",
        },
    )
    assert ok_preflight.status_code == 200
    assert ok_preflight.headers.get("access-control-allow-origin") == "https://nikhil0653.github.io"
    assert "PATCH" in ok_preflight.headers.get("access-control-allow-methods", "")

    evil_preflight = client.options(
        "/v1/trips/trip-1",
        headers={
            "Origin": "https://evil.example.com",
            "Access-Control-Request-Method": "PATCH",
        },
    )
    assert "access-control-allow-origin" not in evil_preflight.headers


def test_production_settings_rejects_wildcard_cors() -> None:
    with pytest.raises(ValidationError, match="wildcard"):
        Settings(
            env="production",
            app_secret_key="prod-secret-key-with-plenty-of-length",
            log_hash_secret="prod-hash-secret-with-plenty-of-length",
            cors_origins="*",
        )


def test_quest_seeder_loads_launch_pack_idempotently() -> None:
    data_dir = Path(__file__).resolve().parents[2] / "data" / "quests"
    packs = load_quest_packs(data_dir)
    assert len(packs) >= 2

    quests: dict[str, QuestSeedSpec] = {}
    badges: dict[str, BadgeSeedSpec] = {}
    upsert_packs_in_memory(packs, quests, badges)
    first_quest_count = len(quests)
    first_badge_count = len(badges)
    assert first_quest_count >= 13

    upsert_packs_in_memory(packs, quests, badges)
    assert len(quests) == first_quest_count
    assert len(badges) == first_badge_count
