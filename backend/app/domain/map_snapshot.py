"""Compatibility shim re-exporting from `app.domain.maps`."""

from app.domain.maps import (
    DEFAULT_MAP_HEIGHT,
    DEFAULT_MAP_STYLE,
    DEFAULT_MAP_WIDTH,
    GEOAPIFY_STATIC_MAP_URL,
    MAP_SNAPSHOT_PREFIX,
    MAP_SNAPSHOT_RETRY_TTL_SECONDS,
    MIN_SNAPSHOT_BYTES,
    GeoapifySnapshotProvider,
    MapSnapshotWorker,
    SnapshotProvider,
    build_geoapify_static_payload,
    encode_image_to_webp,
    generate_and_store_map_snapshot,
    generate_and_store_map_snapshot_async,
    map_snapshot_object_key,
    resolve_snapshot_polyline,
)

__all__ = [
    "DEFAULT_MAP_HEIGHT",
    "DEFAULT_MAP_STYLE",
    "DEFAULT_MAP_WIDTH",
    "GEOAPIFY_STATIC_MAP_URL",
    "MAP_SNAPSHOT_PREFIX",
    "MAP_SNAPSHOT_RETRY_TTL_SECONDS",
    "MIN_SNAPSHOT_BYTES",
    "GeoapifySnapshotProvider",
    "MapSnapshotWorker",
    "SnapshotProvider",
    "build_geoapify_static_payload",
    "encode_image_to_webp",
    "generate_and_store_map_snapshot",
    "generate_and_store_map_snapshot_async",
    "map_snapshot_object_key",
    "resolve_snapshot_polyline",
]
