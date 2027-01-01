"""24-hour trip story TTL, visibility inheritance, and canonical projection helpers."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from app.domain.models import Trip
from app.domain.trips.projection import (
    project_trip_feed_item,
    project_trip_story_as_pulse,
)

STORY_TTL_HOURS = 24


def compute_story_expires_at(created_at: datetime, *, ttl_hours: int = STORY_TTL_HOURS) -> datetime:
    ts = created_at if created_at.tzinfo else created_at.replace(tzinfo=UTC)
    return ts + timedelta(hours=ttl_hours)


def is_story_active(
    trip: Trip,
    *,
    now_utc: datetime | None = None,
    ttl_hours: int = STORY_TTL_HOURS,
) -> bool:
    """Enforce strict 24-hour expiration (`expires_at > now`)."""
    if not trip.share_to_stories or trip.status != "published":
        return False
    ref = (now_utc or datetime.now(UTC)).astimezone(UTC)
    anchor = trip.ended_at or trip.started_at
    return compute_story_expires_at(anchor, ttl_hours=ttl_hours) > ref


def is_story_visible_to_viewer(
    trip: Trip,
    *,
    viewer_id: str | None,
    following_ids: set[str],
    blocked_ids: set[str],
    now_utc: datetime | None = None,
) -> bool:
    """Enforce exact parent trip visibility inheritance + symmetric block filtering + 24h TTL."""
    if not is_story_active(trip, now_utc=now_utc):
        return False
    if viewer_id is not None and trip.user_id == viewer_id:
        return True
    if trip.user_id in blocked_ids:
        return False
    if trip.visibility == "private":
        return False
    if trip.visibility == "followers":
        return viewer_id is not None and trip.user_id in following_ids
    return trip.visibility == "public"


def project_story_payload(
    trip: Trip,
    *,
    author_handle: str | None,
    author_name: str,
    author_avatar_preset: str,
    media_assets: list[dict[str, Any]],
    earned_badges: list[dict[str, Any]],
    viewer_has_liked: bool,
    is_owner: bool,
    map_snapshot_url_resolver: Callable[[Trip], str | None] | None = None,
) -> dict[str, Any]:
    """Project a story via canonical `trips.projection` including `map_snapshot_url` and `expires_at`."""
    payload = project_trip_feed_item(
        trip,
        author_handle=author_handle,
        author_name=author_name,
        author_avatar_preset=author_avatar_preset,
        viewer_has_liked=viewer_has_liked,
        is_owner=is_owner,
        media_assets=media_assets,
        earned_badges=earned_badges,
        map_snapshot_url_resolver=map_snapshot_url_resolver,
    )
    payload["expires_at"] = compute_story_expires_at(trip.ended_at or trip.started_at).isoformat()
    return payload


__all__ = [
    "STORY_TTL_HOURS",
    "compute_story_expires_at",
    "is_story_active",
    "is_story_visible_to_viewer",
    "project_story_payload",
    "project_trip_story_as_pulse",
]
