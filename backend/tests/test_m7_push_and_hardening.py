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
            database_url="postgresql+psycopg://user:pass@host:5432/postgres",
            gcs_bucket_name="waymark-media-prod",
            supabase_url="https://example.supabase.co",
            supabase_service_role_key="service-role-key-placeholder",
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


def test_like_is_idempotent_for_notifications_and_uses_repo_owner() -> None:
    """Covers P0 #1 (trip owner from repo, not store.trips) and P1 #5 (no duplicate like alerts)."""
    client, app = _make_client(auth_rate_limit_requests=20)
    token_a, uid_a = _signup_and_onboard(client, "owner2@example.com", "owner_m7_2")
    token_b, _uid_b = _signup_and_onboard(client, "actor2@example.com", "actor_m7_2")
    client.post(
        "/v1/users/me/push-token",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"expo_push_token": "ExponentPushToken[owner-device-002]", "platform": "android"},
    )
    now = datetime.now(UTC)
    trip = Trip(
        id="trip-m7-repo-001",
        user_id=uid_a,
        title="Repo-Only Trip",
        visibility="public",
        status="published",
        distance_m=1500.0,
        elevation_gain_m=10.0,
        started_at=now,
        ended_at=now,
    )

    class _RepoOnlyStub:
        def __init__(self) -> None:
            self.liked = False

        def get_trip(self, trip_id: str) -> Trip | None:
            return trip if trip_id == trip.id else None

        def set_trip_like(self, *, trip_id: str, user_id: str, liked: bool) -> tuple[int, bool]:
            created = liked and not self.liked
            self.liked = liked
            return (1 if self.liked else 0), created

        def add_trip_comment(
            self,
            *,
            trip_id: str,
            user_id: str,
            author_handle: str | None,
            author_name: str,
            body: str,
            created_at: datetime,
        ) -> Any:
            from app.domain.models import TripCommentRecord

            return TripCommentRecord(
                id="cmt-repo-001",
                trip_id=trip_id,
                user_id=user_id,
                author_handle=author_handle,
                author_name=author_name,
                body=body,
                created_at=created_at,
            )

    app.state.trip_service._repo = _RepoOnlyStub()
    assert trip.id not in app.state.store.trips

    r1 = client.post(f"/v1/trips/{trip.id}/like", headers={"Authorization": f"Bearer {token_b}"})
    r2 = client.post(f"/v1/trips/{trip.id}/like", headers={"Authorization": f"Bearer {token_b}"})
    rc = client.post(
        f"/v1/trips/{trip.id}/comments",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"body": "Nice walk!"},
    )
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert rc.status_code == 200

    notifs = client.get("/v1/notifications", headers={"Authorization": f"Bearer {token_a}"}).json()["data"]
    like_notifs = [n for n in notifs if n["kind"] == "like"]
    comment_notifs = [n for n in notifs if n["kind"] == "comment"]
    assert len(like_notifs) == 1
    assert len(comment_notifs) == 1
    assert len(app.state.push_notifier.sent) == 2


def test_push_token_and_notification_db_failures_propagate() -> None:
    """Covers P0 #3: DB write/delete failures must fail fast instead of returning 200."""
    from app.domain.social_services import SocialService
    from app.infra.store import InMemoryStore

    def _failing_session_factory() -> Any:
        raise RuntimeError("db unavailable")

    svc = SocialService(store := InMemoryStore(), session_factory=_failing_session_factory)
    uid = "11111111-1111-1111-1111-111111111111"

    with pytest.raises(RuntimeError, match="db unavailable"):
        svc.register_push_token(uid, expo_push_token="ExponentPushToken[abc12345]", platform="ios")

    with pytest.raises(RuntimeError, match="db unavailable"):
        svc.delete_push_token(uid, expo_push_token="ExponentPushToken[abc12345]")

    with pytest.raises(RuntimeError, match="db unavailable"):
        svc.notify_badge_earned(user_id=uid, badge_id="b1")

    # P1.3: failed DB write must not leave a ghost notification in memory.
    assert store.notifications_by_user.get(uid, []) == []


