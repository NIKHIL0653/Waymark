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
    GallerySnap,
    PartyQuest,
    PulsePost,
    Quest,
    Spot,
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
    ]
    return {b.id: b for b in items}


def _build_seed_quests() -> dict[str, Quest]:
    q_himachal = Quest(
        id="q_himachal_ridge",
        title="Ridge Runners of Himachal",
        subtitle="Classic alpine ridge climb from McLeod Ganj to Triund meadow.",
        region="Himachal Pradesh, IN",
        track="expedition",
        difficulty="Moderate",
        estimated_time="4–6 hrs",
        accent_color="#2AA876",
        badge_id="bdg_triund",
        spots=[
            Spot(
                id="sp_gallu_gate",
                quest_id="q_himachal_ridge",
                name="Gallu Devi Trailhead Gate",
                region="Himachal Pradesh, IN",
                lat=32.2533,
                lng=76.3326,
                radius_meters=120,
                elevation_meters=2090,
                points=150,
                access_type="Public Outdoor",
                recommended_hours="Daylight Only",
                safety_note="Public trailhead approach. Start before 11:00 AM.",
                badge_id="bdg_pine_pass",
            ),
            Spot(
                id="sp_magic_view",
                quest_id="q_himachal_ridge",
                name="Magic View Ridge Rest",
                region="Himachal Pradesh, IN",
                lat=32.2571,
                lng=76.3422,
                radius_meters=120,
                elevation_meters=2450,
                points=200,
                access_type="Public Outdoor",
                recommended_hours="Daylight Only",
                safety_note="Stay clear of cliff edges during wind gusts.",
                badge_id="bdg_pine_pass",
            ),
            Spot(
                id="sp_triund_top",
                quest_id="q_himachal_ridge",
                name="Triund Summit Overlook",
                region="Himachal Pradesh, IN",
                lat=32.2602,
                lng=76.3511,
                radius_meters=150,
                elevation_meters=2850,
                points=350,
                access_type="Public Outdoor",
                recommended_hours="Daylight Only",
                safety_note="Open meadow summit. Carry water & warm layer.",
                badge_id="bdg_triund",
            ),
        ],
    )

    q_city = Quest(
        id="q_lisbon_golden",
        title="City Golden Hour Circuit",
        subtitle="A 60-minute urban loop: indie coffee, terrace viewpoint & riverside walk.",
        region="Lisbon, PT",
        track="city_micro",
        difficulty="Easy",
        estimated_time="45–75 mins",
        accent_color="#E5A93C",
        badge_id="bdg_sunset_pier",
        spots=[
            Spot(
                id="sp_roaster_corner",
                quest_id="q_lisbon_golden",
                name="Old Quarter Coffee Roaster",
                region="Lisbon, PT",
                lat=38.7117,
                lng=-9.1393,
                radius_meters=60,
                elevation_meters=35,
                points=50,
                access_type="Public Indoor",
                recommended_hours="08:00–19:00",
                safety_note="Sidewalk entrance; public cafe access.",
                badge_id="bdg_golden_cafe",
            ),
            Spot(
                id="sp_miradouro_deck",
                quest_id="q_lisbon_golden",
                name="Miradouro Sunset Terrace",
                region="Lisbon, PT",
                lat=38.7155,
                lng=-9.1304,
                radius_meters=60,
                elevation_meters=92,
                points=75,
                access_type="Public Outdoor",
                recommended_hours="06:00–22:00",
                safety_note="Well-lit public overlook with guardrails.",
                badge_id="bdg_sunset_pier",
            ),
        ],
    )

    q_seasonal = Quest(
        id="q_solstice_drop",
        title="Solstice Sunrise Drop",
        subtitle="Limited-window seasonal challenge — vault the Solstice Dawn enamel pin.",
        region="Global",
        track="seasonal",
        difficulty="Easy",
        estimated_time="30 mins",
        accent_color="#A78BFA",
        badge_id="bdg_solstice",
        spots=[
            Spot(
                id="sp_dawn_park",
                quest_id="q_solstice_drop",
                name="Any Verified Sunrise Overlook",
                region="Global",
                lat=19.0760,
                lng=72.8777,
                radius_meters=150,
                elevation_meters=20,
                points=120,
                access_type="Public Outdoor",
                recommended_hours="Dawn / Daylight",
                safety_note="Stick to open, lit public parks or waterfronts.",
                badge_id="bdg_solstice",
            ),
        ],
    )

    q_anywhere = Quest(
        id="q_anywhere_day1",
        title="First Footstep (Anywhere)",
        subtitle="Works in any city on Earth — unlock your first Waymark pin today.",
        region="Global",
        track="anywhere",
        difficulty="Easy",
        estimated_time="15–30 mins",
        accent_color="#38BDF8",
        badge_id="bdg_anywhere_spark",
        spots=[
            Spot(
                id="sp_local_park",
                quest_id="q_anywhere_day1",
                name="Local Public Park Entrance",
                region="Global",
                lat=12.9716,
                lng=77.5946,
                radius_meters=150,
                elevation_meters=920,
                points=60,
                access_type="Public Outdoor",
                recommended_hours="Daylight Only",
                safety_note="Use a public sidewalk, park gate, or plaza.",
                badge_id="bdg_anywhere_spark",
            ),
            Spot(
                id="sp_corner_brew",
                quest_id="q_anywhere_day1",
                name="Neighborhood Cafe Stop",
                region="Global",
                lat=12.9750,
                lng=77.6050,
                radius_meters=80,
                elevation_meters=915,
                points=50,
                access_type="Public Indoor",
                recommended_hours="Venue Hours",
                safety_note="Public storefront doorway only.",
                badge_id="bdg_golden_cafe",
            ),
        ],
    )

    return {q.id: q for q in (q_himachal, q_city, q_seasonal, q_anywhere)}


