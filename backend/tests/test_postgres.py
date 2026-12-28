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
