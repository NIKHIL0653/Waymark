"""Server-side Strava-style static map snapshot generator (MapTiler -> private GCS WebP)."""

from __future__ import annotations

import asyncio
import io
from collections.abc import Sequence
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

from PIL import Image, UnidentifiedImageError

from app.core.logging import get_logger
from app.domain.models import Trip
from app.domain.privacy import _decode_encoded_polyline
from app.infra.gcs import MediaObjectStore

MAP_SNAPSHOT_PREFIX = "processed/maps/"
MAP_SNAPSHOT_WIDTH = 800
MAP_SNAPSHOT_HEIGHT = 480
MAP_SNAPSHOT_STYLE = "streets-v2-light"
ROUTE_STROKE_HEX = "5848CC"
FINISH_MARKER_HEX = "111827"
MAPTILER_TIMEOUT_SECONDS = 10.0
MAX_PATH_VERTICES = 40
MAX_URL_LENGTH = 2000
MIN_SNAPSHOT_BYTES = 1000

_logger = get_logger("map_snapshot")


def map_snapshot_object_key(trip_id: str) -> str:
    """Return canonical private GCS object key for a trip's single static map snapshot."""
    return f"{MAP_SNAPSHOT_PREFIX}{trip_id}.webp"


def _downsample_coords(
    coords: Sequence[list[float]], max_vertices: int = MAX_PATH_VERTICES
) -> list[list[float]]:
    if len(coords) <= max_vertices:
        return list(coords)
    if max_vertices <= 2:
        return [coords[0], coords[-1]]
    step = (len(coords) - 1) / float(max_vertices - 1)
    indices = sorted({round(i * step) for i in range(max_vertices)})
    if indices[-1] != len(coords) - 1:
        indices[-1] = len(coords) - 1
    return [coords[idx] for idx in indices]


def _render_maptiler_static_url(
    sampled: Sequence[list[float]],
    start: Sequence[float],
    end: Sequence[float],
    key: str,
    *,
    width: int,
    height: int,
) -> str:
    # MapTiler static API expects lng,lat order.
    path_coords = "|".join(f"{pt[1]:.5f},{pt[0]:.5f}" for pt in sampled)
    path_spec = f"stroke:0x{ROUTE_STROKE_HEX}|width:4|fill:none|{path_coords}"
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
    return f"https://api.maptiler.com/maps/{MAP_SNAPSHOT_STYLE}/static/auto/{width}x{height}@2x.webp?{query}"


def build_maptiler_static_url(
    coords: Sequence[list[float]],
    api_key: str,
    *,
    width: int = MAP_SNAPSHOT_WIDTH,
    height: int = MAP_SNAPSHOT_HEIGHT,
    max_url_length: int = MAX_URL_LENGTH,
) -> str | None:
    """Build a MapTiler Static Maps WebP URL guarded against HTTP 414 length overflow.

    Only the request URL vertices are downsampled; the stored DB polyline stays 100% exact.
    """
    key = api_key.strip()
    if not key or len(coords) < 2:
        return None
    start = coords[0]
    end = coords[-1]
    vertex_budget = min(len(coords), MAX_PATH_VERTICES)
    while vertex_budget >= 2:
        sampled = _downsample_coords(coords, vertex_budget)
        url = _render_maptiler_static_url(
            sampled, start, end, key, width=width, height=height
        )
        if len(url) <= max_url_length:
            return url
        if vertex_budget == 2:
            break
        vertex_budget = max(2, vertex_budget // 2)
    return None


def _encode_image_to_webp(raw_bytes: bytes) -> bytes:
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb = img.convert("RGB")
        buf = io.BytesIO()
        rgb.save(buf, format="WEBP", quality=84, method=4)
        return buf.getvalue()


def resolve_snapshot_polyline(trip: Trip) -> str | None:
    """Return the exact full recorded polyline for the trip's single static map snapshot."""
    return trip.detail_polyline or trip.feed_polyline or None


def generate_and_store_map_snapshot(
    trip: Trip,
    *,
    api_key: str,
    object_store: MediaObjectStore | None,
) -> str | None:
    """Fetch a MapTiler static WebP snapshot and upload to private GCS.

    Returns the GCS object key on success, or None if MAPTILER_API_KEY is unset,
    object storage is unavailable, or the upstream response is non-200/invalid.
    Never stores an error image and never logs the API key.
    """
    key = api_key.strip()
    if not key:
        _logger.warning(
            "map_snapshot_skipped_missing_key",
            trip_id=trip.id,
            error_code="maptiler_key_missing",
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

    url = build_maptiler_static_url(coords, key)
    if not url:
        _logger.warning(
            "map_snapshot_url_too_long",
            trip_id=trip.id,
            error_code="maptiler_url_too_long",
            vertex_count=len(coords),
        )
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
            status_code=exc.code,
            content_type=str(exc.headers.get("content-type", "") if exc.headers else ""),
            error_code="maptiler_bad_response",
        )
        return None
    except (URLError, TimeoutError, OSError) as exc:
        _logger.warning(
            "map_snapshot_request_failed",
            trip_id=trip.id,
            error_code="maptiler_unreachable",
            detail=type(exc).__name__,
        )
        return None

    byte_length = len(raw_bytes)
    if (
        status_code != 200
        or not content_type.startswith("image/")
        or byte_length <= MIN_SNAPSHOT_BYTES
    ):
        _logger.warning(
            "map_snapshot_invalid_response",
            trip_id=trip.id,
            status_code=status_code,
            content_type=content_type,
            byte_length=byte_length,
            error_code="maptiler_bad_response",
        )
        return None

    if content_type.startswith("image/webp"):
        webp_bytes = raw_bytes
    else:
        try:
            webp_bytes = _encode_image_to_webp(raw_bytes)
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            _logger.warning(
                "map_snapshot_decode_failed",
                trip_id=trip.id,
                content_type=content_type,
                byte_length=byte_length,
                error_code="maptiler_invalid_image",
                detail=type(exc).__name__,
            )
            return None

    object_key = map_snapshot_object_key(trip.id)
    try:
        object_store.upload_webp(object_key, webp_bytes)
    except Exception as exc:  # noqa: BLE001 - snapshot storage failure must not fail trip completion
        _logger.warning(
            "map_snapshot_upload_failed",
            trip_id=trip.id,
            error_code="gcs_upload_failed",
            detail=type(exc).__name__,
        )
        return None

    return object_key


async def generate_and_store_map_snapshot_async(
    trip: Trip,
    *,
    api_key: str,
    object_store: MediaObjectStore | None,
) -> str | None:
    """Offload blocking HTTP fetch and optional Pillow encoding to a worker thread."""
    return await asyncio.to_thread(
        generate_and_store_map_snapshot,
        trip,
        api_key=api_key,
        object_store=object_store,
    )
