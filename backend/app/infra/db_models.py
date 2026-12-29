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
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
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
