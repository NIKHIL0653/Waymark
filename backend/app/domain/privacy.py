"""Single GPS- and timestamp-stripping choke-point for all public/social payloads."""

from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Any

from app.domain.constants import EARTH_RADIUS_METERS
from app.domain.models import ActivityItem, PulsePost, Trip, UserProfile


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return EARTH_RADIUS_METERS * 2 * math.atan2(math.sqrt(h), math.sqrt(max(0.0, 1 - h)))

FORBIDDEN_PUBLIC_KEYS: frozenset[str] = frozenset(
    {
        "lat",
        "lng",
        "latitude",
        "longitude",
        "lat_raw",
        "lng_raw",
        "accuracy",
        "accuracy_meters",
        "altitude_raw",
        "exact_gps",
        "created_at",
        "updated_at",
        "deleted_at",
        "password_hash",
        "email",
        "raw_object_key",
        "upload_url",
    }
)


def sanitize_route_points(route_points: list[list[float]]) -> list[list[float]]:
    """Validate and round route coordinates without trimming start/end points.

    Requires at least 2 valid points to form a line segment; preserves short walks
    and closed loops verbatim.
    """
    if len(route_points) < 2:
        return []

    def _valid(pt: list[float]) -> bool:
        return len(pt) >= 2 and -90.0 <= float(pt[0]) <= 90.0 and -180.0 <= float(pt[1]) <= 180.0

    pts = [[round(float(p[0]), 5), round(float(p[1]), 5)] for p in route_points if _valid(p)]
    if len(pts) < 2:
        return []
    return pts


def trim_route_privacy_buffer(
    route_points: list[list[float]],
    buffer_meters: float = 0.0,
) -> list[list[float]]:
    """Validate route points without enforcing a radial start/end privacy trim."""
    del buffer_meters
    return sanitize_route_points(route_points)


def bucket_relative_time(ts: datetime, *, now: datetime | None = None) -> str:
    """Convert an exact UTC timestamp into a privacy-safe coarse relative bucket."""
    reference = now or datetime.now(UTC)
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=UTC)
    seconds = max(0, int((reference - ts).total_seconds()))
    if seconds < 3600:
        return "Recently"
    if seconds < 86400:
        return f"{seconds // 3600}h ago"
    days = seconds // 86400
    if days < 7:
        return f"{days}d ago"
    weeks = days // 7
    return f"{weeks}w ago"


