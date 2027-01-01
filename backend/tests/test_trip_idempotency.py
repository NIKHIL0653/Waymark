"""Tests for idempotent trip creation via client_trip_id (M7.5A)."""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.trip_service import InMemoryTripRepository
from app.infra.store import InMemoryStore
from app.main import create_app


def _make_app():
    return create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-waymark-m75a-tests-1234",
            log_hash_secret="test-log-hash-secret-for-waymark-m75a-tests-1234",
        )
    )


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    signup = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "Password123!", "display_name": "Idemp Tester"},
    )
    assert signup.status_code in (200, 201), signup.text
    token = signup.json()["data"]["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_in_memory_repo_client_trip_id_idempotent_per_user() -> None:
    store = InMemoryStore()
    repo = InMemoryTripRepository(store)
    now = datetime.now(UTC)
    user_a = str(uuid.uuid4())
    user_b = str(uuid.uuid4())

    first = repo.create_trip(
        user_id=user_a,
        title="Morning Ridge",
        description=None,
        visibility="private",
        started_at=now,
        client_trip_id="local-trip-001",
    )
    retry = repo.create_trip(
        user_id=user_a,
        title="Morning Ridge Retry",
        description=None,
        visibility="private",
        started_at=now,
        client_trip_id="local-trip-001",
    )
    other_user = repo.create_trip(
        user_id=user_b,
        title="Morning Ridge Other User",
        description=None,
        visibility="private",
        started_at=now,
        client_trip_id="local-trip-001",
    )
    no_key_1 = repo.create_trip(
        user_id=user_a,
        title="Unkeyed 1",
        description=None,
        visibility="private",
        started_at=now,
        client_trip_id=None,
    )
    no_key_2 = repo.create_trip(
        user_id=user_a,
        title="Unkeyed 2",
        description=None,
        visibility="private",
        started_at=now,
        client_trip_id=None,
    )

    assert retry.id == first.id
    assert retry.client_trip_id == "local-trip-001"
    assert other_user.id != first.id
    assert no_key_1.id != no_key_2.id


def test_api_create_trip_idempotent_with_client_trip_id() -> None:
    app = _make_app()
    client = TestClient(app)
    headers = _auth_headers(client, f"idemp-{uuid.uuid4().hex[:8]}@example.com")

    res1 = client.post(
        "/v1/trips",
        headers=headers,
        json={
            "title": "Offline Trail",
            "visibility": "private",
            "client_trip_id": "web-idb-trip-123",
        },
    )
    res2 = client.post(
        "/v1/trips",
        headers=headers,
        json={
            "title": "Offline Trail",
            "visibility": "private",
            "client_trip_id": "web-idb-trip-123",
        },
    )
    assert res1.status_code == 200, res1.text
    assert res2.status_code == 200, res2.text
    trip_id_1 = res1.json()["data"]["id"]
    trip_id_2 = res2.json()["data"]["id"]
    assert trip_id_1 == trip_id_2


def test_api_create_trip_whitespace_client_trip_id_no_500() -> None:
    app = _make_app()
    client = TestClient(app)
    headers = _auth_headers(client, f"idemp-ws-{uuid.uuid4().hex[:8]}@example.com")

    res1 = client.post(
        "/v1/trips",
        headers=headers,
        json={"title": "Blank ID 1", "visibility": "private", "client_trip_id": "   "},
    )
    res2 = client.post(
        "/v1/trips",
        headers=headers,
        json={"title": "Blank ID 2", "visibility": "private", "client_trip_id": "   "},
    )
    assert res1.status_code == 200, res1.text
    assert res2.status_code == 200, res2.text
    trip1_id = res1.json()["data"]["id"]
    trip2_id = res2.json()["data"]["id"]
    assert trip1_id != trip2_id
    assert app.state.store.trips[trip1_id].client_trip_id is None
    assert app.state.store.trips[trip2_id].client_trip_id is None


def test_api_create_trip_rejects_oversized_client_trip_id() -> None:
    app = _make_app()
    client = TestClient(app)
    headers = _auth_headers(client, f"idemp-max-{uuid.uuid4().hex[:8]}@example.com")

    res = client.post(
        "/v1/trips",
        headers=headers,
        json={
            "title": "Too Long ID",
            "visibility": "private",
            "client_trip_id": "x" * 129,
        },
    )
    assert res.status_code == 422, res.text


def test_complete_check_in_accepts_and_clamps_captured_at() -> None:
    app = _make_app()
    client = TestClient(app)
    headers = _auth_headers(client, f"cap-{uuid.uuid4().hex[:8]}@example.com")

    quest_id = next(iter(app.state.store.quests.keys()))
    spot = app.state.store.quests[quest_id].spots[0]
    intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": quest_id, "spot_id": spot.id},
    )
    assert intent.status_code == 200, intent.text
    nonce = intent.json()["data"]["nonce"]

    offline_ts = (datetime.now(UTC) - timedelta(minutes=15)).replace(microsecond=0)
    res = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": quest_id,
            "spot_id": spot.id,
            "lat": spot.lat,
            "lng": spot.lng,
            "accuracy_meters": 5.0,
            "is_mock_location": False,
            "simulate_at_spot": True,
            "caption": "Offline captured",
            "publish_to_pulse": False,
            "captured_at": offline_ts.isoformat(),
        },
    )
    assert res.status_code == 200, res.text
    check_in_id = res.json()["data"]["check_in_id"]
    record = next(c for c in app.state.store.check_ins if c.id == check_in_id)
    assert record.created_at == offline_ts


@pytest.mark.skipif(not os.environ.get("DATABASE_URL", "").strip(), reason="DATABASE_URL not set")
def test_postgres_0008_migration_and_create_trip_client_trip_id() -> None:
    from concurrent.futures import ThreadPoolExecutor

    import psycopg
    from alembic.config import Config

    from alembic import command
    from app.domain.trip_service import PostGISTripRepository
    from app.infra.database import create_db_engine, create_session_factory

    db_url = os.environ["DATABASE_URL"].strip()
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(alembic_cfg, "0008_trip_client_trip_id")
    engine = create_db_engine(db_url)
    user_id = str(uuid.uuid4())
    client_trip_id = f"pg-idemp-{uuid.uuid4().hex[:12]}"
    try:
        repo = PostGISTripRepository(create_session_factory(engine))
        now = datetime.now(UTC)

        def _create() -> str:
            return repo.create_trip(
                user_id=user_id,
                title="Concurrent Trail",
                description=None,
                visibility="private",
                started_at=now,
                client_trip_id=client_trip_id,
            ).id

        with ThreadPoolExecutor(max_workers=2) as pool:
            ids = list(pool.map(lambda _: _create(), range(2)))
        assert ids[0] == ids[1]

        with psycopg.connect(db_url, autocommit=True) as conn, conn.cursor() as cur:
            cur.execute("DELETE FROM app.trips WHERE user_id = %s", (user_id,))
            cur.execute("DELETE FROM app.users_profile WHERE id = %s", (user_id,))

        command.downgrade(alembic_cfg, "0007_streak_default_zero")
        command.upgrade(alembic_cfg, "0008_trip_client_trip_id")
    finally:
        engine.dispose()
