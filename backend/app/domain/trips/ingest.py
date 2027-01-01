"""Trip creation, offline GPS batch ingestion, idempotency, completion, and TripService."""

from __future__ import annotations

import threading
import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

from app.core.errors import ForbiddenError, NotFoundError, ValidationDomainError
from app.domain.maps import (
    MAP_SNAPSHOT_RETRY_TTL_SECONDS,
    GeoapifySnapshotProvider,
    MapSnapshotWorker,
    SnapshotProvider,
)
from app.domain.models import Trip, TripCommentRecord, TripVisibility
from app.domain.privacy import get_symmetric_blocked_ids
from app.domain.quest_evaluation import Coordinate, EvaluationResult, QuestEvaluationService
from app.domain.trips.projection import (
    project_trip_comment,
    project_trip_detail,
    project_trip_feed_item,
    project_trip_story_as_pulse,
    resolve_author_info,
    resolve_badges_from_store,
)
from app.domain.trips.stats import build_gpx_xml
from app.infra.store import InMemoryStore

if TYPE_CHECKING:
    from app.domain.trips.repository import TripRepository


def _utcnow() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True)
class TripPointInputData:
    seq: int
    recorded_at: datetime
    lat: float
    lng: float
    elevation_m: float = 0.0
    accuracy_m: float | None = None
    speed_mps: float | None = None


@dataclass(frozen=True)
class BatchInsertResult:
    trip_id: str
    client_batch_id: str
    inserted_count: int
    duplicate: bool
    total_points: int


@dataclass(frozen=True)
class CompleteTripData:
    trip: Trip
    coordinates: list[Coordinate]
    already_published: bool
    claimed_at: datetime | None = None


