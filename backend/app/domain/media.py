"""Media validation, Pillow EXIF/XMP/IPTC stripping, WebP variants, and presigned pipeline."""

from __future__ import annotations

import asyncio
import base64
import io
import uuid
from collections.abc import Callable
from contextlib import AsyncExitStack, nullcontext
from datetime import UTC, datetime
from typing import Any, Protocol

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.errors import (
    DomainError,
    ForbiddenError,
    MediaValidationError,
    NotFoundError,
)
from app.core.logging import get_logger
from app.domain.models import MediaAsset
from app.infra.gcs import MediaObjectStore
from app.infra.store import InMemoryStore

MAX_IMAGE_PIXELS = 4096 * 4096
MAX_PRESIGNED_BYTES = 15 * 1024 * 1024
ALLOWED_IMAGE_FORMATS = frozenset({"JPEG", "PNG", "WEBP"})
ALLOWED_PRESIGN_CONTENT_TYPES: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}
VARIANT_DIMENSIONS: dict[str, int] = {
    "thumb": 320,
    "feed": 1080,
    "full": 2048,
}
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _strip_exif_and_encode_webp(rgb: Image.Image, max_dimension: int) -> bytes:
    """Resize a copy of an RGB image and encode clean metadata-free WebP bytes."""
    resized = rgb.copy()
    resized.thumbnail((max_dimension, max_dimension))
    # Copy raw pixel data into a brand-new Image so zero EXIF/XMP/IPTC/ICC metadata survives.
    clean = Image.new("RGB", resized.size)
    clean.putdata(list(resized.getdata()))
    output = io.BytesIO()
    clean.save(output, format="WEBP", quality=82, method=4)
    return output.getvalue()


class MediaProcessor(Protocol):
    """Queue-agnostic processor interface (BackgroundTasks now; ARQ/Celery later)."""

    async def process_media(self, media_id: str, request_id: str = "") -> None: ...


