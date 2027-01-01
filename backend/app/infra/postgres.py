"""Retired psycopg_pool / app.kv_snapshot adapter (replaced by SQLAlchemy 2.0 in M7.6).

Runtime code uses the single consolidated SQLAlchemy Engine from ``app.infra.database``.
To backfill any legacy ``app.kv_snapshot`` rows into relational tables, run:

    uv run python -m app.cli.migrate_kv_snapshot
"""

from __future__ import annotations

__all__: list[str] = []
