"""SQLAlchemy 2.0 + GeoAlchemy2 ORM models for M1 (schema `app`).

Matches the existing `app.users_profile` UUID primary key type.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from geoalchemy2 import Geography
from sqlalchemy import (
    CHAR,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    """Declarative base shared by Alembic and M1 ORM models."""


class UsersProfileRow(Base):
    """Minimal mapping for existing `app.users_profile` plus M1 hook columns."""

    __tablename__ = "users_profile"
    __table_args__ = (
        CheckConstraint("xp >= 0", name="ck_users_profile_xp_nonneg"),
        CheckConstraint("level >= 1", name="ck_users_profile_level_min1"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Server-managed M1/v1.1 hook columns (never writable via profile update endpoints).
    xp: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0", default=0)
    level: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1", default=1)
    country_code: Mapped[str | None] = mapped_column(CHAR(2), nullable=True)


class QuestRow(Base):
    __tablename__ = "quests"
    __table_args__ = (
        CheckConstraint(
            "difficulty IN ('Easy', 'Moderate', 'Challenging', 'easy', 'moderate', 'hard', 'extreme')",
            name="ck_quests_difficulty",
        ),
        CheckConstraint("min_waypoints_required >= 1", name="ck_quests_min_waypoints"),
        CheckConstraint("xp_reward >= 0", name="ck_quests_xp_reward_nonneg"),
        {"schema": "app"},
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    subtitle: Mapped[str] = mapped_column(Text, nullable=False, server_default="", default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, server_default="", default="")
    region: Mapped[str] = mapped_column(String(80), nullable=False)
    track: Mapped[str] = mapped_column(String(24), nullable=False, default="city_micro")
    difficulty: Mapped[str] = mapped_column(String(20), nullable=False)
    estimated_time: Mapped[str] = mapped_column(String(40), nullable=False, default="30-60 mins")
    accent_color: Mapped[str] = mapped_column(String(16), nullable=False, default="#5848CC")
    badge_id: Mapped[str] = mapped_column(String(64), ForeignKey("app.badges.id"), nullable=False)
    min_waypoints_required: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1", default=1)
    is_ordered: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false", default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true", default=True)
    valid_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    valid_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    xp_reward: Mapped[int] = mapped_column(Integer, nullable=False, server_default="50", default=50)
    allow_coop: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true", default=True)
    rules_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default="{}", default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    waypoints: Mapped[list[QuestWaypointRow]] = relationship(
        back_populates="quest",
        cascade="all, delete-orphan",
        order_by="QuestWaypointRow.order_index",
    )
    badges: Mapped[list[BadgeRow]] = relationship(
        back_populates="quest",
        foreign_keys="[BadgeRow.quest_id]",
    )


class QuestWaypointRow(Base):
    __tablename__ = "quest_waypoints"
    __table_args__ = (
        CheckConstraint("radius_meters BETWEEN 10 AND 5000", name="ck_quest_waypoints_radius"),
        CheckConstraint("order_index >= 0", name="ck_quest_waypoints_order_index"),
        Index("idx_quest_waypoints_location", "location", postgresql_using="gist"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    quest_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("app.quests.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    location: Mapped[Any] = mapped_column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=False),
        nullable=False,
    )
    radius_meters: Mapped[int] = mapped_column(Integer, nullable=False, server_default="100", default=100)
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0", default=0)
    requires_photo: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false", default=False
    )

    quest: Mapped[QuestRow] = relationship(back_populates="waypoints")


class BadgeRow(Base):
    __tablename__ = "badges"
    __table_args__ = (
        CheckConstraint(
            "tier IN ('bronze', 'silver', 'gold', 'obsidian')",
            name="ck_badges_tier",
        ),
        {"schema": "app"},
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    quest_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("app.quests.id", ondelete="SET NULL"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    subtitle: Mapped[str] = mapped_column(Text, nullable=False, server_default="", default="")
    icon: Mapped[str] = mapped_column(String(40), nullable=False, default="compass")
    rarity: Mapped[str] = mapped_column(String(20), nullable=False, default="common")
    accent_color: Mapped[str] = mapped_column(String(16), nullable=False, default="#5848CC")
    track: Mapped[str] = mapped_column(String(24), nullable=False, default="city_micro")
    description: Mapped[str] = mapped_column(Text, nullable=False, server_default="", default="")
    tier: Mapped[str] = mapped_column(String(20), nullable=False)
    emblem_key: Mapped[str] = mapped_column(String(64), nullable=False)
    asset_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    design_metadata_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default="{}", default=dict
    )

    quest: Mapped[QuestRow | None] = relationship(
        back_populates="badges",
        foreign_keys="[BadgeRow.quest_id]",
    )


class UserQuestProgressRow(Base):
    __tablename__ = "user_quest_progress"
    __table_args__ = (
        UniqueConstraint("user_id", "quest_id", name="uq_user_quest_progress_user_quest"),
        CheckConstraint(
            "status IN ('in_progress', 'completed')",
            name="ck_user_quest_progress_status",
        ),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.users_profile.id", ondelete="CASCADE"), nullable=False, index=True
    )
    quest_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("app.quests.id", ondelete="CASCADE"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, server_default="in_progress")
    completed_waypoints_count: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0", default=0
    )
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class UserWaypointCompletionRow(Base):
    __tablename__ = "user_waypoint_completions"
    __table_args__ = (
        UniqueConstraint("user_id", "waypoint_id", name="uq_user_waypoint_completions_user_wp"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.users_profile.id", ondelete="CASCADE"), nullable=False, index=True
    )
    waypoint_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.quest_waypoints.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    trip_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    completed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    verification_method: Mapped[str] = mapped_column(
        String(32), nullable=False, server_default="gps", default="gps"
    )


class UserBadgeRow(Base):
    __tablename__ = "user_badges"
    __table_args__ = (
        UniqueConstraint("user_id", "badge_id", name="uq_user_badges_user_badge"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.users_profile.id", ondelete="CASCADE"), nullable=False, index=True
    )
    badge_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("app.badges.id"), nullable=False, index=True
    )
    quest_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("app.quests.id"), nullable=False
    )
    # Legacy FK REFERENCES app.spots(id) is defined in 001_init_schema.sql;
    # nullable because M1 quest badges are awarded via quest_waypoints.
    spot_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    earned_at_bucket: Mapped[str] = mapped_column(String(32), nullable=False, default="just now")
    points_awarded: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    earned_via_trip_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class TripRow(Base):
    """M2 trip lifecycle & PostGIS simplified polylines (`app.trips`)."""

    __tablename__ = "trips"
    __table_args__ = (
        CheckConstraint(
            "visibility IN ('private', 'followers', 'public')",
            name="ck_trips_visibility",
        ),
        CheckConstraint(
            "status IN ('recording', 'processing', 'published')",
            name="ck_trips_status",
        ),
        CheckConstraint("distance_m >= 0", name="ck_trips_distance_nonneg"),
        CheckConstraint("elevation_gain_m >= 0", name="ck_trips_elevation_gain_nonneg"),
        CheckConstraint("like_count >= 0", name="ck_trips_like_count_nonneg"),
        CheckConstraint("comment_count >= 0", name="ck_trips_comment_count_nonneg"),
        CheckConstraint(
            "map_snapshot_status IN ('pending', 'generating', 'ready', 'failed')",
            name="ck_trips_map_snapshot_status",
        ),
        Index("idx_trips_route_geom", "route_geom", postgresql_using="gist"),
        Index("idx_trips_feed", "visibility", "status", "started_at"),
        Index("idx_trips_stories", "share_to_stories", "visibility", "status", "started_at"),
        Index(
            "uq_trips_user_client_trip_id",
            "user_id",
            "client_trip_id",
            unique=True,
            postgresql_where=text("client_trip_id IS NOT NULL"),
        ),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.users_profile.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    client_trip_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    visibility: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="private", default="private"
    )
    share_to_stories: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false", default=False
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="recording", default="recording"
    )
    route_geom: Mapped[Any | None] = mapped_column(
        Geography(geometry_type="LINESTRINGZ", srid=4326, spatial_index=False),
        nullable=True,
    )
    feed_polyline: Mapped[str | None] = mapped_column(Text, nullable=True)
    detail_polyline: Mapped[str | None] = mapped_column(Text, nullable=True)
    map_snapshot_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    map_snapshot_status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="pending", default="pending"
    )
    distance_m: Mapped[float] = mapped_column(Float, nullable=False, server_default="0", default=0.0)
    elevation_gain_m: Mapped[float] = mapped_column(Float, nullable=False, server_default="0", default=0.0)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    quest_evaluated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    quest_eval_claimed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    like_count: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0", default=0)
    comment_count: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0", default=0)

    points: Mapped[list[TripPointRow]] = relationship(
        back_populates="trip",
        cascade="all, delete-orphan",
        order_by="TripPointRow.seq",
    )
    batches: Mapped[list[TripPointBatchRow]] = relationship(
        back_populates="trip",
        cascade="all, delete-orphan",
    )


class TripPointRow(Base):
    """Raw GPS sample recorded during a trip (`app.trip_points`)."""

    __tablename__ = "trip_points"
    __table_args__ = (
        UniqueConstraint("trip_id", "seq", name="uq_trip_points_trip_seq"),
        Index("idx_trip_points_location", "location", postgresql_using="gist"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trip_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.trips.id", ondelete="CASCADE"), nullable=False, index=True
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    location: Mapped[Any] = mapped_column(
        Geography(geometry_type="POINTZ", srid=4326, spatial_index=False),
        nullable=False,
    )
    accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    speed_mps: Mapped[float | None] = mapped_column(Float, nullable=True)

    trip: Mapped[TripRow] = relationship(back_populates="points")


class TripPointBatchRow(Base):
    """Idempotency ledger for offline GPS batch uploads (`app.trip_point_batches`)."""

    __tablename__ = "trip_point_batches"
    __table_args__ = ({"schema": "app"},)

    client_batch_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    trip_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.trips.id", ondelete="CASCADE"), nullable=False, index=True
    )
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    trip: Mapped[TripRow] = relationship(back_populates="batches")


class TripMediaAssetRow(Base):
    """Media assets linked to canonical trips (`app.trip_media_assets`)."""

    __tablename__ = "trip_media_assets"
    __table_args__ = (
        Index("idx_trip_media_assets_trip_captured", "trip_id", "captured_at", "created_at"),
        {"schema": "app"},
    )

    media_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    trip_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.trips.id", ondelete="CASCADE"), nullable=False, index=True
    )
    owner_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app.users_profile.id", ondelete="CASCADE"), nullable=False
    )
    spot_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    thumb_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    feed_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    full_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, server_default="ready", default="ready")
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class FollowRow(Base):
    """M5 social graph directed follow edge (`app.follows`)."""

    __tablename__ = "follows"
    __table_args__ = (
        CheckConstraint("follower_id <> followee_id", name="ck_follows_no_self_follow"),
        Index("idx_follows_followee", "followee_id"),
        {"schema": "app"},
    )

    follower_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        primary_key=True,
    )
    followee_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class LikeRow(Base):
    """M5 idempotent trip like (`app.likes`)."""

    __tablename__ = "likes"
    __table_args__ = (
        Index("idx_likes_trip_id", "trip_id"),
        {"schema": "app"},
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        primary_key=True,
    )
    trip_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.trips.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TripCommentRow(Base):
    """M5 soft-deletable trip comments (`app.trip_comments`)."""

    __tablename__ = "trip_comments"
    __table_args__ = (
        CheckConstraint("char_length(btrim(body)) >= 1", name="ck_trip_comments_body_nonempty"),
        Index("idx_trip_comments_trip_created", "trip_id", "created_at", "id"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trip_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.trips.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        nullable=False,
    )
    body: Mapped[str] = mapped_column(String(400), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class UserBlockRow(Base):
    """M6 user block edge (`app.blocks`)."""

    __tablename__ = "blocks"
    __table_args__ = (
        CheckConstraint("blocker_id <> blocked_id", name="ck_blocks_no_self_block"),
        Index("idx_blocks_blocked_id", "blocked_id"),
        {"schema": "app"},
    )

    blocker_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        primary_key=True,
    )
    blocked_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ContentReportRow(Base):
    """M6 UGC content report (`app.reports`)."""

    __tablename__ = "reports"
    __table_args__ = (
        CheckConstraint(
            "target_kind IN ('trip', 'post', 'comment', 'user')",
            name="ck_reports_target_kind",
        ),
        CheckConstraint(
            "status IN ('open', 'reviewed', 'actioned', 'dismissed')",
            name="ck_reports_status",
        ),
        Index("idx_reports_status_created", "status", "created_at"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    reporter_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        nullable=False,
    )
    target_kind: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str] = mapped_column(String(40), nullable=False)
    details: Mapped[str] = mapped_column(String(300), nullable=False, server_default="", default="")
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="open", default="open")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DevicePushTokenRow(Base):
    """M7 Expo device push token registry (`app.device_push_tokens`)."""

    __tablename__ = "device_push_tokens"
    __table_args__ = (
        CheckConstraint("platform IN ('ios', 'android', 'web')", name="ck_device_push_tokens_platform"),
        Index("idx_device_push_tokens_user_id", "user_id"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        nullable=False,
    )
    expo_push_token: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    platform: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class NotificationRow(Base):
    """M7 persisted notification feed & push audit log (`app.notifications`)."""

    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint(
            "type IN ('follow', 'like', 'comment', 'badge_earned', 'kudos', 'badge', 'squad_invite')",
            name="ck_notifications_type",
        ),
        Index("idx_notifications_user_created", "user_id", "created_at"),
        {"schema": "app"},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="CASCADE"),
        nullable=False,
    )
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("app.users_profile.id", ondelete="SET NULL"),
        nullable=True,
    )
    payload_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default="{}", default=dict
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
