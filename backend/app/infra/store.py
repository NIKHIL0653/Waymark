"""Thread-safe in-memory repository seeded with realistic Waymark data."""

from __future__ import annotations

import threading
from datetime import datetime, timedelta, timezone

from app.domain.models import (
    ActivityItem,
    AuditLogEntry,
    AuthAccount,
    Badge,
    CheckInNonce,
    CheckInRecord,
    CommentRecord,
    EmailOtpRecord,
    GallerySnap,
    LeagueMember,
    MysteryState,
    NotificationRecord,
    PartyQuest,
    PulsePost,
    Quest,
    RefreshTokenRecord,
    RelicStamp,
    ReportRecord,
    Spot,
    SpotNomination,
    TravelingRelic,
    UserBadge,
    UserProfile,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _build_seed_badges() -> dict[str, Badge]:
    items = [
        Badge(
            id="bdg_triund",
            name="Triund Ridge",
            subtitle="2,850m Summit Stamp",
            icon="mountain",
            rarity="summit",
            accent_color="#E5A93C",
            track="expedition",
        ),
        Badge(
            id="bdg_pine_pass",
            name="Pine Switchbacks",
            subtitle="Alpine Forest Checkpoint",
            icon="trees",
            rarity="rare",
            accent_color="#2AA876",
            track="expedition",
        ),
        Badge(
            id="bdg_golden_cafe",
            name="First Roast",
            subtitle="City Micro-Quest Pin",
            icon="coffee",
            rarity="common",
            accent_color="#E5A93C",
            track="city_micro",
        ),
        Badge(
            id="bdg_sunset_pier",
            name="Golden Overlook",
            subtitle="Coastal Sunset Stamp",
            icon="sunset",
            rarity="rare",
            accent_color="#F08A5D",
            track="city_micro",
        ),
        Badge(
            id="bdg_solstice",
            name="Solstice Dawn",
            subtitle="Limited Seasonal Drop",
            icon="sun",
            rarity="seasonal",
            accent_color="#A78BFA",
            track="seasonal",
        ),
        Badge(
            id="bdg_anywhere_spark",
            name="First Footstep",
            subtitle="Global Day-1 Pin",
            icon="compass",
            rarity="common",
            accent_color="#2AA876",
            track="anywhere",
        ),
        Badge(
            id="bdg_squad_clear",
            name="Party Trailblazer",
            subtitle="Co-op Async Relay Clear",
            icon="users",
            rarity="rare",
            accent_color="#38BDF8",
            track="expedition",
        ),
        Badge(
            id="bdg_neighbourhood",
            name="Neighbourhood Explorer",
            subtitle="Local Quest Verified",
            icon="map-pin",
            rarity="rare",
            accent_color="#5B4BD5",
            track="city_micro",
        ),
        Badge(
            id="bdg_kirana",
            name="Kirana Regular",
            subtitle="Sanjay Kirana Store Check-in",
            icon="compass",
            rarity="common",
            accent_color="#8B7BEA",
            track="city_micro",
        ),
        Badge(
            id="bdg_sminka",
            name="Fresh Cut",
            subtitle="Sminka Salon Check-in",
            icon="sparkles",
            rarity="common",
            accent_color="#5B4BD5",
            track="city_micro",
        ),
    ]
    return {b.id: b for b in items}


def _build_seed_quests() -> dict[str, Quest]:
    q_neighbourhood = Quest(
        id="q_neighbourhood",
        title="Neighbourhood Quest",
        subtitle="Visit Sanjay Kirana Store and Sminka on Picnic Garden Rd. Add photos for +15% bonus points.",
        region="Picnic Garden, Kolkata, IN",
        track="city_micro",
        difficulty="Easy",
        estimated_time="15–30 mins",
        accent_color="#5B4BD5",
        badge_id="bdg_neighbourhood",
        spots=[
            Spot(
                id="sp_sanjay_kirana",
                quest_id="q_neighbourhood",
                name="Sanjay Kirana Store",
                region="Picnic Garden, Kolkata, IN",
                lat=22.527571,
                lng=88.388681,
                radius_meters=15,
                elevation_meters=9,
                points=100,
                access_type="Public Outdoor",
                recommended_hours="07:00–22:00",
                safety_note="Public storefront on Picnic Garden Rd, opposite Sugam Habitat.",
                badge_id="bdg_kirana",
            ),
            Spot(
                id="sp_sminka",
                quest_id="q_neighbourhood",
                name="Sminka",
                region="Picnic Garden, Kolkata, IN",
                lat=22.52762,
                lng=88.38848,
                radius_meters=15,
                elevation_meters=9,
                points=100,
                access_type="Public Indoor",
                recommended_hours="09:00–21:00",
                safety_note="Sminka Family Salon right beside Sanjay Kirana Store.",
                badge_id="bdg_sminka",
            ),
        ],
    )

    return {q_neighbourhood.id: q_neighbourhood}


class InMemoryStore:
    """Thread-safe repository storing users, quests, check-ins, snaps, and social feed."""
    # shortcut: in-memory state resets on restart and is single-process; swap to Cloud SQL Postgres/PostGIS adapter (app/infra/postgres.py) before external users.

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.accounts_by_email: dict[str, AuthAccount] = {}
        self.profiles_by_id: dict[str, UserProfile] = {}
        self.handle_to_user_id: dict[str, str] = {}
        self.badges: dict[str, Badge] = _build_seed_badges()
        self.quests: dict[str, Quest] = _build_seed_quests()
        self.nonces: dict[str, CheckInNonce] = {}
        self.email_otps: dict[str, EmailOtpRecord] = {}
        self.refresh_tokens: dict[str, RefreshTokenRecord] = {}
        self.follows_by_user: dict[str, set[str]] = {}
        self.blocks_by_user: dict[str, set[str]] = {}
        self.comments_by_post: dict[str, list[CommentRecord]] = {}
        self.notifications_by_user: dict[str, list[NotificationRecord]] = {}
        self.reports: list[ReportRecord] = []
        self.check_ins: list[CheckInRecord] = []
        self.user_badges: list[UserBadge] = []
        self.gallery_snaps: list[GallerySnap] = []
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