def test_notifications_use_session_factory_and_release_store_lock() -> None:
    """Covers P1 #4 (DB-backed list/read-all) and P1 #6 (no DB/push I/O under store.lock)."""
    import uuid
    from types import SimpleNamespace

    from app.domain.social_services import SocialService
    from app.infra.store import InMemoryStore

    store = InMemoryStore()
    uid = str(uuid.uuid4())
    lock_free_during_db = False
    lock_free_during_push = False
    update_executed = False

    class _FakeScalars:
        def __init__(self, rows: list[Any]) -> None:
            self._rows = rows

        def __iter__(self) -> Any:
            return iter(self._rows)

    class _FakeResult:
        def __init__(self, rows: list[Any]) -> None:
            self._rows = rows

        def scalars(self) -> _FakeScalars:
            return _FakeScalars(self._rows)

    db_row = SimpleNamespace(
        id=uuid.uuid4(),
        type="like",
        payload_json={"title": "@other liked your trip", "entity_id": "t1"},
        read_at=None,
        created_at=datetime.now(UTC),
    )

    executed_sql: list[tuple[str, Any]] = []

    class _FakeSession:
        def execute(self, stmt: Any, params: Any = None) -> _FakeResult:
            nonlocal lock_free_during_db, update_executed
            acquired = store.lock.acquire(blocking=False)
            if acquired:
                lock_free_during_db = True
                store.lock.release()
            sql_text = str(stmt).lower()
            executed_sql.append((sql_text, params))
            if sql_text.startswith("update"):
                update_executed = True
                db_row.read_at = datetime.now(UTC)
            return _FakeResult([db_row])

        def add(self, obj: Any) -> None:
            nonlocal lock_free_during_db
            acquired = store.lock.acquire(blocking=False)
            if acquired:
                lock_free_during_db = True
                store.lock.release()

        def commit(self) -> None:
            pass

        def rollback(self) -> None:
            pass

        def close(self) -> None:
            pass

    class _LockCheckingNotifier:
        def send(self, *, tokens: list[str], title: str, body: str, data: dict[str, Any] | None = None) -> None:
            nonlocal lock_free_during_push
            acquired = store.lock.acquire(blocking=False)
            if acquired:
                lock_free_during_push = True
                store.lock.release()

    svc = SocialService(store, push_notifier=_LockCheckingNotifier(), session_factory=_FakeSession)
    store.device_push_tokens_by_user[uid] = {"ExponentPushToken[lock-test]": "ios"}

    svc.notify_badge_earned(user_id=uid, badge_id="bdg-1")
    assert lock_free_during_db is True
    assert lock_free_during_push is True
    assert any("set_config('app.actor_id'" in s and p == {"actor_id": uid} for s, p in executed_sql)
    assert any("app.insert_system_notification" in s for s, _ in executed_sql)

    # Empty in-memory inbox; list_notifications must still return the DB row.
    store.notifications_by_user.clear()
    listed = svc.list_notifications(uid)
    assert len(listed) == 1
    assert listed[0]["kind"] == "like"
    assert listed[0]["read"] is False

    svc.mark_all_notifications_read(uid)
    assert update_executed is True
    assert svc.list_notifications(uid)[0]["read"] is True


def test_post_commit_notification_failure_does_not_500_like_or_comment() -> None:
    """Covers P1.4: like/comment must still return 200 if post-commit notification fails."""
    client, app = _make_client(auth_rate_limit_requests=20)
    _token_a, uid_a = _signup_and_onboard(client, "owner3@example.com", "owner_m7_3")
    token_b, _uid_b = _signup_and_onboard(client, "actor3@example.com", "actor_m7_3")

    now = datetime.now(UTC)
    trip = Trip(
        id="trip-m7-post-commit-001",
        user_id=uid_a,
        title="Post-Commit Trip",
        visibility="public",
        status="published",
        distance_m=1200.0,
        elevation_gain_m=15.0,
        started_at=now,
        ended_at=now,
    )
    app.state.store.trips[trip.id] = trip

    def _boom_like(**kwargs: Any) -> None:
        raise RuntimeError("notification db down")

    def _boom_comment(**kwargs: Any) -> None:
        raise RuntimeError("notification db down")

    app.state.social_service.notify_trip_like = _boom_like
    app.state.social_service.notify_trip_comment = _boom_comment

    r_like = client.post(f"/v1/trips/{trip.id}/like", headers={"Authorization": f"Bearer {token_b}"})
    r_comment = client.post(
        f"/v1/trips/{trip.id}/comments",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"body": "Great trail!"},
    )
    assert r_like.status_code == 200
    assert r_comment.status_code == 200


def test_migration_0006_rls_hardening() -> None:
    """Covers P0 #2 (SECURITY DEFINER token handoff) and P1 #7 (no actor_id IS NULL insert policy)."""
    migration_path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0006_m7_push_notifications.py"
    sql = migration_path.read_text(encoding="utf-8")
    assert "app.upsert_device_push_token" in sql
    assert "SECURITY DEFINER" in sql
    assert "actor_id IS NOT NULL AND actor_id::text = app.current_actor_id()" in sql
    assert "actor_id IS NULL OR" not in sql
