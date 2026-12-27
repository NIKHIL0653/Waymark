"""Pure Pydantic domain models (zero FastAPI/DB imports)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

TerrainPref = Literal["expedition", "city", "both"]
PulseVisibility = Literal["public_buffered", "friends_only", "private"]
QuestTrack = Literal["expedition", "city_micro", "seasonal", "anywhere"]
AccessType = Literal["Public Outdoor", "Public Indoor", "Ticketed Public"]


class AuthAccount(BaseModel):
    user_id: str
    email: str
    password_hash: str
    created_at: datetime


class UserProfile(BaseModel):
    id: str
    handle: str | None = None
    display_name: str
    avatar_preset_id: str = "pine_compass"
    avatar_data_url: str | None = None
    bio: str = ""
    macro_region: str = "Global / Traveling"
    terrain_pref: TerrainPref = "both"
    pulse_visibility: PulseVisibility = "public_buffered"
    show_exact_gps: Literal[False] = False
    total_points: int = 0
    explorer_level: int = 1
    current_streak_weeks: int = 1
    onboarding_completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None = None


class Badge(BaseModel):
    id: str
    name: str
    subtitle: str
    icon: str
    rarity: Literal["common", "rare", "summit", "seasonal"]
    accent_color: str
    track: QuestTrack


class Spot(BaseModel):
    id: str
    quest_id: str
    name: str
    region: str
    lat: float
    lng: float
    radius_meters: int = Field(default=100, ge=25, le=250)
    elevation_meters: int = 0
    points: int = 50
    access_type: AccessType = "Public Outdoor"
    recommended_hours: str = "Daylight Only"
    safety_note: str = "Stay on marked public paths."
    badge_id: str


class Quest(BaseModel):
    id: str
    title: str
    subtitle: str
    region: str
    track: QuestTrack
    difficulty: Literal["Easy", "Moderate", "Challenging"]
    estimated_time: str
    accent_color: str
    badge_id: str
    spots: list[Spot]


class CheckInNonce(BaseModel):
    nonce: str
    user_id: str
    quest_id: str
    spot_id: str
    expires_at: datetime
    used: bool = False


class GallerySnap(BaseModel):
    id: str
    user_id: str
    quest_id: str
    quest_title: str
    spot_id: str
    spot_name: str
    badge_icon: str
    badge_name: str
    image_data_url: str
    exif_stripped: bool = True
    captured_at_bucket: str


class UserBadge(BaseModel):
    id: str
    user_id: str
    badge: Badge
    quest_id: str
    spot_id: str
    earned_at_bucket: str
    points_awarded: int


class CheckInRecord(BaseModel):
    id: str
    user_id: str
    quest_id: str
    spot_id: str
    spot_name: str
    region: str
    lat_raw: float
    lng_raw: float
    accuracy_meters: float
    altitude_raw: float | None = None
    points_awarded: int
    snap_bonus_points: int = 0
    created_at: datetime


class PulsePost(BaseModel):
    id: str
    user_id: str
    author_handle: str
    author_name: str
    author_avatar_preset: str
    quest_id: str
    quest_title: str
    spot_name: str
    region: str
    badge_icon: str
    badge_name: str
    points_awarded: int
    elevation_label: str
    quest_progress: str
    caption: str
    image_url: str | None = None
    feed_scope: Literal["global", "following", "near_you"] = "global"
    kudos_count: int = 0
    created_at: datetime


class PartyQuest(BaseModel):
    id: str
    title: str
    quest_id: str
    region: str
    mode: Literal["async_relay", "together"]
    members: list[str]
    cleared_spots: int
    total_spots: int
    invite_code: str


class ActivityItem(BaseModel):
    id: str
    user_id: str
    kind: Literal["check_in", "badge", "quest_complete", "profile", "streak"]
    title: str
    subtitle: str
    points_delta: int = 0
    created_at: datetime


class AuditLogEntry(BaseModel):
    id: str
    actor_user_id_hash: str
    action: str
    request_id: str
    created_at: datetime