class InMemoryStore:
    """Thread-safe repository storing users, quests, check-ins, snaps, and social feed."""
    # shortcut: in-memory state resets on restart and is single-process; swap to Supabase Postgres/PostGIS + Alembic before public launch.

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.accounts_by_email: dict[str, AuthAccount] = {}
        self.profiles_by_id: dict[str, UserProfile] = {}
        self.handle_to_user_id: dict[str, str] = {}
        self.badges: dict[str, Badge] = _build_seed_badges()
        self.quests: dict[str, Quest] = _build_seed_quests()
        self.nonces: dict[str, CheckInNonce] = {}
        self.check_ins: list[CheckInRecord] = []
        self.user_badges: list[UserBadge] = []
        self.gallery_snaps: list[GallerySnap] = []
        self.activities: list[ActivityItem] = []
        self.audit_logs: list[AuditLogEntry] = []
        self.kudos_by_user: dict[str, set[str]] = {}
        self.bookmarks_by_user: dict[str, set[str]] = {}

        now = _utcnow()
        self.pulse_posts: list[PulsePost] = [
            PulsePost(
                id="pp_maya_triund",
                user_id="seed_maya",
                author_handle="maya_trails",
                author_name="Maya K.",
                author_avatar_preset="amber_summit",
                quest_id="q_himachal_ridge",
                quest_title="Ridge Runners of Himachal",
                spot_name="Triund Summit Overlook",
                region="Himachal Pradesh, IN",
                badge_icon="mountain",
                badge_name="Triund Ridge",
                points_awarded=350,
                elevation_label="2,850m",
                quest_progress="3 / 3 cleared",
                caption="Cleared the clouds just before golden hour. Steep final ridge — worth every switchback.",
                image_url=None,
                feed_scope="global",
                kudos_count=148,
                created_at=now - timedelta(hours=2),
            ),
            PulsePost(
                id="pp_leo_lisbon",
                user_id="seed_leo",
                author_handle="leo_roams",
                author_name="Leo T.",
                author_avatar_preset="midnight_lantern",
                quest_id="q_lisbon_golden",
                quest_title="City Golden Hour Circuit",
                spot_name="Miradouro Sunset Terrace",
                region="Lisbon, PT",
                badge_icon="sunset",
                badge_name="Golden Overlook",
                points_awarded=75,
                elevation_label="92m",
                quest_progress="2 / 2 cleared",
                caption="Quick after-work city micro-quest with two friends. Coffee + sunset lock!",
                image_url=None,
                feed_scope="following",
                kudos_count=64,
                created_at=now - timedelta(hours=5),
            ),
            PulsePost(
                id="pp_arjun_solstice",
                user_id="seed_arjun",
                author_handle="arjun_peaks",
                author_name="Arjun R.",
                author_avatar_preset="pine_compass",
                quest_id="q_solstice_drop",
                quest_title="Solstice Sunrise Drop",
                spot_name="Any Verified Sunrise Overlook",
                region="Bengaluru, IN",
                badge_icon="sun",
                badge_name="Solstice Dawn",
                points_awarded=120,
                elevation_label="920m",
                quest_progress="1 / 1 cleared",
                caption="6:05 AM park walk before the city woke up. Vaulted the seasonal pin!",
                image_url=None,
                feed_scope="near_you",
                kudos_count=39,
                created_at=now - timedelta(days=1),
            ),
        ]

        self.party_quests: list[PartyQuest] = [
            PartyQuest(
                id="pty_weekend_ridge",
                title="Weekend Ridge Squad",
                quest_id="q_himachal_ridge",
                region="Himachal Pradesh, IN",
                mode="async_relay",
                members=["maya_trails", "leo_roams", "arjun_peaks"],
                cleared_spots=2,
                total_spots=3,
                invite_code="WAYMARK-RIDGE-42",
            ),
            PartyQuest(
                id="pty_coffee_hop",
                title="Sunday Espresso Crew",
                quest_id="q_lisbon_golden",
                region="Lisbon, PT",
                mode="together",
                members=["leo_roams", "sara_maps"],
                cleared_spots=1,
                total_spots=2,
                invite_code="WAYMARK-CAFE-09",
            ),
        ]
