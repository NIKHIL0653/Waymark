"""QuestEvaluationService with PostGIS ST_DWithin support and post-evaluation hooks.

- Accepts a single (lat, lng) point or a LineString coordinate list + user_id + optional trip_id.
- Matches active waypoints via ST_DWithin (Postgres) or haversine distance (in-memory dev/test).
- Enforces order_index sequentially when is_ordered=True.
- Records waypoint completions, quest progress, and badge awards idempotently in ONE transaction.
- Exposes a clean PostEvaluationHook protocol for future co-op, buddy, and XP/level handlers.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol, SupportsFloat
from typing import cast as typing_cast

from app.domain.privacy import haversine_meters

Coordinate = tuple[float, float]  # (lat, lng)


def _utcnow() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True)
class EvaluationResult:
    user_id: str
    trip_id: str | None
    newly_completed_waypoint_ids: list[str] = field(default_factory=list)
    newly_completed_quest_ids: list[str] = field(default_factory=list)
    newly_awarded_badge_ids: list[str] = field(default_factory=list)
    xp_earned: int = 0


class PostEvaluationHook(Protocol):
    """Extension point invoked after waypoint completions and badge awards."""

    def on_quest_evaluated(self, result: EvaluationResult) -> None: ...


class QuestEvaluationRepository(Protocol):
    """Storage abstraction keeping QuestEvaluationService independent of DB driver."""

    def evaluate_in_transaction(
        self,
        *,
        user_id: str,
        points: Sequence[Coordinate],
        trip_id: str | None,
        verification_method: str,
        now: datetime,
        has_photo: bool = False,
    ) -> EvaluationResult: ...


class PostGISQuestEvaluationRepository:
    """SQLAlchemy/PostGIS repository executing ST_DWithin and ON CONFLICT DO NOTHING in ONE tx."""

    def __init__(self, session_factory: Any) -> None:
        self._session_factory = session_factory

    def evaluate_in_transaction(
        self,
        *,
        user_id: str,
        points: Sequence[Coordinate],
        trip_id: str | None,
        verification_method: str,
        now: datetime,
        has_photo: bool = False,
    ) -> EvaluationResult:
        from geoalchemy2 import Geometry
        from sqlalchemy import case, cast, func, literal, select
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from app.domain.privacy import bucket_relative_time
        from app.infra.database import ensure_users_profile_row, session_scope
        from app.infra.db_models import (
            BadgeRow,
            QuestRow,
            QuestWaypointRow,
            UserBadgeRow,
            UserQuestProgressRow,
            UserWaypointCompletionRow,
        )

        if not points:
            return EvaluationResult(user_id=user_id, trip_id=trip_id)

        photo_verified = has_photo or verification_method == "gps_photo"
        user_uuid = uuid.UUID(user_id)
        trip_uuid = uuid.UUID(trip_id) if trip_id else None

        if len(points) == 1:
            lat, lng = points[0]
            track_wkt = f"SRID=4326;POINT({lng} {lat})"
            position_expr: Any = literal(0.0)
        else:
            coords_sql = ", ".join(f"{lng} {lat}" for lat, lng in points)
            track_wkt = f"SRID=4326;LINESTRING({coords_sql})"
            line_geom = func.ST_GeomFromText(f"LINESTRING({coords_sql})", 4326)
            position_expr = func.ST_LineLocatePoint(line_geom, cast(QuestWaypointRow.location, Geometry))

        new_wp_ids: list[str] = []
        new_quest_ids: list[str] = []
        new_badge_ids: list[str] = []
        xp_earned = 0

        with session_scope(self._session_factory) as session:
            ensure_users_profile_row(session, user_id)
            # 1. Match active waypoints within radius_meters using PostGIS ST_DWithin
            geom_expr = func.ST_GeogFromText(track_wkt)
            active_wp_stmt = (
                select(QuestWaypointRow, QuestRow, position_expr.label("track_pos"))
                .join(QuestRow, QuestWaypointRow.quest_id == QuestRow.id)
                .where(
                    QuestRow.is_active.is_(True),
                    (QuestRow.valid_from.is_(None)) | (QuestRow.valid_from <= now),
                    (QuestRow.valid_until.is_(None)) | (QuestRow.valid_until >= now),
                    func.ST_DWithin(QuestWaypointRow.location, geom_expr, QuestWaypointRow.radius_meters),
                )
                .order_by(QuestRow.id, QuestWaypointRow.order_index)
            )
            matched_rows = session.execute(active_wp_stmt).all()
            if not matched_rows:
                return EvaluationResult(user_id=user_id, trip_id=trip_id)

            # Group matched waypoints by quest, preserving trajectory position for ordered checks
            by_quest: dict[str, tuple[QuestRow, list[QuestWaypointRow], dict[uuid.UUID, float]]] = {}
            for raw_wp, raw_quest, raw_track_pos in matched_rows:
                wp = typing_cast(QuestWaypointRow, raw_wp)
                quest = typing_cast(QuestRow, raw_quest)
                track_pos = typing_cast(SupportsFloat | None, raw_track_pos)
                if quest.id not in by_quest:
                    by_quest[quest.id] = (quest, [], {})
                by_quest[quest.id][1].append(wp)
                pos_val = float(track_pos) if track_pos is not None else 0.0
                prev_pos = by_quest[quest.id][2].get(wp.id)
                if prev_pos is None or pos_val < prev_pos:
                    by_quest[quest.id][2][wp.id] = pos_val

            for quest_id, (quest, matched_wps, wp_positions) in by_quest.items():
                # Ensure a progress row exists and lock it FOR UPDATE to serialize concurrent
                # completion transitions for this (user_id, quest_id).
                session.execute(
                    pg_insert(UserQuestProgressRow)
                    .values(
                        id=uuid.uuid4(),
                        user_id=user_uuid,
                        quest_id=quest_id,
                        status="in_progress",
                        completed_waypoints_count=0,
                        started_at=now,
                        completed_at=None,
                    )
                    .on_conflict_do_nothing(index_elements=["user_id", "quest_id"])
                )
                locked_prog = session.execute(
                    select(UserQuestProgressRow)
                    .where(
                        UserQuestProgressRow.user_id == user_uuid,
                        UserQuestProgressRow.quest_id == quest_id,
                    )
                    .with_for_update()
                ).scalar_one()

                # Fetch all waypoints for this quest + already completed by user
                all_wps = (
                    session.execute(
                        select(QuestWaypointRow)
                        .where(QuestWaypointRow.quest_id == quest_id)
                        .order_by(QuestWaypointRow.order_index)
                    )
                    .scalars()
                    .all()
                )
                existing_wp_ids = set(
                    session.execute(
                        select(UserWaypointCompletionRow.waypoint_id).where(
                            UserWaypointCompletionRow.user_id == user_uuid,
                            UserWaypointCompletionRow.waypoint_id.in_([w.id for w in all_wps]),
                        )
                    )
                    .scalars()
                    .all()
                )

                # Enforce sequential order_index AND non-decreasing trajectory position when is_ordered=True
                eligible_wps: list[QuestWaypointRow] = []
                if quest.is_ordered:
                    last_hit_pos: float | None = None
                    for wp in all_wps:
                        if wp.id in existing_wp_ids:
                            continue
                        pos = wp_positions.get(wp.id)
                        if pos is None:
                            # Stop at first uncompleted waypoint not matched by this track
                            break
                        if last_hit_pos is not None and pos < last_hit_pos:
                            # Track reached this waypoint earlier than the prior required waypoint
                            break
                        if wp.requires_photo and not photo_verified:
                            # Stop at first uncompleted waypoint requiring photo evidence
                            break
                        eligible_wps.append(wp)
                        existing_wp_ids.add(wp.id)
                        last_hit_pos = pos
                else:
                    eligible_wps = [
                        w
                        for w in matched_wps
                        if w.id not in existing_wp_ids and (photo_verified or not w.requires_photo)
                    ]

                # 2. Idempotent waypoint completion inserts (ON CONFLICT DO NOTHING)
                for wp in eligible_wps:
                    ins_wp = (
                        pg_insert(UserWaypointCompletionRow)
                        .values(
                            id=uuid.uuid4(),
                            user_id=user_uuid,
                            waypoint_id=wp.id,
                            trip_id=trip_uuid,
                            completed_at=now,
                            verification_method=verification_method,
                        )
                        .on_conflict_do_nothing(index_elements=["user_id", "waypoint_id"])
                        .returning(UserWaypointCompletionRow.waypoint_id)
                    )
                    inserted = session.execute(ins_wp).scalar_one_or_none()
                    if inserted is not None:
                        new_wp_ids.append(str(inserted))
                        existing_wp_ids.add(inserted)

                completed_count = len(existing_wp_ids)
                is_completed = completed_count >= quest.min_waypoints_required
                was_completed = locked_prog.status == "completed"

                # 3. Atomic monotonic upsert on user_quest_progress
                prog_stmt = pg_insert(UserQuestProgressRow).values(
                    id=uuid.uuid4(),
                    user_id=user_uuid,
                    quest_id=quest_id,
                    status="completed" if is_completed else "in_progress",
                    completed_waypoints_count=completed_count,
                    started_at=now,
                    completed_at=now if is_completed else None,
                )
                prog_upsert = prog_stmt.on_conflict_do_update(
                    index_elements=["user_id", "quest_id"],
                    set_={
                        "completed_waypoints_count": func.greatest(
                            UserQuestProgressRow.completed_waypoints_count,
                            prog_stmt.excluded.completed_waypoints_count,
                        ),
                        "status": case(
                            (UserQuestProgressRow.status == "completed", "completed"),
                            else_=prog_stmt.excluded.status,
                        ),
                        "completed_at": func.coalesce(
                            UserQuestProgressRow.completed_at,
                            prog_stmt.excluded.completed_at,
                        ),
                    },
                )
                session.execute(prog_upsert)

                # 4. Award quest badge(s) & XP ONLY if THIS transaction won the completion transition
                if is_completed and not was_completed:
                    new_quest_ids.append(str(quest_id))
                    xp_earned += quest.xp_reward
                    quest_badges = (
                        session.execute(select(BadgeRow).where(BadgeRow.quest_id == quest_id))
                        .scalars()
                        .all()
                    )
                    for badge in quest_badges:
                        ins_badge = (
                            pg_insert(UserBadgeRow)
                            .values(
                                id=uuid.uuid4(),
                                user_id=user_uuid,
                                badge_id=badge.id,
                                quest_id=quest_id,
                                spot_id=None,
                                earned_at_bucket=bucket_relative_time(now),
                                points_awarded=0,
                                earned_via_trip_id=trip_uuid,
                            )
                            .on_conflict_do_nothing(index_elements=["user_id", "badge_id"])
                            .returning(UserBadgeRow.badge_id)
                        )
                        awarded = session.execute(ins_badge).scalar_one_or_none()
                        if awarded is not None:
                            new_badge_ids.append(str(awarded))

        return EvaluationResult(
            user_id=user_id,
            trip_id=trip_id,
            newly_completed_waypoint_ids=new_wp_ids,
            newly_completed_quest_ids=new_quest_ids,
            newly_awarded_badge_ids=new_badge_ids,
            xp_earned=xp_earned,
        )


class InMemoryQuestEvaluationRepository:
    """In-memory evaluator mirroring PostGIS ST_DWithin & ordered/idempotent semantics."""

    def __init__(self, store: Any) -> None:
        self._store = store

    def evaluate_in_transaction(
        self,
        *,
        user_id: str,
        points: Sequence[Coordinate],
        trip_id: str | None,
        verification_method: str,
        now: datetime,
        has_photo: bool = False,
    ) -> EvaluationResult:
        from app.domain.models import CheckInRecord, UserBadge
        from app.domain.privacy import bucket_relative_time

        if not points:
            return EvaluationResult(user_id=user_id, trip_id=trip_id)

        photo_verified = has_photo or verification_method == "gps_photo"
        new_wp_ids: list[str] = []
        new_quest_ids: list[str] = []
        new_badge_ids: list[str] = []
        xp_earned = 0

        with self._store.lock:
            existing_spot_ids = {
                c.spot_id for c in self._store.check_ins if c.user_id == user_id
            }
            owned_badge_ids = {
                b.badge.id for b in self._store.user_badges if b.user_id == user_id
            }

            for quest in self._store.quests.values():
                if not getattr(quest, "is_active", True):
                    continue
                if quest.valid_from is not None and quest.valid_from > now:
                    continue
                if quest.valid_until is not None and quest.valid_until < now:
                    continue

                ordered_spots = sorted(quest.spots, key=lambda s: getattr(s, "order_index", 0))
                matched_indices: dict[str, list[int]] = {}
                for spot in ordered_spots:
                    hits = [
                        idx
                        for idx, (lat, lng) in enumerate(points)
                        if haversine_meters(lat, lng, spot.lat, spot.lng) <= spot.radius_meters
                    ]
                    if hits:
                        matched_indices[spot.id] = hits

                if not matched_indices:
                    continue

                completed_for_quest = {s.id for s in ordered_spots if s.id in existing_spot_ids}
                min_required = getattr(quest, "min_waypoints_required", len(ordered_spots))
                was_completed = len(completed_for_quest) >= min_required

                eligible_spots = []
                if getattr(quest, "is_ordered", False):
                    cursor = 0
                    for spot in ordered_spots:
                        if spot.id in completed_for_quest:
                            continue
                        next_hit = next(
                            (idx for idx in matched_indices.get(spot.id, []) if idx >= cursor),
                            None,
                        )
                        if next_hit is None:
                            break
                        if getattr(spot, "requires_photo", False) and not photo_verified:
                            break
                        eligible_spots.append(spot)
                        completed_for_quest.add(spot.id)
                        cursor = next_hit
                else:
                    eligible_spots = [
                        s
                        for s in ordered_spots
                        if s.id in matched_indices
                        and s.id not in completed_for_quest
                        and (photo_verified or not getattr(s, "requires_photo", False))
                    ]

                for spot in eligible_spots:
                    if spot.id in existing_spot_ids:
                        continue
                    self._store.check_ins.append(
                        CheckInRecord(
                            id=str(uuid.uuid4()),
                            user_id=user_id,
                            quest_id=quest.id,
                            spot_id=spot.id,
                            spot_name=spot.name,
                            region=spot.region,
                            lat_raw=spot.lat,
                            lng_raw=spot.lng,
                            accuracy_meters=5.0,
                            altitude_raw=float(spot.elevation_meters),
                            points_awarded=spot.points,
                            snap_bonus_points=0,
                            created_at=now,
                        )
                    )
                    existing_spot_ids.add(spot.id)
                    completed_for_quest.add(spot.id)
                    new_wp_ids.append(spot.id)

                is_completed = len(completed_for_quest) >= min_required
                if is_completed and not was_completed:
                    new_quest_ids.append(quest.id)
                    xp_earned += getattr(quest, "xp_reward", 50)
                    badge = self._store.badges.get(quest.badge_id)
                    if badge is not None and badge.id not in owned_badge_ids:
                        self._store.user_badges.insert(
                            0,
                            UserBadge(
                                id=str(uuid.uuid4()),
                                user_id=user_id,
                                badge=badge,
                                quest_id=quest.id,
                                spot_id=ordered_spots[-1].id,
                                earned_at_bucket=bucket_relative_time(now),
                                points_awarded=0,
                            ),
                        )
                        owned_badge_ids.add(badge.id)
                        new_badge_ids.append(badge.id)

        return EvaluationResult(
            user_id=user_id,
            trip_id=trip_id,
            newly_completed_waypoint_ids=new_wp_ids,
            newly_completed_quest_ids=new_quest_ids,
            newly_awarded_badge_ids=new_badge_ids,
            xp_earned=xp_earned,
        )


class QuestEvaluationService:
    """Evaluates GPS points/tracks against active quests and runs post-evaluation hooks."""

    def __init__(
        self,
        repository: QuestEvaluationRepository,
        hooks: Sequence[PostEvaluationHook] | None = None,
    ) -> None:
        self._repo = repository
        self._hooks: list[PostEvaluationHook] = list(hooks or [])

    def register_hook(self, hook: PostEvaluationHook) -> None:
        """Attach a post-evaluation hook (future co-op, buddy, XP/level handlers)."""
        self._hooks.append(hook)

    def evaluate_point(
        self,
        *,
        user_id: str,
        lat: float,
        lng: float,
        trip_id: str | None = None,
        verification_method: str = "gps",
        now: datetime | None = None,
        has_photo: bool = False,
    ) -> EvaluationResult:
        return self._run(
            user_id=user_id,
            points=[(lat, lng)],
            trip_id=trip_id,
            verification_method=verification_method,
            now=now,
            has_photo=has_photo,
        )

    def evaluate_linestring(
        self,
        *,
        user_id: str,
        coordinates: Sequence[Coordinate],
        trip_id: str | None = None,
        verification_method: str = "gps_track",
        now: datetime | None = None,
        has_photo: bool = False,
    ) -> EvaluationResult:
        return self._run(
            user_id=user_id,
            points=coordinates,
            trip_id=trip_id,
            verification_method=verification_method,
            now=now,
            has_photo=has_photo,
        )

    def _run(
        self,
        *,
        user_id: str,
        points: Sequence[Coordinate],
        trip_id: str | None,
        verification_method: str,
        now: datetime | None,
        has_photo: bool = False,
    ) -> EvaluationResult:
        result = self._repo.evaluate_in_transaction(
            user_id=user_id,
            points=points,
            trip_id=trip_id,
            verification_method=verification_method,
            now=now or _utcnow(),
            has_photo=has_photo,
        )
        if result.newly_completed_quest_ids:
            for hook in self._hooks:
                hook.on_quest_evaluated(result)
        return result
