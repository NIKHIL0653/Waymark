"""Unit tests for PostgresStore adapter and /readyz database health reporting."""

from __future__ import annotations

import sys
import types
from datetime import datetime, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.models import AuthAccount, UserProfile
from app.main import create_app


def test_postgres_store_parameterized_queries(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    executed: list[tuple[str, object]] = []
    committed: list[bool] = []
    fetch_queue: list[tuple[object, ...] | None] = [
        (1,),
        ("u-1", "gaurav@example.com", "salt$hash", datetime.now(timezone.utc)),
    ]

    class FakeCursor:
        def __enter__(self) -> "FakeCursor":
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def execute(self, query: str, params: object = None) -> None:
            executed.append((query, params))

        def fetchone(self) -> tuple[object, ...] | None:
            return fetch_queue.pop(0) if fetch_queue else None

    class FakeConn:
        def __enter__(self) -> "FakeConn":
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def cursor(self) -> FakeCursor:
            return FakeCursor()

        def commit(self) -> None:
            committed.append(True)

    class FakePool:
        def __init__(self, conninfo: str, **kwargs: object) -> None:
            self.conninfo = conninfo
            self.kwargs = kwargs
            self.closed = False

        def connection(self) -> FakeConn:
            return FakeConn()

        def close(self) -> None:
            self.closed = True

    fake_mod = types.SimpleNamespace(ConnectionPool=FakePool)
    monkeypatch.setitem(sys.modules, "psycopg_pool", fake_mod)

    from app.infra.postgres import PostgresStore

    store = PostgresStore("postgresql://user:pass@localhost:5432/waymark")
    assert store.ping() is True

    now = datetime.now(timezone.utc)
    account = AuthAccount(user_id="u-1", email="gaurav@example.com", password_hash="salt$hash", created_at=now)
    profile = UserProfile(id="u-1", display_name="Gaurav", created_at=now, updated_at=now)
    store.upsert_account_and_profile(account, profile)
    assert committed == [True]
    assert any("INSERT INTO app.users_profile" in q and p is not None for q, p in executed)
    assert any("INSERT INTO app.auth_accounts" in q and p is not None for q, p in executed)

    row = store.get_account_by_email("  Gaurav@Example.com ")
    assert row is not None
    assert row["user_id"] == "u-1"
    assert row["email"] == "gaurav@example.com"
    assert executed[-1][1] == ("gaurav@example.com",)

    schema_path = Path(__file__).resolve().parents[1] / "migrations" / "001_init_schema.sql"
    store.apply_schema(schema_path)
    assert "CREATE TABLE IF NOT EXISTS app.mystery_state" in executed[-1][0]
    store.close()
    assert store._pool.closed is True  # type: ignore[attr-defined]


def test_readyz_reports_in_memory_without_db_url() -> None:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-readyz-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-readyz-1234",
        database_url="",
    )
    client = TestClient(create_app(settings))
    res = client.get("/readyz")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ready"
    assert body["db_status"] == "in_memory"
    assert res.headers["X-Content-Type-Options"] == "nosniff"
    assert res.headers["X-Frame-Options"] == "DENY"
    assert res.headers["Referrer-Policy"] == "no-referrer"


def test_media_rejects_disallowed_format_and_oversized_base64() -> None:
    import io
    import pytest
    from PIL import Image
    from app.core.errors import MediaValidationError
    from app.domain.media import MediaService

    buf = io.BytesIO()
    Image.new("RGB", (8, 8), color=(0, 128, 0)).save(buf, format="GIF")
    with pytest.raises(MediaValidationError):
        MediaService().strip_exif_to_webp_bytes(buf.getvalue())

    from pydantic import ValidationError
    from app.api.v1.schemas import CompleteCheckInRequest

    with pytest.raises(ValidationError):
        CompleteCheckInRequest(
            nonce="12345678",
            quest_id="q_neighbourhood",
            spot_id="sp_sanjay_kirana",
            snap_base64="A" * 3_000_001,
        )
    with pytest.raises(ValidationError):
        CompleteCheckInRequest(
            nonce="12345678",
            quest_id="q_neighbourhood",
            spot_id="sp_sanjay_kirana",
            snap_base64_list=["A" * 3_000_001],
        )


