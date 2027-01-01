"""Offline-first trip recording, batch ingestion, PostGIS polyline simplification, and quest eval."""

from __future__ import annotations

import base64
import json
import math
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol

from app.core.errors import ConflictError, ForbiddenError, NotFoundError, ValidationDomainError
from app.domain.models import (
    Badge,
    Trip,
    TripCommentRecord,
    TripPoint,
    TripPointBatch,
    TripVisibility,
)
from app.domain.privacy import (
    PrivacySanitizer,
    bucket_relative_time,
    haversine_meters,
)
from app.domain.quest_evaluation import Coordinate, EvaluationResult, QuestEvaluationService
from app.infra.store import InMemoryStore

FEED_SIMPLIFY_TOLERANCE_DEG = 0.0005
DETAIL_SIMPLIFY_TOLERANCE_DEG = 0.00005
ELEVATION_GAIN_THRESHOLD_M = 2.0
POLYLINE_PRECISION = 5
QUEST_EVAL_LEASE_SECONDS = 60


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _encode_cursor(ts: datetime, item_id: str) -> str:
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=UTC)
    payload = json.dumps({"t": ts.isoformat(), "id": item_id}, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")


def _decode_cursor(cursor: str) -> tuple[datetime, str]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        raw = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        ts = datetime.fromisoformat(str(raw["t"]))
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=UTC)
        item_id = str(raw["id"])
        if not item_id:
            raise ValueError("empty cursor id")
        uuid.UUID(item_id)
        return ts, item_id
    except Exception as exc:
        raise ValidationDomainError(
            "Invalid pagination cursor.",
            code="invalid_cursor",
            status_code=400,
        ) from exc


def compute_elevation_gain_m(points: Sequence[TripPoint]) -> float:
    """Sum positive elevation deltas >= 2.0m across ordered trip points."""
    if len(points) < 2:
        return 0.0
    gain = 0.0
    prev_alt = points[0].elevation_m
    for pt in points[1:]:
        delta = pt.elevation_m - prev_alt
        if delta >= ELEVATION_GAIN_THRESHOLD_M:
            gain += delta
        prev_alt = pt.elevation_m
    return round(gain, 2)


def compute_track_distance_m(points: Sequence[TripPoint]) -> float:
    """Compute cumulative haversine length in meters across ordered points."""
    if len(points) < 2:
        return 0.0
    total = 0.0
    for idx in range(1, len(points)):
        a, b = points[idx - 1], points[idx]
        total += haversine_meters(a.lat, a.lng, b.lat, b.lng)
    return round(total, 2)


def _point_line_distance_deg(pt: Coordinate, start: Coordinate, end: Coordinate) -> float:
    if start == end:
        return math.hypot(pt[0] - start[0], pt[1] - start[1])
    dx = end[1] - start[1]
    dy = end[0] - start[0]
    num = abs(dy * pt[1] - dx * pt[0] + end[1] * start[0] - end[0] * start[1])
    return num / math.hypot(dy, dx)