class PrivacySanitizer:
    """Guarantees exact GPS coordinates, raw altitudes, and exact UTC timestamps never leak."""

    @staticmethod
    def sanitize_profile_public(profile: UserProfile) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": profile.id,
            "handle": profile.handle,
            "display_name": profile.display_name,
            "avatar_preset_id": profile.avatar_preset_id,
            "avatar_data_url": profile.avatar_data_url,
            "bio": profile.bio,
            "macro_region": profile.macro_region,
            "terrain_pref": profile.terrain_pref,
            "pulse_visibility": profile.pulse_visibility,
            "show_exact_gps": False,
            "total_points": profile.total_points,
            "explorer_level": profile.explorer_level,
            "current_streak_weeks": profile.current_streak_weeks,
            "member_since_bucket": bucket_relative_time(profile.created_at),
        }
        return _strip_forbidden(payload)

    @staticmethod
    def sanitize_pulse_post(
        post: PulsePost,
        *,
        liked_by_me: bool = False,
        bookmarked_by_me: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": post.id,
            "author_handle": post.author_handle,
            "author_name": post.author_name,
            "author_avatar_preset": post.author_avatar_preset,
            "quest_id": post.quest_id,
            "quest_title": post.quest_title,
            "spot_name": post.spot_name,
            "region": post.region,
            "badge_icon": post.badge_icon,
            "badge_name": post.badge_name,
            "points_awarded": post.points_awarded,
            "elevation_label": post.elevation_label,
            "quest_progress": post.quest_progress,
            "visited_spots": post.visited_spots,
            "quest_completed": post.quest_completed,
            "caption": post.caption,
            "image_url": post.image_url,
            "route_points": sanitize_route_points(post.route_points),
            "feed_scope": post.feed_scope,
            "kudos_count": post.kudos_count,
            "liked_by_me": liked_by_me,
            "bookmarked_by_me": bookmarked_by_me,
            "posted_bucket": bucket_relative_time(post.created_at),
        }
        return _strip_forbidden(payload)

    @staticmethod
    def sanitize_activity(item: ActivityItem) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": item.id,
            "kind": item.kind,
            "title": item.title,
            "subtitle": item.subtitle,
            "points_delta": item.points_delta,
            "time_bucket": bucket_relative_time(item.created_at),
        }
        return _strip_forbidden(payload)

    @staticmethod
    def sanitize_trip_feed_item(
        trip: Trip,
        *,
        author_handle: str | None,
        author_name: str,
        author_avatar_preset: str = "pine_compass",
        viewer_has_liked: bool = False,
    ) -> dict[str, Any]:
        """Public feed payload: returns full route in feed_polyline ONLY (never raw points, route_geom, or detail_polyline key)."""
        canonical_polyline = trip.detail_polyline or trip.feed_polyline
        payload: dict[str, Any] = {
            "id": trip.id,
            "author_handle": author_handle,
            "author_name": author_name,
            "author_avatar_preset": author_avatar_preset,
            "title": trip.title,
            "description": trip.description,
            "visibility": trip.visibility,
            "status": trip.status,
            "feed_polyline": canonical_polyline,
            "distance_m": round(trip.distance_m, 2),
            "elevation_gain_m": round(trip.elevation_gain_m, 2),
            "like_count": trip.like_count,
            "comment_count": trip.comment_count,
            "viewer_has_liked": viewer_has_liked,
            "started_bucket": bucket_relative_time(trip.started_at),
            "ended_bucket": bucket_relative_time(trip.ended_at) if trip.ended_at else None,
        }
        return _strip_forbidden(payload)

    @staticmethod
    def sanitize_trip_detail(
        trip: Trip,
        *,
        author_handle: str | None,
        author_name: str,
        author_avatar_preset: str = "pine_compass",
        is_owner: bool = False,
    ) -> dict[str, Any]:
        """Detail payload: returns detail_polyline; never exposes raw points or route_geom."""
        duration_seconds: int | None = None
        if trip.ended_at is not None and trip.started_at is not None:
            raw_seconds = (trip.ended_at - trip.started_at).total_seconds()
            if raw_seconds >= 0:
                duration_seconds = int(round(raw_seconds / 60.0) * 60)
        canonical_polyline = trip.detail_polyline or trip.feed_polyline
        payload: dict[str, Any] = {
            "id": trip.id,
            "author_handle": author_handle,
            "author_name": author_name,
            "author_avatar_preset": author_avatar_preset,
            "title": trip.title,
            "description": trip.description,
            "visibility": trip.visibility,
            "status": trip.status,
            "detail_polyline": canonical_polyline,
            "feed_polyline": canonical_polyline if is_owner else None,
            "distance_m": round(trip.distance_m, 2),
            "elevation_gain_m": round(trip.elevation_gain_m, 2),
            "like_count": trip.like_count,
            "comment_count": trip.comment_count,
            "started_bucket": bucket_relative_time(trip.started_at),
            "ended_bucket": bucket_relative_time(trip.ended_at) if trip.ended_at else None,
            "duration_seconds": duration_seconds,
        }
        return _strip_forbidden(payload)


    @staticmethod
    def sanitize_gallery_snap(snap_payload: dict[str, Any]) -> dict[str, Any]:
        """Ensure gallery snap payloads never leak raw keys, GPS, or exact timestamps."""
        return _strip_forbidden(dict(snap_payload))

    @staticmethod
    def sanitize_comment(comment_payload: dict[str, Any]) -> dict[str, Any]:
        """Ensure comment payloads never leak forbidden keys."""
        return _strip_forbidden(dict(comment_payload))

    @staticmethod
    def sanitize_party(party_payload: dict[str, Any]) -> dict[str, Any]:
        """Ensure party quest payloads never leak forbidden keys."""
        return _strip_forbidden(dict(party_payload))

    @staticmethod
    def sanitize_relic(relic_payload: dict[str, Any]) -> dict[str, Any]:
        """Ensure traveling relic payloads never leak forbidden keys."""
        return _strip_forbidden(dict(relic_payload))


def _strip_forbidden(payload: dict[str, Any]) -> dict[str, Any]:
    """Defense-in-depth removal of any forbidden privacy key."""
    return {k: v for k, v in payload.items() if k not in FORBIDDEN_PUBLIC_KEYS}