def test_supabase_jwt_auto_provisions_profile() -> None:
    import jwt

    secret = "supabase-test-jwt-secret-minimum-32-chars!"
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-supabase-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-supabase",
        supabase_url="https://example.supabase.co",
        supabase_jwt_secret=secret,
    )
    app = create_app(settings)
    client = TestClient(app)

    sb_token = jwt.encode(
        {
            "sub": "11111111-2222-3333-4444-555555555555",
            "aud": "authenticated",
            "email": "tester@example.com",
            "user_metadata": {"full_name": "Alex Rivera"},
        },
        secret,
        algorithm="HS256",
    )
    res = client.get("/v1/me/board", headers={"Authorization": f"Bearer {sb_token}"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["data"]["profile"]["display_name"] == "Alex Rivera"
    assert body["data"]["profile"]["id"] == "11111111-2222-3333-4444-555555555555"


def test_auth_signup_and_login_return_refresh_token_and_rate_limit() -> None:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-refresh-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-refresh",
        auth_rate_limit_requests=3,
    )
    client = TestClient(create_app(settings))
    s1 = client.post(
        "/v1/auth/signup",
        json={"email": "rt@example.com", "password": "strongpassword1", "display_name": "RT User"},
    )
    assert s1.status_code == 200
    assert s1.json()["data"]["refresh_token"]

    l1 = client.post("/v1/auth/login", json={"email": "rt@example.com", "password": "strongpassword1"})
    assert l1.status_code == 200
    assert l1.json()["data"]["refresh_token"]

    l2 = client.post("/v1/auth/login", json={"email": "rt@example.com", "password": "strongpassword1"})
    assert l2.status_code == 200

    l3 = client.post("/v1/auth/login", json={"email": "rt@example.com", "password": "strongpassword1"})
    assert l3.status_code == 429
    assert l3.json()["error"]["code"] == "rate_limited"


def test_legacy_pbkdf2_password_hash_still_verifies() -> None:
    import hashlib
    from app.domain.services import _hash_password, _verify_password

    new_hash = _hash_password("secretpass123", "abcdef")
    assert new_hash.startswith("pbkdf2_sha256$600000$")
    assert _verify_password("secretpass123", new_hash) is True
    assert _verify_password("wrong", new_hash) is False

    legacy_dk = hashlib.pbkdf2_hmac("sha256", b"secretpass123", b"legacysalt", 100_000)
    legacy_hash = f"legacysalt${legacy_dk.hex()}"
    assert _verify_password("secretpass123", legacy_hash) is True
    assert _verify_password("wrong", legacy_hash) is False


def test_postgres_kv_snapshot_roundtrip(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    kv_store: dict[str, str] = {}

    class FakeCursor:
        def __init__(self) -> None:
            self._rows: list[tuple[str, str]] = []

        def __enter__(self) -> "FakeCursor":
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def execute(self, query: str, params: object = None) -> None:
            if "SELECT collection, payload FROM app.kv_snapshot" in query:
                self._rows = list(kv_store.items())

        def executemany(self, query: str, seq: list[tuple[str, str]]) -> None:
            for k, v in seq:
                kv_store[k] = v

        def fetchall(self) -> list[tuple[str, str]]:
            return self._rows

    class FakeConn:
        def __enter__(self) -> "FakeConn":
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def cursor(self) -> FakeCursor:
            return FakeCursor()

        def commit(self) -> None:
            return None

    class FakePool:
        def __init__(self, conninfo: str, **kwargs: object) -> None:
            self.conninfo = conninfo

        def connection(self) -> FakeConn:
            return FakeConn()

        def close(self) -> None:
            return None

    monkeypatch.setitem(sys.modules, "psycopg_pool", types.SimpleNamespace(ConnectionPool=FakePool))
    from app.infra.postgres import PostgresStore
    from app.infra.store import InMemoryStore

    pg = PostgresStore("postgresql://user:pass@localhost:5432/waymark")
    s1 = InMemoryStore()
    now = datetime.now(timezone.utc)
    s1.profiles_by_id["u-snap"] = UserProfile(id="u-snap", display_name="Snap User", created_at=now, updated_at=now)
    pg.save_from(s1)

    s2 = InMemoryStore()
    pg.load_into(s2)
    assert "u-snap" in s2.profiles_by_id
    assert s2.profiles_by_id["u-snap"].display_name == "Snap User"
