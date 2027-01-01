"""Single canonical TripProjection helper shared by Feed, Profiles, Stories, and Detail."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any

from app.domain.models import Badge, PulsePost, Trip, TripCommentRecord
from app.domain.privacy import (
    PrivacySanitizer,
    _decode_encoded_polyline,
    bucket_relative_time,
)
from app.infra.store import InMemoryStore


def resolve_author_info(store: InMemoryStore, user_id: str) -> tuple[str | None, str, str]:
    with store.lock:
        profile = store.profiles_by_id.get(user_id)
    if profile is None:
        return None, "Explorer", "pine_compass"
    return profile.handle, profile.display_name, profile.avatar_preset_id


def resolve_badges_from_store(store: InMemoryStore, badge_ids: Sequence[str]) -> list[dict[str, Any]]:
    resolved: list[dict[str, Any]] = []
    with store.lock:
        for bid in badge_ids:
            badge: Badge | None = store.badges.get(bid)
            if badge is None:
                continue
            resolved.append(
                {
                    "id": badge.id,
                    "slug": badge.slug or badge.id,
                    "quest_id": badge.quest_id,
                    "name": badge.name,
                    "subtitle": badge.subtitle,
                    "description": badge.subtitle,
                    "icon": badge.icon,
                    "rarity": badge.rarity,
                    "tier": badge.tier,
                    "emblem_key": badge.emblem_key,
                    "asset_key": badge.asset_key,
                    "design_metadata_json": dict(badge.design_metadata_json),
                    "accent_color": badge.accent_color,
                    "track": badge.track,
                }
            )
    return resolved


def project_trip_feed_item(
    trip: Trip,
    *,
    author_handle: str | None,
    author_name: str,
    author_avatar_preset: str = "pine_compass",
    viewer_has_liked: bool = False,
    is_owner: bool = False,
    media_assets: list[dict[str, Any]] | None = None,
    earned_badges: list[dict[str, Any]] | None = None,
    map_snapshot_url_resolver: Callable[[Trip], str | None] | None = None,
    map_snapshot_url: str | None = None,
) -> dict[str, Any]:
    """Canonical sanitized Trip feed projection used by Feed, Own Profile, Other Profile, and Stories."""
    resolved_snapshot_url = (
        map_snapshot_url
        if map_snapshot_url is not None
        else (map_snapshot_url_resolver(trip) if map_snapshot_url_resolver is not None else None)
    )
    return PrivacySanitizer.sanitize_trip_feed_item(
        trip,
        author_handle=author_handle,
        author_name=author_name,
        author_avatar_preset=author_avatar_preset,
        viewer_has_liked=viewer_has_liked,
        is_owner=is_owner,
        media_assets=media_assets,
        earned_badges=earned_badges,
        map_snapshot_url=resolved_snapshot_url,
    )


def project_trip_detail(
    trip: Trip,
    *,
    author_handle: str | None,
    author_name: str,
    author_avatar_preset: str = "pine_compass",
    is_owner: bool = False,
    media_assets: list[dict[str, Any]] | None = None,
    earned_badges: list[dict[str, Any]] | None = None,
    map_snapshot_url_resolver: Callable[[Trip], str | None] | None = None,
    map_snapshot_url: str | None = None,
) -> dict[str, Any]:
    """Canonical sanitized Trip detail projection."""
    resolved_snapshot_url = (
        map_snapshot_url
        if map_snapshot_url is not None
        else (map_snapshot_url_resolver(trip) if map_snapshot_url_resolver is not None else None)
    )
    return PrivacySanitizer.sanitize_trip_detail(
        trip,
        author_handle=author_handle,
        author_name=author_name,
        author_avatar_preset=author_avatar_preset,
        is_owner=is_owner,
        media_assets=media_assets,
        earned_badges=earned_badges,
        map_snapshot_url=resolved_snapshot_url,
    )


def project_trip_comment(
    store: InMemoryStore,
    record: TripCommentRecord,
) -> dict[str, Any]:
    handle = record.author_handle
    name = record.author_name
    if handle is None and name == "Explorer":
        handle, name, _ = resolve_author_info(store, record.user_id)
    return PrivacySanitizer.sanitize_comment(
        {
            "id": record.id,
            "trip_id": record.trip_id,
            "user_id": record.user_id,
            "author_handle": handle,
            "author_name": name,
            "body": record.body,
            "time_bucket": bucket_relative_time(record.created_at),
        }
    )


def project_trip_story_as_pulse(
    trip: Trip,
    *,
    author_handle: str | None,
    author_name: str,
    author_avatar_preset: str,
    media_assets: list[dict[str, Any]],
    earned_badges: list[dict[str, Any]],
    liked_by_me: bool,
) -> dict[str, Any]:
    """Project a canonical 24h trip story into the PulsePostModel contract."""
    exposed_polyline = trip.detail_polyline or trip.feed_polyline
    route_points = _decode_encoded_polyline(exposed_polyline) if exposed_polyline else []
    first_image = (
        (
            media_assets[0].get("feed_url")
            or media_assets[0].get("thumb_url")
            or media_assets[0].get("full_url")
        )
        if media_assets
        else None
    )
    primary_badge = earned_badges[0] if earned_badges else None
    post = PulsePost(
        id=trip.id,
        user_id=trip.user_id,
        author_handle=author_handle or f"explorer_{trip.user_id[:8]}",
        author_name=author_name,
        author_avatar_preset=author_avatar_preset,
        quest_id=str(primary_badge["quest_id"]) if primary_badge else f"trip:{trip.id}",
        quest_title=trip.title,
        spot_name=trip.title,
        region=f"{round(trip.distance_m / 1000.0, 1)} km",
        badge_icon=str(primary_badge["icon"]) if primary_badge else "compass",
        badge_name=str(primary_badge["name"]) if primary_badge else "",
        points_awarded=0,
        elevation_label=f"{round(trip.elevation_gain_m)} m",
        quest_progress="1/1" if primary_badge else "",
        visited_spots=[trip.title],
        quest_completed=bool(primary_badge),
        caption=trip.description or "",
        image_url=str(first_image) if first_image else None,
        route_points=route_points,
        feed_scope="global" if trip.visibility == "public" else "following",
        kudos_count=trip.like_count,
        created_at=trip.started_at,
    )
    return PrivacySanitizer.sanitize_pulse_post(
        post,
        liked_by_me=liked_by_me,
        bookmarked_by_me=False,
    )
