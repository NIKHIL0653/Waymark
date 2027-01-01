"""One-time idempotent CLI helper to backfill legacy app.kv_snapshot rows into relational tables."""

from __future__ import annotations

import json
import sys
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.core.config import get_settings
from app.core.logging import get_logger
from app.infra.database import create_db_engine, create_session_factory, session_scope
from app.infra.db_models import (
    ActivityRow,
    AuthAccountRow,
    CheckInRow,
    ContentReportRow,
    EmailOtpRow,
    FollowRow,
    GallerySnapRow,
    MediaAssetRow,
    NotificationRow,
    PartyQuestRow,
    QuestBookmarkRow,
    RefreshTokenRow,
    UserBadgeRow,
    UserBlockRow,
    UsersProfileRow,
)


def _parse_dt(raw: Any, fallback: datetime | None = None) -> datetime | None:
    if raw is None or raw == "":
        return fallback
    if isinstance(raw, datetime):
        return raw if raw.tzinfo is not None else raw.replace(tzinfo=UTC)
    parsed = datetime.fromisoformat(str(raw))
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def migrate_kv_snapshot(database_url: str) -> dict[str, int]:
    """Read legacy app.kv_snapshot collections (if present) and upsert into relational tables."""
    logger = get_logger("migrate_kv_snapshot")
    engine = create_db_engine(database_url)
    counts: dict[str, int] = {}
    try:
        with engine.connect() as conn:
            exists = conn.execute(
                text(
                    """
                    SELECT EXISTS (
                        SELECT 1 FROM information_schema.tables
                        WHERE table_schema = 'app' AND table_name = 'kv_snapshot'
                    )
                    """
                )
            ).scalar()
            if not exists:
                logger.info("kv_snapshot_table_missing", detail="No legacy kv_snapshot table found.")
                return counts
            rows: dict[str, Any] = dict(
                conn.execute(text("SELECT collection, payload FROM app.kv_snapshot")).fetchall()
            )
        if not rows:
            logger.info("kv_snapshot_empty", detail="No rows to migrate.")
            return counts

        def _get(name: str, default: Any) -> Any:
            raw = rows.get(name)
            if raw is None:
                return default
            return json.loads(raw) if isinstance(raw, str) else raw

        now = datetime.now(UTC)
        factory = create_session_factory(engine)
        with session_scope(factory) as session:
            # 1. profiles_by_id
            profiles = _get("profiles_by_id", {})
            for uid, p in profiles.items():
                stmt = (
                    pg_insert(UsersProfileRow)
                    .values(
                        id=uuid.UUID(uid),
                        handle=p.get("handle"),
                        display_name=(p.get("display_name") or "Explorer")[:40],
                        avatar_preset_id=(p.get("avatar_preset_id") or "pine_compass")[:40],
                        avatar_object_key=p.get("avatar_data_url"),
                        bio=(p.get("bio") or "")[:160],
                        macro_region=(p.get("macro_region") or "Global / Traveling")[:80],
                        home_lat=p.get("home_lat"),
                        home_lng=p.get("home_lng"),
                        terrain_pref=p.get("terrain_pref") or "both",
                        birth_year=p.get("birth_year"),
                        activity_interests=list(p.get("activity_interests") or []),
                        pulse_visibility=p.get("pulse_visibility") or "public_buffered",
                        total_points=int(p.get("total_points") or 0),
                        explorer_level=max(1, int(p.get("explorer_level") or 1)),
                        xp=int(p.get("xp") or 0),
                        level=max(1, int(p.get("level") or 1)),
                        country_code=p.get("country_code"),
                        current_streak_weeks=max(0, int(p.get("current_streak_weeks") or 0)),
                        onboarding_completed_at=_parse_dt(p.get("onboarding_completed_at")),
                        created_at=_parse_dt(p.get("created_at"), now),
                        updated_at=_parse_dt(p.get("updated_at"), now),
                        deleted_at=_parse_dt(p.get("deleted_at")),
                    )
                    .on_conflict_do_nothing(index_elements=["id"])
                )
                session.execute(stmt)
            counts["profiles"] = len(profiles)

            # 2. accounts_by_email
            accounts = _get("accounts_by_email", {})
            for acc in accounts.values():
                stmt = (
                    pg_insert(AuthAccountRow)
                    .values(
                        user_id=uuid.UUID(acc["user_id"]),
                        email=str(acc["email"]).strip().lower(),
                        password_hash=acc["password_hash"],
                        email_verified=bool(acc.get("email_verified", False)),
                        created_at=_parse_dt(acc.get("created_at"), now),
                    )
                    .on_conflict_do_nothing(index_elements=["user_id"])
                )
                session.execute(stmt)
            counts["accounts"] = len(accounts)

            # 3. refresh_tokens
            tokens = _get("refresh_tokens", {})
            for rec in tokens.values():
                stmt = (
                    pg_insert(RefreshTokenRow)
                    .values(
                        token_hash=rec["token_hash"],
                        user_id=uuid.UUID(rec["user_id"]),
                        device_label=(rec.get("device_label") or "app")[:80],
                        expires_at=_parse_dt(rec.get("expires_at"), now),
                        revoked_at=_parse_dt(rec.get("revoked_at")),
                        created_at=_parse_dt(rec.get("created_at"), now),
                    )
                    .on_conflict_do_nothing(index_elements=["token_hash"])
                )
                session.execute(stmt)
            counts["refresh_tokens"] = len(tokens)

            # 4. email_otps
            otps = _get("email_otps", {})
            for rec in otps.values():
                stmt = (
                    pg_insert(EmailOtpRow)
                    .values(
                        email=str(rec["email"]).strip().lower(),
                        purpose=rec.get("purpose", "verify_email"),
                        code_hash=rec["code_hash"],
                        attempts=int(rec.get("attempts") or 0),
                        consumed=bool(rec.get("consumed", False)),
                        expires_at=_parse_dt(rec.get("expires_at"), now),
                        last_sent_at=_parse_dt(rec.get("last_sent_at"), now),
                    )
                    .on_conflict_do_nothing(index_elements=["email", "purpose"])
                )
                session.execute(stmt)
            counts["email_otps"] = len(otps)

            # 5. media_assets
            media_assets = _get("media_assets", {})
            for asset in media_assets.values():
                trip_id_val = asset.get("trip_id")
                stmt = (
                    pg_insert(MediaAssetRow)
                    .values(
                        id=asset["id"],
                        owner_user_id=uuid.UUID(asset["owner_user_id"]),
                        content_type=asset.get("content_type", "image/jpeg"),
                        size_bytes=max(1, int(asset.get("size_bytes") or 1)),
                        raw_object_key=asset["raw_object_key"],
                        trip_id=uuid.UUID(trip_id_val) if trip_id_val else None,
                        spot_id=asset.get("spot_id"),
                        captured_at=_parse_dt(asset.get("captured_at")),
                        status=asset.get("status", "pending_upload"),
                        variants_json=dict(asset.get("variants") or {}),
                        exif_stripped_at=_parse_dt(asset.get("exif_stripped_at")),
                        error_code=asset.get("error_code"),
                        created_at=_parse_dt(asset.get("created_at"), now),
                        updated_at=_parse_dt(asset.get("updated_at"), now),
                    )
                    .on_conflict_do_nothing(index_elements=["id"])
                )
                session.execute(stmt)
            counts["media_assets"] = len(media_assets)

            # 6. gallery_snaps
            snaps = _get("gallery_snaps", [])
            for s in snaps:
                trip_id_val = s.get("trip_id")
                stmt = (
                    pg_insert(GallerySnapRow)
                    .values(
                        id=uuid.UUID(s["id"]),
                        user_id=uuid.UUID(s["user_id"]),
                        quest_id=s["quest_id"],
                        quest_title=(s.get("quest_title") or "")[:100],
                        spot_id=s["spot_id"],
                        spot_name=(s.get("spot_name") or "")[:120],
                        badge_icon=(s.get("badge_icon") or "compass")[:40],
                        badge_name=(s.get("badge_name") or "")[:80],
                        object_key=s["image_data_url"],
                        trip_id=uuid.UUID(trip_id_val) if trip_id_val else None,
                        exif_stripped=bool(s.get("exif_stripped", True)),
                        captured_at_bucket=(s.get("captured_at_bucket") or "Recently")[:32],
                        created_at=now,
                    )
                    .on_conflict_do_nothing(index_elements=["id"])
                )
                session.execute(stmt)
            counts["gallery_snaps"] = len(snaps)

            # 7. follows_by_user
            follows = _get("follows_by_user", {})
            follow_count = 0
            for follower_id, followees in follows.items():
                for followee_id in followees:
                    if follower_id == followee_id:
                        continue
                    stmt = (
                        pg_insert(FollowRow)
                        .values(
                            follower_id=uuid.UUID(follower_id),
                            followee_id=uuid.UUID(followee_id),
                        )
                        .on_conflict_do_nothing(index_elements=["follower_id", "followee_id"])
                    )
                    session.execute(stmt)
                    follow_count += 1
            counts["follows"] = follow_count

            # 8. blocks_by_user
            blocks = _get("blocks_by_user", {})
            block_count = 0
            for blocker_id, blocked_ids in blocks.items():
                for blocked_id in blocked_ids:
                    if blocker_id == blocked_id:
                        continue
                    stmt = (
                        pg_insert(UserBlockRow)
                        .values(
                            blocker_id=uuid.UUID(blocker_id),
                            blocked_id=uuid.UUID(blocked_id),
                        )
                        .on_conflict_do_nothing(index_elements=["blocker_id", "blocked_id"])
                    )
                    session.execute(stmt)
                    block_count += 1
            counts["blocks"] = block_count

            # 9. reports
            reports = _get("reports", [])
            for r in reports:
                stmt = (
                    pg_insert(ContentReportRow)
                    .values(
                        id=uuid.UUID(r["id"]),
                        reporter_id=uuid.UUID(r["reporter_id"]),
                        target_kind=r["target_kind"],
                        target_id=str(r["target_id"]),
                        reason=(r.get("reason") or "other")[:40],
                        details=(r.get("details") or "")[:300],
                        status=r.get("status") or "open",
                        created_at=_parse_dt(r.get("created_at"), now),
                    )
                    .on_conflict_do_nothing(index_elements=["id"])
                )
                session.execute(stmt)
            counts["reports"] = len(reports)

            # 10. bookmarks_by_user
            bookmarks = _get("bookmarks_by_user", {})
            bm_count = 0
            for uid, quest_ids in bookmarks.items():
                for qid in quest_ids:
                    stmt = (
                        pg_insert(QuestBookmarkRow)
                        .values(user_id=uuid.UUID(uid), quest_id=qid)
                        .on_conflict_do_nothing(index_elements=["user_id", "quest_id"])
                    )
                    session.execute(stmt)
                    bm_count += 1
            counts["quest_bookmarks"] = bm_count

            # 11. party_quests
            parties = _get("party_quests", [])
            for p in parties:
                stmt = (
                    pg_insert(PartyQuestRow)
                    .values(
                        id=uuid.UUID(p["id"]),
                        title=(p.get("title") or "Party")[:50],
                        quest_id=p["quest_id"],
                        region=(p.get("region") or "Global")[:80],
                        mode=p.get("mode") or "async_relay",
                        members=list(p.get("members") or []),
                        cleared_spots=int(p.get("cleared_spots") or 0),
                        total_spots=int(p.get("total_spots") or 0),
                        invite_code=p["invite_code"],
                    )
                    .on_conflict_do_nothing(index_elements=["id"])
                )
                session.execute(stmt)
            counts["party_quests"] = len(parties)

            # 12. activities
            activities = _get("activities", [])
            for a in activities:
                stmt = (
                    pg_insert(ActivityRow)
                    .values(
                        id=uuid.UUID(a["id"]),
                        user_id=uuid.UUID(a["user_id"]),
                        kind=a.get("kind") or "profile",
                        title=(a.get("title") or "")[:120],
                        subtitle=(a.get("subtitle") or "")[:200],
                        points_delta=int(a.get("points_delta") or 0),
                        created_at=_parse_dt(a.get("created_at"), now),
                    )
                    .on_conflict_do_nothing(index_elements=["id"])
                )
                session.execute(stmt)
            counts["activities"] = len(activities)

            # 13. check_ins
            check_ins = _get("check_ins", [])
            for c in check_ins:
                lat = float(c["lat_raw"])
                lng = float(c["lng_raw"])
                stmt = (
                    pg_insert(CheckInRow)
                    .values(
                        id=uuid.UUID(c["id"]),
                        user_id=uuid.UUID(c["user_id"]),
                        quest_id=c["quest_id"],
                        spot_id=c["spot_id"],
                        location=f"SRID=4326;POINT({lng} {lat})",
                        accuracy_meters=float(c.get("accuracy_meters") or 0.0),
                        altitude_raw=c.get("altitude_raw"),
                        points_awarded=int(c.get("points_awarded") or 0),
                        snap_bonus_points=int(c.get("snap_bonus_points") or 0),
                        created_at=_parse_dt(c.get("created_at"), now),
                    )
                    .on_conflict_do_nothing(index_elements=["user_id", "spot_id"])
                )
                session.execute(stmt)
            counts["check_ins"] = len(check_ins)

            # 14. user_badges
            user_badges = _get("user_badges", [])
            for ub in user_badges:
                badge_obj = ub.get("badge") or {}
                badge_id = badge_obj.get("id") or ub.get("badge_id")
                if not badge_id:
                    continue
                stmt = (
                    pg_insert(UserBadgeRow)
                    .values(
                        id=uuid.UUID(ub["id"]),
                        user_id=uuid.UUID(ub["user_id"]),
                        badge_id=badge_id,
                        quest_id=ub["quest_id"],
                        spot_id=ub.get("spot_id"),
                        earned_at_bucket=(ub.get("earned_at_bucket") or "just now")[:32],
                        points_awarded=int(ub.get("points_awarded") or 0),
                        created_at=now,
                    )
                    .on_conflict_do_nothing(index_elements=["user_id", "badge_id"])
                )
                session.execute(stmt)
            counts["user_badges"] = len(user_badges)

            # 15. notifications_by_user
            notifs_by_user = _get("notifications_by_user", {})
            notif_count = 0
            for uid, items in notifs_by_user.items():
                for n in items:
                    actor_raw = n.get("actor_id")
                    stmt = (
                        pg_insert(NotificationRow)
                        .values(
                            id=uuid.UUID(n["id"]),
                            user_id=uuid.UUID(uid),
                            type=n.get("kind") or "follow",
                            actor_id=uuid.UUID(actor_raw) if actor_raw else None,
                            payload_json=dict(n.get("payload_json") or {}),
                            read_at=_parse_dt(n.get("read_at")),
                            created_at=_parse_dt(n.get("created_at"), now),
                        )
                        .on_conflict_do_nothing(index_elements=["id"])
                    )
                    session.execute(stmt)
                    notif_count += 1
            counts["notifications"] = notif_count

            # Explicitly log any legacy/deferred collections that were not migrated.
            migrated_keys = {
                "profiles_by_id",
                "accounts_by_email",
                "refresh_tokens",
                "email_otps",
                "media_assets",
                "gallery_snaps",
                "follows_by_user",
                "blocks_by_user",
                "reports",
                "bookmarks_by_user",
                "party_quests",
                "activities",
                "check_ins",
                "user_badges",
                "notifications_by_user",
            }
            skipped = sorted(k for k in rows if k not in migrated_keys)
            if skipped:
                logger.warning("kv_snapshot_skipped_collections", collections=",".join(skipped))

        logger.info("kv_snapshot_migrated", **counts)
        return counts
    finally:
        engine.dispose()


def main() -> int:
    cfg = get_settings()
    if not cfg.database_url:
        sys.stderr.write("DATABASE_URL is required to run migrate_kv_snapshot.\n")
        return 1
    counts = migrate_kv_snapshot(cfg.database_url)
    sys.stdout.write(json.dumps({"ok": True, "migrated": counts}) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
