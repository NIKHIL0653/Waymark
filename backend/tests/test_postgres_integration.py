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

        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute(
                """
                    SELECT has_table_privilege('app_user', 'app.kv_snapshot', 'SELECT')
                    """
            )
            row = cur.fetchone()
            assert row is not None and row[0] is False
    finally:
        pg.close()


def test_alembic_m1_migration_roundtrip() -> None:
    """Apply 001..004 SQL migrations, then alembic upgrade -> downgrade -> upgrade."""
    from pathlib import Path

    import psycopg
    from alembic.config import Config

    from alembic import command

    backend_dir = Path(__file__).resolve().parents[1]
    migrations_dir = backend_dir / "migrations"
    sql_files = [
        "001_init_schema.sql",
        "002_seed_catalog.sql",
        "003_social_prod.sql",
        "004_rls_and_app_user.sql",
    ]

    with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
        for name in sql_files:
            cur.execute((migrations_dir / name).read_text(encoding="utf-8"))

    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", DATABASE_URL)

    command.upgrade(alembic_cfg, "head")
    with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute("SELECT has_table_privilege('app_user', 'app.quests', 'INSERT')")
        assert cur.fetchone() == (False,)
        cur.execute("SELECT has_table_privilege('app_user', 'app.quests', 'SELECT')")
        assert cur.fetchone() == (True,)
        cur.execute("SELECT has_table_privilege('app_user', 'app.quest_waypoints', 'SELECT')")
        assert cur.fetchone() == (True,)

    command.downgrade(alembic_cfg, "base")
    command.upgrade(alembic_cfg, "head")
