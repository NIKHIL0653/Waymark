"""Strict Pydantic v2 request/response schemas and API envelope."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Generic, Literal

from pydantic import BaseModel, Field, field_validator
from typing_extensions import TypeVar

from app.domain.models import (
    AccessType,
    MediaStatus,
    PulseVisibility,
    TerrainPref,
    TripStatus,
    TripVisibility,
)
from app.domain.validators import validate_strong_password

MAX_BASE64_IMAGE_CHARS = 3_000_000
Base64ImageStr = Annotated[str, Field(max_length=MAX_BASE64_IMAGE_CHARS)]


T = TypeVar("T", default=Any)


class ApiEnvelope(BaseModel, Generic[T]):
    ok: bool
    data: T | None = None
    error: dict[str, str] | None = None
    request_id: str


class SignupRequestOtpBody(BaseModel):
    email: str = Field(min_length=5, max_length=160)


class SignupVerifyOtpBody(BaseModel):
    email: str = Field(min_length=5, max_length=160)
    otp: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(default="", max_length=40)


class SignupRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=40)

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, v: str) -> str:
        return validate_strong_password(v)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=1, max_length=128)


class OAuthLoginRequest(BaseModel):
    provider: Literal["google", "apple"]
    id_token: str = Field(min_length=20, max_length=4096)
    display_name: str | None = Field(default=None, max_length=40)


class EmailOtpSendRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    purpose: Literal["verify_email", "login", "reset_password"] = "verify_email"


class EmailOtpVerifyRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    purpose: Literal["verify_email", "login", "reset_password"] = "verify_email"


class PasswordResetRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_new_password_strength(cls, v: str) -> str:
        return validate_strong_password(v)


class RefreshTokenRequest(BaseModel):
    refresh_token: str = Field(min_length=16, max_length=256)


class CommentCreateRequest(BaseModel):
    body: str = Field(min_length=1, max_length=400)


class ReportCreateRequest(BaseModel):
    target_kind: Literal["trip", "post", "comment", "user"]
    target_id: str = Field(min_length=1, max_length=128)
    reason: str = Field(min_length=2, max_length=40)
    details: str = Field(default="", max_length=300)


class UpdateProfileRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=40)
    handle: str | None = Field(default=None, min_length=3, max_length=24)
    bio: str | None = Field(default=None, max_length=160)
    macro_region: str | None = Field(default=None, min_length=1, max_length=60)
    avatar_preset_id: str | None = Field(default=None, min_length=1, max_length=40)
    terrain_pref: TerrainPref | None = None
    pulse_visibility: PulseVisibility | None = None


class UserProfileDetailDto(BaseModel):
    profile: dict[str, Any]
    level_progress: dict[str, Any]
    followers_count: int = 0
    following_count: int = 0
    activity_count: int = 0
    total_activities: int = 0
    total_distance_m: float = 0.0
    is_following: bool = False
    is_blocked: bool = False
    is_self: bool = False
    is_own_profile: bool = False
    progress: dict[str, Any] = Field(default_factory=dict)
    badges: list[dict[str, Any]] = Field(default_factory=list)
    trophy_case: list[dict[str, Any]] = Field(default_factory=list)
    ongoing_quests: list[dict[str, Any]] = Field(default_factory=list)
    trips: list[dict[str, Any]] = Field(default_factory=list)
    gallery: list[dict[str, Any]] = Field(default_factory=list)


class JoinPartyRequest(BaseModel):
    invite_code: str = Field(min_length=3, max_length=40)


class OnboardingRequest(BaseModel):
    handle: str = Field(min_length=3, max_length=24)
    display_name: str = Field(min_length=1, max_length=40)
    avatar_preset_id: str = "pine_compass"
    macro_region: str = "Global / Traveling"
    home_lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    home_lng: float | None = Field(default=None, ge=-180.0, le=180.0)
    birth_year: int | None = Field(default=None, ge=1920, le=2020)
    activity_interests: list[str] = Field(default_factory=list, max_length=12)
    terrain_pref: TerrainPref = "both"
    bio: str = Field(default="", max_length=160)
    pulse_visibility: PulseVisibility = "public_buffered"
    avatar_base64: str | None = Field(default=None, max_length=MAX_BASE64_IMAGE_CHARS)


class CheckInIntentRequest(BaseModel):
    quest_id: str = Field(min_length=1)
    spot_id: str = Field(min_length=1)


class CompleteCheckInRequest(BaseModel):
    nonce: str = Field(min_length=8)
    quest_id: str = Field(min_length=1)
    spot_id: str = Field(min_length=1)
    lat: float = Field(default=0.0, ge=-90.0, le=90.0)
    lng: float = Field(default=0.0, ge=-180.0, le=180.0)
    accuracy_meters: float = Field(default=12.0, ge=0.0, le=500.0)
    is_mock_location: bool = False
    simulate_at_spot: bool = False
    snap_base64: str | None = Field(
        default=None,
        max_length=MAX_BASE64_IMAGE_CHARS,
        deprecated=True,
        description="Deprecated: use POST /v1/media/presign + media_ids instead.",
    )
    snap_base64_list: list[Base64ImageStr] = Field(
        default_factory=list,
        max_length=3,
        deprecated=True,
        description="Deprecated: use POST /v1/media/presign + media_ids instead.",
    )
    media_ids: list[str] = Field(default_factory=list, max_length=3)
    route_points: list[list[float]] = Field(default_factory=list, max_length=250)
    caption: str = Field(default="", max_length=200)
    publish_to_pulse: bool = False
    captured_at: datetime | None = None


class CreatePartyRequest(BaseModel):
    title: str = Field(min_length=2, max_length=50)
    quest_id: str = Field(min_length=1)
    mode: Literal["async_relay", "together"] = "async_relay"


class MysteryNoteRequest(BaseModel):
    body: str = Field(min_length=1, max_length=140)


class SpotNominationRequest(BaseModel):
    name: str = Field(min_length=3, max_length=60)
    region: str = Field(min_length=2, max_length=60)
    access_type: AccessType = "Public Outdoor"
    recommended_hours: str = Field(default="Daylight Only", max_length=40)
    rationale: str = Field(default="", max_length=240)


class RelicStampRequest(BaseModel):
    note: str = Field(min_length=2, max_length=120)


class BadgeDto(BaseModel):
    id: str
    slug: str
    quest_id: str | None = None
    name: str
    subtitle: str
    description: str = ""
    icon: str
    rarity: Literal["common", "rare", "summit", "seasonal"]
    tier: Literal["bronze", "silver", "gold", "obsidian"]
    emblem_key: str
    asset_key: str | None = None
    design_metadata_json: dict[str, Any] = Field(default_factory=dict)
    accent_color: str
    track: Literal["expedition", "city_micro", "seasonal", "anywhere"]


class WaypointDto(BaseModel):
    id: str
    slug: str
    name: str
    region: str
    lat: float
    lng: float
    radius_meters: int
    order_index: int
    requires_photo: bool
    elevation_meters: int
    points: int
    access_type: str
    recommended_hours: str
    safety_note: str
    cleared: bool
    badge: BadgeDto


class QuestSummaryDto(BaseModel):
    id: str
    slug: str
    title: str
    subtitle: str
    description: str
    region: str
    track: Literal["expedition", "city_micro", "seasonal", "anywhere"]
    difficulty: Literal["easy", "moderate", "hard", "extreme"]
    min_waypoints_required: int
    is_ordered: bool
    is_active: bool
    xp_reward: int
    allow_coop: bool
    estimated_time: str
    accent_color: str
    badge: BadgeDto
    cleared_spots: int
    total_spots: int
    bookmarked: bool
    distance_km: float | None = None
    spots: list[WaypointDto]


class PaginatedQuestsResponse(BaseModel):
    items: list[QuestSummaryDto]
    total: int
    page: int
    page_size: int
    has_next: bool


class UserBadgeDto(BaseModel):
    id: str
    user_id: str
    badge: BadgeDto
    quest_id: str
    spot_id: str
    earned_at_bucket: str
    points_awarded: int
    earned_via_trip_id: str | None = None


class CreateTripRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    visibility: TripVisibility = "private"
    share_to_stories: bool = False
    client_trip_id: str | None = Field(default=None, min_length=1, max_length=128)


class UpdateTripRequest(BaseModel):
    visibility: TripVisibility | None = None
    share_to_stories: bool | None = None


class TripPointInput(BaseModel):
    seq: int = Field(ge=0)
    recorded_at: datetime
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    elevation_m: float = 0.0
    accuracy_m: float | None = Field(default=None, ge=0.0)
    speed_mps: float | None = Field(default=None, ge=0.0)


class TripPointBatchRequest(BaseModel):
    client_batch_id: str = Field(min_length=1, max_length=128)
    points: list[TripPointInput] = Field(min_length=1, max_length=1000)


class TripPointBatchResponse(BaseModel):
    trip_id: str
    client_batch_id: str
    inserted_count: int
    duplicate: bool
    total_points: int


class FollowResponse(BaseModel):
    following: bool
    follower_count: int


class TripLikeResponse(BaseModel):
    trip_id: str
    liked: bool
    like_count: int


class TripCommentCreateRequest(BaseModel):
    body: str = Field(min_length=1, max_length=400)


class TripCommentDto(BaseModel):
    id: str
    trip_id: str
    user_id: str
    author_handle: str | None = None
    author_name: str
    body: str
    time_bucket: str


class PaginatedTripCommentsResponse(BaseModel):
    items: list[TripCommentDto]
    next_cursor: str | None = None
    has_next: bool
    limit: int


class TripMediaAssetDto(BaseModel):
    media_id: str
    thumb_url: str | None = None
    feed_url: str | None = None
    full_url: str | None = None
    spot_id: str | None = None
    captured_at_bucket: str | None = None


class TripFeedItemDto(BaseModel):
    id: str
    author_id: str | None = None
    author_handle: str | None = None
    author_name: str
    author_avatar_preset: str
    title: str
    description: str | None = None
    visibility: TripVisibility
    share_to_stories: bool = False
    status: TripStatus
    feed_polyline: str | None = None
    map_snapshot_url: str | None = None
    distance_m: float
    elevation_gain_m: float
    like_count: int
    comment_count: int
    viewer_has_liked: bool = False
    started_bucket: str
    ended_bucket: str | None = None
    media_assets: list[TripMediaAssetDto] = Field(default_factory=list)
    earned_badges: list[BadgeDto] = Field(default_factory=list)


class TripDetailDto(BaseModel):
    id: str
    author_id: str | None = None
    author_handle: str | None = None
    author_name: str
    author_avatar_preset: str
    title: str
    description: str | None = None
    visibility: TripVisibility
    share_to_stories: bool = False
    status: TripStatus
    detail_polyline: str | None = None
    feed_polyline: str | None = None
    map_snapshot_url: str | None = None
    distance_m: float
    elevation_gain_m: float
    like_count: int
    comment_count: int
    started_bucket: str
    ended_bucket: str | None = None
    duration_seconds: int | None = None
    media_assets: list[TripMediaAssetDto] = Field(default_factory=list)
    earned_badges: list[BadgeDto] = Field(default_factory=list)


class TripCompleteResponse(BaseModel):
    trip: TripDetailDto
    already_published: bool
    newly_completed_quest_ids: list[str]
    newly_awarded_badges: list[BadgeDto]
    xp_earned: int


class PaginatedTripsFeedResponse(BaseModel):
    items: list[TripFeedItemDto]
    total: int
    page: int = 1
    page_size: int = 20
    limit: int = 20
    next_cursor: str | None = None
    has_next: bool


class MediaPresignRequest(BaseModel):
    content_type: Literal["image/jpeg", "image/png", "image/webp"]
    size_bytes: int = Field(ge=1, le=15 * 1024 * 1024)
    trip_id: str | None = Field(default=None, min_length=1, max_length=128)
    spot_id: str | None = Field(default=None, min_length=1, max_length=64)
    captured_at: datetime | None = None


class MediaPresignResponse(BaseModel):
    media_id: str
    upload_url: str
    object_key: str
    expires_in: int
    required_headers: dict[str, str] = Field(default_factory=dict)


class MediaFinalizeResponse(BaseModel):
    media_id: str
    status: MediaStatus


class MediaStatusResponse(BaseModel):
    media_id: str
    status: MediaStatus
    variant_urls: dict[str, str] = Field(default_factory=dict)
    exif_stripped_at: str | None = None
    error_code: str | None = None


class PushTokenRegisterRequest(BaseModel):
    expo_push_token: str = Field(min_length=8, max_length=255)
    platform: Literal["ios", "android", "web"]


class PushTokenDeleteRequest(BaseModel):
    expo_push_token: str = Field(min_length=8, max_length=255)


class PushTokenResponse(BaseModel):
    registered: bool
    platform: Literal["ios", "android", "web"]


class WeeklyStatBucketDto(BaseModel):
    week_start: str
    distance_m: float
    elevation_gain_m: float
    trip_count: int
    points_earned: int


class UserStreakStatsDto(BaseModel):
    current_streak_weeks: int
    longest_streak_weeks: int
    active_weekdays_current_week: list[int] = Field(default_factory=list)
    active_days_current_month: list[int] = Field(default_factory=list)


class UserStatsResponse(BaseModel):
    tz: str
    weekly_buckets: list[WeeklyStatBucketDto]
    streak: UserStreakStatsDto
