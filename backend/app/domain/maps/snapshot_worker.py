"""Background static map snapshot worker with atomic DB claim and TTL retry."""

from __future__ import annotations

import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from app.core.logging import get_logger
from app.domain.maps.snapshot_provider import GeoapifySnapshotProvider, SnapshotProvider
from app.domain.models import Trip
from app.domain.privacy import _decode_encoded_polyline
from app.infra.gcs import MediaObjectStore

MAP_SNAPSHOT_PREFIX = "processed/maps/"
MAP_SNAPSHOT_RETRY_TTL_SECONDS = 300.0

_logger = get_logger("map_snapshot_worker")


def map_snapshot_object_key(trip_id: str) -> str:
    """Return canonical private GCS object key for a trip's single static map snapshot."""
    return f"{MAP_SNAPSHOT_PREFIX}{trip_id}.webp"


def resolve_snapshot_polyline(trip: Trip) -> str | None:
    """Return the exact full recorded polyline for the trip's single static map snapshot."""
    return trip.detail_polyline or trip.feed_polyline or None


async def generate_and_store_map_snapshot_async(
    trip: Trip,
    *,
    provider: SnapshotProvider | None = None,
    api_key: str = "",
    object_store: MediaObjectStore | None,
) -> str | None:
    """Fetch static map snapshot asynchronously and upload WebP to private GCS.

    Returns the GCS object key on success, or None if the provider is unconfigured,
    object storage is unavailable, or the upstream response fails validation.
    """
    active_provider = provider or GeoapifySnapshotProvider(api_key)
    if not active_provider.is_configured:
        _logger.warning(
            "map_snapshot_skipped_missing_key",
            trip_id=trip.id,
            error_code="geoapify_key_missing",
        )
        return None
    if object_store is None:
        _logger.warning(
            "map_snapshot_skipped_no_store",
            trip_id=trip.id,
            error_code="gcs_unavailable",
        )
        return None

    encoded = resolve_snapshot_polyline(trip)
    if not encoded:
        return None
    coords = _decode_encoded_polyline(encoded)
    if len(coords) < 2:
        return None

    webp_bytes = await active_provider.fetch_static_map_async(coords, trip_id=trip.id)
    if webp_bytes is None:
        return None

    object_key = map_snapshot_object_key(trip.id)
    try:
        await asyncio.to_thread(object_store.upload_webp, object_key, webp_bytes)
    except Exception as exc:  # noqa: BLE001 - snapshot storage failure must not fail trip completion
        _logger.warning(
            "map_snapshot_upload_failed",
            trip_id=trip.id,
            error_code="gcs_upload_failed",
            detail=type(exc).__name__,
        )
        return None

    return object_key


def generate_and_store_map_snapshot(
    trip: Trip,
    *,
    provider: SnapshotProvider | None = None,
    api_key: str = "",
    object_store: MediaObjectStore | None,
) -> str | None:
    """Synchronous entrypoint for worker threads and CLI backfill scripts."""
    return asyncio.run(
        generate_and_store_map_snapshot_async(
            trip,
            provider=provider,
            api_key=api_key,
            object_store=object_store,
        )
    )


class MapSnapshotWorker:
    """Coordinates atomic claim, background generation, TTL retry cooldown, and signed URL lookup."""

    def __init__(
        self,
        repository: Any,
        *,
        provider: SnapshotProvider,
        object_store: MediaObjectStore | None,
        sign_url_fn: Any,
        retry_ttl_seconds: float = MAP_SNAPSHOT_RETRY_TTL_SECONDS,
        max_workers: int = 2,
    ) -> None:
        self._repo = repository
        self._provider = provider
        self._object_store = object_store
        self._sign_url_fn = sign_url_fn
        self._retry_ttl_seconds = retry_ttl_seconds
        self._retry_after: dict[str, float] = {}
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers, thread_name_prefix="map-snapshot"
        )

    @property
    def is_enabled(self) -> bool:
        return self._provider.is_configured and self._object_store is not None

    def run_generation(self, trip: Trip) -> None:
        try:
            created_key = generate_and_store_map_snapshot(
                trip,
                provider=self._provider,
                object_store=self._object_store,
            )
            if created_key:
                self._repo.update_map_snapshot_state(
                    trip_id=trip.id, key=created_key, status="ready"
                )
                with self._lock:
                    self._retry_after.pop(trip.id, None)
            else:
                self._repo.update_map_snapshot_state(
                    trip_id=trip.id, key=None, status="failed"
                )
                with self._lock:
                    if len(self._retry_after) > 2048:
                        self._retry_after.clear()
                    self._retry_after[trip.id] = time.monotonic() + self._retry_ttl_seconds
        except Exception as exc:  # noqa: BLE001 - background worker must never crash
            _logger.warning(
                "map_snapshot_worker_failed",
                trip_id=trip.id,
                error_code="map_snapshot_worker_error",
                detail=type(exc).__name__,
            )
            try:
                self._repo.update_map_snapshot_state(
                    trip_id=trip.id, key=None, status="failed"
                )
            except Exception as status_exc:  # noqa: BLE001 - best-effort status release
                _logger.warning(
                    "map_snapshot_status_release_failed",
                    trip_id=trip.id,
                    error_code="map_snapshot_status_update_failed",
                    detail=type(status_exc).__name__,
                )
            with self._lock:
                self._retry_after[trip.id] = time.monotonic() + self._retry_ttl_seconds

    def enqueue(self, trip: Trip, *, allow_retry_failed: bool = False) -> bool:
        if not self.is_enabled:
            return False
        if not (trip.detail_polyline or trip.feed_polyline):
            return False
        now = time.monotonic()
        with self._lock:
            retry_after = self._retry_after.get(trip.id)
            if retry_after is not None and retry_after > now:
                return False
        claimed = self._repo.claim_map_snapshot_generation(
            trip_id=trip.id, allow_retry_failed=allow_retry_failed
        )
        if not claimed:
            return False
        self._executor.submit(self.run_generation, trip)
        return True

    def resolve_url(self, trip: Trip) -> str | None:
        if self._object_store is None:
            return None
        if trip.map_snapshot_status == "ready" and trip.map_snapshot_key:
            try:
                return str(self._sign_url_fn(trip.map_snapshot_key))
            except Exception:  # noqa: BLE001 - fall back cleanly to vector RoutePolyline
                return None
        if not self._provider.is_configured:
            return None
        if trip.map_snapshot_status == "pending" and not trip.map_snapshot_key:
            self.enqueue(trip, allow_retry_failed=False)
            return None
        if trip.map_snapshot_status == "failed" and not trip.map_snapshot_key:
            self.enqueue(trip, allow_retry_failed=True)
            return None
        return None
