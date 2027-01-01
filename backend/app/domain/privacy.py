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


PUBLIC_PRIVACY_BUFFER_METERS = 200.0


def get_symmetric_blocked_ids(store: Any, user_id: str | None) -> set[str]:
    """Return all user IDs blocked by user_id OR that have blocked user_id.

    Caller must hold store.lock when reading store.blocks_by_user.
    """
    if not user_id:
        return set()
    blocked_by_me = set(store.blocks_by_user.get(user_id, set()))
    blocked_me = {
        blocker_id
        for blocker_id, targets in store.blocks_by_user.items()
        if user_id in targets
    }
    return blocked_by_me | blocked_me


def _decode_encoded_polyline(encoded: str, precision: int = 5) -> list[list[float]]:
    """Decode a Google Encoded Polyline string into [[lat, lng], ...]."""
    if not encoded:
        return []
    factor = 10**precision
    coords: list[list[float]] = []
    index = 0
    lat = 0
    lng = 0
    length = len(encoded)
    while index < length:
        for is_lng in (False, True):
            result = 0
            shift = 0
            while index < length:
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lng:
                lng += delta
            else:
                lat += delta
        coords.append([round(lat / factor, 5), round(lng / factor, 5)])
    return coords


def _encode_signed_value(value: int) -> str:
    shifted = ~(value << 1) if value < 0 else (value << 1)
    chunks: list[str] = []
    while shifted >= 0x20:
        chunks.append(chr((0x20 | (shifted & 0x1F)) + 63))
        shifted >>= 5
    chunks.append(chr(shifted + 63))
    return "".join(chunks)


def _encode_encoded_polyline(coords: list[list[float]], precision: int = 5) -> str:
    """Encode [[lat, lng], ...] coordinates into a Google Encoded Polyline string."""
    if not coords:
        return ""
    factor = 10**precision
    last_lat = 0
    last_lng = 0
    parts: list[str] = []
    for pt in coords:
        ilat = round(float(pt[0]) * factor)
        ilng = round(float(pt[1]) * factor)
        parts.append(_encode_signed_value(ilat - last_lat))
        parts.append(_encode_signed_value(ilng - last_lng))
        last_lat = ilat
        last_lng = ilng
    return "".join(parts)


def trim_route_privacy_buffer(
    route_points: list[list[float]],
    buffer_meters: float = PUBLIC_PRIVACY_BUFFER_METERS,
) -> list[list[float]]:
    """Trim route points within a capped radial buffer of start and end endpoints.

    When buffer_meters <= 0 (e.g. owner view), returns validated points verbatim.
    Caps the trim distance per end to min(buffer_meters, total_distance_m * 0.15)
    so short public walks do not collapse to a straight line, and retains at least
    4 interior points whenever the original route has 4 or more points.
    """
    pts = sanitize_route_points(route_points)
    if not pts or buffer_meters <= 0.0:
        return pts

    total_distance_m = sum(
        haversine_meters(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])
        for i in range(len(pts) - 1)
    )
    effective_buffer = min(buffer_meters, total_distance_m * 0.15)

    start_lat, start_lng = pts[0]
    end_lat, end_lng = pts[-1]

    first_idx = 0
    while (
        first_idx < len(pts)
        and haversine_meters(start_lat, start_lng, pts[first_idx][0], pts[first_idx][1])
        < effective_buffer
    ):
        first_idx += 1

    last_idx = len(pts) - 1
    while (
        last_idx >= first_idx
        and haversine_meters(end_lat, end_lng, pts[last_idx][0], pts[last_idx][1])
        < effective_buffer
    ):
        last_idx -= 1

    trimmed = pts[first_idx : last_idx + 1]
    if len(trimmed) >= 4 or (effective_buffer >= buffer_meters and len(trimmed) >= 2):
        return trimmed

    if len(pts) >= 4:
        if len(pts) >= 6:
            interior = pts[1:-1]
            mid_start = (len(interior) - 4) // 2
            return interior[mid_start : mid_start + 4]
        mid_start = (len(pts) - 4) // 2
        return pts[mid_start : mid_start + 4]

    if len(trimmed) >= 2:
        return trimmed

    # Short walk fallback (<4 points): coarsen interior/midpoint so home endpoints are never leaked.
    # Never emit a degenerate single-point line segment.
    if len(pts) < 3:
        return []
    mid = len(pts) // 2
    coarse_lat = round(pts[mid][0], 3)
    coarse_lng = round(pts[mid][1], 3)
    if mid + 1 < len(pts) - 1:
        next_pt = [round(pts[mid + 1][0], 3), round(pts[mid + 1][1], 3)]
        if next_pt != [coarse_lat, coarse_lng]:
            return [[coarse_lat, coarse_lng], next_pt]
    return []


