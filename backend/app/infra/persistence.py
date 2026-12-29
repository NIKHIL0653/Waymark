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
    MediaAsset,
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
            "media_assets": {
                k: v.model_dump(mode="json") for k, v in store.media_assets.items()
            },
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


def load_store_snapshot(
    store: InMemoryStore,
    rows: dict[str, Any],
    *,
    reset_missing: bool = False,
) -> None:
    """Hydrate an InMemoryStore from a {collection: payload} dict (JSON str or parsed).

    When ``reset_missing`` is True, any persisted collection omitted from ``rows`` is reset
    to empty so reloading from an empty/partial durable store clears uncommitted in-memory state.
    ``nonces`` and ``audit_logs`` are intentionally preserved across reloads so an unrelated
    failed request never invalidates another user's in-flight nonce or erases security audit logs.
    """
    if not rows and not reset_missing:
        return

    def _parse(key: str) -> Any:
        raw = rows[key]
        return json.loads(raw) if isinstance(raw, str) else raw

    # Parse and validate all collections before acquiring store.lock so a corrupt row cannot
    # leave the store partially updated and the lock hold stays minimal.
    accounts_by_email = (
        {k: AuthAccount.model_validate(v) for k, v in _parse("accounts_by_email").items()}
        if "accounts_by_email" in rows
        else ({} if reset_missing else None)
    )
    profiles_by_id = (
        {k: UserProfile.model_validate(v) for k, v in _parse("profiles_by_id").items()}
        if "profiles_by_id" in rows
        else ({} if reset_missing else None)
    )
    handle_to_user_id = (
        dict(_parse("handle_to_user_id"))
        if "handle_to_user_id" in rows
        else ({} if reset_missing else None)
    )
    email_otps = (
        {k: EmailOtpRecord.model_validate(v) for k, v in _parse("email_otps").items()}
        if "email_otps" in rows
        else ({} if reset_missing else None)
    )
    pulse_posts = (
        [PulsePost.model_validate(item) for item in _parse("pulse_posts")]
        if "pulse_posts" in rows
        else ([] if reset_missing else None)
    )
    check_ins = (
        [CheckInRecord.model_validate(item) for item in _parse("check_ins")]
        if "check_ins" in rows
        else ([] if reset_missing else None)
    )
    user_badges = (
        [UserBadge.model_validate(item) for item in _parse("user_badges")]
        if "user_badges" in rows
        else ([] if reset_missing else None)
    )
    gallery_snaps = (
        [GallerySnap.model_validate(item) for item in _parse("gallery_snaps")]
        if "gallery_snaps" in rows
        else ([] if reset_missing else None)
    )
    media_assets = (
        {k: MediaAsset.model_validate(v) for k, v in _parse("media_assets").items()}
        if "media_assets" in rows
        else ({} if reset_missing else None)
    )
    activities = (
        [ActivityItem.model_validate(item) for item in _parse("activities")]
        if "activities" in rows
        else ([] if reset_missing else None)
    )
    party_quests = (
        [PartyQuest.model_validate(item) for item in _parse("party_quests")]
        if "party_quests" in rows
        else ([] if reset_missing else None)
    )
    kudos_by_user = (
        {k: set(v) for k, v in _parse("kudos_by_user").items()}
        if "kudos_by_user" in rows
        else ({} if reset_missing else None)
    )
    bookmarks_by_user = (
        {k: set(v) for k, v in _parse("bookmarks_by_user").items()}
        if "bookmarks_by_user" in rows
        else ({} if reset_missing else None)
    )
    refresh_tokens = (
        {k: RefreshTokenRecord.model_validate(v) for k, v in _parse("refresh_tokens").items()}
        if "refresh_tokens" in rows
        else ({} if reset_missing else None)
    )
    follows_by_user = (
        {k: set(v) for k, v in _parse("follows_by_user").items()}
        if "follows_by_user" in rows
        else ({} if reset_missing else None)
    )
    blocks_by_user = (
        {k: set(v) for k, v in _parse("blocks_by_user").items()}
        if "blocks_by_user" in rows
        else ({} if reset_missing else None)
    )
    comments_by_post = (
        {
            k: [CommentRecord.model_validate(item) for item in v]
            for k, v in _parse("comments_by_post").items()
        }
        if "comments_by_post" in rows
        else ({} if reset_missing else None)
    )
    notifications_by_user = (
        {
            k: [NotificationRecord.model_validate(item) for item in v]
            for k, v in _parse("notifications_by_user").items()
        }
        if "notifications_by_user" in rows
        else ({} if reset_missing else None)
    )
    reports = (
        [ReportRecord.model_validate(item) for item in _parse("reports")]
        if "reports" in rows
        else ([] if reset_missing else None)
    )
    mystery_by_user = (
        {k: MysteryState.model_validate(v) for k, v in _parse("mystery_by_user").items()}
        if "mystery_by_user" in rows
        else ({} if reset_missing else None)
    )
    nominations = (
        [SpotNomination.model_validate(item) for item in _parse("nominations")]
        if "nominations" in rows
        else ([] if reset_missing else None)
    )
    relics = (
        [TravelingRelic.model_validate(item) for item in _parse("relics")]
        if "relics" in rows
        else ([] if reset_missing else None)
    )
    league_seed = (
        [LeagueMember.model_validate(item) for item in _parse("league_seed")]
        if "league_seed" in rows
        else ([] if reset_missing else None)
    )

    with store.lock:
        if accounts_by_email is not None:
            store.accounts_by_email = accounts_by_email
        if profiles_by_id is not None:
            store.profiles_by_id = profiles_by_id
        if handle_to_user_id is not None:
            store.handle_to_user_id = handle_to_user_id
        if email_otps is not None:
            store.email_otps = email_otps
        if pulse_posts is not None:
            store.pulse_posts = pulse_posts
        if check_ins is not None:
            store.check_ins = check_ins
        if user_badges is not None:
            store.user_badges = user_badges
        if gallery_snaps is not None:
            store.gallery_snaps = gallery_snaps
        if media_assets is not None:
            store.media_assets = media_assets
        if activities is not None:
            store.activities = activities
        if party_quests is not None:
            store.party_quests = party_quests
        if kudos_by_user is not None:
            store.kudos_by_user = kudos_by_user
        if bookmarks_by_user is not None:
            store.bookmarks_by_user = bookmarks_by_user
        if refresh_tokens is not None:
            store.refresh_tokens = refresh_tokens
        if follows_by_user is not None:
            store.follows_by_user = follows_by_user
        if blocks_by_user is not None:
            store.blocks_by_user = blocks_by_user
        if comments_by_post is not None:
            store.comments_by_post = comments_by_post
        if notifications_by_user is not None:
            store.notifications_by_user = notifications_by_user
        if reports is not None:
            store.reports = reports
        if mystery_by_user is not None:
            store.mystery_by_user = mystery_by_user
        if nominations is not None:
            store.nominations = nominations
        if relics is not None:
            store.relics = relics
        if league_seed is not None:
            store.league_seed = league_seed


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
        load_store_snapshot(store, rows, reset_missing=True)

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
