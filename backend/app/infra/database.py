"""SQLAlchemy engine and session factory for PostgreSQL/PostGIS."""

from __future__ import annotations

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from urllib.parse import parse_qsl, urlencode

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.logging import get_logger

_UNSUPPORTED_PSYCOPG_PARAMS = frozenset({"pgbouncer"})


def normalize_database_url(database_url: str) -> str:
    """Strip unsupported pooler query params (e.g. `pgbouncer=true`) so psycopg starts cleanly."""
    raw = database_url.strip()
    if not raw or "?" not in raw:
        return raw
    base_and_query, sep, fragment = raw.partition("#")
    base, _, query = base_and_query.partition("?")
    if not query:
        return raw
    kept: list[tuple[str, str]] = []
    stripped: list[str] = []
    for key, value in parse_qsl(query, keep_blank_values=True):
        if key.lower() in _UNSUPPORTED_PSYCOPG_PARAMS:
            stripped.append(key)
        else:
            kept.append((key, value))
    if stripped:
        get_logger("database").warning(
            "database_url_params_stripped",
            stripped_params=",".join(sorted(set(stripped))),
            detail="Removed unsupported psycopg query parameters from DATABASE_URL.",
        )
    rebuilt = f"{base}?{urlencode(kept)}" if kept else base
    return f"{rebuilt}{sep}{fragment}" if sep else rebuilt


def ensure_users_profile_row(
    session: Session,
    user_id: str,
    display_name: str = "Explorer",
) -> None:
    """Idempotently ensure `app.users_profile` has a row before FK inserts."""
    session.execute(
        text(
            """
            INSERT INTO app.users_profile (id, display_name)
            VALUES (:user_id, :display_name)
            ON CONFLICT (id) DO NOTHING
            """
        ),
        {"user_id": uuid.UUID(user_id), "display_name": display_name[:40] or "Explorer"},
    )


def create_db_engine(database_url: str, *, pool_size: int = 5, max_overflow: int = 2) -> Engine:
    """Create a single pooled SQLAlchemy engine compatible with Supabase transaction pooler."""
    normalized_url = normalize_database_url(database_url)
    return create_engine(
        normalized_url,
        pool_pre_ping=True,
        pool_size=pool_size,
        max_overflow=max_overflow,
        connect_args={
            "connect_timeout": 5,
            "options": "-c statement_timeout=5000",
            "prepare_threshold": None,
        },
    )


def ping_db(engine: Engine) -> bool:
    """Run a lightweight SELECT 1 health check against the consolidated SQLAlchemy pool."""
    try:
        with engine.connect() as conn:
            row = conn.execute(text("SELECT 1")).fetchone()
            return bool(row and row[0] == 1)
    except Exception:  # noqa: BLE001 - health probe reports False when DB is unreachable
        return False


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    """Return a sessionmaker bound to the given SQLAlchemy engine."""
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@contextmanager
def session_scope(
    factory: sessionmaker[Session],
    *,
    actor_id: str | None = None,
) -> Generator[Session, None, None]:
    """Provide a transactional scope around a series of operations."""
    session = factory()
    try:
        if actor_id:
            session.execute(
                text("SELECT set_config('app.actor_id', :actor_id, true)"),
                {"actor_id": actor_id},
            )
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
