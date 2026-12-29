"""Google Cloud SQL (PostgreSQL 16 + PostGIS) connection pool adapter."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.domain.models import AuthAccount, UserProfile
from app.infra.persistence import dump_store_snapshot, load_store_snapshot
from app.infra.store import InMemoryStore


class PostgresStore:
    """Parameterized Postgres repository using psycopg_pool (lazy import for local dev/tests)."""

    def __init__(self, database_url: str, *, min_size: int = 1, max_size: int = 5) -> None:
        from psycopg_pool import ConnectionPool  # lazy import so local tests stay dependency-light

        from app.infra.database import normalize_database_url

        self._pool = ConnectionPool(
            conninfo=normalize_database_url(database_url),
            min_size=min_size,
            max_size=max_size,
            timeout=5.0,
            kwargs={"options": "-c statement_timeout=5000", "connect_timeout": 5},
        )

    def close(self) -> None:
        self._pool.close()

    def ping(self) -> bool:
        try:
            with self._pool.connection() as conn, conn.cursor() as cur:
                cur.execute("SELECT 1")
                row = cur.fetchone()
                return bool(row and row[0] == 1)
        except Exception:  # noqa: BLE001 - health probe reports False when DB is unreachable
            return False

    def apply_schema(self, sql_path: Path) -> None:
        sql = sql_path.read_text(encoding="utf-8")
        with self._pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
            conn.commit()

    def ensure_kv_table(self) -> None:
        with self._pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("CREATE SCHEMA IF NOT EXISTS app")
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS app.kv_snapshot (
                        collection VARCHAR(64) PRIMARY KEY,
                        payload JSONB NOT NULL,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                    """
                )
            conn.commit()

    def load_into(self, store: InMemoryStore) -> None:
        """Hydrate an InMemoryStore instance from Postgres app.kv_snapshot."""
        self.ensure_kv_table()
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT collection, payload FROM app.kv_snapshot")
            rows: dict[str, Any] = dict(cur.fetchall())
        load_store_snapshot(store, rows, reset_missing=True)

    def save_from(self, store: InMemoryStore) -> None:
        """Persist current InMemoryStore state atomically into Postgres app.kv_snapshot."""
        snapshot = dump_store_snapshot(store)
        with self._pool.connection() as conn:
            with conn.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO app.kv_snapshot (collection, payload, updated_at)
                    VALUES (%s, %s::jsonb, NOW())
                    ON CONFLICT (collection) DO UPDATE SET
                        payload = EXCLUDED.payload,
                        updated_at = NOW()
                    """,
                    [(k, json.dumps(v)) for k, v in snapshot.items()],
                )
            conn.commit()

    def upsert_account_and_profile(self, account: AuthAccount, profile: UserProfile) -> None:
        with self._pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO app.users_profile (
                        id, handle, display_name, avatar_preset_id, avatar_object_key,
                        bio, macro_region, terrain_pref, pulse_visibility,
                        total_points, explorer_level, current_streak_weeks,
                        onboarding_completed_at, created_at, updated_at, deleted_at
                    ) VALUES (
                        %s, %s, %s, %s, %s,
                        %s, %s, %s, %s,
                        %s, %s, %s,
                        %s, %s, %s, %s
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        handle = EXCLUDED.handle,
                        display_name = EXCLUDED.display_name,
                        avatar_preset_id = EXCLUDED.avatar_preset_id,
                        avatar_object_key = EXCLUDED.avatar_object_key,
                        bio = EXCLUDED.bio,
                        macro_region = EXCLUDED.macro_region,
                        terrain_pref = EXCLUDED.terrain_pref,
                        pulse_visibility = EXCLUDED.pulse_visibility,
                        total_points = EXCLUDED.total_points,
                        explorer_level = EXCLUDED.explorer_level,
                        current_streak_weeks = EXCLUDED.current_streak_weeks,
                        onboarding_completed_at = EXCLUDED.onboarding_completed_at,
                        updated_at = EXCLUDED.updated_at,
                        deleted_at = EXCLUDED.deleted_at
                    """,
                    (
                        profile.id,
                        profile.handle,
                        profile.display_name,
                        profile.avatar_preset_id,
                        profile.avatar_data_url,
                        profile.bio,
                        profile.macro_region,
                        profile.terrain_pref,
                        profile.pulse_visibility,
                        profile.total_points,
                        profile.explorer_level,
                        profile.current_streak_weeks,
                        profile.onboarding_completed_at,
                        profile.created_at,
                        profile.updated_at,
                        profile.deleted_at,
                    ),
                )
                cur.execute(
                    """
                    INSERT INTO app.auth_accounts (user_id, email, password_hash, created_at)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (user_id) DO NOTHING
                    """,
                    (account.user_id, account.email, account.password_hash, account.created_at),
                )
            conn.commit()

    def get_account_by_email(self, email: str) -> dict[str, Any] | None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                    SELECT user_id, email, password_hash, created_at
                    FROM app.auth_accounts
                    WHERE email = %s
                    """,
                (email.strip().lower(),),
            )
            row = cur.fetchone()
            if row is None:
                return None
            return {
                "user_id": str(row[0]),
                "email": str(row[1]),
                "password_hash": str(row[2]),
                "created_at": row[3],
            }