class TripService:
    """Domain service managing trip creation, offline GPS batch sync, completion, and sanitized reads."""

    def __init__(
        self,
        repository: TripRepository,
        store: InMemoryStore,
        quest_evaluation_service: QuestEvaluationService,
        object_store: Any | None = None,
        maptiler_api_key: str = "",
        snapshot_provider: SnapshotProvider | None = None,
    ) -> None:
        self._repo = repository
        self._store = store
        self._quest_eval = quest_evaluation_service
        self._object_store = object_store
        self._snapshot_provider: SnapshotProvider = snapshot_provider or GeoapifySnapshotProvider(
            maptiler_api_key
        )
        self._maptiler_api_key = maptiler_api_key.strip()
        self._signed_url_cache: dict[tuple[str, int], str] = {}
        self._signed_url_lock = threading.Lock()
        self._snapshot_worker = MapSnapshotWorker(
            repository,
            provider=self._snapshot_provider,
            object_store=object_store,
            sign_url_fn=self._sign_url,
            retry_ttl_seconds=MAP_SNAPSHOT_RETRY_TTL_SECONDS,
        )
        self._map_snapshot_retry_after = self._snapshot_worker._retry_after
        self._map_snapshot_lock = self._snapshot_worker._lock
        self._snapshot_executor = self._snapshot_worker._executor

    def create_trip(
        self,
        *,
        user_id: str,
        title: str,
        description: str | None = None,
        visibility: TripVisibility = "private",
        share_to_stories: bool = False,
        client_trip_id: str | None = None,
    ) -> dict[str, Any]:
        trip = self._repo.create_trip(
            user_id=user_id,
            title=title,
            description=description,
            visibility=visibility,
            share_to_stories=share_to_stories,
            started_at=_utcnow(),
            client_trip_id=client_trip_id,
        )
        return self._serialize_detail(trip, viewer_id=user_id)

    def ingest_points_batch(
        self,
        *,
        user_id: str,
        trip_id: str,
        client_batch_id: str,
        points: Sequence[TripPointInputData],
    ) -> dict[str, Any]:
        result = self._repo.insert_points_batch(
            trip_id=trip_id,
            user_id=user_id,
            client_batch_id=client_batch_id,
            points=points,
            received_at=_utcnow(),
        )
        return {
            "trip_id": result.trip_id,
            "client_batch_id": result.client_batch_id,
            "inserted_count": result.inserted_count,
            "duplicate": result.duplicate,
            "total_points": result.total_points,
        }

    def complete_trip(self, *, user_id: str, trip_id: str) -> dict[str, Any]:
        finalized = self._repo.finalize_trip(
            trip_id=trip_id,
            user_id=user_id,
            completed_at=_utcnow(),
        )
        eval_result = EvaluationResult(user_id=user_id, trip_id=trip_id)
        if finalized.coordinates and finalized.claimed_at is not None:
            claimed_at = finalized.claimed_at
            evaluated_at = finalized.trip.ended_at or _utcnow()
            try:
                eval_result = self._quest_eval.evaluate_linestring(
                    user_id=user_id,
                    coordinates=finalized.coordinates,
                    trip_id=trip_id,
                    verification_method="gps_track",
                    now=evaluated_at,
                )
            except Exception:
                self._repo.release_quest_evaluation_claim(trip_id=trip_id, claimed_at=claimed_at)
                raise
            self._repo.mark_quest_evaluated(
                trip_id=trip_id, evaluated_at=evaluated_at, claimed_at=claimed_at
            )
        newly_awarded_badges = self._resolve_badges(eval_result.newly_awarded_badge_ids)
        if not finalized.already_published and self._snapshot_worker.is_enabled:
            self._enqueue_map_snapshot_generation(finalized.trip)
        return {
            "trip": self._serialize_detail(finalized.trip, viewer_id=user_id),
            "already_published": finalized.already_published,
            "newly_completed_quest_ids": eval_result.newly_completed_quest_ids,
            "newly_awarded_badges": newly_awarded_badges,
            "xp_earned": eval_result.xp_earned,
        }

    @staticmethod
    def _decode_cursor(cursor: str) -> tuple[datetime, str]:
        from app.domain.trips.repository import _decode_cursor

        return _decode_cursor(cursor)

    @staticmethod
    def _encode_cursor(ts: datetime, item_id: str) -> str:
        from app.domain.trips.repository import _encode_cursor

        return _encode_cursor(ts, item_id)

    def list_feed(
        self,
        *,
        scope: str = "discover",
        cursor: str | None = None,
        limit: int = 20,
        page: int = 1,
        page_size: int = 20,
        viewer_id: str | None = None,
    ) -> dict[str, Any]:
        cursor_ts: datetime | None = None
        cursor_id: str | None = None
        if cursor:
            cursor_ts, cursor_id = self._decode_cursor(cursor)

        with self._store.lock:
            following_ids = (
                set(self._store.follows_by_user.get(viewer_id, set())) if viewer_id else set()
            )
            blocked_ids = get_symmetric_blocked_ids(self._store, viewer_id)

        effective_limit = max(1, min(limit, 50))
        if cursor is not None or scope == "following" or viewer_id is not None or page == 1:
            trips, total, has_next = self._repo.list_feed_cursor(
                scope=scope,
                viewer_id=viewer_id,
                following_ids=following_ids,
                blocked_ids=blocked_ids,
                cursor_ts=cursor_ts,
                cursor_id=cursor_id,
                limit=effective_limit,
            )
        else:
            trips, total = self._repo.list_public_feed(page=page, page_size=page_size)
            has_next = page * page_size < total

        trip_ids = [t.id for t in trips]
        liked_ids = (
            self._repo.get_liked_trip_ids(
                user_id=viewer_id,
                trip_ids=trip_ids,
            )
            if viewer_id
            else set()
        )
        media_by_trip = self._load_media_assets_by_trips(
            trip_ids, viewer_id=viewer_id, include_full=False
        )
        badges_by_trip = self._load_earned_badges_by_trips(trip_ids, viewer_id=viewer_id)
        items = [
            self._serialize_feed_item(
                t,
                viewer_id=viewer_id,
                viewer_has_liked=(t.id in liked_ids),
                media_assets=media_by_trip.get(t.id, []),
                earned_badges=badges_by_trip.get(t.id, []),
            )
            for t in trips
        ]
        next_cursor = (
            self._encode_cursor(trips[-1].started_at, trips[-1].id)
            if has_next and trips
            else None
        )
        return {
            "items": items,
            "total": total,
            "page": page,
            "page_size": page_size,
            "limit": effective_limit,
            "next_cursor": next_cursor,
            "has_next": has_next,
        }

    def like_trip_with_meta(
        self, *, trip_id: str, user_id: str
    ) -> tuple[dict[str, Any], str, bool]:
        trip = self._repo.get_trip(trip_id)
        if trip is None:
            raise NotFoundError("Trip not found.")
        if not self._can_view(trip, viewer_id=user_id):
            raise ForbiddenError("You do not have permission to like this trip.")
        like_count, created = self._repo.set_trip_like(trip_id=trip_id, user_id=user_id, liked=True)
        return (
            {"trip_id": trip_id, "liked": True, "like_count": like_count},
            trip.user_id,
            created,
        )

    def like_trip(self, *, trip_id: str, user_id: str) -> dict[str, Any]:
        payload, _, _ = self.like_trip_with_meta(trip_id=trip_id, user_id=user_id)
        return payload

    def unlike_trip(self, *, trip_id: str, user_id: str) -> dict[str, Any]:
        trip = self._repo.get_trip(trip_id)
        if trip is None:
            raise NotFoundError("Trip not found.")
        if not self._can_view(trip, viewer_id=user_id):
            raise ForbiddenError("You do not have permission to unlike this trip.")
        like_count, _ = self._repo.set_trip_like(trip_id=trip_id, user_id=user_id, liked=False)
        return {"trip_id": trip_id, "liked": False, "like_count": like_count}

    def list_comments(
        self,
        *,
        trip_id: str,
        viewer_id: str | None,
        cursor: str | None = None,
        limit: int = 20,
    ) -> dict[str, Any]:
        trip = self._repo.get_trip(trip_id)
        if trip is None:
            raise NotFoundError("Trip not found.")
        if not self._can_view(trip, viewer_id=viewer_id):
            raise ForbiddenError("You do not have permission to view comments on this trip.")
        cursor_ts: datetime | None = None
        cursor_id: str | None = None
        if cursor:
            cursor_ts, cursor_id = self._decode_cursor(cursor)
        with self._store.lock:
            blocked_ids = get_symmetric_blocked_ids(self._store, viewer_id)
        effective_limit = max(1, min(limit, 50))
        records, has_next = self._repo.list_trip_comments(
            trip_id=trip_id,
            blocked_ids=blocked_ids,
            cursor_ts=cursor_ts,
            cursor_id=cursor_id,
            limit=effective_limit,
        )
        items = [self._serialize_comment(c) for c in records]
        next_cursor = (
            self._encode_cursor(records[-1].created_at, records[-1].id)
            if has_next and records
            else None
        )
        return {
            "items": items,
            "next_cursor": next_cursor,
            "has_next": has_next,
            "limit": effective_limit,
        }

    def add_comment_with_meta(
        self, *, trip_id: str, user_id: str, body: str
    ) -> tuple[dict[str, Any], str]:
        clean = body.strip()
        if not (1 <= len(clean) <= 400):
            raise ValidationDomainError("Comment must be between 1 and 400 characters.")
        trip = self._repo.get_trip(trip_id)
        if trip is None:
            raise NotFoundError("Trip not found.")
        if not self._can_view(trip, viewer_id=user_id):
            raise ForbiddenError("You do not have permission to comment on this trip.")
        handle, name, _ = self._author_info(user_id)
        record = self._repo.add_trip_comment(
            trip_id=trip_id,
            user_id=user_id,
            author_handle=handle,
            author_name=name,
            body=clean,
            created_at=_utcnow(),
        )
        return self._serialize_comment(record), trip.user_id

    def add_comment(self, *, trip_id: str, user_id: str, body: str) -> dict[str, Any]:
        payload, _ = self.add_comment_with_meta(trip_id=trip_id, user_id=user_id, body=body)
        return payload

    def delete_comment(self, *, comment_id: str, user_id: str) -> dict[str, Any]:
        self._repo.delete_trip_comment(
            comment_id=comment_id,
            actor_id=user_id,
            deleted_at=_utcnow(),
        )
        return {"deleted": True, "comment_id": comment_id}

    def get_trip_detail(self, *, trip_id: str, viewer_id: str | None) -> dict[str, Any]:
        trip = self._repo.get_trip(trip_id)
        if trip is None:
            raise NotFoundError("Trip not found.")
        if not self._can_view(trip, viewer_id=viewer_id):
            raise ForbiddenError("You do not have permission to view this trip.")
        return self._serialize_detail(trip, viewer_id=viewer_id)

    def export_trip_gpx(self, *, trip_id: str, user_id: str) -> tuple[str, str]:
        trip = self._repo.get_trip(trip_id)
        if trip is None:
            raise NotFoundError("Trip not found.")
        if trip.user_id != user_id:
            raise ForbiddenError("Only the trip owner can export GPX data.")
        points = self._repo.get_trip_points(trip_id=trip_id)
        return build_gpx_xml(trip, points)

    def get_user_analytics(
        self,
        *,
        user_id: str,
        tz_name: str = "UTC",
        now_utc: datetime | None = None,
    ) -> dict[str, Any]:
        return self._repo.get_user_analytics(
            user_id=user_id,
            tz_name=tz_name,
            now_utc=now_utc,
        )

    def list_stories(
        self,
        *,
        viewer_id: str | None,
        max_age_hours: int = 24,
    ) -> list[dict[str, Any]]:
        cutoff = _utcnow() - timedelta(hours=max_age_hours)
        with self._store.lock:
            following_ids = (
                set(self._store.follows_by_user.get(viewer_id, set())) if viewer_id else set()
            )
            blocked_ids = get_symmetric_blocked_ids(self._store, viewer_id)
        trips = self._repo.list_stories(
            viewer_id=viewer_id,
            following_ids=following_ids,
            blocked_ids=blocked_ids,
            cutoff=cutoff,
        )
        trip_ids = [t.id for t in trips]
        liked_ids = (
            self._repo.get_liked_trip_ids(
                user_id=viewer_id,
                trip_ids=trip_ids,
            )
            if viewer_id
            else set()
        )
        media_by_trip = self._load_media_assets_by_trips(
            trip_ids, viewer_id=viewer_id, include_full=False
        )
        badges_by_trip = self._load_earned_badges_by_trips(trip_ids, viewer_id=viewer_id)
        from app.domain.social.stories import is_story_visible_to_viewer, project_story_payload

        now_utc = _utcnow()
        story_items: list[dict[str, Any]] = []
        for t in trips:
            if not is_story_visible_to_viewer(
                t,
                viewer_id=viewer_id,
                following_ids=following_ids,
                blocked_ids=blocked_ids,
                now_utc=now_utc,
            ):
                continue
            handle, name, avatar = self._author_info(t.user_id)
            story_items.append(
                project_story_payload(
                    t,
                    author_handle=handle,
                    author_name=name,
                    author_avatar_preset=avatar,
                    media_assets=media_by_trip.get(t.id, []),
                    earned_badges=badges_by_trip.get(t.id, []),
                    viewer_has_liked=(t.id in liked_ids),
                    is_owner=(viewer_id is not None and t.user_id == viewer_id),
                    map_snapshot_url_resolver=self._resolve_map_snapshot_url,
                )
            )
        return story_items

    def list_stories_as_pulse(
        self,
        *,
        viewer_id: str | None,
        max_age_hours: int = 24,
    ) -> list[dict[str, Any]]:
        """Project canonical 24h trip stories into the PulsePostModel contract."""
        cutoff = _utcnow() - timedelta(hours=max_age_hours)
        with self._store.lock:
            following_ids = (
                set(self._store.follows_by_user.get(viewer_id, set())) if viewer_id else set()
            )
            blocked_ids = get_symmetric_blocked_ids(self._store, viewer_id)
        trips = self._repo.list_stories(
            viewer_id=viewer_id,
            following_ids=following_ids,
            blocked_ids=blocked_ids,
            cutoff=cutoff,
        )
        trip_ids = [t.id for t in trips]
        liked_ids = (
            self._repo.get_liked_trip_ids(user_id=viewer_id, trip_ids=trip_ids)
            if viewer_id
            else set()
        )
        media_by_trip = self._load_media_assets_by_trips(
            trip_ids, viewer_id=viewer_id, include_full=False
        )
        badges_by_trip = self._load_earned_badges_by_trips(trip_ids, viewer_id=viewer_id)
        results: list[dict[str, Any]] = []
        for trip in trips:
            handle, name, avatar = self._author_info(trip.user_id)
            results.append(
                project_trip_story_as_pulse(
                    trip,
                    author_handle=handle,
                    author_name=name,
                    author_avatar_preset=avatar,
                    media_assets=media_by_trip.get(trip.id, []),
                    earned_badges=badges_by_trip.get(trip.id, []),
                    liked_by_me=(trip.id in liked_ids),
                )
            )
        return results

    def update_trip_visibility(
        self,
        *,
        trip_id: str,
        user_id: str,
        visibility: TripVisibility | None = None,
        share_to_stories: bool | None = None,
    ) -> dict[str, Any]:
        updated = self._repo.update_trip_visibility(
            trip_id=trip_id,
            user_id=user_id,
            visibility=visibility,
            share_to_stories=share_to_stories,
        )
        return self._serialize_detail(updated, viewer_id=user_id)

    def delete_trip(self, *, trip_id: str, user_id: str) -> dict[str, Any]:
        self._repo.delete_trip(trip_id=trip_id, user_id=user_id)
        return {"deleted": True, "trip_id": trip_id}

    def _can_view(self, trip: Trip, *, viewer_id: str | None) -> bool:
        if viewer_id is not None and trip.user_id == viewer_id:
            return True
        if viewer_id is not None:
            with self._store.lock:
                viewer_blocks = self._store.blocks_by_user.get(viewer_id, set())
                owner_blocks = self._store.blocks_by_user.get(trip.user_id, set())
                if trip.user_id in viewer_blocks or viewer_id in owner_blocks:
                    return False
        if trip.status != "published":
            return False
        if trip.visibility == "public":
            return True
        if trip.visibility == "followers" and viewer_id is not None:
            with self._store.lock:
                following = self._store.follows_by_user.get(viewer_id, set())
                return trip.user_id in following
        return False

    def _author_info(self, user_id: str) -> tuple[str | None, str, str]:
        return resolve_author_info(self._store, user_id)

    def _sign_url(self, key: str | None) -> str | None:
        if not key or key.startswith(("data:", "http://", "https://")) or self._object_store is None:
            return key
        ttl_bucket = int(time.time() // 600)
        cache_key = (key, ttl_bucket)
        with self._signed_url_lock:
            cached = self._signed_url_cache.get(cache_key)
        if cached is not None:
            return cached
        signed_url = str(self._object_store.get_signed_read_url(key))
        with self._signed_url_lock:
            if len(self._signed_url_cache) >= 2048:
                stale_keys = [k for k in self._signed_url_cache if k[1] < ttl_bucket]
                for sk in stale_keys:
                    self._signed_url_cache.pop(sk, None)
                if len(self._signed_url_cache) >= 2048:
                    self._signed_url_cache.clear()
            self._signed_url_cache[cache_key] = signed_url
        return signed_url

    def _load_media_assets_by_trips(
        self,
        trip_ids: Sequence[str],
        *,
        viewer_id: str | None = None,
        include_full: bool = False,
    ) -> dict[str, list[dict[str, Any]]]:
        if not trip_ids:
            return {}
        raw_by_trip = self._repo.get_media_assets_by_trips(
            trip_ids=trip_ids, viewer_id=viewer_id
        )
        signed: dict[str, list[dict[str, Any]]] = {}
        for tid, assets in raw_by_trip.items():
            signed[tid] = [
                {
                    **asset,
                    "thumb_url": self._sign_url(asset.get("thumb_url")),
                    "feed_url": self._sign_url(asset.get("feed_url")),
                    "full_url": self._sign_url(asset.get("full_url")) if include_full else None,
                }
                for asset in assets
            ]
        return signed

    def _load_earned_badges_by_trips(
        self,
        trip_ids: Sequence[str],
        *,
        viewer_id: str | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        if not trip_ids:
            return {}
        badge_ids_by_trip = self._repo.get_earned_badge_ids_by_trips(
            trip_ids=trip_ids, viewer_id=viewer_id
        )
        if not badge_ids_by_trip:
            return {}
        all_ids = list({bid for bids in badge_ids_by_trip.values() for bid in bids})
        resolved_map = {b["id"]: b for b in self._resolve_badges(all_ids)}
        return {
            tid: [resolved_map[bid] for bid in bids if bid in resolved_map]
            for tid, bids in badge_ids_by_trip.items()
        }

    def _trip_media_assets(
        self,
        trip_id: str,
        *,
        viewer_id: str | None = None,
        include_full: bool = False,
    ) -> list[dict[str, Any]]:
        return self._load_media_assets_by_trips(
            [trip_id], viewer_id=viewer_id, include_full=include_full
        ).get(trip_id, [])

    def _trip_earned_badges(
        self,
        trip: Trip,
        *,
        viewer_id: str | None = None,
    ) -> list[dict[str, Any]]:
        return self._load_earned_badges_by_trips([trip.id], viewer_id=viewer_id).get(trip.id, [])

    def _run_map_snapshot_generation(self, trip: Trip) -> None:
        self._snapshot_worker.run_generation(trip)

    def _enqueue_map_snapshot_generation(
        self, trip: Trip, *, allow_retry_failed: bool = False
    ) -> bool:
        return self._snapshot_worker.enqueue(trip, allow_retry_failed=allow_retry_failed)

    def resolve_map_snapshot_url(self, trip: Trip) -> str | None:
        """Return signed GCS URL if snapshot is ready, or enqueue async generation lazily."""
        return self._snapshot_worker.resolve_url(trip)

    def _resolve_map_snapshot_url(self, trip: Trip) -> str | None:
        return self.resolve_map_snapshot_url(trip)

    def _serialize_feed_item(
        self,
        trip: Trip,
        *,
        viewer_id: str | None = None,
        viewer_has_liked: bool = False,
        media_assets: list[dict[str, Any]] | None = None,
        earned_badges: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        handle, name, avatar = self._author_info(trip.user_id)
        is_owner = viewer_id is not None and trip.user_id == viewer_id
        return project_trip_feed_item(
            trip,
            author_handle=handle,
            author_name=name,
            author_avatar_preset=avatar,
            viewer_has_liked=viewer_has_liked,
            is_owner=is_owner,
            media_assets=(
                media_assets
                if media_assets is not None
                else self._trip_media_assets(trip.id, viewer_id=viewer_id)
            ),
            earned_badges=(
                earned_badges
                if earned_badges is not None
                else self._trip_earned_badges(trip, viewer_id=viewer_id)
            ),
            map_snapshot_url=self._resolve_map_snapshot_url(trip),
        )

    def _serialize_comment(self, record: TripCommentRecord) -> dict[str, Any]:
        return project_trip_comment(self._store, record)

    def _serialize_detail(self, trip: Trip, *, viewer_id: str | None) -> dict[str, Any]:
        handle, name, avatar = self._author_info(trip.user_id)
        is_owner = viewer_id is not None and trip.user_id == viewer_id
        return project_trip_detail(
            trip,
            author_handle=handle,
            author_name=name,
            author_avatar_preset=avatar,
            is_owner=is_owner,
            media_assets=self._trip_media_assets(trip.id, viewer_id=viewer_id, include_full=True),
            earned_badges=self._trip_earned_badges(trip, viewer_id=viewer_id),
            map_snapshot_url=self._resolve_map_snapshot_url(trip),
        )

    def _resolve_badges(self, badge_ids: Sequence[str]) -> list[dict[str, Any]]:
        return resolve_badges_from_store(self._store, badge_ids)
