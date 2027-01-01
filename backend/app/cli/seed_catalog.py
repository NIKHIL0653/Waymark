"""Idempotent CLI seeder for the declarative Waymark quest & badge catalog.

Usage:
    cd backend
    uv run python -m app.cli.seed_catalog [--dry-run]
"""

from __future__ import annotations

import argparse
from pathlib import Path

from app.cli.seed_quests import load_quest_packs, upsert_packs_in_postgres
from app.core.config import get_settings
from app.domain.catalog.loader import load_catalog


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed Waymark quests & badges idempotently.")
    parser.add_argument("--dry-run", action="store_true", help="Validate JSON catalog without DB writes.")
    args = parser.parse_args()

    quests, badges = load_catalog()
    print(f"Validated declarative catalog: quests={len(quests)} badges={len(badges)}")
    if args.dry_run:
        return 0

    cfg = get_settings()
    if not cfg.database_url:
        raise RuntimeError("DATABASE_URL must be configured to seed Postgres.")

    packs_dir = Path(__file__).resolve().parents[3] / "data" / "quests"
    packs = load_quest_packs(packs_dir)
    counts = upsert_packs_in_postgres(packs, cfg.database_url)
    print(
        f"Seeded quest packs: quests={counts['quests']} "
        f"waypoints={counts['waypoints']} badges={counts['badges']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
