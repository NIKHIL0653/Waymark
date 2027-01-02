"""Unit tests for consolidated SQLAlchemy database engine and /readyz health reporting."""

from __future__ import annotations

from typing import Self

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_postgres_engine_pool_and_ping(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    captured: dict[str, object] = {}

    class FakeResult:
        def fetchone(self) -> tuple[int]:
            return (1,)

    class FakeConn:
        def __enter__(self) -> Self:
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def execute(self, stmt: object) -> FakeResult:
            return FakeResult()

    class FakeEngine:
        def connect(self) -> FakeConn:
            return FakeConn()

    def fake_create_engine(url: str, **kwargs: object) -> FakeEngine:
        captured["url"] = url
        captured.update(kwargs)
        return FakeEngine()

    from app.infra import database as db_mod

    monkeypatch.setattr(db_mod, "create_engine", fake_create_engine)
    engine = db_mod.create_db_engine("postgresql://user:pass@localhost:5432/waymark?pgbouncer=true")
    assert db_mod.ping_db(engine) is True
    assert captured["pool_size"] == 5
    assert captured["max_overflow"] == 2
    assert captured["pool_pre_ping"] is True
    connect_args = captured["connect_args"]
    assert isinstance(connect_args, dict)
    assert connect_args["prepare_threshold"] is None
    assert "pgbouncer" not in str(captured["url"])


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
            quest_id="lisbon-golden-hour-loop",
            spot_id="wp-lisbon-roaster",
            snap_base64="A" * 3_000_001,
        )
    with pytest.raises(ValidationError):
        CompleteCheckInRequest(
            nonce="12345678",
            quest_id="lisbon-golden-hour-loop",
            spot_id="wp-lisbon-roaster",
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
        json={"email": "rt@example.com", "password": "StrongPassword1!", "display_name": "RT User"},
    )
    assert s1.status_code == 200
    assert s1.json()["data"]["refresh_token"]

    l1 = client.post("/v1/auth/login", json={"email": "rt@example.com", "password": "StrongPassword1!"})
    assert l1.status_code == 200
    assert l1.json()["data"]["refresh_token"]

    l2 = client.post("/v1/auth/login", json={"email": "rt@example.com", "password": "StrongPassword1!"})
    assert l2.status_code == 200

    l3 = client.post("/v1/auth/login", json={"email": "rt@example.com", "password": "StrongPassword1!"})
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


def test_postgres_kv_snapshot_retired() -> None:
    import app.infra.postgres as pg_mod

    assert not hasattr(pg_mod, "PostgresStore")


def test_m76_0011_rls_and_grants_policy() -> None:
    """P0 #3 / P1 #3: Ensure 0011 enables RLS on user-owned tables, omits auth secrets from app_user grants, and disables RLS in downgrade."""
    from pathlib import Path

    migration_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "0011_m76_relational_unification.py"
    )
    source = migration_path.read_text(encoding="utf-8")
    grant_block = source.split("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE", 1)[1].split(
        "TO app_user;", 1
    )[0]
    assert "app.refresh_tokens" not in grant_block
    assert "app.email_otps" not in grant_block
    assert "ENABLE ROW LEVEL SECURITY" in source
    assert "media_assets_owner_rw" in source
    assert "DROP POLICY IF EXISTS media_assets_owner_rw" in source
    downgrade_block = source.split("def downgrade() -> None:", 1)[1]
    assert "DISABLE ROW LEVEL SECURITY" in downgrade_block
    for tbl in (
        "app.gallery_snaps",
        "app.check_in_nonces",
        "app.check_ins",
        "app.quest_bookmarks",
        "app.activities",
        "app.refresh_tokens",
        "app.email_otps",
    ):
        assert f'"{tbl}"' in downgrade_block


