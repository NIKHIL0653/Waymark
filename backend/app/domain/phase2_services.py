"""Phase 2 pure domain services (zero FastAPI imports)."""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from app.core.config import Settings
from app.core.errors import ForbiddenError, NotFoundError, ValidationDomainError
from app.domain.models import (
    AccessType,
    LeagueMember,
    MysteryNote,
    MysteryState,
    RelicStamp,
    SpotNomination,
)
from app.domain.privacy import PrivacySanitizer, bucket_relative_time
from app.infra.store import InMemoryStore

RESTRICTED_KEYWORDS: tuple[str, ...] = (
    "private",
    "residence",
    "residential",
    "apartment",
    "school",
    "daycare",
    "hospital",
    "military",
    "police",
    "fire station",
    "power plant",
    "railway track",
    "highway median",
    "cliff edge",
    "closed sanctuary",
)

STAGE_WHISPERS: tuple[str, ...] = (
    "Shadow signal locked — similar terrain pace detected.",
    "Your buddy just completed a morning mini quest.",
    "Blurred postcard unlocked from their latest ridge.",
    "Short notes unlocked — 1 note token earned per quest.",
    "Voice notes unlocked — share a 30s trail echo.",
    "Mutual reveal unlocked — ready to invite to a Party Quest.",
)


def _utcnow() -> datetime:
    return datetime.now(UTC)


class MysteryBuddyService:
    """Privacy-safe 6-stage progressive reveal with quest-gated notes."""

    def __init__(self, store: InMemoryStore, settings: Settings | None = None) -> None:
        self._store = store
        self._settings = settings

    def _ensure_state(self, user_id: str) -> MysteryState:
        existing = self._store.mystery_by_user.get(user_id)
        if existing is not None:
            return existing
        state = MysteryState(
            pair_id=f"mys_{uuid.uuid4().hex[:8]}",
            stage=1,
            reveal_percent=20,
            buddy_alias="Horizon #04",
            macro_region="Kyoto, JP",
            timezone_band="UTC+9",
            terrain_vibe="Dawn ridges & quiet temples",
            whisper=STAGE_WHISPERS[1],
            note_tokens=1,
            voice_tokens=0,
            notes=[
                MysteryNote(
                    id="mn_seed_1",
                    from_label="Horizon #04",
                    body="Cleared a foggy temple stair walk before sunrise.",
                    sent_at_bucket="1d ago",
                )
            ],
            mutual_revealed=False,
        )
        self._store.mystery_by_user[user_id] = state
        return state

    def get_state(self, user_id: str) -> dict[str, Any]:
        with self._store.lock:
            return self._ensure_state(user_id).model_dump()

    def send_note(self, user_id: str, body: str) -> dict[str, Any]:
        clean = body.strip()
        if not (1 <= len(clean) <= 140):
            raise ValidationDomainError("Mystery notes must be 1-140 characters.")
        with self._store.lock:
            state = self._ensure_state(user_id)
            if state.note_tokens <= 0:
                raise ForbiddenError(
                    "No note tokens available. Complete a quest spot to earn one.",
                    code="note_token_required",
                )
            note = MysteryNote(
                id=f"mn_{uuid.uuid4().hex[:8]}",
                from_label="You",
                body=clean,
                sent_at_bucket=bucket_relative_time(_utcnow()),
            )
            updated = state.model_copy(
                update={
                    "note_tokens": state.note_tokens - 1,
                    "notes": [note, *state.notes][:20],
                }
            )
            self._store.mystery_by_user[user_id] = updated
            return updated.model_dump()

    def advance_stage(self, user_id: str) -> dict[str, Any]:
        if self._settings is not None and self._settings.env not in {"development", "test"}:
            raise ForbiddenError(
                "Manual stage advance is disabled outside development/test.",
                code="stage_advance_disabled",
            )
        with self._store.lock:
            state = self._ensure_state(user_id)
            next_stage = min(5, state.stage + 1)
            updated = state.model_copy(
                update={
                    "stage": next_stage,
                    "reveal_percent": next_stage * 20,
                    "whisper": STAGE_WHISPERS[next_stage],
                    "note_tokens": state.note_tokens + (1 if next_stage >= 3 else 0),
                    "voice_tokens": state.voice_tokens + (1 if next_stage >= 4 else 0),
                    "mutual_revealed": next_stage == 5,
                }
            )
            self._store.mystery_by_user[user_id] = updated
            return updated.model_dump()

    def repair(self, user_id: str) -> dict[str, Any]:
        with self._store.lock:
            fresh = MysteryState(
                pair_id=f"mys_{uuid.uuid4().hex[:8]}",
                stage=0,
                reveal_percent=0,
                buddy_alias="Drifter #12",
                macro_region="Alps, CH",
                timezone_band="UTC+1",
                terrain_vibe="Alpine passes & sunset overlooks",
                whisper=STAGE_WHISPERS[0],
                note_tokens=1,
                voice_tokens=0,
                notes=[],
                mutual_revealed=False,
            )
            self._store.mystery_by_user[user_id] = fresh
            return fresh.model_dump()


