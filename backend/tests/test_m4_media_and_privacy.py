"""M4 tests: Direct presigned media pipeline, async EXIF stripping, WebP variants, and PrivacySanitizer."""

from __future__ import annotations

import asyncio
import io
from typing import Any

from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.domain.media import VARIANT_DIMENSIONS, AsyncMediaProcessor, MediaService
from app.domain.privacy import FORBIDDEN_PUBLIC_KEYS, PrivacySanitizer
from app.main import create_app


class FakeMediaObjectStore:
    """In-memory fake implementing MediaObjectStore for deterministic M4 tests."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.deleted_keys: list[str] = []
        self.uploaded_keys: list[str] = []
        self.fail_next_download: bool = False

    def generate_presigned_put_url(
        self,
        object_key: str,
        content_type: str,
        expires_seconds: int = 300,
    ) -> str:
        return f"https://storage.example.test/upload/{object_key}?ct={content_type}&exp={expires_seconds}"

    def object_exists(self, object_key: str) -> bool:
        return object_key in self.objects

    def download_object(self, object_key: str) -> bytes:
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

    media_svc.initiate_finalize(
        store=app.state.store,
        object_store=fake_store,
        owner_user_id="user_fail_test",
        media_id=media_id,
    )
    asyncio.run(processor.process_media(media_id, request_id="req_fail_1"))

    asset = app.state.store.media_assets[media_id]
    assert asset.status == "failed"
    assert asset.error_code is not None
    assert asset.exif_stripped_at is None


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
