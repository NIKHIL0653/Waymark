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
from typing import Any, Protocol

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
    ) -> EvaluationResult:
        from sqlalchemy import func, select
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from app.infra.database import session_scope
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

        user_uuid = uuid.UUID(user_id)
        trip_uuid = uuid.UUID(trip_id) if trip_id else None

        if len(points) == 1:
            lat, lng = points[0]
            track_wkt = f"SRID=4326;POINT({lng} {lat})"
        else:
            coords_sql = ", ".join(f"{lng} {lat}" for lat, lng in points)
            track_wkt = f"SRID=4326;LINESTRING({coords_sql})"

        new_wp_ids: list[str] = []
        new_quest_ids: list[str] = []
        new_badge_ids: list[str] = []
        xp_earned = 0

        with session_scope(self._session_factory) as session:
            # 1. Match active waypoints within radius_meters using PostGIS ST_DWithin
            geom_expr = func.ST_GeogFromText(track_wkt)
            active_wp_stmt = (
                select(QuestWaypointRow, QuestRow)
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

            # Group matched waypoints by quest
            by_quest: dict[uuid.UUID, tuple[QuestRow, list[QuestWaypointRow]]] = {}
            for wp, quest in matched_rows:
                if quest.id not in by_quest:
                    by_quest[quest.id] = (quest, [])
                by_quest[quest.id][1].append(wp)

            for quest_id, (quest, matched_wps) in by_quest.items():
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

                # Enforce sequential order_index when is_ordered=True
                eligible_wps: list[QuestWaypointRow] = []
                if quest.is_ordered:
                    matched_ids = {w.id for w in matched_wps}
                    for wp in all_wps:
                        if wp.id in existing_wp_ids:
                            continue
                        if wp.id in matched_ids:
                            eligible_wps.append(wp)
                            existing_wp_ids.add(wp.id)
                        else:
                            # Stop at first uncompleted waypoint not matched by this track
                            break
                else:
                    eligible_wps = [w for w in matched_wps if w.id not in existing_wp_ids]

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

                # 3. Upsert user_quest_progress
                existing_prog = session.execute(
                    select(UserQuestProgressRow).where(
                        UserQuestProgressRow.user_id == user_uuid,
                        UserQuestProgressRow.quest_id == quest_id,
                    )
                ).scalar_one_or_none()

                was_completed = existing_prog is not None and existing_prog.status == "completed"
                new_status = "completed" if (was_completed or is_completed) else "in_progress"
                if existing_prog is None:
                    prog_ins = (
                        pg_insert(UserQuestProgressRow)
                        .values(
                            id=uuid.uuid4(),
                            user_id=user_uuid,
                            quest_id=quest_id,
                            status=new_status,
                            completed_waypoints_count=completed_count,
                            started_at=now,
                            completed_at=now if is_completed else None,
                        )
                        .on_conflict_do_nothing(index_elements=["user_id", "quest_id"])
                    )
                    session.execute(prog_ins)
                else:
                    existing_prog.completed_waypoints_count = completed_count
                    if not was_completed and is_completed:
                        existing_prog.status = "completed"
                        existing_prog.completed_at = now

                # 4. Award quest badge(s) idempotently on first completion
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
                                awarded_at=now,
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
    ) -> EvaluationResult:
        from app.domain.models import CheckInRecord, UserBadge
        from app.domain.privacy import bucket_relative_time

        if not points:
            return EvaluationResult(user_id=user_id, trip_id=trip_id)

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
                matched_ids: set[str] = set()
                for spot in ordered_spots:
                    if any(
                        haversine_meters(lat, lng, spot.lat, spot.lng) <= spot.radius_meters
                        for lat, lng in points
                    ):
                        matched_ids.add(spot.id)

                if not matched_ids:
                    continue

                completed_for_quest = {s.id for s in ordered_spots if s.id in existing_spot_ids}
                min_required = getattr(quest, "min_waypoints_required", len(ordered_spots))
                was_completed = len(completed_for_quest) >= min_required

                eligible_spots = []
                if getattr(quest, "is_ordered", False):
                    for spot in ordered_spots:
                        if spot.id in completed_for_quest:
                            continue
                        if spot.id in matched_ids:
                            eligible_spots.append(spot)
                            completed_for_quest.add(spot.id)
                        else:
                            break
                else:
                    eligible_spots = [
                        s for s in ordered_spots if s.id in matched_ids and s.id not in completed_for_quest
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
    ) -> EvaluationResult:
        return self._run(
            user_id=user_id,
            points=[(lat, lng)],
            trip_id=trip_id,
            verification_method=verification_method,
            now=now,
        )

    def evaluate_linestring(
        self,
        *,
        user_id: str,
        coordinates: Sequence[Coordinate],
        trip_id: str | None = None,
        verification_method: str = "gps_track",
        now: datetime | None = None,
    ) -> EvaluationResult:
        return self._run(
            user_id=user_id,
            points=coordinates,
            trip_id=trip_id,
            verification_method=verification_method,
            now=now,
        )

    def _run(
        self,
        *,
        user_id: str,
        points: Sequence[Coordinate],
        trip_id: str | None,
        verification_method: str,
        now: datetime | None,
    ) -> EvaluationResult:
        result = self._repo.evaluate_in_transaction(
            user_id=user_id,
            points=points,
            trip_id=trip_id,
            verification_method=verification_method,
            now=now or _utcnow(),
        )
        for hook in self._hooks:
            hook.on_quest_evaluated(result)
        return result
