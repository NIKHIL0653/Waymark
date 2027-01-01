"""Modular trip domain package (ingest, projection, stats)."""

from app.domain.trips.ingest import BatchInsertResult, CompleteTripData, TripPointInputData
from app.domain.trips.projection import (
    project_trip_comment,
    project_trip_detail,
    project_trip_feed_item,
    project_trip_story_as_pulse,
    resolve_author_info,
    resolve_badges_from_store,
)
from app.domain.trips.stats import (
    DETAIL_SIMPLIFY_TOLERANCE_DEG,
    ELEVATION_HYSTERESIS_M,
    FEED_SIMPLIFY_TOLERANCE_DEG,
    POLYLINE_PRECISION,
    build_gpx_xml,
    compute_elevation_gain_m,
    compute_track_distance_m,
    compute_weekly_streak,
    encode_polyline,
    median_smooth_elevations,
    rdp_simplify,
    resolve_timezone,
)

__all__ = [
    "DETAIL_SIMPLIFY_TOLERANCE_DEG",
    "ELEVATION_HYSTERESIS_M",
    "FEED_SIMPLIFY_TOLERANCE_DEG",
    "POLYLINE_PRECISION",
    "BatchInsertResult",
    "CompleteTripData",
    "TripPointInputData",
    "build_gpx_xml",
    "compute_elevation_gain_m",
    "compute_track_distance_m",
    "compute_weekly_streak",
    "encode_polyline",
    "median_smooth_elevations",
    "project_trip_comment",
    "project_trip_detail",
    "project_trip_feed_item",
    "project_trip_story_as_pulse",
    "rdp_simplify",
    "resolve_author_info",
    "resolve_badges_from_store",
    "resolve_timezone",
]