class MediaService:
    """Handles presigned upload validation, metadata stripping, and WebP variant generation."""

    def __init__(
        self,
        max_bytes: int = 2 * 1024 * 1024,
        max_dimension: int = 1280,
        max_presigned_bytes: int = MAX_PRESIGNED_BYTES,
        presign_ttl_seconds: int = 300,
        raw_prefix: str = "raw/",
        processed_prefix: str = "processed/",
        session_factory: Any | None = None,
    ) -> None:
        self._max_bytes = max_bytes
        self._max_dimension = max_dimension
        self._max_presigned_bytes = max_presigned_bytes
        self._presign_ttl_seconds = presign_ttl_seconds
        self._raw_prefix = raw_prefix.rstrip("/") + "/"
        self._processed_prefix = processed_prefix.rstrip("/") + "/"
        self._session_factory = session_factory

    @property
    def processed_prefix(self) -> str:
        return self._processed_prefix

    @property
    def max_presigned_bytes(self) -> int:
        return self._max_presigned_bytes

    def validate_presign_request(self, content_type: str, size_bytes: int) -> str:
        normalized = content_type.strip().lower()
        ext = ALLOWED_PRESIGN_CONTENT_TYPES.get(normalized)
        if ext is None:
            raise MediaValidationError(
                "Unsupported content_type. Use image/jpeg, image/png, or image/webp."
            )
        if size_bytes <= 0:
            raise MediaValidationError("Uploaded image size must be greater than 0 bytes.")
        if size_bytes > self._max_presigned_bytes:
            raise MediaValidationError(
                f"Image exceeds max allowed size ({self._max_presigned_bytes // (1024 * 1024)} MB)."
            )
        return ext

    def strip_exif_to_webp_bytes(self, raw_bytes: bytes) -> bytes:
        if len(raw_bytes) == 0:
            raise MediaValidationError("Uploaded image is empty.")
        if len(raw_bytes) > self._max_bytes:
            raise MediaValidationError(
                f"Image exceeds max allowed size ({self._max_bytes // 1024} KB)."
            )

        try:
            with Image.open(io.BytesIO(raw_bytes)) as src:
                if src.format not in ALLOWED_IMAGE_FORMATS:
                    raise MediaValidationError("Unsupported image format. Use JPEG, PNG, or WebP.")
                if src.width * src.height > MAX_IMAGE_PIXELS:
                    raise MediaValidationError("Image dimensions exceed maximum allowed pixels.")
                oriented = ImageOps.exif_transpose(src)
                rgb = oriented.convert("RGB")
                return _strip_exif_and_encode_webp(rgb, self._max_dimension)
        except (UnidentifiedImageError, Image.DecompressionBombError) as exc:
            raise MediaValidationError("Unsupported or corrupted image format.") from exc

    def strip_exif_and_build_variants(self, raw_bytes: bytes) -> dict[str, bytes]:
        """Strip all EXIF/XMP/IPTC metadata and generate thumb/feed/full WebP variants."""
        if len(raw_bytes) == 0:
            raise MediaValidationError("Uploaded image is empty.")
        if len(raw_bytes) > self._max_presigned_bytes:
            raise MediaValidationError(
                f"Image exceeds max allowed size ({self._max_presigned_bytes // (1024 * 1024)} MB)."
            )

        try:
            with Image.open(io.BytesIO(raw_bytes)) as src:
                if src.format not in ALLOWED_IMAGE_FORMATS:
                    raise MediaValidationError("Unsupported image format. Use JPEG, PNG, or WebP.")
                if src.width * src.height > MAX_IMAGE_PIXELS:
                    raise MediaValidationError("Image dimensions exceed maximum allowed pixels.")
                oriented = ImageOps.exif_transpose(src)
                rgb = oriented.convert("RGB")
                return {
                    variant: _strip_exif_and_encode_webp(rgb, max_dim)
                    for variant, max_dim in VARIANT_DIMENSIONS.items()
                }
        except (UnidentifiedImageError, Image.DecompressionBombError) as exc:
            raise MediaValidationError("Unsupported or corrupted image format.") from exc

    def finalize_data_url(self, image_base64: str) -> str:
        """Deprecated: accept a base64 payload and return clean WebP data URL."""
        encoded = image_base64.strip()
        if "," in encoded and encoded.startswith("data:"):
            _, encoded = encoded.split(",", 1)

        try:
            raw_bytes = base64.b64decode(encoded, validate=True)
        except Exception as exc:
            raise MediaValidationError("Invalid base64 image payload.") from exc

        cleaned = self.strip_exif_to_webp_bytes(raw_bytes)
        b64_clean = base64.b64encode(cleaned).decode("ascii")
        return f"data:image/webp;base64,{b64_clean}"

    async def finalize(self, image_base64: str) -> str:
        """Async wrapper offloading CPU-bound Pillow EXIF stripping to a worker thread."""
        return await asyncio.to_thread(self.finalize_data_url, image_base64)

    def create_presigned_upload(
        self,
        *,
        store: InMemoryStore,
        object_store: MediaObjectStore | None,
        owner_user_id: str,
        content_type: str,
        size_bytes: int,
        trip_id: str | None = None,
        spot_id: str | None = None,
        captured_at: datetime | None = None,
    ) -> dict[str, Any]:
        if object_store is None:
            raise DomainError(
                "Direct presigned media storage is not configured.",
                code="media_storage_unconfigured",
                status_code=503,
            )
        ext = self.validate_presign_request(content_type, size_bytes)
        normalized_ct = content_type.strip().lower()
        media_id = str(uuid.uuid4())
        object_key = f"{self._raw_prefix}{owner_user_id}/{media_id}.{ext}"
        upload_url = object_store.generate_presigned_put_url(
            object_key=object_key,
            content_type=normalized_ct,
            expires_seconds=self._presign_ttl_seconds,
            max_bytes=self._max_presigned_bytes,
        )
        now = _utcnow()
        asset = MediaAsset(
            id=media_id,
            owner_user_id=owner_user_id,
            content_type=normalized_ct,
            size_bytes=size_bytes,
            raw_object_key=object_key,
            trip_id=(trip_id.strip() if trip_id else None) or None,
            spot_id=(spot_id.strip() if spot_id else None) or None,
            captured_at=captured_at,
            status="pending_upload",
            created_at=now,
            updated_at=now,
        )
        with store.lock:
            store.media_assets[media_id] = asset
        if self._session_factory is not None:
            from app.infra.database import ensure_users_profile_row, session_scope
            from app.infra.db_models import MediaAssetRow

            with session_scope(self._session_factory, actor_id=owner_user_id) as session:
                ensure_users_profile_row(session, owner_user_id)
                session.add(
                    MediaAssetRow(
                        id=asset.id,
                        owner_user_id=uuid.UUID(owner_user_id),
                        content_type=asset.content_type,
                        size_bytes=asset.size_bytes,
                        raw_object_key=asset.raw_object_key,
                        trip_id=uuid.UUID(asset.trip_id) if asset.trip_id else None,
                        spot_id=asset.spot_id,
                        captured_at=asset.captured_at,
                        status=asset.status,
                        variants_json=dict(asset.variants),
                        exif_stripped_at=asset.exif_stripped_at,
                        error_code=asset.error_code,
                        created_at=now,
                        updated_at=now,
                    )
                )
        return {
            "media_id": media_id,
            "upload_url": upload_url,
            "object_key": object_key,
            "expires_in": self._presign_ttl_seconds,
            "required_headers": {
                "Content-Type": normalized_ct,
                "x-goog-content-length-range": f"1,{self._max_presigned_bytes}",
            },
        }

    def initiate_finalize(
        self,
        *,
        store: InMemoryStore,
        object_store: MediaObjectStore | None,
        owner_user_id: str,
        media_id: str,
    ) -> tuple[MediaAsset, bool]:
        if object_store is None:
            raise DomainError(
                "Direct presigned media storage is not configured.",
                code="media_storage_unconfigured",
                status_code=503,
            )
        if self._session_factory is not None:
            from app.infra.database import session_scope
            from app.infra.db_models import MediaAssetRow

            with session_scope(self._session_factory, actor_id=owner_user_id) as session:
                row = session.get(MediaAssetRow, media_id)
                if row is not None:
                    loaded_asset = MediaAsset(
                        id=row.id,
                        owner_user_id=str(row.owner_user_id),
                        content_type=row.content_type,
                        size_bytes=row.size_bytes,
                        raw_object_key=row.raw_object_key,
                        trip_id=str(row.trip_id) if row.trip_id else None,
                        spot_id=row.spot_id,
                        captured_at=row.captured_at,
                        status=row.status,  # type: ignore[arg-type]
                        variants=dict(row.variants_json or {}),
                        exif_stripped_at=row.exif_stripped_at,
                        error_code=row.error_code,
                        created_at=row.created_at,
                        updated_at=row.updated_at,
                    )
                    with store.lock:
                        store.media_assets[media_id] = loaded_asset
        with store.lock:
            asset = store.media_assets.get(media_id)
            if asset is None:
                raise NotFoundError("Media upload not found.")
            if asset.owner_user_id != owner_user_id:
                raise ForbiddenError("You do not have permission to finalize this media upload.")
            if asset.status in {"processing", "ready"}:
                return asset, False
            raw_key = asset.raw_object_key

        if not object_store.object_exists(raw_key):
            raise MediaValidationError(
                "Uploaded object not found in storage. Upload directly to upload_url first.",
                code="media_object_missing",
            )

        now = _utcnow()
        with store.lock:
            current = store.media_assets.get(media_id)
            if current is None:
                raise NotFoundError("Media upload not found.")
            if current.status in {"processing", "ready"}:
                return current, False
            updated = current.model_copy(
                update={"status": "processing", "error_code": None, "updated_at": now}
            )
            store.media_assets[media_id] = updated
        if self._session_factory is not None:
            from sqlalchemy import update

            from app.infra.database import session_scope
            from app.infra.db_models import MediaAssetRow

            with session_scope(self._session_factory, actor_id=owner_user_id) as session:
                res = session.execute(
                    update(MediaAssetRow)
                    .where(
                        MediaAssetRow.id == media_id,
                        MediaAssetRow.owner_user_id == uuid.UUID(owner_user_id),
                        MediaAssetRow.status.not_in({"processing", "ready"}),
                    )
                    .values(status="processing", error_code=None, updated_at=now)
                    .returning(MediaAssetRow.id)
                )
                claimed = res.first() is not None
            if not claimed:
                return updated, False
        return updated, True

    def get_media_asset_status(
        self,
        *,
        store: InMemoryStore,
        object_store: MediaObjectStore | None,
        owner_user_id: str,
        media_id: str,
    ) -> dict[str, Any]:
        if self._session_factory is not None:
            from app.infra.database import session_scope
            from app.infra.db_models import MediaAssetRow

            db_payload: dict[str, Any] | None = None
            variants: dict[str, str] = {}
            db_status: str = ""
            with session_scope(self._session_factory, actor_id=owner_user_id) as session:
                row = session.get(MediaAssetRow, media_id)
                if row is not None:
                    if str(row.owner_user_id) != owner_user_id:
                        raise ForbiddenError("You do not have permission to view this media asset.")
                    db_status = row.status
                    variants = dict(row.variants_json or {})
                    db_payload = {
                        "media_id": row.id,
                        "status": row.status,
                        "variant_urls": {},
                        "exif_stripped_at": (
                            row.exif_stripped_at.isoformat() if row.exif_stripped_at else None
                        ),
                        "error_code": row.error_code,
                    }
            if db_payload is not None:
                if db_status == "ready" and object_store is not None:
                    db_payload["variant_urls"] = {
                        name: object_store.get_signed_read_url(key)
                        for name, key in variants.items()
                    }
                return db_payload
        with store.lock:
            asset = store.media_assets.get(media_id)
            if asset is None:
                raise NotFoundError("Media asset not found.")
            if asset.owner_user_id != owner_user_id:
                raise ForbiddenError("You do not have permission to view this media asset.")
            urls: dict[str, str] = {}
            if asset.status == "ready" and object_store is not None:
                urls = {
                    name: object_store.get_signed_read_url(key)
                    for name, key in asset.variants.items()
                }
            return {
                "media_id": asset.id,
                "status": asset.status,
                "variant_urls": urls,
                "exif_stripped_at": (
                    asset.exif_stripped_at.isoformat() if asset.exif_stripped_at else None
                ),
                "error_code": asset.error_code,
            }


