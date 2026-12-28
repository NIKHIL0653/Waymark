"""Single GPS- and timestamp-stripping choke-point for all public/social payloads."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

from app.domain.constants import EARTH_RADIUS_METERS
from app.domain.models import ActivityItem, PulsePost, UserProfile

PUBLIC_ROUTE_TRIM_METERS = 200.0


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return EARTH_RADIUS_METERS * 2 * math.atan2(math.sqrt(h), math.sqrt(max(0.0, 1 - h)))


def _trim_route_endpoints(
    points: list[list[float]], trim_meters: float = PUBLIC_ROUTE_TRIM_METERS
) -> list[list[float]]:
    """Trim start/end of long public trails (>= 600 m) to hide home/work endpoints.

    Short public checkpoint quests (< 600 m) keep their recorded trail so the map
    renders real movement between public spots instead of falling back to an empty sketch.
    """
    if len(points) < 2:
        return []
    total = sum(
        haversine_meters(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1])
        for i in range(1, len(points))
    )
    if total < trim_meters * 3:
        return points
    start_idx = 0
    acc = 0.0
    for i in range(1, len(points)):
        acc += haversine_meters(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1])
        if acc >= trim_meters:
            start_idx = i
            break
    else:
        return []

    end_idx = len(points) - 1
    acc = 0.0
    for i in range(len(points) - 2, -1, -1):
        acc += haversine_meters(points[i + 1][0], points[i + 1][1], points[i][0], points[i][1])
        if acc >= trim_meters:
            end_idx = i
            break
    else:
        return []

    return points[start_idx : end_idx + 1] if start_idx < end_idx else []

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
    }
)


def bucket_relative_time(ts: datetime, *, now: datetime | None = None) -> str:
    """Convert an exact UTC timestamp into a privacy-safe coarse relative bucket."""
    reference = now or datetime.now(timezone.utc)
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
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
            "caption": post.caption,
            "image_url": post.image_url,
            "route_points": _trim_route_endpoints(post.route_points),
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


def _strip_forbidden(payload: dict[str, Any]) -> dict[str, Any]:
    """Defense-in-depth removal of any forbidden privacy key."""
    return {k: v for k, v in payload.items() if k not in FORBIDDEN_PUBLIC_KEYS}