def test_m76_social_follow_checks_db_block_before_mutating_memory(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P0 #2: A reverse block stored only in Postgres must abort follow() before mutating store or notifying."""
    import uuid
    from contextlib import contextmanager
    from datetime import UTC, datetime

    import pytest

    import app.infra.database as db_mod
    from app.core.errors import ForbiddenError
    from app.domain.models import UserProfile
    from app.domain.social_services import SocialService
    from app.infra.store import InMemoryStore

    actor_id = str(uuid.uuid4())
    target_id = str(uuid.uuid4())
    now = datetime.now(UTC)
    store = InMemoryStore()
    store.profiles_by_id[actor_id] = UserProfile(
        id=actor_id, handle="alice", display_name="Alice", created_at=now, updated_at=now
    )
    store.profiles_by_id[target_id] = UserProfile(
        id=target_id, handle="bob", display_name="Bob", created_at=now, updated_at=now
    )

    class _FakeResult:
        def first(self) -> tuple[str]:
            return (target_id,)

    class _FakeSession:
        def execute(self, *_args: object, **_kwargs: object) -> _FakeResult:
            return _FakeResult()

        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def close(self) -> None:
            return None

    @contextmanager
    def _fake_scope(*_args: object, **_kwargs: object):  # type: ignore[no-untyped-def]
        yield _FakeSession()

    social = SocialService(store, session_factory=lambda: _FakeSession())
    monkeypatch.setattr(db_mod, "session_scope", _fake_scope)
    with pytest.raises(ForbiddenError):
        social.follow(actor_id, target_id)
    assert target_id not in store.follows_by_user.get(actor_id, set())
    assert store.notifications_by_user.get(target_id, []) == []


def test_m76_async_media_processor_reads_db_row_when_memory_empty(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P0 #3: AsyncMediaProcessor must load MediaAssetRow from Postgres with actor_id even after restart."""
    import uuid
    from contextlib import contextmanager
    from datetime import UTC, datetime

    import app.infra.database as db_mod
    from app.domain.media import AsyncMediaProcessor, MediaService
    from app.infra.store import InMemoryStore

    owner_id = str(uuid.uuid4())
    trip_id = str(uuid.uuid4())
    now = datetime.now(UTC)
    media_id = "m-restart-1"
    seen_actor_ids: list[str | None] = []

    class _FakeRow:
        def __init__(self) -> None:
            self.id = media_id
            self.owner_user_id = uuid.UUID(owner_id)
            self.raw_object_key = f"raw/{owner_id}/{media_id}.jpg"
            self.trip_id = uuid.UUID(trip_id)
            self.spot_id = "wp-1"
            self.captured_at = now
            self.status = "processing"

    class _FakeSession:
        def get(self, _model: object, key: str) -> _FakeRow | None:
            return _FakeRow() if key == media_id else None

    @contextmanager
    def _fake_scope(*_args: object, actor_id: str | None = None, **_kwargs: object):  # type: ignore[no-untyped-def]
        seen_actor_ids.append(actor_id)
        yield _FakeSession()

    class _FakeObjStore:
        def get_object_size(self, _key: str) -> int:
            return 10

        def download_object(self, _key: str) -> bytes:
            return b"fake"

        def upload_webp(self, _key: str, _data: bytes) -> None:
            return None

        def delete_object(self, _key: str) -> None:
            return None

    class _FakeMedia(MediaService):
        def strip_exif_and_build_variants(self, _raw_bytes: bytes) -> dict[str, bytes]:
            return {"thumb": b"t", "feed": b"f", "full": b"u"}

    empty_store = InMemoryStore()
    processor = AsyncMediaProcessor(
        store=empty_store,
        media_service=_FakeMedia(),
        object_store=_FakeObjStore(),  # type: ignore[arg-type]
        session_factory=lambda: _FakeSession(),
    )
    monkeypatch.setattr(db_mod, "session_scope", _fake_scope)
    res = processor._process_sync(media_id, "req-1", owner_user_id=owner_id)
    assert res is not None
    raw_key, uploaded_keys, got_owner, got_trip, got_spot, _got_cap = res
    assert raw_key == f"raw/{owner_id}/{media_id}.jpg"
    assert got_owner == owner_id
    assert got_trip == trip_id
    assert got_spot == "wp-1"
    assert set(uploaded_keys.keys()) == {"thumb", "feed", "full"}
    assert seen_actor_ids == [owner_id]


def test_m76_migrate_kv_snapshot_covers_check_ins_badges_notifications() -> None:
    """P1 #6: Verify migrate_kv_snapshot handles check_ins, user_badges, and notifications_by_user."""
    from pathlib import Path

    source = (
        Path(__file__).resolve().parents[1] / "app" / "cli" / "migrate_kv_snapshot.py"
    ).read_text(encoding="utf-8")
    for key in ('"check_ins"', '"user_badges"', '"notifications_by_user"'):
        assert key in source
    assert "kv_snapshot_skipped_collections" in source


def test_m76_verify_token_hydrates_profile_from_db(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P0-1: verify_token() must hydrate an active profile from Postgres when absent from InMemoryStore."""
    import uuid
    from contextlib import contextmanager
    from datetime import UTC, datetime

    import app.infra.database as db_mod
    from app.domain.services import AuthService
    from app.infra.store import InMemoryStore

    user_id = str(uuid.uuid4())
    now = datetime.now(UTC)
    cfg = Settings(env="test", app_secret_key="test-secret-key-at-least-32-bytes!!")

    class _FakeProfileRow:
        def __init__(self) -> None:
            self.id = uuid.UUID(user_id)
            self.handle = "dbuser"
            self.display_name = "DB User"
            self.avatar_preset_id = "pine_compass"
            self.avatar_object_key = None
            self.bio = ""
            self.macro_region = "Global / Traveling"
            self.home_lat = None
            self.home_lng = None
            self.terrain_pref = "both"
            self.birth_year = None
            self.activity_interests: list[str] = []
            self.pulse_visibility = "public_buffered"
            self.total_points = 0
            self.explorer_level = 1
            self.xp = 0
            self.level = 1
            self.country_code = None
            self.current_streak_weeks = 0
            self.onboarding_completed_at = None
            self.created_at = now
            self.updated_at = now
            self.deleted_at = None

    class _FakeSession:
        def get(self, _model: object, key: uuid.UUID) -> _FakeProfileRow | None:
            return _FakeProfileRow() if str(key) == user_id else None

    @contextmanager
    def _fake_scope(*_args: object, **_kwargs: object):  # type: ignore[no-untyped-def]
        yield _FakeSession()

    store = InMemoryStore()
    auth = AuthService(store, cfg, session_factory=lambda: _FakeSession())
    token = auth._issue_token(user_id)
    assert user_id not in store.profiles_by_id

    monkeypatch.setattr(db_mod, "session_scope", _fake_scope)
    assert auth.verify_token(token) == user_id
    assert user_id in store.profiles_by_id


def test_m76_signup_integrity_error_raises_conflict_without_mutating_store(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P0-2: Duplicate email IntegrityError in Postgres must raise ConflictError and leave InMemoryStore clean."""
    import pytest
    from sqlalchemy.exc import IntegrityError

    from app.core.errors import ConflictError
    from app.domain.services import AuthService
    from app.infra.store import InMemoryStore

    store = InMemoryStore()
    cfg = Settings(env="test", app_secret_key="test-secret-key-at-least-32-bytes!!")
    auth = AuthService(store, cfg, session_factory=lambda: object())

    def _boom(*_args: object, **_kwargs: object) -> None:
        raise IntegrityError("INSERT", {}, Exception("duplicate key value violates unique constraint"))

    monkeypatch.setattr(auth, "_persist_account_and_profile", _boom)
    with pytest.raises(ConflictError) as exc_info:
        auth.signup("dup@example.com", "StrongPass1!", "Dup User", "req-dup")
    assert exc_info.value.code == "email_taken"
    assert "dup@example.com" not in store.accounts_by_email
    assert store.profiles_by_id == {}
    assert store.audit_logs == []


def test_m76_initiate_finalize_atomic_claim_returns_false_when_already_claimed(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P0-4: Conditional UPDATE returning no row must prevent duplicate processing."""
    import uuid
    from contextlib import contextmanager
    from datetime import UTC, datetime

    import app.infra.database as db_mod
    from app.domain.media import MediaService
    from app.domain.models import MediaAsset
    from app.infra.store import InMemoryStore

    owner_id = str(uuid.uuid4())
    media_id = "m-race-1"
    now = datetime.now(UTC)
    store = InMemoryStore()
    store.media_assets[media_id] = MediaAsset(
        id=media_id,
        owner_user_id=owner_id,
        content_type="image/jpeg",
        size_bytes=128,
        raw_object_key=f"raw/{owner_id}/{media_id}.jpg",
        status="pending_upload",
        created_at=now,
        updated_at=now,
    )

    class _FakeResult:
        def first(self) -> None:
            return None

    class _FakeSession:
        def get(self, _model: object, _key: str) -> None:
            return None

        def execute(self, *_args: object, **_kwargs: object) -> _FakeResult:
            return _FakeResult()

    @contextmanager
    def _fake_scope(*_args: object, **_kwargs: object):  # type: ignore[no-untyped-def]
        yield _FakeSession()

    class _FakeObjStore:
        def object_exists(self, _key: str) -> bool:
            return True

    monkeypatch.setattr(db_mod, "session_scope", _fake_scope)
    media = MediaService(session_factory=lambda: _FakeSession())
    _asset, should_process = media.initiate_finalize(
        store=store,
        object_store=_FakeObjStore(),  # type: ignore[arg-type]
        owner_user_id=owner_id,
        media_id=media_id,
    )
    assert should_process is False


def test_m76_rotate_refresh_token_uses_for_update(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P0-5: rotate_refresh_token() must issue SELECT ... FOR UPDATE on RefreshTokenRow."""
    import uuid
    from contextlib import contextmanager
    from datetime import UTC, datetime, timedelta

    import app.infra.database as db_mod
    from app.domain.services import AuthService
    from app.infra.store import InMemoryStore

    user_id = str(uuid.uuid4())
    now = datetime.now(UTC)
    captured_sql: list[str] = []

    class _FakeTokenRow:
        def __init__(self) -> None:
            self.token_hash = "h"
            self.user_id = uuid.UUID(user_id)
            self.device_label = "app"
            self.expires_at = now + timedelta(days=1)
            self.revoked_at = None
            self.created_at = now

    class _FakeProfileRow:
        def __init__(self) -> None:
            self.id = uuid.UUID(user_id)
            self.handle = "rotuser"
            self.display_name = "Rot User"
            self.avatar_preset_id = "pine_compass"
            self.avatar_object_key = None
            self.bio = ""
            self.macro_region = "Global / Traveling"
            self.home_lat = None
            self.home_lng = None
            self.terrain_pref = "both"
            self.birth_year = None
            self.activity_interests: list[str] = []
            self.pulse_visibility = "public_buffered"
            self.total_points = 0
            self.explorer_level = 1
            self.xp = 0
            self.level = 1
            self.country_code = None
            self.current_streak_weeks = 0
            self.onboarding_completed_at = None
            self.created_at = now
            self.updated_at = now
            self.deleted_at = None

    class _FakeResult:
        def scalar_one_or_none(self) -> _FakeTokenRow:
            return _FakeTokenRow()

    class _FakeSession:
        def execute(self, stmt: object, *_args: object, **_kwargs: object) -> _FakeResult:
            captured_sql.append(str(stmt))
            return _FakeResult()

        def get(self, _model: object, _key: object) -> _FakeProfileRow:
            return _FakeProfileRow()

    @contextmanager
    def _fake_scope(*_args: object, **_kwargs: object):  # type: ignore[no-untyped-def]
        yield _FakeSession()

    store = InMemoryStore()
    cfg = Settings(env="test", app_secret_key="test-secret-key-at-least-32-bytes!!")
    auth = AuthService(store, cfg, session_factory=lambda: _FakeSession())
    monkeypatch.setattr(db_mod, "session_scope", _fake_scope)
    monkeypatch.setattr(auth, "_persist_refresh_token_row", lambda _rec: None)

    _access, _refresh, profile = auth.rotate_refresh_token("raw-token-value")
    assert profile.id == user_id
    assert any("FOR UPDATE" in sql.upper() for sql in captured_sql)


def test_m76_get_media_asset_status_signs_urls_outside_session_scope(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P1-2: External SignBlob URL signing must happen after the DB session closes."""
    import uuid
    from contextlib import contextmanager
    from datetime import UTC, datetime

    import app.infra.database as db_mod
    from app.domain.media import MediaService
    from app.infra.store import InMemoryStore

    owner_id = str(uuid.uuid4())
    media_id = "m-sign-1"
    in_scope = False
    signed_while_open: list[bool] = []

    class _FakeRow:
        def __init__(self) -> None:
            self.id = media_id
            self.owner_user_id = uuid.UUID(owner_id)
            self.status = "ready"
            self.variants_json = {"thumb": "processed/t.webp"}
            self.exif_stripped_at = datetime.now(UTC)
            self.error_code = None

    class _FakeSession:
        def get(self, _model: object, _key: str) -> _FakeRow:
            return _FakeRow()

    @contextmanager
    def _fake_scope(*_args: object, **_kwargs: object):  # type: ignore[no-untyped-def]
        nonlocal in_scope
        in_scope = True
        try:
            yield _FakeSession()
        finally:
            in_scope = False

    class _FakeObjStore:
        def get_signed_read_url(self, key: str) -> str:
            signed_while_open.append(in_scope)
            return f"https://example.invalid/{key}"

    monkeypatch.setattr(db_mod, "session_scope", _fake_scope)
    media = MediaService(session_factory=lambda: _FakeSession())
    res = media.get_media_asset_status(
        store=InMemoryStore(),
        object_store=_FakeObjStore(),  # type: ignore[arg-type]
        owner_user_id=owner_id,
        media_id=media_id,
    )
    assert res["variant_urls"] == {"thumb": "https://example.invalid/processed/t.webp"}
    assert signed_while_open == [False]


def test_m76_social_block_unblock_unfollow_db_first_no_memory_mutation_on_error(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P1-1: DB failure during block/unblock/unfollow must not leave mutated InMemoryStore state."""
    import uuid
    from contextlib import contextmanager
    from datetime import UTC, datetime

    import pytest

    import app.infra.database as db_mod
    from app.domain.models import UserProfile
    from app.domain.social_services import SocialService
    from app.infra.store import InMemoryStore

    actor_id = str(uuid.uuid4())
    target_id = str(uuid.uuid4())
    now = datetime.now(UTC)
    store = InMemoryStore()
    store.profiles_by_id[actor_id] = UserProfile(
        id=actor_id, handle="a1", display_name="A", created_at=now, updated_at=now
    )
    store.profiles_by_id[target_id] = UserProfile(
        id=target_id, handle="b1", display_name="B", created_at=now, updated_at=now
    )
    store.follows_by_user[actor_id] = {target_id}

    @contextmanager
    def _failing_scope(*_args: object, **_kwargs: object):  # type: ignore[no-untyped-def]
        raise RuntimeError("db unavailable")
        yield  # pragma: no cover

    monkeypatch.setattr(db_mod, "session_scope", _failing_scope)
    social = SocialService(store, session_factory=lambda: object())

    with pytest.raises(RuntimeError, match="db unavailable"):
        social.unfollow(actor_id, target_id)
    assert target_id in store.follows_by_user[actor_id]

    with pytest.raises(RuntimeError, match="db unavailable"):
        social.block(actor_id, target_id)
    assert target_id not in store.blocks_by_user.get(actor_id, set())

    store.blocks_by_user[actor_id] = {target_id}
    with pytest.raises(RuntimeError, match="db unavailable"):
        social.unblock(actor_id, target_id)
    assert target_id in store.blocks_by_user[actor_id]


def test_m76_party_create_db_failure_does_not_mutate_store(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """P1-4: DB failure in PartyService.create_party() must not append a phantom party to InMemoryStore."""
    import uuid
    from contextlib import contextmanager

    import pytest

    import app.infra.database as db_mod
    from app.domain.services import PartyService
    from app.infra.store import InMemoryStore

    store = InMemoryStore()
    quest_id = next(iter(store.quests.keys()))
    before_count = len(store.party_quests)

    @contextmanager
    def _failing_scope(*_args: object, **_kwargs: object):  # type: ignore[no-untyped-def]
        raise RuntimeError("fk violation")
        yield  # pragma: no cover

    monkeypatch.setattr(db_mod, "session_scope", _failing_scope)
    party_svc = PartyService(store, session_factory=lambda: object())
    with pytest.raises(RuntimeError, match="fk violation"):
        party_svc.create_party(
            user_id=str(uuid.uuid4()),
            title="Test Party",
            quest_id=quest_id,
            mode="async_relay",
        )
    assert len(store.party_quests) == before_count
