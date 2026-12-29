"""Production social graph, comments, search, notifications, and trust/safety services."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from app.core.errors import ForbiddenError, NotFoundError, ValidationDomainError
from app.domain.models import CommentRecord, NotificationRecord, ReportRecord
from app.domain.privacy import PrivacySanitizer, bucket_relative_time
from app.infra.store import InMemoryStore


def _utcnow() -> datetime:
    return datetime.now(UTC)


class SocialService:
    """Handles follows, comments, search, notifications, blocks, reports, and squad joins."""

    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def _push_notification(
        self,
        *,
        recipient_id: str,
        actor_id: str | None,
        kind: str,
        title: str,
        entity_id: str | None = None,
    ) -> None:
        if actor_id and actor_id == recipient_id:
            return
        inbox = self._store.notifications_by_user.setdefault(recipient_id, [])
        inbox.insert(
            0,
            NotificationRecord(
                id=str(uuid.uuid4()),
                recipient_id=recipient_id,
                actor_id=actor_id,
                kind=kind,  # type: ignore[arg-type]
                entity_id=entity_id,
                title=title[:120],
                created_at=_utcnow(),
            ),
        )
        del inbox[100:]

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
        with self._store.lock:
            target_id = self._resolve_user_by_id_or_handle(raw_handle)
            if actor_id == target_id:
                raise ValidationDomainError("You cannot follow yourself.")
            following = self._store.follows_by_user.setdefault(actor_id, set())
            added = target_id not in following
            following.add(target_id)
            if added:
                actor = self._store.profiles_by_id.get(actor_id)
                actor_label = f"@{actor.handle}" if actor and actor.handle else "Someone"
                self._push_notification(
                    recipient_id=target_id,
                    actor_id=actor_id,
                    kind="follow",
                    title=f"{actor_label} started following you",
                    entity_id=actor_id,
                )
            follower_count = sum(1 for s in self._store.follows_by_user.values() if target_id in s)
            return {"following": True, "follower_count": follower_count}

    def unfollow(self, actor_id: str, raw_handle: str) -> dict[str, Any]:
        with self._store.lock:
            target_id = self._resolve_user_by_id_or_handle(raw_handle)
            following = self._store.follows_by_user.setdefault(actor_id, set())
            following.discard(target_id)
            follower_count = sum(1 for s in self._store.follows_by_user.values() if target_id in s)
            return {"following": False, "follower_count": follower_count}

    def list_following_handles(self, actor_id: str) -> list[str]:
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
        with self._store.lock:
            blocked = self._store.blocks_by_user.get(actor_id, set()) if actor_id else set()
            results: list[dict[str, Any]] = []
            for p in self._store.profiles_by_id.values():
                if p.deleted_at is not None or not p.handle:
                    continue
                if p.id in blocked:
                    continue
                if needle in p.handle.lower() or needle in p.display_name.lower():
                    results.append(PrivacySanitizer.sanitize_profile_public(p))
                    if len(results) >= max(1, min(limit, 50)):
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
            self._push_notification(
                recipient_id=post.user_id,
                actor_id=actor_id,
                kind="comment",
                title=f"{actor.display_name} commented on {post.spot_name}",
                entity_id=post_id,
            )
            return PrivacySanitizer.sanitize_comment(
                {
                    "id": record.id,
                    "post_id": record.post_id,
                    "author_handle": record.author_handle,
                    "author_name": record.author_name,
                    "body": record.body,
                    "time_bucket": bucket_relative_time(record.created_at),
                }
            )

    def list_comments(self, post_id: str, actor_id: str | None = None) -> list[dict[str, Any]]:
        with self._store.lock:
            blocked = self._store.blocks_by_user.get(actor_id, set()) if actor_id else set()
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
        with self._store.lock:
            items = self._store.notifications_by_user.get(user_id, [])
            for i, n in enumerate(items):
                if n.read_at is None:
                    items[i] = n.model_copy(update={"read_at": now})
            return {"unread_count": 0}

    def block(self, actor_id: str, raw_identifier: str) -> dict[str, Any]:
        with self._store.lock:
            target_id = self._resolve_user_by_id_or_handle(raw_identifier)
            if actor_id == target_id:
                raise ValidationDomainError("You cannot block yourself.")
            self._store.blocks_by_user.setdefault(actor_id, set()).add(target_id)
            self._store.follows_by_user.setdefault(actor_id, set()).discard(target_id)
            self._store.follows_by_user.setdefault(target_id, set()).discard(actor_id)
            return {"blocked": True, "target_user_id": target_id}

    def unblock(self, actor_id: str, raw_identifier: str) -> dict[str, Any]:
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