def rdp_simplify(coords: Sequence[Coordinate], tolerance: float) -> list[Coordinate]:
    """Iterative Ramer-Douglas-Peucker simplification matching PostGIS degree tolerance."""
    if len(coords) <= 2 or tolerance <= 0:
        return list(coords)
    keep = [False] * len(coords)
    keep[0] = True
    keep[-1] = True
    stack: list[tuple[int, int]] = [(0, len(coords) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi - lo <= 1:
            continue
        max_dist = -1.0
        split_idx = -1
        for idx in range(lo + 1, hi):
            dist = _point_line_distance_deg(coords[idx], coords[lo], coords[hi])
            if dist > max_dist:
                max_dist = dist
                split_idx = idx
        if max_dist > tolerance and split_idx != -1:
            keep[split_idx] = True
            stack.append((lo, split_idx))
            stack.append((split_idx, hi))
    return [c for c, flag in zip(coords, keep, strict=True) if flag]


def _encode_signed(value: int) -> str:
    shifted = ~(value << 1) if value < 0 else (value << 1)
    chunks: list[str] = []
    while shifted >= 0x20:
        chunks.append(chr((0x20 | (shifted & 0x1F)) + 63))
        shifted >>= 5
    chunks.append(chr(shifted + 63))
    return "".join(chunks)


def encode_polyline(coords: Sequence[Coordinate], precision: int = POLYLINE_PRECISION) -> str:
    """Encode (lat, lng) coordinates using Google Encoded Polyline format."""
    if not coords:
        return ""
    factor = 10**precision
    last_lat = 0
    last_lng = 0
    parts: list[str] = []
    for lat, lng in coords:
        ilat = round(lat * factor)
        ilng = round(lng * factor)
        parts.append(_encode_signed(ilat - last_lat))
        parts.append(_encode_signed(ilng - last_lng))
        last_lat = ilat
        last_lng = ilng
    return "".join(parts)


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


class TripRepository(Protocol):
    """Storage abstraction keeping TripService independent of DB driver."""

    def create_trip(
        self,
        *,
        user_id: str,
        title: str,
        description: str | None,
        visibility: TripVisibility,
        started_at: datetime,
        client_trip_id: str | None = None,
    ) -> Trip: ...

    def get_trip(self, trip_id: str) -> Trip | None: ...

    def update_trip_visibility(
        self,
        *,
        trip_id: str,
        user_id: str,
        visibility: TripVisibility,
    ) -> Trip: ...

    def delete_trip(self, *, trip_id: str, user_id: str) -> None: ...

    def insert_points_batch(
        self,
        *,
        trip_id: str,
        user_id: str,
        client_batch_id: str,
        points: Sequence[TripPointInputData],
        received_at: datetime,
    ) -> BatchInsertResult: ...

    def finalize_trip(
        self,
        *,
        trip_id: str,
        user_id: str,
        completed_at: datetime,
    ) -> CompleteTripData: ...

    def mark_quest_evaluated(
        self, *, trip_id: str, evaluated_at: datetime, claimed_at: datetime
    ) -> None: ...

    def release_quest_evaluation_claim(self, *, trip_id: str, claimed_at: datetime) -> None: ...

    def list_public_feed(self, *, page: int, page_size: int) -> tuple[list[Trip], int]: ...

    def list_feed_cursor(
        self,
        *,
        scope: str,
        viewer_id: str | None,
        following_ids: set[str],
        blocked_ids: set[str],
        cursor_ts: datetime | None,
        cursor_id: str | None,
        limit: int,
    ) -> tuple[list[Trip], int, bool]: ...

    def set_trip_like(self, *, trip_id: str, user_id: str, liked: bool) -> tuple[int, bool]: ...

    def get_liked_trip_ids(self, *, user_id: str, trip_ids: Sequence[str]) -> set[str]: ...

    def add_trip_comment(
        self,
        *,
        trip_id: str,
        user_id: str,
        author_handle: str | None,
        author_name: str,
        body: str,
        created_at: datetime,
    ) -> TripCommentRecord: ...

    def list_trip_comments(
        self,
        *,
        trip_id: str,
        blocked_ids: set[str],
        cursor_ts: datetime | None,
        cursor_id: str | None,
        limit: int,
    ) -> tuple[list[TripCommentRecord], bool]: ...

    def delete_trip_comment(
        self, *, comment_id: str, actor_id: str, deleted_at: datetime
    ) -> str: ...

    def list_user_trips(
        self,
        *,
        owner_id: str,
        include_private: bool,
        include_followers: bool,
        limit: int = 20,
    ) -> list[Trip]: ...

    def delete_user_account_data(self, *, user_id: str, deleted_at: datetime) -> None: ...


class InMemoryTripRepository:
    """Thread-safe in-memory trip repository mirroring PostGIS semantics for dev/test."""

    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def create_trip(
        self,
        *,
        user_id: str,
        title: str,
        description: str | None,
        visibility: TripVisibility,
        started_at: datetime,
        client_trip_id: str | None = None,
    ) -> Trip:
        normalized_client_id = (client_trip_id or "").strip() or None
        with self._store.lock:
            if normalized_client_id:
                for existing in self._store.trips.values():
                    if (
                        existing.user_id == user_id
                        and existing.client_trip_id == normalized_client_id
                    ):
                        return existing
            trip = Trip(
                id=str(uuid.uuid4()),
                user_id=user_id,
                title=title.strip(),
                description=description.strip() if description else None,
                client_trip_id=normalized_client_id,
                visibility=visibility,
                status="recording",
                started_at=started_at,
            )
            self._store.trips[trip.id] = trip
            self._store.trip_points_by_trip[trip.id] = {}
        return trip

    def get_trip(self, trip_id: str) -> Trip | None:
        with self._store.lock:
            return self._store.trips.get(trip_id)

    def update_trip_visibility(
        self,
        *,
        trip_id: str,
        user_id: str,
        visibility: TripVisibility,
    ) -> Trip:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if trip is None:
                raise NotFoundError("Trip not found.")
            if trip.user_id != user_id:
                raise ForbiddenError("You do not have permission to update this trip.")
            updated = trip.model_copy(update={"visibility": visibility})
            self._store.trips[trip_id] = updated
            return updated

    def delete_trip(self, *, trip_id: str, user_id: str) -> None:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if trip is None:
                raise NotFoundError("Trip not found.")
            if trip.user_id != user_id:
                raise ForbiddenError("You do not have permission to delete this trip.")
            self._store.trips.pop(trip_id, None)
            self._store.trip_points_by_trip.pop(trip_id, None)
            self._store.trip_likes_by_trip.pop(trip_id, None)
            self._store.trip_comments_by_trip.pop(trip_id, None)

    def insert_points_batch(
        self,
        *,
        trip_id: str,
        user_id: str,
        client_batch_id: str,
        points: Sequence[TripPointInputData],
        received_at: datetime,
    ) -> BatchInsertResult:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if trip is None:
                raise NotFoundError("Trip not found.")
            if trip.user_id != user_id:
                raise ForbiddenError("You do not have permission to modify this trip.")
            if trip.status != "recording":
                raise ConflictError(
                    "Cannot upload points to a trip that is no longer recording.",
                    code="trip_not_recording",
                )

            existing_batch = self._store.trip_point_batches.get(client_batch_id)
            trip_pts = self._store.trip_points_by_trip.setdefault(trip_id, {})
            if existing_batch is not None:
                if existing_batch.trip_id != trip_id:
                    raise ConflictError(
                        "client_batch_id has already been used for a different trip.",
                        code="batch_id_conflict",
                    )
                return BatchInsertResult(
                    trip_id=trip_id,
                    client_batch_id=client_batch_id,
                    inserted_count=0,
                    duplicate=True,
                    total_points=len(trip_pts),
                )

            inserted = 0
            for item in points:
                if item.seq in trip_pts:
                    continue
                trip_pts[item.seq] = TripPoint(
                    id=str(uuid.uuid4()),
                    trip_id=trip_id,
                    seq=item.seq,
                    recorded_at=item.recorded_at,
                    lat=item.lat,
                    lng=item.lng,
                    elevation_m=item.elevation_m,
                    accuracy_m=item.accuracy_m,
                    speed_mps=item.speed_mps,
                )
                inserted += 1

            self._store.trip_point_batches[client_batch_id] = TripPointBatch(
                client_batch_id=client_batch_id,
                trip_id=trip_id,
                received_at=received_at,
            )
            return BatchInsertResult(
                trip_id=trip_id,
                client_batch_id=client_batch_id,
                inserted_count=inserted,
                duplicate=False,
                total_points=len(trip_pts),
            )

    def finalize_trip(
        self,
        *,
        trip_id: str,
        user_id: str,
        completed_at: datetime,
    ) -> CompleteTripData:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if trip is None:
                raise NotFoundError("Trip not found.")
            if trip.user_id != user_id:
                raise ForbiddenError("You do not have permission to complete this trip.")
            if trip.status == "published":
                if trip.quest_evaluated_at is not None:
                    return CompleteTripData(trip=trip, coordinates=[], already_published=True)
                if (
                    trip.quest_eval_claimed_at is not None
                    and (completed_at - trip.quest_eval_claimed_at).total_seconds()
                    < QUEST_EVAL_LEASE_SECONDS
                ):
                    return CompleteTripData(trip=trip, coordinates=[], already_published=True)
                claimed = trip.model_copy(update={"quest_eval_claimed_at": completed_at})
                self._store.trips[trip_id] = claimed
                pts_map = self._store.trip_points_by_trip.get(trip_id, {})
                retry_ordered = [pts_map[k] for k in sorted(pts_map)]
                retry_coords: list[Coordinate] = [(p.lat, p.lng) for p in retry_ordered]
                return CompleteTripData(
                    trip=claimed,
                    coordinates=retry_coords,
                    already_published=True,
                    claimed_at=completed_at,
                )

            pts_map = self._store.trip_points_by_trip.get(trip_id, {})
            ordered = [pts_map[k] for k in sorted(pts_map)]
            if len(ordered) < 2:
                raise ValidationDomainError(
                    "A trip must contain at least 2 GPS points before completion.",
                    code="insufficient_trip_points",
                    status_code=400,
                )

            processing = trip.model_copy(update={"status": "processing"})
            self._store.trips[trip_id] = processing

            coords: list[Coordinate] = [(p.lat, p.lng) for p in ordered]
            distance_m = compute_track_distance_m(ordered)
            elevation_gain_m = compute_elevation_gain_m(ordered)
            if len(coords) >= 2:
                # Preserve full exact recorded path across feed, profile, stories, and detail views.
                detail_polyline = encode_polyline(coords)
                feed_polyline = detail_polyline
            else:
                feed_polyline = ""
                detail_polyline = ""
            ended_at = ordered[-1].recorded_at or completed_at

            published = processing.model_copy(
                update={
                    "status": "published",
                    "distance_m": distance_m,
                    "elevation_gain_m": elevation_gain_m,
                    "feed_polyline": feed_polyline,
                    "detail_polyline": detail_polyline,
                    "ended_at": ended_at,
                    "quest_eval_claimed_at": completed_at,
                }
            )
            self._store.trips[trip_id] = published
            return CompleteTripData(
                trip=published,
                coordinates=coords,
                already_published=False,
                claimed_at=completed_at,
            )

    def mark_quest_evaluated(
        self, *, trip_id: str, evaluated_at: datetime, claimed_at: datetime
    ) -> None:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if (
                trip is not None
                and trip.quest_evaluated_at is None
                and trip.quest_eval_claimed_at == claimed_at
            ):
                self._store.trips[trip_id] = trip.model_copy(
                    update={"quest_evaluated_at": evaluated_at, "quest_eval_claimed_at": None}
                )

    def release_quest_evaluation_claim(self, *, trip_id: str, claimed_at: datetime) -> None:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if (
                trip is not None
                and trip.quest_evaluated_at is None
                and trip.quest_eval_claimed_at == claimed_at
            ):
                self._store.trips[trip_id] = trip.model_copy(
                    update={"quest_eval_claimed_at": None}
                )

    def list_public_feed(self, *, page: int, page_size: int) -> tuple[list[Trip], int]:
        with self._store.lock:
            public_trips = [
                t
                for t in self._store.trips.values()
                if t.visibility == "public" and t.status == "published"
            ]
        public_trips.sort(key=lambda t: (t.started_at, t.id), reverse=True)
        total = len(public_trips)
        start = (page - 1) * page_size
        return public_trips[start : start + page_size], total

    def list_feed_cursor(
        self,
        *,
        scope: str,
        viewer_id: str | None,
        following_ids: set[str],
        blocked_ids: set[str],
        cursor_ts: datetime | None,
        cursor_id: str | None,
        limit: int,
    ) -> tuple[list[Trip], int, bool]:
        with self._store.lock:
            candidates: list[Trip] = []
            for t in self._store.trips.values():
                if t.status != "published":
                    continue
                if t.user_id in blocked_ids:
                    continue
                if scope == "mine":
                    if viewer_id is None or t.user_id != viewer_id:
                        continue
                elif scope == "following":
                    if viewer_id is None:
                        continue
                    is_own = t.user_id == viewer_id
                    is_followed = t.user_id in following_ids
                    if not (is_own or (is_followed and t.visibility in {"public", "followers"})):
                        continue
                else:
                    if t.visibility != "public":
                        continue
                candidates.append(t)
        candidates.sort(key=lambda t: (t.started_at, t.id), reverse=True)
        total = len(candidates)
        if cursor_ts is not None and cursor_id is not None:
            candidates = [
                t for t in candidates if (t.started_at, t.id) < (cursor_ts, cursor_id)
            ]
        page_items = candidates[: limit + 1]
        has_next = len(page_items) > limit
        return page_items[:limit], total, has_next

    def set_trip_like(self, *, trip_id: str, user_id: str, liked: bool) -> tuple[int, bool]:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if trip is None:
                raise NotFoundError("Trip not found.")
            likers = self._store.trip_likes_by_trip.setdefault(trip_id, set())
            changed = False
            if liked and user_id not in likers:
                likers.add(user_id)
                changed = True
            elif not liked and user_id in likers:
                likers.discard(user_id)
                changed = True
            if changed:
                next_count = max(0, trip.like_count + (1 if liked else -1))
                trip = trip.model_copy(update={"like_count": next_count})
                self._store.trips[trip_id] = trip
            return trip.like_count, bool(liked and changed)

    def get_liked_trip_ids(self, *, user_id: str, trip_ids: Sequence[str]) -> set[str]:
        with self._store.lock:
            return {
                tid
                for tid in trip_ids
                if user_id in self._store.trip_likes_by_trip.get(tid, set())
            }

    def add_trip_comment(
        self,
        *,
        trip_id: str,
        user_id: str,
        author_handle: str | None,
        author_name: str,
        body: str,
        created_at: datetime,
    ) -> TripCommentRecord:
        with self._store.lock:
            trip = self._store.trips.get(trip_id)
            if trip is None:
                raise NotFoundError("Trip not found.")
            record = TripCommentRecord(
                id=str(uuid.uuid4()),
                trip_id=trip_id,
                user_id=user_id,
                author_handle=author_handle,
                author_name=author_name,
                body=body,
                created_at=created_at,
            )
            self._store.trip_comments_by_trip.setdefault(trip_id, []).append(record)
            self._store.trip_comment_index[record.id] = trip_id
            self._store.trips[trip_id] = trip.model_copy(
                update={"comment_count": trip.comment_count + 1}
            )
            return record

    def list_trip_comments(
        self,
        *,
        trip_id: str,
        blocked_ids: set[str],
        cursor_ts: datetime | None,
        cursor_id: str | None,
        limit: int,
    ) -> tuple[list[TripCommentRecord], bool]:
        with self._store.lock:
            items = [
                c
                for c in self._store.trip_comments_by_trip.get(trip_id, [])
                if c.deleted_at is None and c.user_id not in blocked_ids
            ]
        items.sort(key=lambda c: (c.created_at, c.id), reverse=True)
        if cursor_ts is not None and cursor_id is not None:
            items = [c for c in items if (c.created_at, c.id) < (cursor_ts, cursor_id)]
        page_items = items[: limit + 1]
        has_next = len(page_items) > limit
        return page_items[:limit], has_next

    def delete_trip_comment(
        self, *, comment_id: str, actor_id: str, deleted_at: datetime
    ) -> str:
        with self._store.lock:
            trip_id = self._store.trip_comment_index.get(comment_id)
            if trip_id is None:
                raise NotFoundError("Comment not found.")
            trip = self._store.trips.get(trip_id)
            if trip is None:
                raise NotFoundError("Trip not found.")
            comments = self._store.trip_comments_by_trip.get(trip_id, [])
            idx = next(
                (i for i, c in enumerate(comments) if c.id == comment_id and c.deleted_at is None),
                None,
            )
            if idx is None:
                raise NotFoundError("Comment not found.")
            target = comments[idx]
            if target.user_id != actor_id and trip.user_id != actor_id:
                raise ForbiddenError("Only the comment author or trip owner can delete this comment.")
            comments[idx] = target.model_copy(update={"deleted_at": deleted_at})
            self._store.trips[trip_id] = trip.model_copy(
                update={"comment_count": max(0, trip.comment_count - 1)}
            )
            return trip_id

    def list_user_trips(
        self,
        *,
        owner_id: str,
        include_private: bool,
        include_followers: bool,
        limit: int = 20,
    ) -> list[Trip]:
        with self._store.lock:
            visible = [
                t
                for t in self._store.trips.values()
                if t.user_id == owner_id
                and (
                    include_private
                    or (
                        t.status == "published"
                        and (
                            t.visibility == "public"
                            or (t.visibility == "followers" and include_followers)
                        )
                    )
                )
            ]
        visible.sort(key=lambda t: (t.started_at, t.id), reverse=True)
        return visible[: max(1, min(limit, 50))]

    def delete_user_account_data(self, *, user_id: str, deleted_at: datetime) -> None:
        # In-memory store cleanup is handled atomically inside ProfileService.delete_account.
        del user_id, deleted_at


class PostGISTripRepository:
    """SQLAlchemy/PostGIS repository executing single-transaction batch inserts and simplification."""

    def __init__(self, session_factory: Any) -> None:
        self._session_factory = session_factory

    def create_trip(
        self,
        *,
        user_id: str,
        title: str,
        description: str | None,
        visibility: TripVisibility,
        started_at: datetime,
        client_trip_id: str | None = None,
    ) -> Trip:
        from sqlalchemy import select
        from sqlalchemy.exc import IntegrityError

        from app.infra.database import ensure_users_profile_row, session_scope
        from app.infra.db_models import TripRow

        normalized_client_id = (client_trip_id or "").strip() or None
        user_uuid = uuid.UUID(user_id)
        trip_uuid = uuid.uuid4()
        try:
            with session_scope(self._session_factory) as session:
                ensure_users_profile_row(session, user_id)
                if normalized_client_id:
                    existing_row = session.execute(
                        select(TripRow).where(
                            TripRow.user_id == user_uuid,
                            TripRow.client_trip_id == normalized_client_id,
                        )
                    ).scalar_one_or_none()
                    if existing_row is not None:
                        return _row_to_trip(existing_row)
                row = TripRow(
                    id=trip_uuid,
                    user_id=user_uuid,
                    title=title.strip(),
                    description=description.strip() if description else None,
                    client_trip_id=normalized_client_id,
                    visibility=visibility,
                    status="recording",
                    started_at=started_at,
                )
                session.add(row)
        except IntegrityError:
            if not normalized_client_id:
                raise
            with session_scope(self._session_factory) as session:
                existing_row = session.execute(
                    select(TripRow).where(
                        TripRow.user_id == user_uuid,
                        TripRow.client_trip_id == normalized_client_id,
                    )
                ).scalar_one_or_none()
                if existing_row is not None:
                    return _row_to_trip(existing_row)
            raise
        return Trip(
            id=str(trip_uuid),
            user_id=user_id,
            title=title.strip(),
            description=description.strip() if description else None,
            client_trip_id=normalized_client_id,
            visibility=visibility,
            status="recording",
            started_at=started_at,
        )

    def get_trip(self, trip_id: str) -> Trip | None:
        from sqlalchemy import select

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError:
            return None
        with session_scope(self._session_factory) as session:
            row = session.execute(select(TripRow).where(TripRow.id == trip_uuid)).scalar_one_or_none()
            return _row_to_trip(row) if row is not None else None

    def update_trip_visibility(
        self,
        *,
        trip_id: str,
        user_id: str,
        visibility: TripVisibility,
    ) -> Trip:
        from sqlalchemy import select

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError as exc:
            raise NotFoundError("Trip not found.") from exc
        with session_scope(self._session_factory) as session:
            row = session.execute(
                select(TripRow).where(TripRow.id == trip_uuid).with_for_update()
            ).scalar_one_or_none()
            if row is None:
                raise NotFoundError("Trip not found.")
            if str(row.user_id) != user_id:
                raise ForbiddenError("You do not have permission to update this trip.")
            row.visibility = visibility
            session.flush()
            return _row_to_trip(row)

    def delete_trip(self, *, trip_id: str, user_id: str) -> None:
        from sqlalchemy import select

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError as exc:
            raise NotFoundError("Trip not found.") from exc
        with session_scope(self._session_factory) as session:
            row = session.execute(
                select(TripRow).where(TripRow.id == trip_uuid).with_for_update()
            ).scalar_one_or_none()
            if row is None:
                raise NotFoundError("Trip not found.")
            if str(row.user_id) != user_id:
                raise ForbiddenError("You do not have permission to delete this trip.")
            session.delete(row)
            session.flush()

    def insert_points_batch(
        self,
        *,
        trip_id: str,
        user_id: str,
        client_batch_id: str,
        points: Sequence[TripPointInputData],
        received_at: datetime,
    ) -> BatchInsertResult:
        from sqlalchemy import func, select
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from app.infra.database import session_scope
        from app.infra.db_models import TripPointBatchRow, TripPointRow, TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError as exc:
            raise NotFoundError("Trip not found.") from exc

        with session_scope(self._session_factory) as session:
            trip = session.execute(
                select(TripRow).where(TripRow.id == trip_uuid).with_for_update()
            ).scalar_one_or_none()
            if trip is None:
                raise NotFoundError("Trip not found.")
            if str(trip.user_id) != user_id:
                raise ForbiddenError("You do not have permission to modify this trip.")
            if trip.status != "recording":
                raise ConflictError(
                    "Cannot upload points to a trip that is no longer recording.",
                    code="trip_not_recording",
                )

            batch_stmt = (
                pg_insert(TripPointBatchRow)
                .values(
                    client_batch_id=client_batch_id,
                    trip_id=trip_uuid,
                    received_at=received_at,
                )
                .on_conflict_do_nothing(index_elements=["client_batch_id"])
                .returning(TripPointBatchRow.client_batch_id)
            )
            inserted_batch = session.execute(batch_stmt).scalar_one_or_none()
            if inserted_batch is None:
                existing_batch = session.execute(
                    select(TripPointBatchRow).where(
                        TripPointBatchRow.client_batch_id == client_batch_id
                    )
                ).scalar_one()
                if existing_batch.trip_id != trip_uuid:
                    raise ConflictError(
                        "client_batch_id has already been used for a different trip.",
                        code="batch_id_conflict",
                    )
                total = int(
                    session.execute(
                        select(func.count(TripPointRow.id)).where(TripPointRow.trip_id == trip_uuid)
                    ).scalar_one()
                )
                return BatchInsertResult(
                    trip_id=trip_id,
                    client_batch_id=client_batch_id,
                    inserted_count=0,
                    duplicate=True,
                    total_points=total,
                )
            inserted = 0
            if points:
                values = [
                    {
                        "id": uuid.uuid4(),
                        "trip_id": trip_uuid,
                        "seq": p.seq,
                        "recorded_at": p.recorded_at,
                        "location": func.ST_GeogFromText(
                            f"SRID=4326;POINTZ({p.lng} {p.lat} {p.elevation_m})"
                        ),
                        "accuracy_m": p.accuracy_m,
                        "speed_mps": p.speed_mps,
                    }
                    for p in points
                ]
                stmt = (
                    pg_insert(TripPointRow)
                    .values(values)
                    .on_conflict_do_nothing(index_elements=["trip_id", "seq"])
                    .returning(TripPointRow.id)
                )
                inserted = len(session.execute(stmt).all())

            total = int(
                session.execute(
                    select(func.count(TripPointRow.id)).where(TripPointRow.trip_id == trip_uuid)
                ).scalar_one()
            )
            return BatchInsertResult(
                trip_id=trip_id,
                client_batch_id=client_batch_id,
                inserted_count=inserted,
                duplicate=False,
                total_points=total,
            )

    def finalize_trip(
        self,
        *,
        trip_id: str,
        user_id: str,
        completed_at: datetime,
    ) -> CompleteTripData:
        from geoalchemy2 import Geometry
        from sqlalchemy import cast, func, select, text

        from app.infra.database import session_scope
        from app.infra.db_models import TripPointRow, TripRow

        point_geom = cast(TripPointRow.location, Geometry("POINTZ", srid=4326))

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError as exc:
            raise NotFoundError("Trip not found.") from exc

        with session_scope(self._session_factory) as session:
            trip = session.execute(
                select(TripRow).where(TripRow.id == trip_uuid).with_for_update()
            ).scalar_one_or_none()
            if trip is None:
                raise NotFoundError("Trip not found.")
            if str(trip.user_id) != user_id:
                raise ForbiddenError("You do not have permission to complete this trip.")
            if trip.status == "published":
                if trip.quest_evaluated_at is not None:
                    return CompleteTripData(
                        trip=_row_to_trip(trip), coordinates=[], already_published=True
                    )
                if (
                    trip.quest_eval_claimed_at is not None
                    and (completed_at - trip.quest_eval_claimed_at).total_seconds()
                    < QUEST_EVAL_LEASE_SECONDS
                ):
                    return CompleteTripData(
                        trip=_row_to_trip(trip), coordinates=[], already_published=True
                    )
                trip.quest_eval_claimed_at = completed_at
                session.flush()
                retry_rows = session.execute(
                    select(
                        func.ST_Y(point_geom).label("lat"),
                        func.ST_X(point_geom).label("lng"),
                    )
                    .where(TripPointRow.trip_id == trip_uuid)
                    .order_by(TripPointRow.seq)
                ).all()
                retry_coords: list[Coordinate] = [(float(r.lat), float(r.lng)) for r in retry_rows]
                return CompleteTripData(
                    trip=_row_to_trip(trip),
                    coordinates=retry_coords,
                    already_published=True,
                    claimed_at=completed_at,
                )

            pts_rows = session.execute(
                select(
                    TripPointRow.seq,
                    TripPointRow.recorded_at,
                    func.ST_Y(point_geom).label("lat"),
                    func.ST_X(point_geom).label("lng"),
                    func.ST_Z(point_geom).label("alt"),
                )
                .where(TripPointRow.trip_id == trip_uuid)
                .order_by(TripPointRow.seq)
            ).all()

            if len(pts_rows) < 2:
                raise ValidationDomainError(
                    "A trip must contain at least 2 GPS points before completion.",
                    code="insufficient_trip_points",
                    status_code=400,
                )

            trip.status = "processing"
            session.flush()

            stats_row = session.execute(
                text(
                    """
                    WITH line AS (
                        SELECT ST_MakeLine(location::geometry ORDER BY seq) AS geom
                        FROM app.trip_points
                        WHERE trip_id = :trip_id
                    )
                    SELECT
                        ST_AsEWKT(geom::geography) AS route_wkt,
                        ST_Length(geom::geography) AS distance_m
                    FROM line
                    """
                ),
                {"trip_id": trip_uuid},
            ).one()

            domain_pts = [
                TripPoint(
                    id=str(uuid.uuid4()),
                    trip_id=trip_id,
                    seq=int(r.seq),
                    recorded_at=r.recorded_at,
                    lat=float(r.lat),
                    lng=float(r.lng),
                    elevation_m=float(r.alt or 0.0),
                )
                for r in pts_rows
            ]
            coords: list[Coordinate] = [(p.lat, p.lng) for p in domain_pts]
            if len(coords) >= 2:
                full_wkt = (
                    "SRID=4326;LINESTRING("
                    + ", ".join(f"{lng} {lat}" for lat, lng in coords)
                    + ")"
                )
                poly_row = session.execute(
                    text(
                        """
                        SELECT
                            ST_AsEncodedPolyline(
                                ST_Force2D(ST_GeomFromEWKT(:full_wkt)),
                                5
                            ) AS detail_polyline
                        """
                    ),
                    {
                        "full_wkt": full_wkt,
                    },
                ).one()
                detail_polyline = str(poly_row.detail_polyline or "")
                feed_polyline = detail_polyline
            else:
                feed_polyline = ""
                detail_polyline = ""

            trip.route_geom = stats_row.route_wkt
            trip.distance_m = round(float(stats_row.distance_m or 0.0), 2)
            trip.elevation_gain_m = compute_elevation_gain_m(domain_pts)
            trip.feed_polyline = feed_polyline
            trip.detail_polyline = detail_polyline
            trip.ended_at = domain_pts[-1].recorded_at or completed_at
            trip.status = "published"
            trip.quest_eval_claimed_at = completed_at
            session.flush()
            return CompleteTripData(
                trip=_row_to_trip(trip),
                coordinates=coords,
                already_published=False,
                claimed_at=completed_at,
            )

    def mark_quest_evaluated(
        self, *, trip_id: str, evaluated_at: datetime, claimed_at: datetime
    ) -> None:
        from sqlalchemy import update

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError:
            return
        with session_scope(self._session_factory) as session:
            session.execute(
                update(TripRow)
                .where(
                    TripRow.id == trip_uuid,
                    TripRow.quest_evaluated_at.is_(None),
                    TripRow.quest_eval_claimed_at == claimed_at,
                )
                .values(quest_evaluated_at=evaluated_at, quest_eval_claimed_at=None)
            )

    def release_quest_evaluation_claim(self, *, trip_id: str, claimed_at: datetime) -> None:
        from sqlalchemy import update

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError:
            return
        with session_scope(self._session_factory) as session:
            session.execute(
                update(TripRow)
                .where(
                    TripRow.id == trip_uuid,
                    TripRow.quest_evaluated_at.is_(None),
                    TripRow.quest_eval_claimed_at == claimed_at,
                )
                .values(quest_eval_claimed_at=None)
            )

    def list_public_feed(self, *, page: int, page_size: int) -> tuple[list[Trip], int]:
        from sqlalchemy import func, select

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        with session_scope(self._session_factory) as session:
            base = select(TripRow).where(
                TripRow.visibility == "public",
                TripRow.status == "published",
            )
            total = int(
                session.execute(select(func.count()).select_from(base.subquery())).scalar_one()
            )
            rows = (
                session.execute(
                    base.order_by(TripRow.started_at.desc())
                    .offset((page - 1) * page_size)
                    .limit(page_size)
                )
                .scalars()
                .all()
            )
            return [_row_to_trip(r) for r in rows], total

    def list_feed_cursor(
        self,
        *,
        scope: str,
        viewer_id: str | None,
        following_ids: set[str],
        blocked_ids: set[str],
        cursor_ts: datetime | None,
        cursor_id: str | None,
        limit: int,
    ) -> tuple[list[Trip], int, bool]:
        from sqlalchemy import and_, func, or_, select, tuple_

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        with session_scope(self._session_factory) as session:
            filters: list[Any] = [TripRow.status == "published"]
            if blocked_ids:
                blocked_uuids = [uuid.UUID(b) for b in blocked_ids]
                filters.append(TripRow.user_id.notin_(blocked_uuids))
            if scope == "mine":
                if viewer_id is None:
                    return [], 0, False
                filters.append(TripRow.user_id == uuid.UUID(viewer_id))
            elif scope == "following":
                if viewer_id is None:
                    return [], 0, False
                viewer_uuid = uuid.UUID(viewer_id)
                follow_uuids = [uuid.UUID(f) for f in following_ids]
                conds = [TripRow.user_id == viewer_uuid]
                if follow_uuids:
                    conds.append(
                        and_(
                            TripRow.user_id.in_(follow_uuids),
                            TripRow.visibility.in_(["public", "followers"]),
                        )
                    )
                filters.append(or_(*conds))
            else:
                filters.append(TripRow.visibility == "public")

            base = select(TripRow).where(*filters)
            total = int(
                session.execute(select(func.count()).select_from(base.subquery())).scalar_one()
            )
            paged = base
            if cursor_ts is not None and cursor_id is not None:
                paged = paged.where(
                    tuple_(TripRow.started_at, TripRow.id)
                    < (cursor_ts, uuid.UUID(cursor_id))
                )
            rows = (
                session.execute(
                    paged.order_by(TripRow.started_at.desc(), TripRow.id.desc()).limit(limit + 1)
                )
                .scalars()
                .all()
            )
            has_next = len(rows) > limit
            return [_row_to_trip(r) for r in rows[:limit]], total, has_next

    def set_trip_like(self, *, trip_id: str, user_id: str, liked: bool) -> tuple[int, bool]:
        from sqlalchemy import delete, select
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from app.infra.database import ensure_users_profile_row, session_scope
        from app.infra.db_models import LikeRow, TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
            user_uuid = uuid.UUID(user_id)
        except ValueError as exc:
            raise NotFoundError("Trip not found.") from exc

        with session_scope(self._session_factory) as session:
            ensure_users_profile_row(session, user_id)
            trip = session.execute(
                select(TripRow).where(TripRow.id == trip_uuid).with_for_update()
            ).scalar_one_or_none()
            if trip is None:
                raise NotFoundError("Trip not found.")
            created = False
            if liked:
                inserted = session.execute(
                    pg_insert(LikeRow)
                    .values(user_id=user_uuid, trip_id=trip_uuid)
                    .on_conflict_do_nothing(index_elements=["user_id", "trip_id"])
                    .returning(LikeRow.user_id)
                ).scalar_one_or_none()
                if inserted is not None:
                    trip.like_count = int(trip.like_count or 0) + 1
                    created = True
            else:
                deleted = session.execute(
                    delete(LikeRow)
                    .where(LikeRow.user_id == user_uuid, LikeRow.trip_id == trip_uuid)
                    .returning(LikeRow.user_id)
                ).scalar_one_or_none()
                if deleted is not None:
                    trip.like_count = max(0, int(trip.like_count or 0) - 1)
            session.flush()
            return int(trip.like_count), created

    def get_liked_trip_ids(self, *, user_id: str, trip_ids: Sequence[str]) -> set[str]:
        from sqlalchemy import select

        from app.infra.database import session_scope
        from app.infra.db_models import LikeRow

        if not trip_ids:
            return set()
        try:
            user_uuid = uuid.UUID(user_id)
            trip_uuids = [uuid.UUID(t) for t in trip_ids]
        except ValueError:
            return set()
        with session_scope(self._session_factory) as session:
            rows = session.execute(
                select(LikeRow.trip_id).where(
                    LikeRow.user_id == user_uuid,
                    LikeRow.trip_id.in_(trip_uuids),
                )
            ).scalars()
            return {str(tid) for tid in rows}

    def add_trip_comment(
        self,
        *,
        trip_id: str,
        user_id: str,
        author_handle: str | None,
        author_name: str,
        body: str,
        created_at: datetime,
    ) -> TripCommentRecord:
        from sqlalchemy import select

        from app.infra.database import ensure_users_profile_row, session_scope
        from app.infra.db_models import TripCommentRow, TripRow

        try:
            trip_uuid = uuid.UUID(trip_id)
            user_uuid = uuid.UUID(user_id)
        except ValueError as exc:
            raise NotFoundError("Trip not found.") from exc

        comment_uuid = uuid.uuid4()
        with session_scope(self._session_factory) as session:
            ensure_users_profile_row(session, user_id)
            trip = session.execute(
                select(TripRow).where(TripRow.id == trip_uuid).with_for_update()
            ).scalar_one_or_none()
            if trip is None:
                raise NotFoundError("Trip not found.")
            row = TripCommentRow(
                id=comment_uuid,
                trip_id=trip_uuid,
                user_id=user_uuid,
                body=body,
                created_at=created_at,
            )
            session.add(row)
            trip.comment_count = int(trip.comment_count or 0) + 1
            session.flush()
        return TripCommentRecord(
            id=str(comment_uuid),
            trip_id=trip_id,
            user_id=user_id,
            author_handle=author_handle,
            author_name=author_name,
            body=body,
            created_at=created_at,
        )

    def list_trip_comments(
        self,
        *,
        trip_id: str,
        blocked_ids: set[str],
        cursor_ts: datetime | None,
        cursor_id: str | None,
        limit: int,
    ) -> tuple[list[TripCommentRecord], bool]:
        from sqlalchemy import select, tuple_

        from app.infra.database import session_scope
        from app.infra.db_models import TripCommentRow

        try:
            trip_uuid = uuid.UUID(trip_id)
        except ValueError:
            return [], False
        with session_scope(self._session_factory) as session:
            stmt = select(TripCommentRow).where(
                TripCommentRow.trip_id == trip_uuid,
                TripCommentRow.deleted_at.is_(None),
            )
            if blocked_ids:
                stmt = stmt.where(TripCommentRow.user_id.notin_([uuid.UUID(b) for b in blocked_ids]))
            if cursor_ts is not None and cursor_id is not None:
                stmt = stmt.where(
                    tuple_(TripCommentRow.created_at, TripCommentRow.id)
                    < (cursor_ts, uuid.UUID(cursor_id))
                )
            rows = (
                session.execute(
                    stmt.order_by(
                        TripCommentRow.created_at.desc(), TripCommentRow.id.desc()
                    ).limit(limit + 1)
                )
                .scalars()
                .all()
            )
            has_next = len(rows) > limit
            records = [
                TripCommentRecord(
                    id=str(r.id),
                    trip_id=str(r.trip_id),
                    user_id=str(r.user_id),
                    author_handle=None,
                    author_name="Explorer",
                    body=str(r.body),
                    created_at=r.created_at,
                    deleted_at=r.deleted_at,
                )
                for r in rows[:limit]
            ]
            return records, has_next

    def delete_trip_comment(
        self, *, comment_id: str, actor_id: str, deleted_at: datetime
    ) -> str:
        from sqlalchemy import select

        from app.infra.database import session_scope
        from app.infra.db_models import TripCommentRow, TripRow

        try:
            comment_uuid = uuid.UUID(comment_id)
        except ValueError as exc:
            raise NotFoundError("Comment not found.") from exc
        with session_scope(self._session_factory) as session:
            comment = session.execute(
                select(TripCommentRow)
                .where(
                    TripCommentRow.id == comment_uuid,
                    TripCommentRow.deleted_at.is_(None),
                )
                .with_for_update()
            ).scalar_one_or_none()
            if comment is None:
                raise NotFoundError("Comment not found.")
            trip = session.execute(
                select(TripRow).where(TripRow.id == comment.trip_id).with_for_update()
            ).scalar_one_or_none()
            if trip is None:
                raise NotFoundError("Trip not found.")
            if str(comment.user_id) != actor_id and str(trip.user_id) != actor_id:
                raise ForbiddenError("Only the comment author or trip owner can delete this comment.")
            comment.deleted_at = deleted_at
            trip.comment_count = max(0, int(trip.comment_count or 0) - 1)
            session.flush()
            return str(trip.id)

    def list_user_trips(
        self,
        *,
        owner_id: str,
        include_private: bool,
        include_followers: bool,
        limit: int = 20,
    ) -> list[Trip]:
        from sqlalchemy import or_, select

        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        try:
            owner_uuid = uuid.UUID(owner_id)
        except ValueError:
            return []
        effective_limit = max(1, min(limit, 50))
        with session_scope(self._session_factory) as session:
            filters: list[Any] = [TripRow.user_id == owner_uuid]
            if not include_private:
                filters.append(TripRow.status == "published")
                if include_followers:
                    filters.append(
                        or_(TripRow.visibility == "public", TripRow.visibility == "followers")
                    )
                else:
                    filters.append(TripRow.visibility == "public")
            rows = (
                session.execute(
                    select(TripRow)
                    .where(*filters)
                    .order_by(TripRow.started_at.desc(), TripRow.id.desc())
                    .limit(effective_limit)
                )
                .scalars()
                .all()
            )
            return [_row_to_trip(r) for r in rows]

    def delete_user_account_data(self, *, user_id: str, deleted_at: datetime) -> None:
        from sqlalchemy import delete, func, or_, select, update

        from app.infra.database import session_scope
        from app.infra.db_models import (
            ContentReportRow,
            LikeRow,
            TripCommentRow,
            TripRow,
            UserBlockRow,
            UsersProfileRow,
        )

        del deleted_at
        try:
            user_uuid = uuid.UUID(user_id)
        except ValueError:
            return
        with session_scope(self._session_factory) as session:
            # Capture distinct trip IDs affected by this user's likes/comments before deleting.
            liked_trip_ids = sorted(
                set(
                    session.execute(
                        select(LikeRow.trip_id).where(LikeRow.user_id == user_uuid).distinct()
                    )
                    .scalars()
                    .all()
                )
            )
            commented_trip_ids = sorted(
                set(
                    session.execute(
                        select(TripCommentRow.trip_id)
                        .where(
                            TripCommentRow.user_id == user_uuid,
                            TripCommentRow.deleted_at.is_(None),
                        )
                        .distinct()
                    )
                    .scalars()
                    .all()
                )
            )

            # Lock surviving affected trips in deterministic ascending ID order BEFORE deleting
            # child like/comment rows so lock order matches parent-then-child writers and avoids
            # deadlocks or lost updates.
            all_affected_ids = sorted(set(liked_trip_ids) | set(commented_trip_ids))
            if all_affected_ids:
                session.execute(
                    select(TripRow.id)
                    .where(TripRow.id.in_(all_affected_ids))
                    .order_by(TripRow.id.asc())
                    .with_for_update()
                ).all()

            session.execute(delete(LikeRow).where(LikeRow.user_id == user_uuid))
            session.execute(delete(TripCommentRow).where(TripCommentRow.user_id == user_uuid))
            session.execute(delete(TripRow).where(TripRow.user_id == user_uuid))
            session.execute(
                delete(UserBlockRow).where(
                    or_(UserBlockRow.blocker_id == user_uuid, UserBlockRow.blocked_id == user_uuid)
                )
            )
            session.execute(
                delete(ContentReportRow).where(ContentReportRow.reporter_id == user_uuid)
            )

            # Recompute counts via single set-based UPDATE statements (no N+1 loops).
            if liked_trip_ids:
                like_count_subq = (
                    select(func.count())
                    .select_from(LikeRow)
                    .where(LikeRow.trip_id == TripRow.id)
                    .correlate(TripRow)
                    .scalar_subquery()
                )
                session.execute(
                    update(TripRow)
                    .where(TripRow.id.in_(liked_trip_ids))
                    .values(like_count=like_count_subq)
                )

            if commented_trip_ids:
                comment_count_subq = (
                    select(func.count())
                    .select_from(TripCommentRow)
                    .where(
                        TripCommentRow.trip_id == TripRow.id,
                        TripCommentRow.deleted_at.is_(None),
                    )
                    .correlate(TripRow)
                    .scalar_subquery()
                )
                session.execute(
                    update(TripRow)
                    .where(TripRow.id.in_(commented_trip_ids))
                    .values(comment_count=comment_count_subq)
                )

            # Remove the user profile row so any remaining FK ON DELETE CASCADE tables clean up atomically.
            session.execute(delete(UsersProfileRow).where(UsersProfileRow.id == user_uuid))


def _row_to_trip(row: Any) -> Trip:
    return Trip(
        id=str(row.id),
        user_id=str(row.user_id),
        title=str(row.title),
        description=row.description,
        client_trip_id=getattr(row, "client_trip_id", None),
        visibility=row.visibility,
        status=row.status,
        feed_polyline=row.feed_polyline,
        detail_polyline=row.detail_polyline,
        distance_m=float(row.distance_m or 0.0),
        elevation_gain_m=float(row.elevation_gain_m or 0.0),
        started_at=row.started_at,
        ended_at=row.ended_at,
        quest_evaluated_at=row.quest_evaluated_at,
        quest_eval_claimed_at=row.quest_eval_claimed_at,
        like_count=int(row.like_count or 0),
        comment_count=int(row.comment_count or 0),
    )


class TripService:
    """Domain service managing trip creation, offline GPS batch sync, completion, and sanitized reads."""

    def __init__(
        self,
        repository: TripRepository,
        store: InMemoryStore,
        quest_evaluation_service: QuestEvaluationService,
    ) -> None:
        self._repo = repository
        self._store = store
        self._quest_eval = quest_evaluation_service

    def create_trip(
        self,
        *,
        user_id: str,
        title: str,
        description: str | None = None,
        visibility: TripVisibility = "private",
        client_trip_id: str | None = None,
    ) -> dict[str, Any]:
        trip = self._repo.create_trip(
            user_id=user_id,
            title=title,
            description=description,
            visibility=visibility,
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
        return {
            "trip": self._serialize_detail(finalized.trip, viewer_id=user_id),
            "already_published": finalized.already_published,
            "newly_completed_quest_ids": eval_result.newly_completed_quest_ids,
            "newly_awarded_badges": newly_awarded_badges,
            "xp_earned": eval_result.xp_earned,
        }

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
            cursor_ts, cursor_id = _decode_cursor(cursor)

        with self._store.lock:
            following_ids = (
                set(self._store.follows_by_user.get(viewer_id, set())) if viewer_id else set()
            )
            blocked_ids = (
                set(self._store.blocks_by_user.get(viewer_id, set())) if viewer_id else set()
            )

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

        liked_ids = (
            self._repo.get_liked_trip_ids(
                user_id=viewer_id,
                trip_ids=[t.id for t in trips],
            )
            if viewer_id
            else set()
        )
        items = [
            self._serialize_feed_item(t, viewer_has_liked=(t.id in liked_ids)) for t in trips
        ]
        next_cursor = (
            _encode_cursor(trips[-1].started_at, trips[-1].id)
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
            cursor_ts, cursor_id = _decode_cursor(cursor)
        with self._store.lock:
            blocked_ids = (
                set(self._store.blocks_by_user.get(viewer_id, set())) if viewer_id else set()
            )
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
            _encode_cursor(records[-1].created_at, records[-1].id)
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

    def update_trip_visibility(
        self,
        *,
        trip_id: str,
        user_id: str,
        visibility: TripVisibility,
    ) -> dict[str, Any]:
        updated = self._repo.update_trip_visibility(
            trip_id=trip_id,
            user_id=user_id,
            visibility=visibility,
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
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
        if profile is None:
            return None, "Explorer", "pine_compass"
        return profile.handle, profile.display_name, profile.avatar_preset_id

    def _serialize_feed_item(
        self, trip: Trip, *, viewer_has_liked: bool = False
    ) -> dict[str, Any]:
        handle, name, avatar = self._author_info(trip.user_id)
        return PrivacySanitizer.sanitize_trip_feed_item(
            trip,
            author_handle=handle,
            author_name=name,
            author_avatar_preset=avatar,
            viewer_has_liked=viewer_has_liked,
        )

    def _serialize_comment(self, record: TripCommentRecord) -> dict[str, Any]:
        handle = record.author_handle
        name = record.author_name
        if handle is None and name == "Explorer":
            handle, name, _ = self._author_info(record.user_id)
        return PrivacySanitizer.sanitize_comment(
            {
                "id": record.id,
                "trip_id": record.trip_id,
                "user_id": record.user_id,
                "author_handle": handle,
                "author_name": name,
                "body": record.body,
                "time_bucket": bucket_relative_time(record.created_at),
            }
        )

    def _serialize_detail(self, trip: Trip, *, viewer_id: str | None) -> dict[str, Any]:
        handle, name, avatar = self._author_info(trip.user_id)
        return PrivacySanitizer.sanitize_trip_detail(
            trip,
            author_handle=handle,
            author_name=name,
            author_avatar_preset=avatar,
            is_owner=(viewer_id is not None and trip.user_id == viewer_id),
        )

    def _resolve_badges(self, badge_ids: Sequence[str]) -> list[dict[str, Any]]:
        resolved: list[dict[str, Any]] = []
        with self._store.lock:
            for bid in badge_ids:
                badge: Badge | None = self._store.badges.get(bid)
                if badge is None:
                    continue
                resolved.append(
                    {
                        "id": badge.id,
                        "slug": badge.slug or badge.id,
                        "quest_id": badge.quest_id,
                        "name": badge.name,
                        "subtitle": badge.subtitle,
                        "description": badge.subtitle,
                        "icon": badge.icon,
                        "rarity": badge.rarity,
                        "tier": badge.tier,
                        "emblem_key": badge.emblem_key,
                        "asset_key": badge.asset_key,
                        "design_metadata_json": dict(badge.design_metadata_json),
                        "accent_color": badge.accent_color,
                        "track": badge.track,
                    }
                )
        return resolved
