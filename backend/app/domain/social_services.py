"""Production social graph, comments, search, notifications, and trust/safety services."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from app.core.errors import ForbiddenError, NotFoundError, ValidationDomainError
from app.core.logging import get_logger
from app.domain.models import CommentRecord, NotificationRecord, ReportRecord
from app.domain.privacy import (
    PrivacySanitizer,
    bucket_relative_time,
    get_symmetric_blocked_ids,
)
from app.infra.push import NoOpPushNotifier, PushNotifier
from app.infra.store import InMemoryStore


def _utcnow() -> datetime:
    return datetime.now(UTC)


class SocialService:
    """Handles follows, comments, search, notifications, push tokens, blocks, reports, and squad joins."""

    def __init__(
        self,
        store: InMemoryStore,
        *,
        push_notifier: PushNotifier | None = None,
        session_factory: Any | None = None,
    ) -> None:
        self._store = store
        self._push_notifier: PushNotifier = push_notifier or NoOpPushNotifier()
        self._session_factory = session_factory
        self._logger = get_logger("social")

    def register_push_token(
        self,
        user_id: str,
        *,
        expo_push_token: str,
        platform: str,
    ) -> dict[str, Any]:
        token = expo_push_token.strip()
        if not token or len(token) > 255:
            raise ValidationDomainError("Invalid Expo push token.")
        if platform not in {"ios", "android", "web"}:
            raise ValidationDomainError("Platform must be ios, android, or web.")
        if self._session_factory is not None:
            from sqlalchemy import text

            from app.infra.database import ensure_users_profile_row, session_scope

            user_uuid = uuid.UUID(user_id)
            now = _utcnow()
            with session_scope(self._session_factory, actor_id=user_id) as session:
                ensure_users_profile_row(session, user_id)
                session.execute(
                    text(
                        """
                        SELECT app.upsert_device_push_token(
                            CAST(:id AS uuid),
                            CAST(:user_id AS uuid),
                            CAST(:token AS varchar(255)),
                            CAST(:platform AS varchar(16)),
                            CAST(:now AS timestamptz)
                        )
                        """
                    ),
                    {
                        "id": uuid.uuid4(),
                        "user_id": user_uuid,
                        "token": token,
                        "platform": platform,
                        "now": now,
                    },
                )
        with self._store.lock:
            for uid, token_map in self._store.device_push_tokens_by_user.items():
                if uid != user_id and token in token_map:
                    del token_map[token]
            user_tokens = self._store.device_push_tokens_by_user.setdefault(user_id, {})
            user_tokens[token] = platform
        return {"registered": True, "platform": platform}

    def delete_push_token(self, user_id: str, *, expo_push_token: str) -> dict[str, Any]:
        token = expo_push_token.strip()
        removed = False
        if self._session_factory is not None:
            from sqlalchemy import delete

            from app.infra.database import session_scope
            from app.infra.db_models import DevicePushTokenRow

            with session_scope(self._session_factory, actor_id=user_id) as session:
                res = session.execute(
                    delete(DevicePushTokenRow).where(
                        DevicePushTokenRow.user_id == uuid.UUID(user_id),
                        DevicePushTokenRow.expo_push_token == token,
                    )
                )
                removed = bool(getattr(res, "rowcount", 0))
        with self._store.lock:
            user_tokens = self._store.device_push_tokens_by_user.get(user_id, {})
            if token in user_tokens:
                del user_tokens[token]
                removed = True
        return {"deleted": removed}

    def _collect_push_tokens(self, user_id: str) -> list[str]:
        tokens = list(self._store.device_push_tokens_by_user.get(user_id, {}).keys())
        if tokens or self._session_factory is None:
            return tokens
        try:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import DevicePushTokenRow

            with session_scope(self._session_factory, actor_id=user_id) as session:
                rows = session.execute(
                    select(DevicePushTokenRow.expo_push_token).where(
                        DevicePushTokenRow.user_id == uuid.UUID(user_id)
                    )
                ).scalars()
                return list(rows)
        except Exception as exc:  # noqa: BLE001
            self._logger.warning(
                "push_token_db_lookup_failed",
                error_code="push_token_db_error",
                detail=str(exc),
            )
            return []

    def _record_notification_in_memory(
        self,
        *,
        recipient_id: str,
        actor_id: str | None,
        kind: str,
        title: str,
        entity_id: str | None = None,
        payload_json: dict[str, Any] | None = None,
    ) -> tuple[str, datetime, dict[str, Any]] | None:
        if actor_id and actor_id == recipient_id:
            return None
        notif_id = str(uuid.uuid4())
        now = _utcnow()
        payload = {"title": title[:120], "entity_id": entity_id, **(payload_json or {})}
        return notif_id, now, payload

    def _append_notification_in_memory(
        self,
        *,
        notif_id: str,
        recipient_id: str,
        actor_id: str | None,
        kind: str,
        title: str,
        entity_id: str | None,
        payload: dict[str, Any],
        now: datetime,
    ) -> None:
        with self._store.lock:
            inbox = self._store.notifications_by_user.setdefault(recipient_id, [])
            inbox.insert(
                0,
                NotificationRecord(
                    id=notif_id,
                    recipient_id=recipient_id,
                    actor_id=actor_id,
                    kind=kind,  # type: ignore[arg-type]
                    entity_id=entity_id,
                    title=title[:120],
                    payload_json=payload,
                    created_at=now,
                ),
            )
            del inbox[100:]

    def _persist_and_send_notification(
        self,
        *,
        notif_id: str,
        recipient_id: str,
        actor_id: str | None,
        kind: str,
        title: str,
        payload: dict[str, Any],
        now: datetime,
    ) -> None:
        if self._session_factory is not None:
            import json

            from sqlalchemy import text

            from app.infra.database import ensure_users_profile_row, session_scope
            from app.infra.db_models import NotificationRow

            recipient_uuid = uuid.UUID(recipient_id)
            actor_uuid = uuid.UUID(actor_id) if actor_id else None
            effective_actor = actor_id if actor_id else recipient_id
            with session_scope(self._session_factory, actor_id=effective_actor) as session:
                ensure_users_profile_row(session, recipient_id)
                if actor_uuid is not None:
                    ensure_users_profile_row(session, actor_id)  # type: ignore[arg-type]
                if actor_uuid is None and kind == "badge_earned":
                    session.execute(
                        text(
                            """
                            SELECT app.insert_system_notification(
                                CAST(:id AS uuid),
                                CAST(:user_id AS uuid),
                                CAST(:type AS varchar(32)),
                                CAST(:payload_json AS jsonb),
                                CAST(:created_at AS timestamptz)
                            )
                            """
                        ),
                        {
                            "id": uuid.UUID(notif_id),
                            "user_id": recipient_uuid,
                            "type": kind,
                            "payload_json": json.dumps(payload),
                            "created_at": now,
                        },
                    )
                else:
                    session.add(
                        NotificationRow(
                            id=uuid.UUID(notif_id),
                            user_id=recipient_uuid,
                            type=kind,
                            actor_id=actor_uuid,
                            payload_json=payload,
                            read_at=None,
                            created_at=now,
                        )
                    )
        entity_id_val = payload.get("entity_id")
        self._append_notification_in_memory(
            notif_id=notif_id,
            recipient_id=recipient_id,
            actor_id=actor_id,
            kind=kind,
            title=title,
            entity_id=str(entity_id_val) if entity_id_val is not None else None,
            payload=payload,
            now=now,
        )
        tokens = self._collect_push_tokens(recipient_id)
        if tokens:
            try:
                self._push_notifier.send(
                    tokens=tokens,
                    title="Waymark",
                    body=title[:120],
                    data={"type": kind, "notification_id": notif_id, **payload},
                )
            except Exception as exc:  # noqa: BLE001
                self._logger.warning(
                    "expo_push_dispatch_failed",
                    error_code="push_dispatch_error",
                    detail=str(exc),
                )

    def _push_notification(
        self,
        *,
        recipient_id: str,
        actor_id: str | None,
        kind: str,
        title: str,
        entity_id: str | None = None,
        payload_json: dict[str, Any] | None = None,
    ) -> None:
        with self._store.lock:
            recorded = self._record_notification_in_memory(
                recipient_id=recipient_id,
                actor_id=actor_id,
                kind=kind,
                title=title,
                entity_id=entity_id,
                payload_json=payload_json,
            )
        if recorded is None:
            return
        notif_id, now, payload = recorded
        self._persist_and_send_notification(
            notif_id=notif_id,
            recipient_id=recipient_id,
            actor_id=actor_id,
            kind=kind,
            title=title,
            payload=payload,
            now=now,
        )

    def notify_trip_like(self, *, actor_id: str, trip_id: str, recipient_id: str) -> None:
        if actor_id == recipient_id:
            return
        with self._store.lock:
            actor = self._store.profiles_by_id.get(actor_id)
            actor_label = f"@{actor.handle}" if actor and actor.handle else "Someone"
            title = f"{actor_label} liked your trip"
            recorded = self._record_notification_in_memory(
                recipient_id=recipient_id,
                actor_id=actor_id,
                kind="like",
                title=title,
                entity_id=trip_id,
                payload_json={"trip_id": trip_id},
            )
        if recorded is None:
            return
        notif_id, now, payload = recorded
        self._persist_and_send_notification(
            notif_id=notif_id,
            recipient_id=recipient_id,
            actor_id=actor_id,
            kind="like",
            title=title,
            payload=payload,
            now=now,
        )

    def notify_trip_comment(
        self,
        *,
        actor_id: str,
        trip_id: str,
        recipient_id: str,
        comment_id: str | None = None,
    ) -> None:
        if actor_id == recipient_id:
            return
        with self._store.lock:
            actor = self._store.profiles_by_id.get(actor_id)
            actor_label = f"@{actor.handle}" if actor and actor.handle else "Someone"
            title = f"{actor_label} commented on your trip"
            recorded = self._record_notification_in_memory(
                recipient_id=recipient_id,
                actor_id=actor_id,
                kind="comment",
                title=title,
                entity_id=trip_id,
                payload_json={"trip_id": trip_id, "comment_id": comment_id},
            )
        if recorded is None:
            return
        notif_id, now, payload = recorded
        self._persist_and_send_notification(
            notif_id=notif_id,
            recipient_id=recipient_id,
            actor_id=actor_id,
            kind="comment",
            title=title,
            payload=payload,
            now=now,
        )

    def notify_badge_earned(
        self,
        *,
        user_id: str,
        badge_id: str,
        trip_id: str | None = None,
    ) -> None:
        with self._store.lock:
            badge = self._store.badges.get(badge_id)
            badge_name = badge.name if badge else badge_id
            title = f"Badge earned: {badge_name}"
            recorded = self._record_notification_in_memory(
                recipient_id=user_id,
                actor_id=None,
                kind="badge_earned",
                title=title,
                entity_id=badge_id,
                payload_json={"badge_id": badge_id, "trip_id": trip_id},
            )
        if recorded is None:
            return
        notif_id, now, payload = recorded
        self._persist_and_send_notification(
            notif_id=notif_id,
            recipient_id=user_id,
            actor_id=None,
            kind="badge_earned",
            title=title,
            payload=payload,
            now=now,
        )

    def _resolve_user_by_handle(self, raw_handle: str) -> str:
        handle = raw_handle.strip().lower().lstrip("@")
        target_id = self._store.handle_to_user_id.get(handle)
        if not target_id:
            raise NotFoundError("Explorer not found.")
        profile = self._store.profiles_by_id.get(target_id)
        if profile is None or profile.deleted_at is not None:
            raise NotFoundError("Explorer not found.")
        return target_id

    def _resolve_user_by_id_or_handle(self, identifier: str) -> str:
        raw = identifier.strip()
        if not raw:
            raise NotFoundError("Explorer not found.")
        profile = self._store.profiles_by_id.get(raw)
        if profile is not None and profile.deleted_at is None:
            return profile.id
        return self._resolve_user_by_handle(raw)

    def follow(self, actor_id: str, raw_handle: str) -> dict[str, Any]:
        recorded: tuple[str, datetime, dict[str, Any]] | None = None
        target_id = ""
        title = ""
        if self._session_factory is not None:
            from sqlalchemy import func, select
            from sqlalchemy.dialects.postgresql import insert as pg_insert

            from app.infra.database import ensure_users_profile_row, session_scope
            from app.infra.db_models import FollowRow, UserBlockRow, UsersProfileRow

            with self._store.lock:
                try:
                    target_id = self._resolve_user_by_id_or_handle(raw_handle)
                except NotFoundError:
                    target_id = ""
            with session_scope(self._session_factory, actor_id=actor_id) as session:
                if not target_id:
                    clean = raw_handle.strip().lstrip("@")
                    row = session.execute(
                        select(UsersProfileRow).where(
                            UsersProfileRow.deleted_at.is_(None),
                            func.lower(UsersProfileRow.handle) == clean.lower(),
                        )
                    ).scalar_one_or_none()
                    if row is None:
                        try:
                            target_uuid_cand = uuid.UUID(clean)
                        except ValueError as exc:
                            raise NotFoundError("Explorer not found.") from exc
                        row = session.get(UsersProfileRow, target_uuid_cand)
                    if row is None or row.deleted_at is not None:
                        raise NotFoundError("Explorer not found.")
                    target_id = str(row.id)
                if actor_id == target_id:
                    raise ValidationDomainError("You cannot follow yourself.")
                actor_uuid = uuid.UUID(actor_id)
                target_uuid = uuid.UUID(target_id)
                # Enforce bidirectional block check in Postgres BEFORE any state mutation.
                blocked = session.execute(
                    select(UserBlockRow.blocker_id).where(
                        ((UserBlockRow.blocker_id == actor_uuid) & (UserBlockRow.blocked_id == target_uuid))
                        | ((UserBlockRow.blocker_id == target_uuid) & (UserBlockRow.blocked_id == actor_uuid))
                    )
                ).first()
                if blocked is not None:
                    raise ForbiddenError("You cannot follow this explorer.", code="user_blocked")
                ensure_users_profile_row(session, actor_id)
                ensure_users_profile_row(session, target_id)
                res = session.execute(
                    pg_insert(FollowRow)
                    .values(follower_id=actor_uuid, followee_id=target_uuid)
                    .on_conflict_do_nothing(index_elements=["follower_id", "followee_id"])
                )
                added = bool(getattr(res, "rowcount", 0))
                follower_count = int(
                    session.execute(
                        select(func.count()).select_from(FollowRow).where(FollowRow.followee_id == target_uuid)
                    ).scalar_one()
                )
            with self._store.lock:
                self._store.follows_by_user.setdefault(actor_id, set()).add(target_id)
                if added:
                    actor = self._store.profiles_by_id.get(actor_id)
                    actor_label = f"@{actor.handle}" if actor and actor.handle else "Someone"
                    title = f"{actor_label} started following you"
                    recorded = self._record_notification_in_memory(
                        recipient_id=target_id,
                        actor_id=actor_id,
                        kind="follow",
                        title=title,
                        entity_id=actor_id,
                    )
        else:
            with self._store.lock:
                target_id = self._resolve_user_by_id_or_handle(raw_handle)
                if actor_id == target_id:
                    raise ValidationDomainError("You cannot follow yourself.")
                if target_id in get_symmetric_blocked_ids(self._store, actor_id):
                    raise ForbiddenError(
                        "You cannot follow this explorer.",
                        code="user_blocked",
                    )
                following = self._store.follows_by_user.setdefault(actor_id, set())
                added = target_id not in following
                following.add(target_id)
                if added:
                    actor = self._store.profiles_by_id.get(actor_id)
                    actor_label = f"@{actor.handle}" if actor and actor.handle else "Someone"
                    title = f"{actor_label} started following you"
                    recorded = self._record_notification_in_memory(
                        recipient_id=target_id,
                        actor_id=actor_id,
                        kind="follow",
                        title=title,
                        entity_id=actor_id,
                    )
                follower_count = sum(1 for s in self._store.follows_by_user.values() if target_id in s)
        if recorded is not None:
            notif_id, now, payload = recorded
            self._persist_and_send_notification(
                notif_id=notif_id,
                recipient_id=target_id,
                actor_id=actor_id,
                kind="follow",
                title=title,
                payload=payload,
                now=now,
            )
        return {"following": True, "follower_count": follower_count}

    def _resolve_target_user_id(self, session: Any, raw_identifier: str) -> str:
        from sqlalchemy import func, select

        from app.infra.db_models import UsersProfileRow

        with self._store.lock:
            try:
                return self._resolve_user_by_id_or_handle(raw_identifier)
            except NotFoundError:
                pass
        clean = raw_identifier.strip().lstrip("@")
        row = session.execute(
            select(UsersProfileRow).where(
                UsersProfileRow.deleted_at.is_(None),
                func.lower(UsersProfileRow.handle) == clean.lower(),
            )
        ).scalar_one_or_none()
        if row is None:
            try:
                target_uuid_cand = uuid.UUID(clean)
            except ValueError as exc:
                raise NotFoundError("Explorer not found.") from exc
            row = session.get(UsersProfileRow, target_uuid_cand)
        if row is None or row.deleted_at is not None:
            raise NotFoundError("Explorer not found.")
        return str(row.id)

    def unfollow(self, actor_id: str, raw_handle: str) -> dict[str, Any]:
        if self._session_factory is not None:
            from sqlalchemy import delete, func, select

            from app.infra.database import session_scope
            from app.infra.db_models import FollowRow

            actor_uuid = uuid.UUID(actor_id)
            with session_scope(self._session_factory, actor_id=actor_id) as session:
                target_id = self._resolve_target_user_id(session, raw_handle)
                target_uuid = uuid.UUID(target_id)
                session.execute(
                    delete(FollowRow).where(
                        FollowRow.follower_id == actor_uuid,
                        FollowRow.followee_id == target_uuid,
                    )
                )
                follower_count = int(
                    session.execute(
                        select(func.count()).select_from(FollowRow).where(FollowRow.followee_id == target_uuid)
                    ).scalar_one()
                )
            with self._store.lock:
                self._store.follows_by_user.setdefault(actor_id, set()).discard(target_id)
            return {"following": False, "follower_count": follower_count}
        with self._store.lock:
            target_id = self._resolve_user_by_id_or_handle(raw_handle)
            following = self._store.follows_by_user.setdefault(actor_id, set())
            following.discard(target_id)
            follower_count = sum(1 for s in self._store.follows_by_user.values() if target_id in s)
        return {"following": False, "follower_count": follower_count}

    def list_following_handles(self, actor_id: str) -> list[str]:
        if self._session_factory is not None:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import FollowRow, UsersProfileRow

            with session_scope(self._session_factory, actor_id=actor_id) as session:
                rows = session.execute(
                    select(UsersProfileRow.handle)
                    .join(FollowRow, FollowRow.followee_id == UsersProfileRow.id)
                    .where(
                        FollowRow.follower_id == uuid.UUID(actor_id),
                        UsersProfileRow.deleted_at.is_(None),
                        UsersProfileRow.handle.is_not(None),
                    )
                ).scalars().all()
                return sorted(str(h) for h in rows if h)
        with self._store.lock:
            target_ids = self._store.follows_by_user.get(actor_id, set())
            handles: list[str] = []
            for tid in target_ids:
                profile = self._store.profiles_by_id.get(tid)
                if profile and profile.deleted_at is None and profile.handle:
                    handles.append(profile.handle)
            return sorted(handles)

    def search_users(self, query: str, actor_id: str | None = None, limit: int = 20) -> list[dict[str, Any]]:
        needle = query.strip().lower().lstrip("@")
        if len(needle) < 1:
            return []
        capped_limit = max(1, min(limit, 50))
        if self._session_factory is not None:
            from sqlalchemy import func, or_, select

            from app.domain.models import UserProfile
            from app.infra.database import session_scope
            from app.infra.db_models import UserBlockRow, UsersProfileRow

            with session_scope(self._session_factory, actor_id=actor_id) as session:
                stmt = select(UsersProfileRow).where(
                    UsersProfileRow.deleted_at.is_(None),
                    UsersProfileRow.handle.is_not(None),
                    or_(
                        func.lower(UsersProfileRow.handle).contains(needle),
                        func.lower(UsersProfileRow.display_name).contains(needle),
                    ),
                )
                if actor_id:
                    actor_uuid = uuid.UUID(actor_id)
                    blocked_ids = set(
                        session.execute(
                            select(UserBlockRow.blocked_id).where(UserBlockRow.blocker_id == actor_uuid)
                        ).scalars().all()
                    ) | set(
                        session.execute(
                            select(UserBlockRow.blocker_id).where(UserBlockRow.blocked_id == actor_uuid)
                        ).scalars().all()
                    )
                    if blocked_ids:
                        stmt = stmt.where(UsersProfileRow.id.not_in(blocked_ids))
                rows = session.execute(stmt.limit(capped_limit)).scalars().all()
                return [
                    PrivacySanitizer.sanitize_profile_public(
                        UserProfile(
                            id=str(r.id),
                            handle=r.handle,
                            display_name=r.display_name,
                            avatar_preset_id=r.avatar_preset_id,
                            avatar_data_url=r.avatar_object_key,
                            bio=r.bio,
                            macro_region=r.macro_region,
                            terrain_pref=r.terrain_pref,  # type: ignore[arg-type]
                            pulse_visibility=r.pulse_visibility,  # type: ignore[arg-type]
                            total_points=r.total_points,
                            explorer_level=r.explorer_level,
                            xp=r.xp,
                            level=r.level,
                            country_code=r.country_code,
                            current_streak_weeks=r.current_streak_weeks,
                            onboarding_completed_at=r.onboarding_completed_at,
                            created_at=r.created_at,
                            updated_at=r.updated_at,
                            deleted_at=r.deleted_at,
                        )
                    )
                    for r in rows
                ]
        with self._store.lock:
            blocked = get_symmetric_blocked_ids(self._store, actor_id)
            results: list[dict[str, Any]] = []
            for p in self._store.profiles_by_id.values():
                if p.deleted_at is not None or not p.handle:
                    continue
                if p.id in blocked:
                    continue
                if needle in p.handle.lower() or needle in p.display_name.lower():
                    results.append(PrivacySanitizer.sanitize_profile_public(p))
                    if len(results) >= capped_limit:
                        break
            return results

    def add_comment(self, actor_id: str, post_id: str, body: str) -> dict[str, Any]:
        clean = body.strip()
        if not (1 <= len(clean) <= 400):
            raise ValidationDomainError("Comment must be between 1 and 400 characters.")
        with self._store.lock:
            post = next((p for p in self._store.pulse_posts if p.id == post_id), None)
            if post is None:
                raise NotFoundError("Post not found.")
            actor = self._store.profiles_by_id.get(actor_id)
            if actor is None or actor.deleted_at is not None:
                raise NotFoundError("Account not found.")
            record = CommentRecord(
                id=str(uuid.uuid4()),
                post_id=post_id,
                user_id=actor_id,
                author_handle=actor.handle or "explorer",
                author_name=actor.display_name,
                body=clean,
                created_at=_utcnow(),
            )
            self._store.comments_by_post.setdefault(post_id, []).append(record)
            comment_title = f"{actor.display_name} commented on {post.spot_name}"
            recorded = self._record_notification_in_memory(
                recipient_id=post.user_id,
                actor_id=actor_id,
                kind="comment",
                title=comment_title,
                entity_id=post_id,
            )
            comment_payload = PrivacySanitizer.sanitize_comment(
                {
                    "id": record.id,
                    "post_id": record.post_id,
                    "author_handle": record.author_handle,
                    "author_name": record.author_name,
                    "body": record.body,
                    "time_bucket": bucket_relative_time(record.created_at),
                }
            )
        if recorded is not None:
            notif_id, now, payload = recorded
            self._persist_and_send_notification(
                notif_id=notif_id,
                recipient_id=post.user_id,
                actor_id=actor_id,
                kind="comment",
                title=comment_title,
                payload=payload,
                now=now,
            )
        return comment_payload

    def list_comments(self, post_id: str, actor_id: str | None = None) -> list[dict[str, Any]]:
        blocked: set[str] = set()
        if self._session_factory is not None and actor_id:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import UserBlockRow

            actor_uuid = uuid.UUID(actor_id)
            with session_scope(self._session_factory, actor_id=actor_id) as session:
                blocked = {
                    str(uid)
                    for uid in session.execute(
                        select(UserBlockRow.blocked_id).where(UserBlockRow.blocker_id == actor_uuid)
                    ).scalars().all()
                } | {
                    str(uid)
                    for uid in session.execute(
                        select(UserBlockRow.blocker_id).where(UserBlockRow.blocked_id == actor_uuid)
                    ).scalars().all()
                }
        with self._store.lock:
            blocked |= get_symmetric_blocked_ids(self._store, actor_id)
            items = self._store.comments_by_post.get(post_id, [])
            return [
                PrivacySanitizer.sanitize_comment(
                    {
                        "id": c.id,
                        "post_id": c.post_id,
                        "author_handle": c.author_handle,
                        "author_name": c.author_name,
                        "body": c.body,
                        "time_bucket": bucket_relative_time(c.created_at),
                    }
                )
                for c in items
                if c.deleted_at is None and c.user_id not in blocked
            ]

    def delete_comment(self, actor_id: str, post_id: str, comment_id: str) -> dict[str, Any]:
        with self._store.lock:
            items = self._store.comments_by_post.get(post_id, [])
            idx = next((i for i, c in enumerate(items) if c.id == comment_id and c.deleted_at is None), None)
            if idx is None:
                raise NotFoundError("Comment not found.")
            if items[idx].user_id != actor_id:
                raise ForbiddenError("You can only delete your own comments.")
            items[idx] = items[idx].model_copy(update={"deleted_at": _utcnow()})
            return {"deleted": True}

    def list_notifications(self, user_id: str) -> list[dict[str, Any]]:
        if self._session_factory is not None:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import NotificationRow

            with session_scope(self._session_factory, actor_id=user_id) as session:
                rows = session.execute(
                    select(NotificationRow)
                    .where(NotificationRow.user_id == uuid.UUID(user_id))
                    .order_by(NotificationRow.created_at.desc())
                    .limit(100)
                ).scalars()
                return [
                    {
                        "id": str(row.id),
                        "kind": row.type,
                        "title": str((row.payload_json or {}).get("title") or row.type),
                        "entity_id": (row.payload_json or {}).get("entity_id"),
                        "read": row.read_at is not None,
                        "time_bucket": bucket_relative_time(row.created_at),
                    }
                    for row in rows
                ]
        with self._store.lock:
            items = self._store.notifications_by_user.get(user_id, [])
            return [
                {
                    "id": n.id,
                    "kind": n.kind,
                    "title": n.title,
                    "entity_id": n.entity_id,
                    "read": n.read_at is not None,
                    "time_bucket": bucket_relative_time(n.created_at),
                }
                for n in items
            ]

    def mark_all_notifications_read(self, user_id: str) -> dict[str, Any]:
        now = _utcnow()
        if self._session_factory is not None:
            from sqlalchemy import update

            from app.infra.database import session_scope
            from app.infra.db_models import NotificationRow

            with session_scope(self._session_factory, actor_id=user_id) as session:
                session.execute(
                    update(NotificationRow)
                    .where(
                        NotificationRow.user_id == uuid.UUID(user_id),
                        NotificationRow.read_at.is_(None),
                    )
                    .values(read_at=now)
                )
        with self._store.lock:
            items = self._store.notifications_by_user.get(user_id, [])
            for i, n in enumerate(items):
                if n.read_at is None:
                    items[i] = n.model_copy(update={"read_at": now})
            return {"unread_count": 0}

    def block(self, actor_id: str, raw_identifier: str) -> dict[str, Any]:
        if self._session_factory is not None:
            from sqlalchemy import delete
            from sqlalchemy.dialects.postgresql import insert as pg_insert

            from app.infra.database import ensure_users_profile_row, session_scope
            from app.infra.db_models import FollowRow, UserBlockRow

            actor_uuid = uuid.UUID(actor_id)
            with session_scope(self._session_factory, actor_id=actor_id) as session:
                target_id = self._resolve_target_user_id(session, raw_identifier)
                if actor_id == target_id:
                    raise ValidationDomainError("You cannot block yourself.")
                target_uuid = uuid.UUID(target_id)
                ensure_users_profile_row(session, actor_id)
                ensure_users_profile_row(session, target_id)
                session.execute(
                    pg_insert(UserBlockRow)
                    .values(blocker_id=actor_uuid, blocked_id=target_uuid)
                    .on_conflict_do_nothing(index_elements=["blocker_id", "blocked_id"])
                )
                session.execute(
                    delete(FollowRow).where(
                        ((FollowRow.follower_id == actor_uuid) & (FollowRow.followee_id == target_uuid))
                        | ((FollowRow.follower_id == target_uuid) & (FollowRow.followee_id == actor_uuid))
                    )
                )
            with self._store.lock:
                self._store.blocks_by_user.setdefault(actor_id, set()).add(target_id)
                self._store.follows_by_user.setdefault(actor_id, set()).discard(target_id)
                self._store.follows_by_user.setdefault(target_id, set()).discard(actor_id)
            return {"blocked": True, "target_user_id": target_id}
        with self._store.lock:
            target_id = self._resolve_user_by_id_or_handle(raw_identifier)
            if actor_id == target_id:
                raise ValidationDomainError("You cannot block yourself.")
            self._store.blocks_by_user.setdefault(actor_id, set()).add(target_id)
            self._store.follows_by_user.setdefault(actor_id, set()).discard(target_id)
            self._store.follows_by_user.setdefault(target_id, set()).discard(actor_id)
        return {"blocked": True, "target_user_id": target_id}

    def unblock(self, actor_id: str, raw_identifier: str) -> dict[str, Any]:
        if self._session_factory is not None:
            from sqlalchemy import delete

            from app.infra.database import session_scope
            from app.infra.db_models import UserBlockRow

            with session_scope(self._session_factory, actor_id=actor_id) as session:
                target_id = self._resolve_target_user_id(session, raw_identifier)
                session.execute(
                    delete(UserBlockRow).where(
                        UserBlockRow.blocker_id == uuid.UUID(actor_id),
                        UserBlockRow.blocked_id == uuid.UUID(target_id),
                    )
                )
            with self._store.lock:
                self._store.blocks_by_user.setdefault(actor_id, set()).discard(target_id)
            return {"blocked": False, "target_user_id": target_id}
        with self._store.lock:
            target_id = self._resolve_user_by_id_or_handle(raw_identifier)
            self._store.blocks_by_user.setdefault(actor_id, set()).discard(target_id)
        return {"blocked": False, "target_user_id": target_id}

    def submit_report(
        self,
        actor_id: str,
        target_kind: str,
        target_id: str,
        reason: str,
        details: str = "",
    ) -> dict[str, Any]:
        if target_kind not in {"trip", "post", "comment", "user"}:
            raise ValidationDomainError("Invalid report target.")
        clean_reason = reason.strip()
        if not (2 <= len(clean_reason) <= 40):
            raise ValidationDomainError("Please select a valid report reason.")
        with self._store.lock:
            report = ReportRecord(
                id=str(uuid.uuid4()),
                reporter_id=actor_id,
                target_kind=target_kind,  # type: ignore[arg-type]
                target_id=target_id.strip(),
                reason=clean_reason,
                details=details.strip()[:300],
                created_at=_utcnow(),
            )
            self._store.reports.append(report)
        if self._session_factory is not None:
            from app.infra.database import ensure_users_profile_row, session_scope
            from app.infra.db_models import ContentReportRow

            with session_scope(self._session_factory, actor_id=actor_id) as session:
                ensure_users_profile_row(session, actor_id)
                session.add(
                    ContentReportRow(
                        id=uuid.UUID(report.id),
                        reporter_id=uuid.UUID(actor_id),
                        target_kind=report.target_kind,
                        target_id=report.target_id,
                        reason=report.reason,
                        details=report.details,
                        status=report.status,
                        created_at=report.created_at,
                    )
                )
        return {"report_id": report.id, "status": report.status}

    def join_party_by_code(self, actor_id: str, invite_code: str) -> dict[str, Any]:
        code = invite_code.strip().upper()
        with self._store.lock:
            actor = self._store.profiles_by_id.get(actor_id)
            if actor is None or actor.deleted_at is not None:
                raise NotFoundError("Account not found.")
            handle = actor.handle or "explorer"
            party = next((p for p in self._store.party_quests if p.invite_code.upper() == code), None)
            if party is None:
                raise NotFoundError("Invalid squad invite code.")
            if handle not in party.members:
                idx = self._store.party_quests.index(party)
                updated = party.model_copy(update={"members": [*party.members, handle]})
                self._store.party_quests[idx] = updated
                party = updated
            return party.model_dump()