def trim_polyline_privacy_buffer(
    encoded: str | None,
    buffer_meters: float = PUBLIC_PRIVACY_BUFFER_METERS,
) -> str | None:
    """Apply radial start/end privacy trimming to an encoded polyline string."""
    if not encoded or buffer_meters <= 0.0:
        return encoded
    pts = _decode_encoded_polyline(encoded)
    if len(pts) < 2:
        return None
    trimmed = trim_route_privacy_buffer(pts, buffer_meters=buffer_meters)
    if len(trimmed) < 2:
        return None
    return _encode_encoded_polyline(trimmed)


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
        is_owner: bool = False,
        media_assets: list[dict[str, Any]] | None = None,
        earned_badges: list[dict[str, Any]] | None = None,
        map_snapshot_url: str | None = None,
    ) -> dict[str, Any]:
        """Feed payload: full route for owner, 200m radial start/end trim for non-owners."""
        canonical_polyline = trip.detail_polyline or trip.feed_polyline
        exposed_polyline = (
            canonical_polyline
            if is_owner
            else trim_polyline_privacy_buffer(
                canonical_polyline, buffer_meters=PUBLIC_PRIVACY_BUFFER_METERS
            )
        )
        payload: dict[str, Any] = {
            "id": trip.id,
            "author_id": trip.user_id,
            "author_handle": author_handle,
            "author_name": author_name,
            "author_avatar_preset": author_avatar_preset,
            "title": trip.title,
            "description": trip.description,
            "visibility": trip.visibility,
            "share_to_stories": bool(trip.share_to_stories),
            "status": trip.status,
            "feed_polyline": exposed_polyline,
            "map_snapshot_url": map_snapshot_url,
            "distance_m": round(trip.distance_m, 2),
            "elevation_gain_m": round(trip.elevation_gain_m, 2),
            "like_count": trip.like_count,
            "comment_count": trip.comment_count,
            "viewer_has_liked": viewer_has_liked,
            "started_bucket": bucket_relative_time(trip.started_at),
            "ended_bucket": bucket_relative_time(trip.ended_at) if trip.ended_at else None,
            "media_assets": list(media_assets or []),
            "earned_badges": list(earned_badges or []),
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
        media_assets: list[dict[str, Any]] | None = None,
        earned_badges: list[dict[str, Any]] | None = None,
        map_snapshot_url: str | None = None,
    ) -> dict[str, Any]:
        """Detail payload: exact route for owner, 200m radial start/end trim for non-owners."""
        duration_seconds: int | None = None
        if trip.ended_at is not None and trip.started_at is not None:
            raw_seconds = (trip.ended_at - trip.started_at).total_seconds()
            if raw_seconds >= 0:
                duration_seconds = int(round(raw_seconds / 60.0) * 60)
        canonical_polyline = trip.detail_polyline or trip.feed_polyline
        exposed_polyline = (
            canonical_polyline
            if is_owner
            else trim_polyline_privacy_buffer(
                canonical_polyline, buffer_meters=PUBLIC_PRIVACY_BUFFER_METERS
            )
        )
        payload: dict[str, Any] = {
            "id": trip.id,
            "author_id": trip.user_id,
            "author_handle": author_handle,
            "author_name": author_name,
            "author_avatar_preset": author_avatar_preset,
            "title": trip.title,
            "description": trip.description,
            "visibility": trip.visibility,
            "share_to_stories": bool(trip.share_to_stories),
            "status": trip.status,
            "detail_polyline": exposed_polyline,
            "feed_polyline": exposed_polyline,
            "map_snapshot_url": map_snapshot_url,
            "distance_m": round(trip.distance_m, 2),
            "elevation_gain_m": round(trip.elevation_gain_m, 2),
            "like_count": trip.like_count,
            "comment_count": trip.comment_count,
            "started_bucket": bucket_relative_time(trip.started_at),
            "ended_bucket": bucket_relative_time(trip.ended_at) if trip.ended_at else None,
            "duration_seconds": duration_seconds,
            "media_assets": list(media_assets or []),
            "earned_badges": list(earned_badges or []),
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
