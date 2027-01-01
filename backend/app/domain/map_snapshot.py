"""Server-side Strava-style static map snapshot generator (MapTiler -> private GCS WebP)."""

from __future__ import annotations

import io
from collections.abc import Sequence
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

from PIL import Image, UnidentifiedImageError

from app.core.logging import get_logger
from app.domain.models import Trip
from app.domain.privacy import (
    PUBLIC_PRIVACY_BUFFER_METERS,
    _decode_encoded_polyline,
    trim_polyline_privacy_buffer,
)
from app.infra.gcs import MediaObjectStore

MAP_SNAPSHOT_PREFIX = "processed/maps/"
MAP_SNAPSHOT_WIDTH = 800
MAP_SNAPSHOT_HEIGHT = 480
MAP_SNAPSHOT_STYLE = "streets-v2-light"
ROUTE_STROKE_HEX = "5848CC"
FINISH_MARKER_HEX = "111827"
MAPTILER_TIMEOUT_SECONDS = 10.0
MAX_PATH_VERTICES = 40
SnapshotScope = Literal["owner", "public"]

_logger = get_logger("map_snapshot")


def map_snapshot_object_key(trip_id: str, scope: SnapshotScope) -> str:
    """Return canonical private GCS object key for a trip map snapshot."""
    return f"{MAP_SNAPSHOT_PREFIX}{trip_id}_{scope}.webp"


def _downsample_coords(
    coords: Sequence[list[float]], max_vertices: int = MAX_PATH_VERTICES
) -> list[list[float]]:
    if len(coords) <= max_vertices:
        return list(coords)
    step = (len(coords) - 1) / float(max_vertices - 1)
    indices = sorted({round(i * step) for i in range(max_vertices)})
    if indices[-1] != len(coords) - 1:
        indices[-1] = len(coords) - 1
    return [coords[idx] for idx in indices]


def build_maptiler_static_url(
    coords: Sequence[list[float]],
    api_key: str,
    *,
    width: int = MAP_SNAPSHOT_WIDTH,
    height: int = MAP_SNAPSHOT_HEIGHT,
) -> str | None:
    """Build a MapTiler Static Maps URL with baked route polyline and start/end markers."""
    key = api_key.strip()
    if not key or len(coords) < 2:
        return None
    sampled = _downsample_coords(coords)
    # MapTiler static API expects lng,lat order.
    path_coords = "|".join(f"{pt[1]:.5f},{pt[0]:.5f}" for pt in sampled)
    path_spec = f"stroke:0x{ROUTE_STROKE_HEX}|width:4|fill:none|{path_coords}"
    start = coords[0]
    end = coords[-1]
    markers_spec = (
        f"{start[1]:.5f},{start[0]:.5f},0x{ROUTE_STROKE_HEX}"
        f"|{end[1]:.5f},{end[0]:.5f},0x{FINISH_MARKER_HEX}"
    )
    query = urlencode(
        {
            "padding": "0.18",
            "path": path_spec,
            "markers": markers_spec,
            "attribution": "bottomright",
            "key": key,
        }
    )
    return f"https://api.maptiler.com/maps/{MAP_SNAPSHOT_STYLE}/static/auto/{width}x{height}@2x.png?{query}"


def _encode_png_to_webp(raw_bytes: bytes) -> bytes:
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb = img.convert("RGB")
        buf = io.BytesIO()
        rgb.save(buf, format="WEBP", quality=84, method=4)
        return buf.getvalue()


def resolve_snapshot_polyline(trip: Trip, scope: SnapshotScope) -> str | None:
    """Return exact owner polyline or privacy-trimmed public polyline."""
    canonical = trip.detail_polyline or trip.feed_polyline
    if not canonical:
        return None
    if scope == "owner":
        return canonical
    return trim_polyline_privacy_buffer(canonical, buffer_meters=PUBLIC_PRIVACY_BUFFER_METERS)


def generate_and_store_map_snapshot(
    trip: Trip,
    *,
    scope: SnapshotScope,
    api_key: str,
    object_store: MediaObjectStore | None,
) -> str | None:
    """Fetch a MapTiler static snapshot, convert to WebP, and upload to private GCS.

    Returns the GCS object key on success, or None if MAPTILER_API_KEY is unset,
    object storage is unavailable, or the upstream response is non-200/invalid.
    Never stores an error image.
    """
    key = api_key.strip()
    if not key or object_store is None:
        return None

    encoded = resolve_snapshot_polyline(trip, scope)
    if not encoded:
        return None
    coords = _decode_encoded_polyline(encoded)
    if len(coords) < 2:
        return None

    url = build_maptiler_static_url(coords, key)
    if not url:
        return None

    try:
        with urlopen(url, timeout=MAPTILER_TIMEOUT_SECONDS) as resp:
            status_code = int(getattr(resp, "status", 200))
            content_type = str(resp.headers.get("content-type", "")).lower()
            raw_bytes = resp.read()
    except HTTPError as exc:
        _logger.warning(
            "map_snapshot_non_200",
            trip_id=trip.id,
            scope=scope,
            status_code=exc.code,
            error_code="maptiler_bad_response",
        )
        return None
    except (URLError, TimeoutError, OSError) as exc:
        _logger.warning(
            "map_snapshot_request_failed",
            trip_id=trip.id,
            scope=scope,
            error_code="maptiler_unreachable",
            detail=type(exc).__name__,
        )
        return None

    if status_code != 200 or not content_type.startswith("image/"):
        _logger.warning(
            "map_snapshot_non_200",
            trip_id=trip.id,
            scope=scope,
            status_code=status_code,
            error_code="maptiler_bad_response",
        )
        return None

    try:
        webp_bytes = _encode_png_to_webp(raw_bytes)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        _logger.warning(
            "map_snapshot_decode_failed",
            trip_id=trip.id,
            scope=scope,
            error_code="maptiler_invalid_image",
            detail=type(exc).__name__,
        )
        return None

    object_key = map_snapshot_object_key(trip.id, scope)
    try:
        object_store.upload_webp(object_key, webp_bytes)
    except Exception as exc:  # noqa: BLE001 - snapshot storage failure must not fail trip completion
        _logger.warning(
            "map_snapshot_upload_failed",
            trip_id=trip.id,
            scope=scope,
            error_code="gcs_upload_failed",
            detail=type(exc).__name__,
        )
        return None

    return object_key
