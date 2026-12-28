"""Zero-dependency SQLite (WAL mode) persistence snapshot for InMemoryStore.

Persists accounts, email OTPs, profiles, handles, check-ins, badges, gallery snaps,
activities, pulse posts, parties, kudos, and bookmarks across server restarts.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from app.domain.models import (
    ActivityItem,
    AuthAccount,
    CheckInRecord,
    CommentRecord,
    EmailOtpRecord,
    GallerySnap,
    LeagueMember,
    MysteryState,
    NotificationRecord,
    PartyQuest,
    PulsePost,
    RefreshTokenRecord,
    ReportRecord,
    SpotNomination,
    TravelingRelic,
    UserBadge,
    UserProfile,
)
from app.infra.store import InMemoryStore


def dump_store_snapshot(store: InMemoryStore) -> dict[str, Any]:
    """Serialize InMemoryStore collections into JSON-ready dictionaries/lists."""
    with store.lock:
        return {
            "accounts_by_email": {
                k: v.model_dump(mode="json") for k, v in store.accounts_by_email.items()
            },
            "profiles_by_id": {
                k: v.model_dump(mode="json") for k, v in store.profiles_by_id.items()
            },
            "handle_to_user_id": dict(store.handle_to_user_id),
            "email_otps": {
                k: v.model_dump(mode="json") for k, v in store.email_otps.items()
            },
            "pulse_posts": [item.model_dump(mode="json") for item in store.pulse_posts],
            "check_ins": [item.model_dump(mode="json") for item in store.check_ins],
            "user_badges": [item.model_dump(mode="json") for item in store.user_badges],
            "gallery_snaps": [item.model_dump(mode="json") for item in store.gallery_snaps],
            "activities": [item.model_dump(mode="json") for item in store.activities],
            "party_quests": [item.model_dump(mode="json") for item in store.party_quests],
            "kudos_by_user": {k: sorted(v) for k, v in store.kudos_by_user.items()},
            "bookmarks_by_user": {k: sorted(v) for k, v in store.bookmarks_by_user.items()},
            "refresh_tokens": {
                k: v.model_dump(mode="json") for k, v in store.refresh_tokens.items()
            },
            "follows_by_user": {k: sorted(v) for k, v in store.follows_by_user.items()},
            "blocks_by_user": {k: sorted(v) for k, v in store.blocks_by_user.items()},
            "comments_by_post": {
                k: [item.model_dump(mode="json") for item in v]
                for k, v in store.comments_by_post.items()
            },
            "notifications_by_user": {
                k: [item.model_dump(mode="json") for item in v]
                for k, v in store.notifications_by_user.items()
            },
            "reports": [item.model_dump(mode="json") for item in store.reports],
            "mystery_by_user": {
                k: v.model_dump(mode="json") for k, v in store.mystery_by_user.items()
            },
            "nominations": [item.model_dump(mode="json") for item in store.nominations],
            "relics": [item.model_dump(mode="json") for item in store.relics],
            "league_seed": [item.model_dump(mode="json") for item in store.league_seed],
        }


def load_store_snapshot(store: InMemoryStore, rows: dict[str, Any]) -> None:
    """Hydrate an InMemoryStore from a {collection: payload} dict (JSON str or parsed)."""
    if not rows:
        return

    def _parse(key: str) -> Any:
        raw = rows[key]
        return json.loads(raw) if isinstance(raw, str) else raw

    with store.lock:
        if "accounts_by_email" in rows:
            store.accounts_by_email = {
                k: AuthAccount.model_validate(v) for k, v in _parse("accounts_by_email").items()
            }
        if "profiles_by_id" in rows:
            store.profiles_by_id = {
                k: UserProfile.model_validate(v) for k, v in _parse("profiles_by_id").items()
            }
        if "handle_to_user_id" in rows:
            store.handle_to_user_id = dict(_parse("handle_to_user_id"))
        if "email_otps" in rows:
            store.email_otps = {
                k: EmailOtpRecord.model_validate(v) for k, v in _parse("email_otps").items()
            }
        if "pulse_posts" in rows:
            store.pulse_posts = [PulsePost.model_validate(item) for item in _parse("pulse_posts")]
        if "check_ins" in rows:
            store.check_ins = [CheckInRecord.model_validate(item) for item in _parse("check_ins")]
        if "user_badges" in rows:
            store.user_badges = [UserBadge.model_validate(item) for item in _parse("user_badges")]
        if "gallery_snaps" in rows:
            store.gallery_snaps = [GallerySnap.model_validate(item) for item in _parse("gallery_snaps")]
        if "activities" in rows:
            store.activities = [ActivityItem.model_validate(item) for item in _parse("activities")]
        if "party_quests" in rows:
            store.party_quests = [PartyQuest.model_validate(item) for item in _parse("party_quests")]
        if "kudos_by_user" in rows:
            store.kudos_by_user = {k: set(v) for k, v in _parse("kudos_by_user").items()}
        if "bookmarks_by_user" in rows:
            store.bookmarks_by_user = {k: set(v) for k, v in _parse("bookmarks_by_user").items()}
        if "refresh_tokens" in rows:
            store.refresh_tokens = {
                k: RefreshTokenRecord.model_validate(v) for k, v in _parse("refresh_tokens").items()
            }
        if "follows_by_user" in rows:
            store.follows_by_user = {k: set(v) for k, v in _parse("follows_by_user").items()}
        if "blocks_by_user" in rows:
            store.blocks_by_user = {k: set(v) for k, v in _parse("blocks_by_user").items()}
        if "comments_by_post" in rows:
            store.comments_by_post = {
                k: [CommentRecord.model_validate(item) for item in v]
                for k, v in _parse("comments_by_post").items()
            }
        if "notifications_by_user" in rows:
            store.notifications_by_user = {
                k: [NotificationRecord.model_validate(item) for item in v]
                for k, v in _parse("notifications_by_user").items()
            }
        if "reports" in rows:
            store.reports = [ReportRecord.model_validate(item) for item in _parse("reports")]
        if "mystery_by_user" in rows:
            store.mystery_by_user = {
                k: MysteryState.model_validate(v) for k, v in _parse("mystery_by_user").items()
            }
        if "nominations" in rows:
            store.nominations = [
                SpotNomination.model_validate(item) for item in _parse("nominations")
            ]
        if "relics" in rows:
            store.relics = [TravelingRelic.model_validate(item) for item in _parse("relics")]
        if "league_seed" in rows:
            store.league_seed = [
                LeagueMember.model_validate(item) for item in _parse("league_seed")
            ]


class SQLitePersistence:
    """Thread-safe SQLite snapshot store using stdlib sqlite3 with WAL mode."""

    def __init__(self, db_path: str | Path) -> None:
        self._path = Path(db_path)
        self._path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS waymark_state (
                    collection TEXT PRIMARY KEY,
                    payload TEXT NOT NULL,
                    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
                )
                """
            )
            conn.commit()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(str(self._path), timeout=5.0, check_same_thread=False)

    def load_into(self, store: InMemoryStore) -> None:
        """Hydrate an InMemoryStore instance from SQLite if prior state exists."""
        with self._connect() as conn:
            rows = dict(conn.execute("SELECT collection, payload FROM waymark_state").fetchall())
        load_store_snapshot(store, rows)

    def save_from(self, store: InMemoryStore) -> None:
        """Persist the current InMemoryStore state atomically into SQLite."""
        snapshot = dump_store_snapshot(store)
        with self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO waymark_state (collection, payload, updated_at)
                VALUES (?, ?, datetime('now'))
                ON CONFLICT(collection) DO UPDATE SET
                    payload = excluded.payload,
                    updated_at = datetime('now')
                """,
                [(k, json.dumps(v)) for k, v in snapshot.items()],
            )
            conn.commit()
