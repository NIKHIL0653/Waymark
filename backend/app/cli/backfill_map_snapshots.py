"""Idempotent CLI script to backfill static map snapshots for published trips.

Usage:
    cd backend
    uv run python -m app.cli.backfill_map_snapshots [--limit 100] [--dry-run]
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass

from sqlalchemy import or_, select

from app.core.config import get_settings
from app.core.logging import get_logger
from app.domain.maps import (
    GeoapifySnapshotProvider,
    generate_and_store_map_snapshot,
    map_snapshot_object_key,
)
from app.domain.trip_service import _row_to_trip
from app.infra.database import create_db_engine, create_session_factory, session_scope
from app.infra.db_models import TripRow
from app.infra.gcs import GCSMediaStore

_logger = get_logger("backfill_map_snapshots")


@dataclass
class BackfillSummary:
    processed: int = 0
    succeeded: int = 0
    failed: int = 0
    skipped: int = 0


def run_backfill(*, limit: int = 100, dry_run: bool = False) -> BackfillSummary:
    cfg = get_settings()
    summary = BackfillSummary()

    if not cfg.database_url:
        raise RuntimeError("DATABASE_URL must be configured to run map snapshot backfill.")
    if not dry_run and not cfg.geoapify_api_key:
        raise RuntimeError("GEOAPIFY_API_KEY must be configured to run map snapshot backfill.")
    if not dry_run and not cfg.gcs_bucket_name:
        raise RuntimeError("GCS_BUCKET_NAME must be configured to run map snapshot backfill.")

    engine = create_db_engine(cfg.database_url)
    session_factory = create_session_factory(engine)
    object_store = (
        None
        if dry_run
        else GCSMediaStore(cfg.gcs_bucket_name, project_id=cfg.gcp_project_id or None)
    )

    try:
        with session_scope(session_factory) as session:
            stmt = (
                select(TripRow)
                .where(
                    TripRow.status == "published",
                    or_(
                        TripRow.map_snapshot_key.is_(None),
                        TripRow.map_snapshot_status != "ready",
                    ),
                )
                .order_by(TripRow.started_at.desc())
                .limit(max(1, limit))
            )
            rows = list(session.execute(stmt).scalars().all())
            trips = [_row_to_trip(r) for r in rows]

        for trip in trips:
            summary.processed += 1
            polyline = trip.detail_polyline or trip.feed_polyline
            if not polyline:
                summary.skipped += 1
                continue
            if dry_run:
                summary.skipped += 1
                continue

            assert object_store is not None
            key = map_snapshot_object_key(trip.id)
            if object_store.object_exists(key):
                created_key: str | None = key
            else:
                created_key = generate_and_store_map_snapshot(
                    trip,
                    provider=GeoapifySnapshotProvider(cfg.geoapify_api_key),
                    object_store=object_store,
                )

            with session_scope(session_factory, actor_id=trip.user_id) as session:
                row = session.execute(
                    select(TripRow).where(TripRow.id == trip.id)
                ).scalar_one_or_none()
                if row is not None:
                    if created_key:
                        row.map_snapshot_key = created_key
                        row.map_snapshot_status = "ready"
                        summary.succeeded += 1
                    else:
                        row.map_snapshot_status = "failed"
                        summary.failed += 1
                else:
                    summary.skipped += 1
    finally:
        engine.dispose()

    _logger.info(
        "map_snapshot_backfill_complete",
        processed=summary.processed,
        succeeded=summary.succeeded,
        failed=summary.failed,
        skipped=summary.skipped,
        dry_run=dry_run,
    )
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill static map snapshots for published trips.")
    parser.add_argument("--limit", type=int, default=100, help="Maximum number of trips to process.")
    parser.add_argument("--dry-run", action="store_true", help="Count eligible trips without fetching.")
    args = parser.parse_args()
    summary = run_backfill(limit=args.limit, dry_run=args.dry_run)
    print(
        f"Backfill complete: processed={summary.processed} "
        f"succeeded={summary.succeeded} failed={summary.failed} skipped={summary.skipped}"
    )
    return 0 if summary.failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
