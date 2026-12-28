"""Real PostgreSQL integration tests (skipped unless DATABASE_URL is configured)."""

from __future__ import annotations

import os
import pytest

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()

pytestmark = pytest.mark.skipif(not DATABASE_URL, reason="DATABASE_URL not set")


def test_postgres_snapshot_roundtrip_and_rls() -> None:
    from app.infra.postgres import PostgresStore
    from app.infra.store import InMemoryStore

    pg = PostgresStore(DATABASE_URL)
    try:
        assert pg.ping() is True
        source = InMemoryStore()
        pg.save_from(source)

        restored = InMemoryStore()
        pg.load_into(restored)
        assert set(restored.quests.keys()) == set(source.quests.keys())

        # Verify least-privilege app_user cannot read app.kv_snapshot.
        import psycopg

        with psycopg.connect(DATABASE_URL) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT has_table_privilege('app_user', 'app.kv_snapshot', 'SELECT')
                    """
                )
                row = cur.fetchone()
                assert row is not None and row[0] is False
    finally:
        pg.close()
