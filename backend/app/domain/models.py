"""Pure Pydantic domain models (zero FastAPI/DB imports)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

TerrainPref = Literal["expedition", "city", "both"]
PulseVisibility = Literal["public_buffered", "friends_only", "private"]
QuestTrack = Literal["expedition", "city_micro", "seasonal", "anywhere"]
QuestDifficulty = Literal["easy", "moderate", "hard", "extreme"]
BadgeTier = Literal["bronze", "silver", "gold", "obsidian"]
AccessType = Literal["Public Outdoor", "Public Indoor", "Ticketed Public"]
TripVisibility = Literal["private", "followers", "public"]
TripStatus = Literal["recording", "processing", "published"]
MapSnapshotStatus = Literal["pending", "generating", "ready", "failed"]
MediaStatus = Literal["pending_upload", "processing", "ready", "failed"]


class AuthAccount(BaseModel):
    user_id: str
    email: str
    password_hash: str
    email_verified: bool = False
    created_at: datetime


class EmailOtpRecord(BaseModel):
    email: str
    code_hash: str
    purpose: Literal["verify_email", "login", "reset_password", "signup_pending"]
    expires_at: datetime
    attempts: int = 0
    consumed: bool = False
    last_sent_at: datetime


class RefreshTokenRecord(BaseModel):
    token_hash: str
    user_id: str
    device_label: str = "app"
    expires_at: datetime
    revoked_at: datetime | None = None
    created_at: datetime


class CommentRecord(BaseModel):
    id: str
    post_id: str
    user_id: str
    author_handle: str
    author_name: str
    body: str
    created_at: datetime
    deleted_at: datetime | None = None


class TripCommentRecord(BaseModel):
    id: str
    trip_id: str
    user_id: str
    author_handle: str | None = None
    author_name: str
    body: str
    created_at: datetime
    deleted_at: datetime | None = None


class NotificationRecord(BaseModel):
    id: str
    recipient_id: str
    actor_id: str | None = None
    kind: Literal["kudos", "like", "comment", "follow", "badge", "badge_earned", "squad_invite"]
    entity_id: str | None = None
    title: str
    payload_json: dict[str, Any] = Field(default_factory=dict)
    read_at: datetime | None = None
    created_at: datetime


class ReportRecord(BaseModel):
    id: str
    reporter_id: str
    target_kind: Literal["trip", "post", "comment", "user"]
    target_id: str
    reason: str
    details: str = ""
    status: Literal["open", "reviewed", "actioned", "dismissed"] = "open"
    created_at: datetime


class UserProfile(BaseModel):
    id: str
    handle: str | None = None
    display_name: str
    avatar_preset_id: str = "pine_compass"
    avatar_data_url: str | None = None
    bio: str = ""
    macro_region: str = "Global / Traveling"
    home_lat: float | None = None
    home_lng: float | None = None
    terrain_pref: TerrainPref = "both"
    birth_year: int | None = None
    activity_interests: list[str] = Field(default_factory=list)
    pulse_visibility: PulseVisibility = "public_buffered"
    show_exact_gps: Literal[False] = False
    total_points: int = 0
    explorer_level: int = 1
    xp: int = 0
    level: int = 1
    country_code: str | None = None
    current_streak_weeks: int = 0
    onboarding_completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None = None


class Badge(BaseModel):
    id: str
    slug: str = ""
    quest_id: str | None = None
    name: str
    subtitle: str
    icon: str
    rarity: Literal["common", "rare", "summit", "seasonal"] = "common"
    tier: BadgeTier = "bronze"
    emblem_key: str = "footprint"
    asset_key: str | None = None
    design_metadata_json: dict[str, object] = Field(default_factory=dict)
    accent_color: str = "#5848CC"
    track: QuestTrack = "city_micro"


class Spot(BaseModel):
    id: str
    slug: str = ""
    quest_id: str
    name: str
    region: str
    lat: float
    lng: float
    radius_meters: int = Field(default=100, ge=10, le=5000)
    order_index: int = Field(default=0, ge=0)
    requires_photo: bool = False
    elevation_meters: int = 0
    points: int = 50
    access_type: AccessType = "Public Outdoor"
    recommended_hours: str = "Daylight Only"
    safety_note: str = "Stay on marked public paths."
    badge_id: str


class Quest(BaseModel):
    id: str
    slug: str = ""
    title: str
    subtitle: str
    region: str
    track: QuestTrack
    difficulty: Literal["Easy", "Moderate", "Challenging", "easy", "moderate", "hard", "extreme"] = "easy"
    min_waypoints_required: int = Field(default=1, ge=1)
    is_ordered: bool = False
    is_active: bool = True
    valid_from: datetime | None = None
    valid_until: datetime | None = None
    xp_reward: int = Field(default=50, ge=0)
    allow_coop: bool = True
    rules_json: dict[str, object] = Field(default_factory=dict)
    estimated_time: str = "30-60 mins"
    accent_color: str = "#5848CC"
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
    trip_id: str | None = None
    exif_stripped: bool = True
    captured_at_bucket: str


class MediaAsset(BaseModel):
    id: str
    owner_user_id: str
    content_type: str
    size_bytes: int = Field(ge=1)
    raw_object_key: str
    trip_id: str | None = None
    spot_id: str | None = None
    captured_at: datetime | None = None
    status: MediaStatus = "pending_upload"
    variants: dict[str, str] = Field(default_factory=dict)
    exif_stripped_at: datetime | None = None
    error_code: str | None = None
    created_at: datetime
    updated_at: datetime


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
    visited_spots: list[str] = Field(default_factory=list)
    quest_completed: bool = False
    caption: str
    image_url: str | None = None
    route_points: list[list[float]] = Field(default_factory=list)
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


class MysteryNote(BaseModel):
    id: str
    from_label: str
    body: str
    sent_at_bucket: str


class MysteryState(BaseModel):
    pair_id: str
    stage: int = Field(default=1, ge=0, le=5)
    reveal_percent: int = Field(default=20, ge=0, le=100)
    buddy_alias: str = "Shadow Explorer"
    macro_region: str = "Kyoto, JP"
    timezone_band: str = "UTC+9"
    terrain_vibe: str = "Dawn ridges & quiet temples"
    whisper: str = "Your buddy just cleared a mini quest in their region."
    note_tokens: int = Field(default=1, ge=0)
    voice_tokens: int = Field(default=0, ge=0)
    notes: list[MysteryNote] = Field(default_factory=list)
    mutual_revealed: bool = False


class SpotNomination(BaseModel):
    id: str
    user_id: str
    name: str
    region: str
    access_type: AccessType
    recommended_hours: str
    rationale: str
    status: Literal["pending_review", "rejected_safety", "approved"]
    safety_reason: str = ""
    submitted_at_bucket: str


class RelicStamp(BaseModel):
    explorer_handle: str
    macro_region: str
    note: str
    stamped_at_bucket: str


class TravelingRelic(BaseModel):
    id: str
    name: str
    origin_region: str
    description: str
    icon: str
    current_region: str
    stamps: list[RelicStamp] = Field(default_factory=list)


class LeagueMember(BaseModel):
    handle: str
    display_name: str
    region: str
    points: int
    is_me: bool = False


class TripPoint(BaseModel):
    id: str
    trip_id: str
    seq: int = Field(ge=0)
    recorded_at: datetime
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    elevation_m: float = 0.0
    accuracy_m: float | None = Field(default=None, ge=0.0)
    speed_mps: float | None = Field(default=None, ge=0.0)


class TripPointBatch(BaseModel):
    client_batch_id: str
    trip_id: str
    received_at: datetime


class Trip(BaseModel):
    id: str
    user_id: str
    title: str
    description: str | None = None
    client_trip_id: str | None = None
    visibility: TripVisibility = "private"
    share_to_stories: bool = False
    status: TripStatus = "recording"
    feed_polyline: str | None = None
    detail_polyline: str | None = None
    map_snapshot_key: str | None = None
    map_snapshot_status: MapSnapshotStatus = "pending"
    distance_m: float = 0.0
    elevation_gain_m: float = 0.0
    started_at: datetime
    ended_at: datetime | None = None
    quest_evaluated_at: datetime | None = None
    quest_eval_claimed_at: datetime | None = None
    like_count: int = 0
    comment_count: int = 0
