"""Offline-first trip recording, batch ingestion, PostGIS polyline simplification, and quest eval."""

from __future__ import annotations

import math
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol

from app.core.errors import ConflictError, ForbiddenError, NotFoundError, ValidationDomainError
from app.domain.models import Badge, Trip, TripPoint, TripPointBatch, TripVisibility
from app.domain.privacy import PrivacySanitizer, haversine_meters, trim_route_privacy_buffer
from app.domain.quest_evaluation import Coordinate, EvaluationResult, QuestEvaluationService
from app.infra.store import InMemoryStore

FEED_SIMPLIFY_TOLERANCE_DEG = 0.0005
DETAIL_SIMPLIFY_TOLERANCE_DEG = 0.00005
ELEVATION_GAIN_THRESHOLD_M = 2.0
POLYLINE_PRECISION = 5
QUEST_EVAL_LEASE_SECONDS = 60


def _utcnow() -> datetime:
    return datetime.now(UTC)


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


def _trim_coords_for_public_polyline(coords: Sequence[Coordinate]) -> list[Coordinate]:
    """Strip start/end points within the mandatory 200 m privacy buffer."""
    trimmed = trim_route_privacy_buffer([[lat, lng] for lat, lng in coords])
    return [(p[0], p[1]) for p in trimmed]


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
    ) -> Trip: ...

    def get_trip(self, trip_id: str) -> Trip | None: ...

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
    ) -> Trip:
        trip = Trip(
            id=str(uuid.uuid4()),
            user_id=user_id,
            title=title.strip(),
            description=description.strip() if description else None,
            visibility=visibility,
            status="recording",
            started_at=started_at,
        )
        with self._store.lock:
            self._store.trips[trip.id] = trip
            self._store.trip_points_by_trip[trip.id] = {}
        return trip

    def get_trip(self, trip_id: str) -> Trip | None:
        with self._store.lock:
            return self._store.trips.get(trip_id)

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
            trimmed_coords = _trim_coords_for_public_polyline(coords)
            distance_m = compute_track_distance_m(ordered)
            elevation_gain_m = compute_elevation_gain_m(ordered)
            if len(trimmed_coords) >= 2:
                feed_polyline = encode_polyline(
                    rdp_simplify(trimmed_coords, FEED_SIMPLIFY_TOLERANCE_DEG)
                )
                detail_polyline = encode_polyline(
                    rdp_simplify(trimmed_coords, DETAIL_SIMPLIFY_TOLERANCE_DEG)
                )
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
        public_trips.sort(key=lambda t: t.started_at, reverse=True)
        total = len(public_trips)
        start = (page - 1) * page_size
        return public_trips[start : start + page_size], total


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
    ) -> Trip:
        from app.infra.database import session_scope
        from app.infra.db_models import TripRow

        trip_uuid = uuid.uuid4()
        with session_scope(self._session_factory) as session:
            row = TripRow(
                id=trip_uuid,
                user_id=uuid.UUID(user_id),
                title=title.strip(),
                description=description.strip() if description else None,
                visibility=visibility,
                status="recording",
                started_at=started_at,
            )
            session.add(row)
        return Trip(
            id=str(trip_uuid),
            user_id=user_id,
            title=title.strip(),
            description=description.strip() if description else None,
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
        from sqlalchemy import func, select, text

        from app.infra.database import session_scope
        from app.infra.db_models import TripPointRow, TripRow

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
                        func.ST_Y(func.ST_GeomFromWKB(func.ST_AsEWKB(TripPointRow.location))).label(
                            "lat"
                        ),
                        func.ST_X(func.ST_GeomFromWKB(func.ST_AsEWKB(TripPointRow.location))).label(
                            "lng"
                        ),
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
                    func.ST_Y(func.ST_GeomFromWKB(func.ST_AsEWKB(TripPointRow.location))).label("lat"),
                    func.ST_X(func.ST_GeomFromWKB(func.ST_AsEWKB(TripPointRow.location))).label("lng"),
                    func.ST_Z(func.ST_GeomFromWKB(func.ST_AsEWKB(TripPointRow.location))).label("alt"),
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
            trimmed_coords = _trim_coords_for_public_polyline(coords)
            if len(trimmed_coords) >= 2:
                trimmed_wkt = (
                    "SRID=4326;LINESTRING("
                    + ", ".join(f"{lng} {lat}" for lat, lng in trimmed_coords)
                    + ")"
                )
                poly_row = session.execute(
                    text(
                        """
                        SELECT
                            ST_AsEncodedPolyline(
                                ST_Force2D(
                                    ST_SimplifyPreserveTopology(ST_GeomFromEWKT(:trimmed_wkt), :feed_tol)
                                ),
                                5
                            ) AS feed_polyline,
                            ST_AsEncodedPolyline(
                                ST_Force2D(
                                    ST_SimplifyPreserveTopology(ST_GeomFromEWKT(:trimmed_wkt), :detail_tol)
                                ),
                                5
                            ) AS detail_polyline
                        """
                    ),
                    {
                        "trimmed_wkt": trimmed_wkt,
                        "feed_tol": FEED_SIMPLIFY_TOLERANCE_DEG,
                        "detail_tol": DETAIL_SIMPLIFY_TOLERANCE_DEG,
                    },
                ).one()
                feed_polyline = str(poly_row.feed_polyline or "")
                detail_polyline = str(poly_row.detail_polyline or "")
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


def _row_to_trip(row: Any) -> Trip:
    return Trip(
        id=str(row.id),
        user_id=str(row.user_id),
        title=str(row.title),
        description=row.description,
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
    ) -> dict[str, Any]:
        trip = self._repo.create_trip(
            user_id=user_id,
            title=title,
            description=description,
            visibility=visibility,
            started_at=_utcnow(),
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

    def list_feed(self, *, page: int = 1, page_size: int = 20) -> dict[str, Any]:
        trips, total = self._repo.list_public_feed(page=page, page_size=page_size)
        items = [self._serialize_feed_item(t) for t in trips]
        return {
            "items": items,
            "total": total,
            "page": page,
            "page_size": page_size,
            "has_next": page * page_size < total,
        }

    def get_trip_detail(self, *, trip_id: str, viewer_id: str | None) -> dict[str, Any]:
        trip = self._repo.get_trip(trip_id)
        if trip is None:
            raise NotFoundError("Trip not found.")
        if not self._can_view(trip, viewer_id=viewer_id):
            raise ForbiddenError("You do not have permission to view this trip.")
        return self._serialize_detail(trip, viewer_id=viewer_id)

    def _can_view(self, trip: Trip, *, viewer_id: str | None) -> bool:
        if viewer_id is not None and trip.user_id == viewer_id:
            return True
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

    def _serialize_feed_item(self, trip: Trip) -> dict[str, Any]:
        handle, name, avatar = self._author_info(trip.user_id)
        return PrivacySanitizer.sanitize_trip_feed_item(
            trip,
            author_handle=handle,
            author_name=name,
            author_avatar_preset=avatar,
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
