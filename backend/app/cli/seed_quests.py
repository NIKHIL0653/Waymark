"""Idempotent quest & badge catalog seeder CLI.

Usage:
    uv run python -m app.cli.seed_quests data/quests/
"""

from __future__ import annotations

import argparse
import json
import sys
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

DIFFICULTY_DEFAULT_XP: dict[str, int] = {
    "easy": 50,
    "moderate": 150,
    "hard": 300,
    "extreme": 600,
}

TIER_TO_RARITY: dict[str, str] = {
    "bronze": "common",
    "silver": "rare",
    "gold": "summit",
    "obsidian": "seasonal",
}

ALLOWED_TRACKS = frozenset({"expedition", "city_micro", "seasonal", "anywhere"})

# Deterministic UUIDv5 namespace so repeated seeding yields identical IDs.
WAYMARK_SEED_NS = uuid.UUID("8b2d5b7a-63b4-4a51-9e08-7f4e9f5c2d10")


def deterministic_id(kind: str, slug: str) -> uuid.UUID:
    return uuid.uuid5(WAYMARK_SEED_NS, f"{kind}:{slug}")


class BadgeSeedSpec(BaseModel):
    slug: str = Field(min_length=2, max_length=100)
    name: str = Field(min_length=1, max_length=100)
    description: str = ""
    tier: str = Field(pattern=r"^(bronze|silver|gold|obsidian)$")
    emblem_key: str = Field(min_length=1, max_length=64)
    asset_key: str | None = None
    design_metadata_json: dict[str, Any] = Field(default_factory=dict)


class WaypointSeedSpec(BaseModel):
    slug: str = Field(min_length=2, max_length=100)
    name: str = Field(min_length=1, max_length=120)
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    radius_meters: int = Field(default=100, ge=10, le=5000)
    order_index: int = Field(default=0, ge=0)
    requires_photo: bool = False
    elevation_meters: int = 0
    points: int = Field(default=50, ge=0)
    access_type: str = "Public Outdoor"
    recommended_hours: str = "Daylight Only"
    safety_note: str = "Stay on marked public paths."
    badge_slug: str | None = None


class QuestSeedSpec(BaseModel):
    slug: str = Field(min_length=2, max_length=100)
    title: str = Field(min_length=1, max_length=120)
    description: str = ""
    region: str = Field(min_length=1, max_length=80)
    track: str = "city_micro"
    difficulty: str = Field(pattern=r"^(easy|moderate|hard|extreme)$")
    min_waypoints_required: int = Field(default=1, ge=1)
    is_ordered: bool = False
    is_active: bool = True
    valid_from: datetime | None = None
    valid_until: datetime | None = None
    xp_reward: int | None = None
    allow_coop: bool = True
    rules_json: dict[str, Any] = Field(default_factory=dict)
    waypoints: list[WaypointSeedSpec] = Field(min_length=1)
    badge: BadgeSeedSpec

    def resolved_xp_reward(self) -> int:
        if self.xp_reward is not None:
            return self.xp_reward
        return DIFFICULTY_DEFAULT_XP[self.difficulty]


class QuestPack(BaseModel):
    version: str = "1.0"
    quests: list[QuestSeedSpec] = Field(default_factory=list)
    badges: list[BadgeSeedSpec] = Field(default_factory=list)


def load_quest_packs(path: Path) -> list[QuestPack]:
    """Load and validate all JSON quest pack files from a file or directory."""
    if not path.exists():
        raise FileNotFoundError(f"Quest pack path does not exist: {path}")
    files = sorted(path.glob("*.json")) if path.is_dir() else [path]
    packs: list[QuestPack] = []
    for file_path in files:
        raw = json.loads(file_path.read_text(encoding="utf-8"))
        packs.append(QuestPack.model_validate(raw))
    return packs


def _badge_row_values(
    b: BadgeSeedSpec,
    *,
    quest_id: str | None,
    default_track: str = "city_micro",
) -> dict[str, Any]:
    meta = b.design_metadata_json or {}
    raw_track = str(meta.get("track") or default_track)
    track = raw_track if raw_track in ALLOWED_TRACKS else "city_micro"
    return {
        "id": b.slug[:64],
        "slug": b.slug,
        "quest_id": quest_id,
        "name": b.name[:80],
        "subtitle": b.description,
        "icon": b.emblem_key[:40],
        "rarity": TIER_TO_RARITY.get(b.tier, "common"),
        "accent_color": str(meta.get("accent_color") or "#5848CC")[:16],
        "track": track,
        "description": b.description,
        "tier": b.tier,
        "emblem_key": b.emblem_key,
        "asset_key": b.asset_key,
        "design_metadata_json": meta,
    }


def _quest_row_values(q: QuestSeedSpec, *, badge_id: str) -> dict[str, Any]:
    track = q.track if q.track in ALLOWED_TRACKS else "city_micro"
    rules = q.rules_json or {}
    return {
        "id": q.slug[:64],
        "slug": q.slug,
        "title": q.title[:100],
        "subtitle": q.description,
        "description": q.description,
        "region": q.region[:80],
        "track": track,
        "difficulty": q.difficulty,
        "estimated_time": str(rules.get("estimated_time") or "30-60 mins")[:40],
        "accent_color": str(rules.get("accent_color") or "#5848CC")[:16],
        "badge_id": badge_id,
        "min_waypoints_required": q.min_waypoints_required,
        "is_ordered": q.is_ordered,
        "is_active": q.is_active,
        "valid_from": q.valid_from,
        "valid_until": q.valid_until,
        "xp_reward": q.resolved_xp_reward(),
        "allow_coop": q.allow_coop,
        "rules_json": rules,
    }


