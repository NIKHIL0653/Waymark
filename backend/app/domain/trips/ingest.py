"""Trip creation, offline GPS batch ingestion, idempotency, and completion dataclasses."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from app.domain.models import Trip
from app.domain.quest_evaluation import Coordinate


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