class NominationService:
    """Community spot nomination queue with automated Layer 1 Safety Gate."""

    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def list_mine(self, user_id: str) -> list[dict[str, Any]]:
        with self._store.lock:
            return [n.model_dump() for n in self._store.nominations if n.user_id == user_id]

    def submit(
        self,
        *,
        user_id: str,
        name: str,
        region: str,
        access_type: AccessType,
        recommended_hours: str,
        rationale: str,
    ) -> dict[str, Any]:
        clean_name = name.strip()
        clean_region = region.strip()
        clean_rationale = rationale.strip()
        if not (3 <= len(clean_name) <= 60):
            raise ValidationDomainError("Spot name must be 3-60 characters.")
        if not clean_region:
            raise ValidationDomainError("Macro region is required.")

        combined = f"{clean_name} {clean_rationale}".lower()
        blocked = next(
            (kw for kw in RESTRICTED_KEYWORDS if re.search(rf"\b{re.escape(kw)}\b", combined)),
            None,
        )
        status: Literal["pending_review", "rejected_safety", "approved"] = (
            "rejected_safety" if blocked else "pending_review"
        )
        reason = f"Safety Gate blocked restricted keyword: '{blocked}'" if blocked else "Passed Layer 1 pre-check."

        row = SpotNomination(
            id=f"nom_{uuid.uuid4().hex[:8]}",
            user_id=user_id,
            name=clean_name,
            region=clean_region,
            access_type=access_type,
            recommended_hours=recommended_hours.strip() or "Daylight Only",
            rationale=clean_rationale[:240],
            status=status,
            safety_reason=reason,
            submitted_at_bucket=bucket_relative_time(_utcnow()),
        )
        with self._store.lock:
            mine = sum(1 for n in self._store.nominations if n.user_id == user_id)
            if mine >= 20:
                raise ForbiddenError("Nomination limit reached (20 max).", code="nomination_limit")
            self._store.nominations.insert(0, row)
        return row.model_dump()


class RelicService:
    """Traveling digital relics passed between explorers (macro-region only)."""

    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def list_relics(self) -> list[dict[str, Any]]:
        with self._store.lock:
            return [PrivacySanitizer.sanitize_relic(r.model_dump()) for r in self._store.relics]

    def stamp_relic(self, *, user_id: str, relic_id: str, note: str) -> dict[str, Any]:
        clean_note = note.strip()
        if not (2 <= len(clean_note) <= 120):
            raise ValidationDomainError("Relic note must be 2-120 characters.")
        with self._store.lock:
            idx = next((i for i, r in enumerate(self._store.relics) if r.id == relic_id), None)
            if idx is None:
                raise NotFoundError("Relic not found.")
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None:
                raise NotFoundError("Profile not found.")
            relic = self._store.relics[idx]
            stamp = RelicStamp(
                explorer_handle=profile.handle or "explorer",
                macro_region=profile.macro_region,
                note=clean_note,
                stamped_at_bucket=bucket_relative_time(_utcnow()),
            )
            updated = relic.model_copy(
                update={
                    "current_region": profile.macro_region,
                    "stamps": [stamp, *relic.stamps][:30],
                }
            )
            self._store.relics[idx] = updated
            return PrivacySanitizer.sanitize_relic(updated.model_dump())


class LeagueService:
    """Weekly matched Shadow League mini-brackets (10 explorers max)."""

    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def get_my_league(self, user_id: str) -> dict[str, Any]:
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None:
                raise NotFoundError("Profile not found.")
            members: list[LeagueMember] = [
                LeagueMember(
                    handle=m.handle,
                    display_name=m.display_name,
                    region=m.region,
                    points=m.points,
                    is_me=False,
                )
                for m in self._store.league_seed
            ]
            members.append(
                LeagueMember(
                    handle=profile.handle or "you",
                    display_name=profile.display_name,
                    region=profile.macro_region,
                    points=profile.total_points,
                    is_me=True,
                )
            )
            ranked = sorted(members, key=lambda x: x.points, reverse=True)
            my_rank = next((i + 1 for i, m in enumerate(ranked) if m.is_me), len(ranked))
            return {
                "bracket_name": "Trail Tier · Week 52",
                "my_rank": my_rank,
                "total_members": len(ranked),
                "promotion_cutoff": 3,
                "standings": [m.model_dump() for m in ranked],
            }
