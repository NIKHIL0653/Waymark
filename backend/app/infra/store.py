"""Thread-safe in-memory repository loaded from data/quests/ (zero hardcoded quests/badges)."""

from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import cast

from app.cli.seed_quests import BadgeSeedSpec, load_quest_packs
from app.core.logging import get_logger
from app.domain.models import (
    AccessType,
    ActivityItem,
    AuditLogEntry,
    AuthAccount,
    Badge,
    BadgeTier,
    CheckInNonce,
    CheckInRecord,
    CommentRecord,
    EmailOtpRecord,
    GallerySnap,
    LeagueMember,
    MediaAsset,
    MysteryState,
    NotificationRecord,
    PartyQuest,
    PulsePost,
    Quest,
    QuestDifficulty,
    QuestTrack,
    RefreshTokenRecord,
    ReportRecord,
    Spot,
    SpotNomination,
    TravelingRelic,
    Trip,
    TripCommentRecord,
    TripPoint,
    TripPointBatch,
    UserBadge,
    UserProfile,
)

_TIER_TO_LEGACY_RARITY: dict[str, str] = {
    "bronze": "common",
    "silver": "rare",
    "gold": "summit",
    "obsidian": "seasonal",
}


def _default_data_dir() -> Path:
    env_dir = os.environ.get("QUEST_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir)
    docker_dir = Path(__file__).resolve().parents[2] / "data" / "quests"
    if docker_dir.exists():
        return docker_dir
    return Path(__file__).resolve().parents[3] / "data" / "quests"


def _badge_from_spec(spec: BadgeSeedSpec, *, quest_id: str | None = None) -> Badge:
    meta = spec.design_metadata_json or {}
    accent = str(meta.get("accent_color", "#5848CC"))
    track_raw = str(meta.get("track", "city_micro"))
    track: QuestTrack = (
        cast(QuestTrack, track_raw)
        if track_raw in {"expedition", "city_micro", "seasonal", "anywhere"}
        else "city_micro"
    )
    tier: BadgeTier = (
        cast(BadgeTier, spec.tier)
        if spec.tier in {"bronze", "silver", "gold", "obsidian"}
        else "bronze"
    )
    legacy_rarity = _TIER_TO_LEGACY_RARITY.get(tier, "common")
    return Badge(
        id=spec.slug,
        slug=spec.slug,
        quest_id=quest_id,
        name=spec.name,
        subtitle=spec.description,
        icon=spec.emblem_key,
        rarity=legacy_rarity,  # type: ignore[arg-type]
        tier=tier,
        emblem_key=spec.emblem_key,
        asset_key=spec.asset_key,
        design_metadata_json=dict(meta),
        accent_color=accent,
        track=track,
    )


def _load_catalog_from_disk(data_dir: Path | None = None) -> tuple[dict[str, Quest], dict[str, Badge]]:
    logger = get_logger("store")
    target = data_dir or _default_data_dir()
    if not target.exists():
        logger.warning(
            "quest_catalog_dir_missing",
            data_dir=str(target),
            detail="Quest catalog directory does not exist; starting with 0 quests.",
        )
        return {}, {}
    packs = load_quest_packs(target)
    badges: dict[str, Badge] = {}
    quests: dict[str, Quest] = {}
    for pack in packs:
        for b_spec in pack.badges:
            b = _badge_from_spec(b_spec)
            badges[b.slug] = b
        for q_spec in pack.quests:
            qb = _badge_from_spec(q_spec.badge, quest_id=q_spec.slug)
            badges[qb.slug] = qb
            track: QuestTrack = (
                cast(QuestTrack, q_spec.track)
                if q_spec.track in {"expedition", "city_micro", "seasonal", "anywhere"}
                else "city_micro"
            )
            difficulty: QuestDifficulty = (
                cast(QuestDifficulty, q_spec.difficulty)
                if q_spec.difficulty in {"easy", "moderate", "hard", "extreme"}
                else "easy"
            )
            rules = dict(q_spec.rules_json or {})
            spots: list[Spot] = []
            for wp in q_spec.waypoints:
                badge_ref = wp.badge_slug if wp.badge_slug and wp.badge_slug in badges else qb.slug
                access_raw = wp.access_type
                access_type: AccessType = (
                    cast(AccessType, access_raw)
                    if access_raw in {"Public Outdoor", "Public Indoor", "Ticketed Public"}
                    else "Public Outdoor"
                )
                spots.append(
                    Spot(
                        id=wp.slug,
                        slug=wp.slug,
                        quest_id=q_spec.slug,
                        name=wp.name,
                        region=q_spec.region,
                        lat=wp.lat,
                        lng=wp.lng,
                        radius_meters=wp.radius_meters,
                        order_index=wp.order_index,
                        requires_photo=wp.requires_photo,
                        elevation_meters=wp.elevation_meters,
                        points=wp.points,
                        access_type=access_type,
                        recommended_hours=wp.recommended_hours,
                        safety_note=wp.safety_note,
                        badge_id=badge_ref,
                    )
                )
            quests[q_spec.slug] = Quest(
                id=q_spec.slug,
                slug=q_spec.slug,
                title=q_spec.title,
                subtitle=q_spec.description,
                region=q_spec.region,
                track=track,
                difficulty=difficulty,
                min_waypoints_required=q_spec.min_waypoints_required,
                is_ordered=q_spec.is_ordered,
                is_active=q_spec.is_active,
                valid_from=q_spec.valid_from,
                valid_until=q_spec.valid_until,
                xp_reward=q_spec.resolved_xp_reward(),
                allow_coop=q_spec.allow_coop,
                rules_json=rules,
                estimated_time=str(rules.get("estimated_time", "30-60 mins")),
                accent_color=str(rules.get("accent_color", "#5848CC")),
                badge_id=qb.slug,
                spots=spots,
            )
    if not quests:
        logger.warning(
            "quest_catalog_empty",
            data_dir=str(target),
            detail="Resolved quest catalog loaded 0 quests. Verify data/quests/ contents or QUEST_DATA_DIR.",
        )
    return quests, badges


class InMemoryStore:
    """Thread-safe repository storing users, data-driven quests, check-ins, snaps, and social feed."""

    def __init__(self, *, data_dir: Path | None = None) -> None:
        self.lock = threading.RLock()
        self.accounts_by_email: dict[str, AuthAccount] = {}
        self.profiles_by_id: dict[str, UserProfile] = {}
        self.handle_to_user_id: dict[str, str] = {}
        quests, badges = _load_catalog_from_disk(data_dir)
        self.badges: dict[str, Badge] = badges
        self.quests: dict[str, Quest] = quests
        self.nonces: dict[str, CheckInNonce] = {}
        self.email_otps: dict[str, EmailOtpRecord] = {}
        self.refresh_tokens: dict[str, RefreshTokenRecord] = {}
        self.follows_by_user: dict[str, set[str]] = {}
        self.blocks_by_user: dict[str, set[str]] = {}
        self.comments_by_post: dict[str, list[CommentRecord]] = {}
        self.notifications_by_user: dict[str, list[NotificationRecord]] = {}
        self.device_push_tokens_by_user: dict[str, dict[str, str]] = {}
        self.reports: list[ReportRecord] = []
        self.check_ins: list[CheckInRecord] = []
        self.user_badges: list[UserBadge] = []
        self.gallery_snaps: list[GallerySnap] = []
        self.media_assets: dict[str, MediaAsset] = {}
        self.activities: list[ActivityItem] = []
        self.audit_logs: list[AuditLogEntry] = []
        self.kudos_by_user: dict[str, set[str]] = {}
        self.bookmarks_by_user: dict[str, set[str]] = {}
        self.mystery_by_user: dict[str, MysteryState] = {}
        self.nominations: list[SpotNomination] = []
        self.relics: list[TravelingRelic] = []
        self.league_seed: list[LeagueMember] = []
        self.pulse_posts: list[PulsePost] = []
        self.party_quests: list[PartyQuest] = []
        self.trips: dict[str, Trip] = {}
        self.trip_points_by_trip: dict[str, dict[int, TripPoint]] = {}
        self.trip_point_batches: dict[str, TripPointBatch] = {}
        self.trip_likes_by_trip: dict[str, set[str]] = {}
        self.trip_comments_by_trip: dict[str, list[TripCommentRecord]] = {}
        self.trip_comment_index: dict[str, str] = {}
