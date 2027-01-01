"""M6 tests: profiles, edit profile, UGC moderation (block/report), and account deletion."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import MagicMock

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.models import Trip
from app.domain.privacy import FORBIDDEN_PUBLIC_KEYS
from app.main import create_app


def _make_client() -> tuple[TestClient, Any]:
    app = create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-m6-profiles-32b",
            log_hash_secret="test-log-hash-secret-for-m6-safety",
        )
    )
    return TestClient(app), app


def _create_user(client: TestClient, email: str, handle: str, name: str) -> tuple[str, str]:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": name},
    )
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    token = str(data["access_token"])
    user_id = str(data["profile"]["id"])
    ob = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": name,
            "avatar_preset_id": "pine_compass",
            "macro_region": "Bengaluru, IN",
            "terrain_pref": "both",
            "bio": f"Bio for {name}",
            "pulse_visibility": "public_buffered",
        },
    )
    assert ob.status_code == 200, ob.text
    return token, user_id


def _seed_published_trip(app: Any, user_id: str, title: str = "Morning Ridge Walk") -> str:
    trip_id = "11111111-1111-4111-8111-111111111111"
    now = datetime.now(UTC)
    app.state.store.trips[trip_id] = Trip(
        id=trip_id,
        user_id=user_id,
        title=title,
        description="Public test trip",
        visibility="public",
        status="published",
        feed_polyline="_p~iF~ps|U_ulLnnqC",
        detail_polyline="_p~iF~ps|U_ulLnnqC",
        distance_m=3200.0,
        elevation_gain_m=120.0,
        started_at=now - timedelta(hours=1),
        ended_at=now,
    )
    return trip_id


def test_profile_detail_and_sanitization() -> None:
    client, _ = _make_client()
    tok_a, uid_a = _create_user(client, "alice@example.com", "alice_m6", "Alice M6")
    tok_b, _ = _create_user(client, "bob@example.com", "bob_m6", "Bob M6")
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    flw = client.post(f"/v1/users/{uid_a}/follow", headers=hb)
    assert flw.status_code == 200

    res = client.get(f"/v1/users/{uid_a}/profile", headers=hb)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["profile"]["handle"] == "alice_m6"
    assert data["followers_count"] == 1
    assert data["following_count"] == 0
    assert data["is_following"] is True
    assert data["is_blocked"] is False
    assert data["is_self"] is False

    leaked = set(data["profile"].keys()) & FORBIDDEN_PUBLIC_KEYS
    assert not leaked, f"Forbidden keys leaked in public profile: {leaked}"

    self_res = client.get(f"/v1/users/{uid_a}/profile", headers=ha)
    assert self_res.status_code == 200
    assert self_res.json()["data"]["is_self"] is True


def test_patch_profile_and_unauthorized_rejected() -> None:
    client, _ = _make_client()
    tok_a, uid_a = _create_user(client, "edit_a@example.com", "edit_alice", "Edit Alice")
    _create_user(client, "edit_b@example.com", "edit_bob", "Edit Bob")
    ha = {"Authorization": f"Bearer {tok_a}"}

    unauth = client.patch("/v1/users/me", json={"display_name": "Hacker"})
    assert unauth.status_code == 401

    bad_handle = client.patch("/v1/users/me", headers=ha, json={"handle": "edit_bob"})
    assert bad_handle.status_code == 409

    ok = client.patch(
        "/v1/users/me",
        headers=ha,
        json={"display_name": "Alice Updated", "bio": "Trail runner", "macro_region": "Coorg, IN"},
    )
    assert ok.status_code == 200, ok.text
    prof = ok.json()["data"]["profile"]
    assert prof["id"] == uid_a
    assert prof["display_name"] == "Alice Updated"
    assert prof["bio"] == "Trail runner"
    assert prof["macro_region"] == "Coorg, IN"


def test_blocked_user_trips_and_comments_hidden() -> None:
    client, app = _make_client()
    tok_a, uid_a = _create_user(client, "blk_a@example.com", "blk_alice", "Block Alice")
    tok_b, uid_b = _create_user(client, "blk_b@example.com", "blk_bob", "Block Bob")
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    trip_id = _seed_published_trip(app, uid_b, title="Bob Secret Trail")
    comment_res = client.post(
        f"/v1/trips/{trip_id}/comments",
        headers=hb,
        json={"body": "Great ridge view!"},
    )
    assert comment_res.status_code == 200, comment_res.text

    # Before block, Alice sees Bob's trip in feed, detail, and comments.
    feed_before = client.get("/v1/trips/feed", params={"scope": "discover"}, headers=ha)
    assert feed_before.status_code == 200
    assert any(t["id"] == trip_id for t in feed_before.json()["data"]["items"])

    detail_before = client.get(f"/v1/trips/{trip_id}", headers=ha)
    assert detail_before.status_code == 200

    # Block by user ID
    blk = client.post(f"/v1/users/{uid_b}/block", headers=ha)
    assert blk.status_code == 200, blk.text
    assert blk.json()["data"]["blocked"] is True

    # After block, Bob's trip and comments are hidden from Alice.
    feed_after = client.get("/v1/trips/feed", params={"scope": "discover"}, headers=ha)
    assert feed_after.status_code == 200
    assert not any(t["id"] == trip_id for t in feed_after.json()["data"]["items"])

    detail_after = client.get(f"/v1/trips/{trip_id}", headers=ha)
    assert detail_after.status_code == 403

    comments_after = client.get(f"/v1/trips/{trip_id}/comments", headers=ha)
    assert comments_after.status_code == 403

    # On Alice's own trip, Bob's comment is hidden via block filter (200 with empty list).
    alice_trip = "22222222-2222-4222-8222-222222222222"
    now = datetime.now(UTC)
    app.state.store.trips[alice_trip] = Trip(
        id=alice_trip,
        user_id=uid_a,
        title="Alice Public Walk",
        description="Test trip",
        visibility="public",
        status="published",
        feed_polyline="_p~iF~ps|U_ulLnnqC",
        detail_polyline="_p~iF~ps|U_ulLnnqC",
        distance_m=1500.0,
        elevation_gain_m=30.0,
        started_at=now - timedelta(hours=1),
        ended_at=now,
    )
    client.delete(f"/v1/users/{uid_b}/block", headers=ha)
    client.post(f"/v1/trips/{alice_trip}/comments", headers=hb, json={"body": "Comment from Bob"})
    client.post(f"/v1/users/{uid_b}/block", headers=ha)
    alice_comments = client.get(f"/v1/trips/{alice_trip}/comments", headers=ha)
    assert alice_comments.status_code == 200
    assert alice_comments.json()["data"]["items"] == []

    # Unblock restores visibility.
    unblk = client.delete(f"/v1/users/{uid_b}/block", headers=ha)
    assert unblk.status_code == 200
    assert unblk.json()["data"]["blocked"] is False

    feed_restored = client.get("/v1/trips/feed", params={"scope": "discover"}, headers=ha)
    assert any(t["id"] == trip_id for t in feed_restored.json()["data"]["items"])


def test_report_creation_for_trip_comment_and_user() -> None:
    client, _ = _make_client()
    tok_a, _ = _create_user(client, "rep_a@example.com", "rep_alice", "Rep Alice")
    ha = {"Authorization": f"Bearer {tok_a}"}

    for kind, target_id in [
        ("trip", "trip-123"),
        ("comment", "comment-456"),
        ("user", "bad_user"),
    ]:
        res = client.post(
            "/v1/reports",
            headers=ha,
            json={
                "target_kind": kind,
                "target_id": target_id,
                "reason": "harassment",
                "details": f"Reported {kind}",
            },
        )
        assert res.status_code == 200, res.text
        data = res.json()["data"]
        assert data["report_id"]
        assert data["status"] == "open"


def test_delete_account_cleans_up_and_calls_mocked_supabase_admin() -> None:
    client, app = _make_client()
    tok_a, uid_a = _create_user(client, "del_a@example.com", "del_alice", "Del Alice")
    tok_b, uid_b = _create_user(client, "del_b@example.com", "del_bob", "Del Bob")
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    trip_a = _seed_published_trip(app, uid_a, title="Alice Deleted Trip")
    client.post(f"/v1/users/{uid_a}/follow", headers=hb)
    client.post(f"/v1/users/{uid_b}/follow", headers=ha)
    client.post(f"/v1/trips/{trip_a}/like", headers=hb)
    client.post(f"/v1/trips/{trip_a}/comments", headers=ha, json={"body": "Bye"})

    mock_admin = MagicMock()
    mock_admin.delete_auth_user.return_value = True
    app.state.profile_service._supabase_admin = mock_admin

    unauth = client.delete("/v1/users/me")
    assert unauth.status_code == 401

    res = client.delete("/v1/users/me", headers=ha)
    assert res.status_code == 200, res.text
    assert res.json()["data"]["deleted"] is True

    mock_admin.delete_auth_user.assert_called_once()
    call_args = mock_admin.delete_auth_user.call_args
    assert call_args.args[0] == uid_a

    # Verify domain cleanup
    assert trip_a not in app.state.store.trips
    assert uid_a not in app.state.store.follows_by_user
    assert uid_a not in app.state.store.follows_by_user.get(uid_b, set())
    assert app.state.store.handle_to_user_id.get("del_alice") is None
    assert "del_a@example.com" not in app.state.store.accounts_by_email
    assert app.state.store.profiles_by_id[uid_a].deleted_at is not None
    assert app.state.store.profiles_by_id[uid_a].display_name == "Deleted Explorer"


def test_profile_detail_and_delete_account_use_trip_repo() -> None:
    client, app = _make_client()
    tok_a, uid_a = _create_user(client, "repo_a@example.com", "repo_alice", "Repo Alice")
    ha = {"Authorization": f"Bearer {tok_a}"}
    now = datetime.now(UTC)

    pg_only_trip = Trip(
        id="33333333-3333-4333-8333-333333333333",
        user_id=uid_a,
        title="PostGIS Only Ridge",
        description="Stored only in trip_repo",
        visibility="public",
        status="published",
        feed_polyline="_p~iF~ps|U_ulLnnqC",
        detail_polyline="_p~iF~ps|U_ulLnnqC",
        distance_m=4200.0,
        elevation_gain_m=150.0,
        started_at=now - timedelta(hours=2),
        ended_at=now,
    )
    mock_repo = MagicMock()
    mock_repo.list_user_trips.return_value = [pg_only_trip]
    mock_repo.get_user_trip_stats.return_value = (1, 4200.0)
    app.state.profile_service._trip_repo = mock_repo

    prof_res = client.get(f"/v1/users/{uid_a}/profile", headers=ha)
    assert prof_res.status_code == 200, prof_res.text
    trips = prof_res.json()["data"]["trips"]
    assert [t["id"] for t in trips] == [pg_only_trip.id]
    mock_repo.list_user_trips.assert_called_once_with(
        owner_id=uid_a,
        include_private=True,
        include_followers=False,
        limit=20,
    )

    del_res = client.delete("/v1/users/me", headers=ha)
    assert del_res.status_code == 200, del_res.text
    mock_repo.delete_user_account_data.assert_called_once()
    assert mock_repo.delete_user_account_data.call_args.kwargs["user_id"] == uid_a


def test_delete_account_validates_local_profile_before_supabase_admin() -> None:
    import pytest

    from app.core.errors import NotFoundError

    client, app = _make_client()
    tok_a, uid_a = _create_user(client, "val_a@example.com", "val_alice", "Val Alice")
    ha = {"Authorization": f"Bearer {tok_a}"}

    mock_admin = MagicMock()
    mock_admin.delete_auth_user.return_value = True
    app.state.profile_service._supabase_admin = mock_admin

    with pytest.raises(NotFoundError):
        app.state.profile_service.delete_account("nonexistent-user-id", request_id="req-missing")
    mock_admin.delete_auth_user.assert_not_called()

    first_del = client.delete("/v1/users/me", headers=ha)
    assert first_del.status_code == 200
    assert mock_admin.delete_auth_user.call_count == 1

    with pytest.raises(NotFoundError):
        app.state.profile_service.delete_account(uid_a, request_id="req-repeat")
    assert mock_admin.delete_auth_user.call_count == 1


def test_alembic_0005_downgrade_handles_trip_reports() -> None:
    from pathlib import Path

    migration_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "0005_m6_profiles_safety.py"
    )
    src = migration_path.read_text(encoding="utf-8")
    downgrade_src = src.split("def downgrade() -> None:", maxsplit=1)[1]
    delete_idx = downgrade_src.find("DELETE FROM app.reports WHERE target_kind = 'trip'")
    constraint_idx = downgrade_src.find("ADD CONSTRAINT reports_target_kind_check")
    assert delete_idx != -1, "downgrade() must remove target_kind='trip' rows before narrowing CHECK"
    assert constraint_idx != -1, "downgrade() must restore reports_target_kind_check"
    assert delete_idx < constraint_idx


def test_delete_user_account_data_uses_set_based_locking_and_distinct() -> None:
    """Verify delete_user_account_data avoids N+1 session.get loops and locks trips deterministically."""
    import uuid
    from datetime import UTC, datetime

    from sqlalchemy.dialects import postgresql

    from app.domain.trip_service import PostGISTripRepository

    user_id = str(uuid.uuid4())
    trip_a = uuid.UUID("11111111-1111-1111-1111-111111111111")
    trip_b = uuid.UUID("22222222-2222-2222-2222-222222222222")
    executed_sql: list[str] = []

    class _FakeResult:
        def __init__(self, rows: list[Any]) -> None:
            self._rows = rows

        def scalars(self) -> Any:
            return self

        def all(self) -> list[Any]:
            return self._rows

    class _FakeSession:
        def execute(self, stmt: Any) -> _FakeResult:
            compiled = str(stmt.compile(dialect=postgresql.dialect()))
            executed_sql.append(compiled)
            if "FROM app.likes" in compiled and compiled.startswith("SELECT"):
                return _FakeResult([trip_b, trip_a, trip_b])
            if "FROM app.trip_comments" in compiled and compiled.startswith("SELECT"):
                return _FakeResult([trip_b])
            return _FakeResult([])

        def get(self, *args: Any, **kwargs: Any) -> None:
            raise AssertionError("delete_user_account_data must not call session.get in an N+1 loop")

        def commit(self) -> None:
            pass

        def rollback(self) -> None:
            pass

        def close(self) -> None:
            pass

    repo = PostGISTripRepository(lambda: _FakeSession())  # type: ignore[arg-type]
    repo.delete_user_account_data(user_id=user_id, deleted_at=datetime.now(UTC))

    # 1) liked_trip_ids must use DISTINCT
    like_selects = [s for s in executed_sql if s.startswith("SELECT") and "FROM app.likes" in s]
    assert len(like_selects) == 1
    assert "DISTINCT" in like_selects[0]

    # 2) Surviving trips must be locked with deterministic ORDER BY ... FOR UPDATE before child deletes
    lock_stmts = [s for s in executed_sql if "FOR UPDATE" in s]
    assert len(lock_stmts) == 1
    assert "ORDER BY app.trips.id ASC" in lock_stmts[0]
    lock_idx = next(i for i, s in enumerate(executed_sql) if "FOR UPDATE" in s)
    first_delete_idx = next(i for i, s in enumerate(executed_sql) if s.startswith("DELETE FROM app."))
    assert lock_idx < first_delete_idx

    # 3) Counts must be recomputed via two single set-based UPDATE statements
    trip_updates = [s for s in executed_sql if s.startswith("UPDATE app.trips")]
    assert len(trip_updates) == 2
    assert any("like_count=" in s for s in trip_updates)
    assert any("comment_count=" in s for s in trip_updates)


def test_delete_trip_enforces_ownership_and_removes_from_feed() -> None:
    client, _ = _make_client()
    tok_a, _ = _create_user(client, "del_a@example.com", "del_alice", "Del Alice")
    tok_b, _ = _create_user(client, "del_b@example.com", "del_bob", "Del Bob")
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}
    now = datetime.now(UTC)

    create_res = client.post(
        "/v1/trips",
        headers=ha,
        json={
            "title": "Evening Walk",
            "visibility": "public",
            "started_at": (now - timedelta(minutes=20)).isoformat(),
        },
    )
    assert create_res.status_code == 200, create_res.text
    trip_id = create_res.json()["data"]["id"]

    batch_res = client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=ha,
        json={
            "client_batch_id": "del-batch-1",
            "points": [
                {
                    "seq": 0,
                    "lat": 22.5275,
                    "lng": 88.3885,
                    "recorded_at": (now - timedelta(minutes=10)).isoformat(),
                    "accuracy_m": 8.0,
                },
                {
                    "seq": 1,
                    "lat": 22.5280,
                    "lng": 88.3890,
                    "recorded_at": (now - timedelta(minutes=9)).isoformat(),
                    "accuracy_m": 8.0,
                },
                {
                    "seq": 2,
                    "lat": 22.5285,
                    "lng": 88.3895,
                    "recorded_at": (now - timedelta(minutes=8)).isoformat(),
                    "accuracy_m": 8.0,
                },
            ],
        },
    )
    assert batch_res.status_code == 200, batch_res.text
    comp_res = client.post(f"/v1/trips/{trip_id}/complete", headers=ha)
    assert comp_res.status_code == 200, comp_res.text

    # Non-owner cannot delete another user's trip
    forbidden_res = client.delete(f"/v1/trips/{trip_id}", headers=hb)
    assert forbidden_res.status_code == 403, forbidden_res.text

    # Unknown trip returns 404
    missing_res = client.delete("/v1/trips/00000000-0000-0000-0000-000000000000", headers=ha)
    assert missing_res.status_code == 404, missing_res.text

    # Owner deletes trip and it disappears from feed and detail
    del_res = client.delete(f"/v1/trips/{trip_id}", headers=ha)
    assert del_res.status_code == 200, del_res.text
    assert del_res.json()["data"]["deleted"] is True

    detail_after = client.get(f"/v1/trips/{trip_id}", headers=ha)
    assert detail_after.status_code == 404

    feed_after = client.get("/v1/trips/feed?scope=discover&limit=20", headers=hb)
    assert feed_after.status_code == 200
    assert all(item["id"] != trip_id for item in feed_after.json()["data"]["items"])
