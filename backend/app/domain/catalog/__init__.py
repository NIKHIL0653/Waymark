"""Declarative quest and badge catalog."""

from app.domain.catalog.loader import (
    BADGES_JSON_PATH,
    CATALOG_DATA_DIR,
    QUESTS_JSON_PATH,
    CatalogBadge,
    CatalogCheckpoint,
    CatalogQuest,
    load_badges,
    load_catalog,
    load_quests,
)

__all__ = [
    "BADGES_JSON_PATH",
    "CATALOG_DATA_DIR",
    "QUESTS_JSON_PATH",
    "CatalogBadge",
    "CatalogCheckpoint",
    "CatalogQuest",
    "load_badges",
    "load_catalog",
    "load_quests",
]
