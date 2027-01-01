"""Pydantic-validated loader for the declarative quest & badge catalog JSON files."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

CATALOG_DATA_DIR = Path(__file__).resolve().parent / "data"
QUESTS_JSON_PATH = CATALOG_DATA_DIR / "quests.json"
BADGES_JSON_PATH = CATALOG_DATA_DIR / "badges.json"


class CatalogCheckpoint(BaseModel):
    slug: str = Field(min_length=2, max_length=100)
    name: str = Field(min_length=1, max_length=120)
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    radius_meters: int = Field(default=100, ge=10, le=5000)
    order_index: int = Field(default=0, ge=0)
    requires_photo: bool = False


class CatalogBadge(BaseModel):
    id: str = Field(min_length=2, max_length=64)
    slug: str = Field(min_length=2, max_length=64)
    name: str = Field(min_length=1, max_length=100)
    description: str = ""
    tier: str = Field(pattern=r"^(bronze|silver|gold|obsidian)$")
    emblem_key: str = Field(min_length=1, max_length=64)
    asset_key: str | None = None
    design_metadata_json: dict[str, Any] = Field(default_factory=dict)


class CatalogQuest(BaseModel):
    id: str = Field(min_length=2, max_length=64)
    slug: str = Field(min_length=2, max_length=64)
    title: str = Field(min_length=1, max_length=120)
    description: str = ""
    region: str = Field(min_length=1, max_length=80)
    track: str = Field(default="city_micro")
    difficulty: str = Field(pattern=r"^(easy|moderate|hard|extreme)$")
    xp_reward: int = Field(default=50, ge=0)
    allow_coop: bool = True
    is_ordered: bool = False
    badge_id: str = Field(min_length=2, max_length=64)
    checkpoints: list[CatalogCheckpoint] = Field(min_length=1)


def load_badges(path: Path = BADGES_JSON_PATH) -> list[CatalogBadge]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise TypeError(f"Expected JSON array in {path}")
    return [CatalogBadge.model_validate(item) for item in raw]


def load_quests(path: Path = QUESTS_JSON_PATH) -> list[CatalogQuest]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise TypeError(f"Expected JSON array in {path}")
    return [CatalogQuest.model_validate(item) for item in raw]


def load_catalog(
    *,
    quests_path: Path = QUESTS_JSON_PATH,
    badges_path: Path = BADGES_JSON_PATH,
) -> tuple[list[CatalogQuest], list[CatalogBadge]]:
    badges = load_badges(badges_path)
    quests = load_quests(quests_path)
    badge_ids = {b.id for b in badges}
    for quest in quests:
        if quest.badge_id not in badge_ids:
            raise ValueError(
                f"Quest '{quest.slug}' references missing badge_id '{quest.badge_id}'"
            )
    return quests, badges
