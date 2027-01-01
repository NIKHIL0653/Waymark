"""M4 tests: Direct presigned media pipeline, async EXIF stripping, WebP variants, and PrivacySanitizer."""

from __future__ import annotations

import asyncio
import io
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.domain.media import (
    MAX_PRESIGNED_BYTES,
    VARIANT_DIMENSIONS,
    AsyncMediaProcessor,
    MediaService,
)
from app.domain.privacy import FORBIDDEN_PUBLIC_KEYS, PrivacySanitizer
from app.infra.persistence import SQLitePersistence, dump_store_snapshot, load_store_snapshot
from app.infra.store import InMemoryStore
from app.main import create_app


class FakeMediaObjectStore:
    """In-memory fake implementing MediaObjectStore for deterministic M4 tests."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.deleted_keys: list[str] = []
        self.uploaded_keys: list[str] = []
        self.download_calls: list[str] = []
        self.last_presign_max_bytes: int | None = None
        self.size_overrides: dict[str, int] = {}
        self.on_object_exists: Any | None = None
        self.fail_next_download: bool = False
        self.fail_next_delete: bool = False

    def generate_presigned_put_url(
        self,
        object_key: str,
        content_type: str,
        expires_seconds: int = 300,
        max_bytes: int | None = None,
    ) -> str:
        self.last_presign_max_bytes = max_bytes
        return f"https://storage.example.test/upload/{object_key}?ct={content_type}&exp={expires_seconds}"

    def object_exists(self, object_key: str) -> bool:
        exists = object_key in self.objects
        if self.on_object_exists is not None:
            callback = self.on_object_exists
            self.on_object_exists = None
            callback()
        return exists

    def get_object_size(self, object_key: str) -> int | None:
        if object_key in self.size_overrides:
            return self.size_overrides[object_key]
        payload = self.objects.get(object_key)
        return len(payload) if payload is not None else None

    def download_object(self, object_key: str) -> bytes:
        self.download_calls.append(object_key)
        if self.fail_next_download:
            self.fail_next_download = False
            raise RuntimeError("simulated_storage_download_error")
        return self.objects[object_key]

    def upload_webp(self, object_key: str, data: bytes) -> str:
        self.objects[object_key] = data
        self.uploaded_keys.append(object_key)
        return object_key

    def get_signed_read_url(self, object_key: str, expires_minutes: int = 15) -> str:
        return f"https://storage.example.test/read/{object_key}?exp={expires_minutes}"

    def delete_object(self, object_key: str) -> None:
        if self.fail_next_delete:
            self.fail_next_delete = False
            raise RuntimeError("simulated_storage_delete_error")
        self.objects.pop(object_key, None)
        self.deleted_keys.append(object_key)


def _build_synthetic_jpeg_with_exif_gps(width: int = 2400, height: int = 1800) -> bytes:
    """Create a real in-memory JPEG containing EXIF Make/Model/DateTime and GPS IFD tags."""
    img = Image.new("RGB", (width, height), color=(64, 128, 192))
    exif = Image.Exif()
    # Standard EXIF tags: Make (271), Model (272), DateTime (306), GPSInfo pointer (34853).
    exif[271] = "WaymarkCam"
    exif[272] = "Model-X"
    exif[306] = "2026:12:29 10:15:00"
    exif_ifd = exif.get_ifd(0x8825)
    exif_ifd[1] = "N"
    exif_ifd[2] = (37.0, 46.0, 30.0)
    exif_ifd[3] = "W"
    exif_ifd[4] = (122.0, 25.0, 10.0)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90, exif=exif.tobytes())
    raw = buf.getvalue()
    # Sanity check: ensure the synthetic input genuinely carries EXIF metadata before processing.
    with Image.open(io.BytesIO(raw)) as check:
        assert len(check.getexif()) > 0
    return raw


def _make_app_with_fake_store() -> tuple[Any, FakeMediaObjectStore]:
    cfg = Settings(env="test", sqlite_path="")
    app = create_app(cfg)
    fake_store = FakeMediaObjectStore()
    app.state.object_store = fake_store
    app.state.media_processor = AsyncMediaProcessor(
        store=app.state.store,
        media_service=app.state.media,
        object_store=fake_store,
    )
    app.state.profile_service._object_store = fake_store
    app.state.check_in_service._object_store = fake_store
    app.state.pulse_service._object_store = fake_store
    return app, fake_store


def _signup(client: TestClient, email: str, display_name: str = "Explorer") -> str:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": display_name},
    )
    assert res.status_code == 200, res.text
    return str(res.json()["data"]["access_token"])


def test_presign_validates_content_type_and_size() -> None:
    app, _ = _make_app_with_fake_store()
    client = TestClient(app)
    token = _signup(client, "presign@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    for ct in ("image/jpeg", "image/png", "image/webp"):
        ok = client.post(
            "/v1/media/presign",
            json={"content_type": ct, "size_bytes": 1024},
            headers=headers,
        )
        assert ok.status_code == 200, ok.text
        data = ok.json()["data"]
        assert data["media_id"]
        assert data["upload_url"].startswith("https://storage.example.test/upload/")
        assert data["object_key"].startswith("raw/")
        assert data["expires_in"] == 300

    bad_type = client.post(
        "/v1/media/presign",
        json={"content_type": "image/gif", "size_bytes": 1024},
        headers=headers,
    )
    assert bad_type.status_code == 422

    too_big = client.post(
        "/v1/media/presign",
        json={"content_type": "image/jpeg", "size_bytes": 15 * 1024 * 1024 + 1},
        headers=headers,
    )
    assert too_big.status_code == 422

    zero_size = client.post(
        "/v1/media/presign",
        json={"content_type": "image/jpeg", "size_bytes": 0},
        headers=headers,
    )
    assert zero_size.status_code == 422


def test_finalize_returns_202_checks_ownership_and_missing_object() -> None:
    app, fake_store = _make_app_with_fake_store()
    client = TestClient(app)
    owner_token = _signup(client, "owner@example.com", "Owner")
    other_token = _signup(client, "other@example.com", "Other")
    owner_headers = {"Authorization": f"Bearer {owner_token}"}
    other_headers = {"Authorization": f"Bearer {other_token}"}

    presign = client.post(
        "/v1/media/presign",
        json={"content_type": "image/jpeg", "size_bytes": 5000},
        headers=owner_headers,
    )
    assert presign.status_code == 200
    media_id = presign.json()["data"]["media_id"]
    object_key = presign.json()["data"]["object_key"]

    # Other user cannot finalize someone else's upload.
    forbidden = client.post(f"/v1/media/{media_id}/finalize", headers=other_headers)
    assert forbidden.status_code == 403

    # Missing raw object in storage fails with 422 media_object_missing.
    missing = client.post(f"/v1/media/{media_id}/finalize", headers=owner_headers)
    assert missing.status_code == 422
    assert missing.json()["error"]["code"] == "media_object_missing"

    # Upload real synthetic JPEG with EXIF GPS directly into fake object storage.
    raw_jpeg = _build_synthetic_jpeg_with_exif_gps()
    fake_store.objects[object_key] = raw_jpeg

    # Finalize returns 202 Accepted and runs BackgroundTasks processor.
    fin = client.post(f"/v1/media/{media_id}/finalize", headers=owner_headers)
    assert fin.status_code == 202, fin.text
    assert fin.json()["data"]["media_id"] == media_id
    assert fin.json()["data"]["status"] in {"processing", "ready"}

    # After TestClient finishes BackgroundTasks, asset must be ready with exif_stripped_at and 3 WebP variants.
    status_res = client.get(f"/v1/media/{media_id}", headers=owner_headers)
    assert status_res.status_code == 200
    status_data = status_res.json()["data"]
    assert status_data["status"] == "ready"
    assert status_data["exif_stripped_at"] is not None
    assert set(status_data["variant_urls"].keys()) == set(VARIANT_DIMENSIONS.keys())

    # Raw unstripped file MUST have been deleted after processing.
    assert object_key not in fake_store.objects
    assert object_key in fake_store.deleted_keys

    # Inspect every generated WebP variant: confirm format, bounds, and ZERO EXIF/GPS metadata.
    asset = app.state.store.media_assets[media_id]
    for variant_name, max_dim in VARIANT_DIMENSIONS.items():
        variant_key = asset.variants[variant_name]
        webp_bytes = fake_store.objects[variant_key]
        with Image.open(io.BytesIO(webp_bytes)) as out_img:
            assert out_img.format == "WEBP"
            assert max(out_img.size) <= max_dim
            assert len(out_img.getexif()) == 0
            assert "exif" not in out_img.info


def test_processor_marks_failed_on_corrupted_image() -> None:
    app, fake_store = _make_app_with_fake_store()
    media_svc: MediaService = app.state.media
    processor: AsyncMediaProcessor = app.state.media_processor

    presign = media_svc.create_presigned_upload(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_fail_test",
        content_type="image/jpeg",
        size_bytes=128,
    )
    media_id = presign["media_id"]
    raw_key = presign["object_key"]
    fake_store.objects[raw_key] = b"not-a-valid-image-payload"

    asset_init, should_process = media_svc.initiate_finalize(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_fail_test",
        media_id=media_id,
    )
    assert should_process is True
    assert asset_init.status == "processing"
    asyncio.run(processor.process_media(media_id, request_id="req_fail_1"))

    asset = app.state.store.media_assets[media_id]
    assert asset.status == "failed"
    assert asset.error_code is not None
    assert asset.exif_stripped_at is None
    # P1 #5: Raw unstripped object must be cleaned up on validation failure.
    assert raw_key not in fake_store.objects
    assert raw_key in fake_store.deleted_keys


def test_media_assets_persisted_in_store_snapshot() -> None:
    app, fake_store = _make_app_with_fake_store()
    media_svc: MediaService = app.state.media
    presign = media_svc.create_presigned_upload(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_snap_1",
        content_type="image/jpeg",
        size_bytes=4096,
    )
    media_id = presign["media_id"]
    assert fake_store.last_presign_max_bytes == MAX_PRESIGNED_BYTES

    snapshot = dump_store_snapshot(app.state.store)
    assert media_id in snapshot["media_assets"]

    restored = InMemoryStore()
    load_store_snapshot(restored, snapshot, reset_missing=True)
    assert media_id in restored.media_assets
    assert restored.media_assets[media_id].owner_user_id == "user_snap_1"
    assert restored.media_assets[media_id].status == "pending_upload"


def test_check_in_rejects_unready_media_id() -> None:
    app, _ = _make_app_with_fake_store()
    client = TestClient(app)
    token = _signup(client, "unready@example.com", "Unready")
    headers = {"Authorization": f"Bearer {token}"}

    presign = client.post(
        "/v1/media/presign",
        json={"content_type": "image/jpeg", "size_bytes": 2048},
        headers=headers,
    )
    assert presign.status_code == 200
    media_id = presign.json()["data"]["media_id"]

    quests = client.get("/v1/quests", headers=headers).json()["data"]
    quest = quests[0]
    spot = quest["spots"][0]

    intent = client.post(
        "/v1/check-ins/intent",
        json={"quest_id": quest["id"], "spot_id": spot["id"]},
        headers=headers,
    )
    assert intent.status_code == 200
    nonce = intent.json()["data"]["nonce"]

    res = client.post(
        "/v1/check-ins/complete",
        json={
            "nonce": nonce,
            "quest_id": quest["id"],
            "spot_id": spot["id"],
            "lat": spot["lat"],
            "lng": spot["lng"],
            "accuracy_meters": 5.0,
            "simulate_at_spot": True,
            "media_ids": [media_id],
        },
        headers=headers,
    )
    assert res.status_code == 409, res.text
    assert res.json()["error"]["code"] == "media_not_ready"
    assert len(app.state.store.gallery_snaps) == 0


def test_processor_rejects_oversized_object_before_download() -> None:
    app, fake_store = _make_app_with_fake_store()
    media_svc: MediaService = app.state.media
    processor: AsyncMediaProcessor = app.state.media_processor

    presign = media_svc.create_presigned_upload(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_big_1",
        content_type="image/jpeg",
        size_bytes=1024,
    )
    media_id = presign["media_id"]
    raw_key = presign["object_key"]
    fake_store.objects[raw_key] = b"tiny-placeholder"
    fake_store.size_overrides[raw_key] = MAX_PRESIGNED_BYTES + 1

    _, should_process = media_svc.initiate_finalize(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_big_1",
        media_id=media_id,
    )
    assert should_process is True
    asyncio.run(processor.process_media(media_id, request_id="req_big_1"))

    asset = app.state.store.media_assets[media_id]
    assert asset.status == "failed"
    assert asset.error_code == "media_too_large"
    assert raw_key not in fake_store.download_calls
    assert raw_key not in fake_store.objects


def test_initiate_finalize_rechecks_status_after_existence_check() -> None:
    app, fake_store = _make_app_with_fake_store()
    media_svc: MediaService = app.state.media

    presign = media_svc.create_presigned_upload(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_race_1",
        content_type="image/jpeg",
        size_bytes=2048,
    )
    media_id = presign["media_id"]
    raw_key = presign["object_key"]
    fake_store.objects[raw_key] = b"placeholder"

    # Simulate another worker marking the asset ready while object_exists() is running.
    def _mark_ready() -> None:
        with app.state.store.lock:
            current = app.state.store.media_assets[media_id]
            app.state.store.media_assets[media_id] = current.model_copy(
                update={"status": "ready", "variants": {"feed": "processed/user_race_1/x/feed.webp"}}
            )

    fake_store.on_object_exists = _mark_ready
    asset, should_process = media_svc.initiate_finalize(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_race_1",
        media_id=media_id,
    )
    assert should_process is False
    assert asset.status == "ready"
    assert app.state.store.media_assets[media_id].status == "ready"


def test_processor_marks_ready_even_if_raw_delete_fails() -> None:
    app, fake_store = _make_app_with_fake_store()
    media_svc: MediaService = app.state.media
    processor: AsyncMediaProcessor = app.state.media_processor

    presign = media_svc.create_presigned_upload(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_del_fail",
        content_type="image/jpeg",
        size_bytes=4096,
    )
    media_id = presign["media_id"]
    raw_key = presign["object_key"]
    fake_store.objects[raw_key] = _build_synthetic_jpeg_with_exif_gps()
    fake_store.fail_next_delete = True

    _, should_process = media_svc.initiate_finalize(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_del_fail",
        media_id=media_id,
    )
    assert should_process is True
    asyncio.run(processor.process_media(media_id, request_id="req_del_fail"))

    asset = app.state.store.media_assets[media_id]
    assert asset.status == "ready"
    assert asset.exif_stripped_at is not None
    assert set(asset.variants.keys()) == set(VARIANT_DIMENSIONS.keys())


def test_processor_persists_ready_status_to_sqlite(tmp_path: Path) -> None:
    db_path = tmp_path / "waymark_m4_ready.db"
    cfg = Settings(env="development", database_url="", sqlite_path=str(db_path))
    app = create_app(cfg)
    fake_store = FakeMediaObjectStore()
    app.state.object_store = fake_store
    app.state.media_processor._object_store = fake_store

    client = TestClient(app)
    token = _signup(client, "persist_ready@example.com", "Persist Ready")
    headers = {"Authorization": f"Bearer {token}"}

    presign = client.post(
        "/v1/media/presign",
        json={"content_type": "image/jpeg", "size_bytes": 4096},
        headers=headers,
    )
    assert presign.status_code == 200
    media_id = presign.json()["data"]["media_id"]
    raw_key = presign.json()["data"]["object_key"]
    fake_store.objects[raw_key] = _build_synthetic_jpeg_with_exif_gps()

    finalize = client.post(f"/v1/media/{media_id}/finalize", headers=headers)
    assert finalize.status_code == 202

    # Simulate server restart / persistence rollback reload into a fresh store.
    reloaded = InMemoryStore()
    SQLitePersistence(db_path).load_into(reloaded)
    assert media_id in reloaded.media_assets
    persisted = reloaded.media_assets[media_id]
    assert persisted.status == "ready"
    assert persisted.exif_stripped_at is not None
    assert set(persisted.variants.keys()) == set(VARIANT_DIMENSIONS.keys())
    assert raw_key not in fake_store.objects


def test_processor_persists_failed_status_to_sqlite(tmp_path: Path) -> None:
    db_path = tmp_path / "waymark_m4_failed.db"
    cfg = Settings(env="development", database_url="", sqlite_path=str(db_path))
    app = create_app(cfg)
    fake_store = FakeMediaObjectStore()
    app.state.object_store = fake_store
    app.state.media_processor._object_store = fake_store

    client = TestClient(app)
    token = _signup(client, "persist_failed@example.com", "Persist Failed")
    headers = {"Authorization": f"Bearer {token}"}

    presign = client.post(
        "/v1/media/presign",
        json={"content_type": "image/jpeg", "size_bytes": 2048},
        headers=headers,
    )
    assert presign.status_code == 200
    media_id = presign.json()["data"]["media_id"]
    raw_key = presign.json()["data"]["object_key"]
    fake_store.objects[raw_key] = b"corrupted-not-an-image"

    finalize = client.post(f"/v1/media/{media_id}/finalize", headers=headers)
    assert finalize.status_code == 202

    # Simulate server restart / persistence rollback reload into a fresh store.
    reloaded = InMemoryStore()
    SQLitePersistence(db_path).load_into(reloaded)
    assert media_id in reloaded.media_assets
    persisted = reloaded.media_assets[media_id]
    assert persisted.status == "failed"
    assert persisted.error_code is not None
    assert persisted.exif_stripped_at is None


def test_processor_reloads_and_keeps_raw_on_persist_failure(tmp_path: Path) -> None:
    db_path = tmp_path / "waymark_m4_persist_fail.db"
    cfg = Settings(env="development", database_url="", sqlite_path=str(db_path))
    app = create_app(cfg)
    fake_store = FakeMediaObjectStore()
    sqlite_store = app.state.sqlite_store
    assert sqlite_store is not None

    logged_events: list[str] = []
    processor: AsyncMediaProcessor = app.state.media_processor
    processor._object_store = fake_store
    app.state.object_store = fake_store

    def _failing_persist() -> None:
        raise RuntimeError("simulated_persist_failure")

    reloaded_calls: list[bool] = []
    original_reload = processor._reload_fn

    def _tracking_reload() -> None:
        reloaded_calls.append(True)
        assert original_reload is not None
        original_reload()

    orig_info = processor._logger.info
    orig_error = processor._logger.error

    def _capturing_info(event: str, **kw: Any) -> Any:
        logged_events.append(event)
        return orig_info(event, **kw)

    def _capturing_error(event: str, **kw: Any) -> Any:
        logged_events.append(event)
        return orig_error(event, **kw)

    processor._logger.info = _capturing_info  # type: ignore[method-assign]
    processor._logger.error = _capturing_error  # type: ignore[method-assign]

    media_svc: MediaService = app.state.media
    presign = media_svc.create_presigned_upload(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_persist_fail",
        content_type="image/jpeg",
        size_bytes=4096,
    )
    media_id = presign["media_id"]
    raw_key = presign["object_key"]
    fake_store.objects[raw_key] = _build_synthetic_jpeg_with_exif_gps()

    # Persist initial processing state to SQLite so reload restores durable truth.
    media_svc.initiate_finalize(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_persist_fail",
        media_id=media_id,
    )
    sqlite_store.save_from(app.state.store)

    processor._persist_fn = _failing_persist
    processor._reload_fn = _tracking_reload
    asyncio.run(processor.process_media(media_id, request_id="req_persist_fail"))

    assert reloaded_calls == [True]
    assert app.state.store.media_assets[media_id].status == "processing"
    assert app.state.store.media_assets[media_id].variants == {}
    assert raw_key in fake_store.objects
    assert raw_key not in fake_store.deleted_keys
    assert "media_persistence_save_failed" in logged_events
    assert "media_processed_ready" not in logged_events


def test_privacy_sanitizer_strips_forbidden_and_media_keys() -> None:
    dirty = {
        "id": "x1",
        "title": "Public item",
        "lat": 37.77,
        "lng": -122.41,
        "created_at": "2026-12-29T00:00:00Z",
        "email": "secret@example.com",
        "password_hash": "hash",
        "raw_object_key": "raw/u1/m1.jpg",
        "upload_url": "https://example.com/signed-put",
    }
    for sanitizer in (
        PrivacySanitizer.sanitize_gallery_snap,
        PrivacySanitizer.sanitize_comment,
        PrivacySanitizer.sanitize_party,
        PrivacySanitizer.sanitize_relic,
    ):
        cleaned = sanitizer(dirty)
        assert cleaned["id"] == "x1"
        assert cleaned["title"] == "Public item"
        for forbidden in FORBIDDEN_PUBLIC_KEYS:
            assert forbidden not in cleaned