def upsert_packs_in_postgres(packs: list[QuestPack], database_url: str) -> dict[str, int]:
    """Idempotently upsert quests, waypoints, and badges into PostgreSQL/PostGIS by slug."""
    from sqlalchemy import update
    from sqlalchemy.dialects.postgresql import insert as pg_insert

    from app.infra.database import create_db_engine, create_session_factory, session_scope
    from app.infra.db_models import BadgeRow, QuestRow, QuestWaypointRow

    counts = {"quests": 0, "waypoints": 0, "badges": 0}
    engine = create_db_engine(database_url)
    try:
        factory = create_session_factory(engine)
        with session_scope(factory) as session:
            for pack in packs:
                # 1. Standalone badges
                for b in pack.badges:
                    values = _badge_row_values(b, quest_id=None)
                    update_fields = {k: v for k, v in values.items() if k not in {"id", "slug", "quest_id"}}
                    stmt = (
                        pg_insert(BadgeRow)
                        .values(**values)
                        .on_conflict_do_update(
                            index_elements=["slug"],
                            set_=update_fields,
                        )
                    )
                    session.execute(stmt)
                    counts["badges"] += 1

                # 2. Quests + waypoints + quest badge
                for q in pack.quests:
                    # Insert quest badge first so app.quests.badge_id FK (NOT NULL) is satisfied.
                    qb = q.badge
                    qb_values = _badge_row_values(qb, quest_id=None, default_track=q.track)
                    qb_updates = {k: v for k, v in qb_values.items() if k not in {"id", "slug", "quest_id"}}
                    qb_stmt = (
                        pg_insert(BadgeRow)
                        .values(**qb_values)
                        .on_conflict_do_update(
                            index_elements=["slug"],
                            set_=qb_updates,
                        )
                        .returning(BadgeRow.id)
                    )
                    actual_badge_id = session.execute(qb_stmt).scalar_one()
                    counts["badges"] += 1

                    q_values = _quest_row_values(q, badge_id=actual_badge_id)
                    q_updates = {k: v for k, v in q_values.items() if k not in {"id", "slug"}}
                    q_stmt = (
                        pg_insert(QuestRow)
                        .values(**q_values)
                        .on_conflict_do_update(
                            index_elements=["slug"],
                            set_=q_updates,
                        )
                        .returning(QuestRow.id)
                    )
                    actual_quest_id = session.execute(q_stmt).scalar_one()
                    counts["quests"] += 1

                    # Link quest badge back to actual quest ID
                    session.execute(
                        update(BadgeRow)
                        .where(BadgeRow.id == actual_badge_id)
                        .values(quest_id=actual_quest_id)
                    )

                    # Upsert waypoints deterministically by (quest_id, slug-derived UUID)
                    for wp in q.waypoints:
                        wp_id = deterministic_id("waypoint", f"{q.slug}:{wp.slug}")
                        wkt = f"SRID=4326;POINT({wp.lng} {wp.lat})"
                        wp_stmt = (
                            pg_insert(QuestWaypointRow)
                            .values(
                                id=wp_id,
                                quest_id=actual_quest_id,
                                name=wp.name,
                                location=wkt,
                                radius_meters=wp.radius_meters,
                                order_index=wp.order_index,
                                requires_photo=wp.requires_photo,
                            )
                            .on_conflict_do_update(
                                index_elements=["id"],
                                set_={
                                    "name": wp.name,
                                    "location": wkt,
                                    "radius_meters": wp.radius_meters,
                                    "order_index": wp.order_index,
                                    "requires_photo": wp.requires_photo,
                                },
                            )
                        )
                        session.execute(wp_stmt)
                        counts["waypoints"] += 1
    finally:
        engine.dispose()
    return counts


def upsert_packs_in_memory(
    packs: list[QuestPack],
    target_quests: dict[str, QuestSeedSpec],
    target_badges: dict[str, BadgeSeedSpec],
) -> dict[str, int]:
    """Idempotently upsert quest & badge specs into in-memory dicts by slug."""
    counts = {"quests": 0, "waypoints": 0, "badges": 0}
    for pack in packs:
        for b in pack.badges:
            target_badges[b.slug] = b
            counts["badges"] += 1
        for q in pack.quests:
            target_badges[q.badge.slug] = q.badge
            target_quests[q.slug] = q
            counts["badges"] += 1
            counts["quests"] += 1
            counts["waypoints"] += len(q.waypoints)
    return counts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Idempotently seed Waymark quests and badges.")
    parser.add_argument("path", type=Path, help="Path to a quest pack JSON file or directory.")
    parser.add_argument(
        "--database-url",
        default="",
        help="Optional SQLAlchemy DATABASE_URL override (defaults to Settings.database_url).",
    )
    args = parser.parse_args(argv)

    from app.core.config import get_settings

    packs = load_quest_packs(args.path)
    db_url = args.database_url or get_settings().database_url
    if not db_url:
        sys.stderr.write("ERROR: DATABASE_URL is not configured.\n")
        return 1
    counts = upsert_packs_in_postgres(packs, db_url)
    sys.stdout.write(
        f"Seeded {counts['quests']} quests, {counts['waypoints']} waypoints, {counts['badges']} badges.\n"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
