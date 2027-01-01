"""Geoapify Static Maps provider (OSM + OpenMapTiles, POST API for full routes)."""

from __future__ import annotations

import asyncio
import io
from collections.abc import Sequence
from typing import Any, Protocol

import httpx
from PIL import Image, UnidentifiedImageError

from app.core.logging import get_logger

GEOAPIFY_STATIC_MAP_URL = "https://maps.geoapify.com/v1/staticmap"
DEFAULT_MAP_STYLE = "osm-bright-smooth"
DEFAULT_MAP_WIDTH = 640
DEFAULT_MAP_HEIGHT = 360
DEFAULT_SCALE_FACTOR = 2
DEFAULT_ROUTE_COLOR = "#5848CC"
DEFAULT_START_MARKER_COLOR = "#5848CC"
DEFAULT_FINISH_MARKER_COLOR = "#111827"
DEFAULT_ROUTE_LINE_WIDTH = 4
GEOAPIFY_TIMEOUT_SECONDS = 10.0
MIN_SNAPSHOT_BYTES = 1000

_logger = get_logger("map_snapshot")


class SnapshotProvider(Protocol):
    """Interface for server-side static route map snapshot renderers."""

    @property
    def is_configured(self) -> bool: ...

    async def fetch_static_map_async(
        self,
        coords: Sequence[Sequence[float]],
        *,
        trip_id: str,
    ) -> bytes | None: ...


def build_geoapify_static_payload(
    coords: Sequence[Sequence[float]],
    *,
    style: str = DEFAULT_MAP_STYLE,
    width: int = DEFAULT_MAP_WIDTH,
    height: int = DEFAULT_MAP_HEIGHT,
    scale_factor: int = DEFAULT_SCALE_FACTOR,
    route_color: str = DEFAULT_ROUTE_COLOR,
    finish_color: str = DEFAULT_FINISH_MARKER_COLOR,
    line_width: int = DEFAULT_ROUTE_LINE_WIDTH,
) -> dict[str, Any]:
    """Build a Geoapify Static Maps POST payload using exact full `[lon, lat]` coordinates.

    Input `coords` are `[lat, lng]` pairs (standard Waymark / encoded polyline order).
    Geoapify expects `[lon, lat]` ordering for geometries and markers.
    """
    lon_lat_line = [[round(float(pt[1]), 6), round(float(pt[0]), 6)] for pt in coords]
    start_lon, start_lat = lon_lat_line[0]
    end_lon, end_lat = lon_lat_line[-1]

    return {
        "style": style,
        "width": width,
        "height": height,
        "scaleFactor": scale_factor,
        "format": "png",
        "geojson": {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {
                        "linecolor": route_color,
                        "linewidth": line_width,
                        "lineopacity": 1.0,
                    },
                    "geometry": {
                        "type": "LineString",
                        "coordinates": lon_lat_line,
                    },
                }
            ],
        },
        "markers": [
            {
                "lon": start_lon,
                "lat": start_lat,
                "type": "circle",
                "color": route_color,
                "size": "small",
            },
            {
                "lon": end_lon,
                "lat": end_lat,
                "type": "circle",
                "color": finish_color,
                "size": "small",
            },
        ],
    }


def encode_image_to_webp(raw_bytes: bytes) -> bytes:
    """Convert raw PNG/image bytes into compact RGB WebP bytes."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb = img.convert("RGB")
        buf = io.BytesIO()
        rgb.save(buf, format="WEBP", quality=82, method=4)
        return buf.getvalue()


class GeoapifySnapshotProvider:
    """Fetches static route postcards via Geoapify Static Maps POST API."""

    def __init__(
        self,
        api_key: str,
        *,
        style: str = DEFAULT_MAP_STYLE,
        width: int = DEFAULT_MAP_WIDTH,
        height: int = DEFAULT_MAP_HEIGHT,
        scale_factor: int = DEFAULT_SCALE_FACTOR,
        timeout_seconds: float = GEOAPIFY_TIMEOUT_SECONDS,
    ) -> None:
        self._api_key = api_key.strip()
        self._style = style
        self._width = width
        self._height = height
        self._scale_factor = scale_factor
        self._timeout_seconds = timeout_seconds

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    async def fetch_static_map_async(
        self,
        coords: Sequence[Sequence[float]],
        *,
        trip_id: str,
    ) -> bytes | None:
        """POST full route geometry to Geoapify, validate image response, and encode WebP."""
        if not self._api_key:
            _logger.warning(
                "map_snapshot_skipped_missing_key",
                trip_id=trip_id,
                error_code="geoapify_key_missing",
            )
            return None
        if len(coords) < 2:
            return None

        payload = build_geoapify_static_payload(
            coords,
            style=self._style,
            width=self._width,
            height=self._height,
            scale_factor=self._scale_factor,
        )

        try:
            async with httpx.AsyncClient(timeout=self._timeout_seconds) as client:
                response = await client.post(
                    GEOAPIFY_STATIC_MAP_URL,
                    params={"apiKey": self._api_key},
                    json=payload,
                )
        except httpx.HTTPError as exc:
            _logger.warning(
                "map_snapshot_request_failed",
                trip_id=trip_id,
                error_code="geoapify_unreachable",
                detail=type(exc).__name__,
            )
            return None

        status_code = int(response.status_code)
        content_type = str(response.headers.get("content-type", "")).lower()
        raw_bytes = bytes(response.content)
        byte_length = len(raw_bytes)

        if (
            status_code != 200
            or not content_type.startswith("image/")
            or byte_length <= MIN_SNAPSHOT_BYTES
        ):
            _logger.warning(
                "map_snapshot_invalid_response",
                trip_id=trip_id,
                status_code=status_code,
                content_type=content_type,
                byte_length=byte_length,
                error_code="geoapify_bad_response",
            )
            return None

        if content_type.startswith("image/webp"):
            return raw_bytes

        try:
            return await asyncio.to_thread(encode_image_to_webp, raw_bytes)
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            _logger.warning(
                "map_snapshot_decode_failed",
                trip_id=trip_id,
                content_type=content_type,
                byte_length=byte_length,
                error_code="geoapify_invalid_image",
                detail=type(exc).__name__,
            )
            return None