class AsyncMediaProcessor:
    """BackgroundTasks + asyncio.to_thread implementation of MediaProcessor."""

    def __init__(
        self,
        *,
        store: InMemoryStore,
        media_service: MediaService,
        object_store: MediaObjectStore | None,
        persist_lock: asyncio.Lock | None = None,
        persist_fn: Callable[[], None] | None = None,
        reload_fn: Callable[[], None] | None = None,
        trip_repo: Any | None = None,
        session_factory: Any | None = None,
    ) -> None:
        self._store = store
        self._media = media_service
        self._object_store = object_store
        self._persist_lock = persist_lock
        self._persist_fn = persist_fn
        self._reload_fn = reload_fn
        self._trip_repo = trip_repo
        self._session_factory = session_factory
        self._logger = get_logger("media_processor")

    async def _commit_status(
        self,
        apply_fn: Callable[[], None],
        *,
        media_id: str,
        request_id: str,
    ) -> bool:
        async with AsyncExitStack() as stack:
            if self._persist_lock is not None:
                await stack.enter_async_context(self._persist_lock)
            else:
                stack.enter_context(nullcontext())
            apply_fn()
            if self._persist_fn is not None:
                try:
                    await asyncio.to_thread(self._persist_fn)
                except Exception as persist_exc:  # noqa: BLE001 - reload durable state and report failure
                    if self._reload_fn is not None:
                        try:
                            await asyncio.to_thread(self._reload_fn)
                        except Exception as reload_exc:  # noqa: BLE001 - still log save failure explicitly
                            self._logger.critical(
                                "media_persistence_reload_failed",
                                request_id=request_id,
                                media_id=media_id,
                                error_code="db_reload_failed",
                                save_error=str(persist_exc),
                                reload_error=str(reload_exc),
                            )
                    self._logger.error(
                        "media_persistence_save_failed",
                        request_id=request_id,
                        media_id=media_id,
                        error_code=persist_exc.__class__.__name__,
                        detail=str(persist_exc),
                    )
                    return False
        return True

    def _best_effort_delete_raw(self, raw_key: str, media_id: str, request_id: str) -> None:
        if self._object_store is None:
            return
        try:
            self._object_store.delete_object(raw_key)
        except Exception as cleanup_exc:  # noqa: BLE001 - best-effort raw EXIF cleanup
            self._logger.warning(
                "media_raw_delete_failed",
                request_id=request_id,
                media_id=media_id,
                error_code=cleanup_exc.__class__.__name__,
                object_key=raw_key,
            )

    def _process_sync(
        self, media_id: str, request_id: str, *, owner_user_id: str | None = None
    ) -> tuple[str, dict[str, str], str, str | None, str | None, datetime | None] | None:
        if self._object_store is None:
            raise DomainError(
                "Media storage is not configured.",
                code="media_storage_unconfigured",
                status_code=503,
            )
        raw_key: str | None = None
        owner_id: str | None = owner_user_id
        trip_id: str | None = None
        spot_id: str | None = None
        captured_at: datetime | None = None
        if owner_id is None:
            with self._store.lock:
                mem_asset = self._store.media_assets.get(media_id)
                if mem_asset is not None:
                    owner_id = mem_asset.owner_user_id
        if self._session_factory is not None:
            from app.infra.database import session_scope
            from app.infra.db_models import MediaAssetRow

            with session_scope(self._session_factory, actor_id=owner_id) as session:
                row = session.get(MediaAssetRow, media_id)
                if row is not None:
                    if row.status == "ready":
                        return None
                    raw_key = row.raw_object_key
                    owner_id = str(row.owner_user_id)
                    trip_id = str(row.trip_id) if row.trip_id else None
                    spot_id = row.spot_id
                    captured_at = row.captured_at
        if raw_key is None or owner_id is None:
            with self._store.lock:
                asset = self._store.media_assets.get(media_id)
                if asset is None or asset.status == "ready":
                    return None
                raw_key = asset.raw_object_key
                owner_id = asset.owner_user_id
                trip_id = asset.trip_id
                spot_id = asset.spot_id
                captured_at = asset.captured_at

        obj_size = self._object_store.get_object_size(raw_key)
        if obj_size is None:
            raise MediaValidationError(
                "Uploaded object not found in storage.",
                code="media_object_missing",
            )
        if obj_size > self._media.max_presigned_bytes:
            self._best_effort_delete_raw(raw_key, media_id, request_id)
            raise MediaValidationError(
                f"Image exceeds max allowed size ({self._media.max_presigned_bytes // (1024 * 1024)} MB).",
                code="media_too_large",
            )

        raw_bytes = self._object_store.download_object(raw_key)
        try:
            variant_bytes = self._media.strip_exif_and_build_variants(raw_bytes)
        except MediaValidationError:
            # Remove unstripped raw uploads that fail validation so EXIF metadata never lingers.
            self._best_effort_delete_raw(raw_key, media_id, request_id)
            raise

        uploaded_keys: dict[str, str] = {}
        try:
            for variant_name, payload in variant_bytes.items():
                key = f"{self._media.processed_prefix}{owner_id}/{media_id}/{variant_name}.webp"
                self._object_store.upload_webp(key, payload)
                uploaded_keys[variant_name] = key
        except Exception:
            for key in uploaded_keys.values():
                try:
                    self._object_store.delete_object(key)
                except Exception as cleanup_exc:  # noqa: BLE001 - best-effort cleanup
                    self._logger.warning(
                        "media_variant_cleanup_failed",
                        request_id=request_id,
                        media_id=media_id,
                        error_code=cleanup_exc.__class__.__name__,
                        object_key=key,
                    )
            raise

        return raw_key, uploaded_keys, owner_id, trip_id, spot_id, captured_at

    async def process_media(
        self, media_id: str, request_id: str = "", *, owner_user_id: str | None = None
    ) -> None:
        owner_id_ctx: str | None = owner_user_id
        if owner_id_ctx is None:
            with self._store.lock:
                mem_asset = self._store.media_assets.get(media_id)
                if mem_asset is not None:
                    owner_id_ctx = mem_asset.owner_user_id
        try:
            result = await asyncio.to_thread(
                self._process_sync, media_id, request_id, owner_user_id=owner_id_ctx
            )
            if result is None:
                return
            raw_key, uploaded_keys, owner_id, trip_id, spot_id, captured_at = result
            owner_id_ctx = owner_id
            now = _utcnow()

            def _mark_ready() -> None:
                with self._store.lock:
                    current = self._store.media_assets.get(media_id)
                    if current is None:
                        return
                    self._store.media_assets[media_id] = current.model_copy(
                        update={
                            "status": "ready",
                            "variants": uploaded_keys,
                            "exif_stripped_at": now,
                            "error_code": None,
                            "updated_at": now,
                        }
                    )

            persisted = await self._commit_status(
                _mark_ready, media_id=media_id, request_id=request_id
            )
            if not persisted:
                return
            if self._session_factory is not None:
                from app.infra.database import session_scope
                from app.infra.db_models import MediaAssetRow

                sf = self._session_factory

                def _persist_ready_row() -> None:
                    with session_scope(sf, actor_id=owner_id) as session:
                        row = session.get(MediaAssetRow, media_id)
                        if row is not None:
                            row.status = "ready"
                            row.variants_json = dict(uploaded_keys)
                            row.exif_stripped_at = now
                            row.error_code = None
                            row.updated_at = now

                await asyncio.to_thread(_persist_ready_row)
            if self._trip_repo is not None and trip_id:
                await asyncio.to_thread(
                    self._trip_repo.upsert_trip_media_asset,
                    media_id=media_id,
                    trip_id=trip_id,
                    owner_user_id=owner_id,
                    spot_id=spot_id,
                    thumb_url=uploaded_keys.get("thumb"),
                    feed_url=uploaded_keys.get("feed"),
                    full_url=uploaded_keys.get("full"),
                    status="ready",
                    captured_at=captured_at,
                )
            # Delete raw unstripped file only after ready variant keys are durably persisted.
            await asyncio.to_thread(self._best_effort_delete_raw, raw_key, media_id, request_id)
            self._logger.info(
                "media_processed_ready",
                request_id=request_id,
                media_id=media_id,
                variants=sorted(uploaded_keys.keys()),
                exif_stripped=True,
            )
        except Exception as exc:  # noqa: BLE001 - must mark failed and log structured JSON
            error_code = getattr(exc, "code", None) or exc.__class__.__name__
            now = _utcnow()

            def _mark_failed() -> None:
                with self._store.lock:
                    current = self._store.media_assets.get(media_id)
                    if current is not None:
                        self._store.media_assets[media_id] = current.model_copy(
                            update={
                                "status": "failed",
                                "error_code": str(error_code),
                                "updated_at": now,
                            }
                        )

            await self._commit_status(_mark_failed, media_id=media_id, request_id=request_id)
            if self._session_factory is not None:
                from app.infra.database import session_scope
                from app.infra.db_models import MediaAssetRow

                sf = self._session_factory

                def _persist_failed_row() -> None:
                    with session_scope(sf, actor_id=owner_id_ctx) as session:
                        row = session.get(MediaAssetRow, media_id)
                        if row is not None:
                            row.status = "failed"
                            row.error_code = str(error_code)
                            row.updated_at = now

                await asyncio.to_thread(_persist_failed_row)
            self._logger.error(
                "media_processing_failed",
                request_id=request_id,
                media_id=media_id,
                error_code=str(error_code),
                detail=str(exc),
            )
