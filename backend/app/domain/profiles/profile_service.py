"""Pure domain services (zero FastAPI imports)."""

from __future__ import annotations

import hashlib
import hmac
import re
import threading
import uuid
from datetime import UTC, datetime
from typing import Any

import jwt

from app.core.config import Settings
from app.core.errors import (
    DomainError,
    HandleTakenError,
    NotFoundError,
    ValidationDomainError,
)
from app.core.logging import get_logger, hash_user_id
from app.domain.constants import (
    AVATAR_PRESETS,
    HANDLE_PATTERN,
    RESERVED_HANDLES,
)
from app.domain.media import MediaService
from app.domain.models import (
    AuditLogEntry,
    PulseVisibility,
    TerrainPref,
    Trip,
    UserBadge,
    UserProfile,
)
from app.domain.privacy import (
    PrivacySanitizer,
    bucket_relative_time,
)
from app.infra.store import InMemoryStore

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")

_JWKS_CACHE_LOCK = threading.Lock()
_JWKS_CLIENT_CACHE: dict[str, jwt.PyJWKClient] = {}
JWKS_CACHE_LIFESPAN_SECONDS = 300
JWKS_TIMEOUT_SECONDS = 5


def _get_jwks_client(jwks_url: str) -> jwt.PyJWKClient:
    """Return a cached PyJWKClient per JWKS URL to avoid fetching keys on every request."""
    key = jwks_url.strip()
    with _JWKS_CACHE_LOCK:
        client = _JWKS_CLIENT_CACHE.get(key)
        if client is None:
            client = jwt.PyJWKClient(
                key,
                lifespan=JWKS_CACHE_LIFESPAN_SECONDS,
                timeout=JWKS_TIMEOUT_SECONDS,
            )
            _JWKS_CLIENT_CACHE[key] = client
        return client


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _has_pending_auth_delete_for_store(store: InMemoryStore, user_id_hash: str) -> bool:
    """Return True if a deleted user still has an unresolved Supabase Auth deletion."""
    latest_action = ""
    for entry in store.audit_logs:
        if entry.actor_user_id_hash != user_id_hash:
            continue
        if entry.action in {"account_auth_delete_pending", "account_auth_delete_completed"}:
            latest_action = entry.action
    return latest_action == "account_auth_delete_pending"


def _is_quest_active_now(quest: Any, now: datetime) -> bool:
    """Return True iff quest is active and within its optional [valid_from, valid_until] window."""
    if not getattr(quest, "is_active", True):
        return False
    valid_from = getattr(quest, "valid_from", None)
    if valid_from is not None and valid_from > now:
        return False
    valid_until = getattr(quest, "valid_until", None)
    return not (valid_until is not None and valid_until < now)


PBKDF2_ITERATIONS = 600_000
LEGACY_PBKDF2_ITERATIONS = 100_000


def _hash_password(password: str, salt: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations)
    return f"pbkdf2_sha256${iterations}${salt}${dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    if stored_hash.startswith("pbkdf2_sha256$"):
        parts = stored_hash.split("$")
        if len(parts) != 4:
            return False
        try:
            iterations = int(parts[1])
        except ValueError:
            return False
        salt = parts[2]
        candidate = _hash_password(password, salt, iterations)
        return hmac.compare_digest(candidate, stored_hash)
    if "$" not in stored_hash:
        return False
    salt, _ = stored_hash.split("$", 1)
    dk = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), LEGACY_PBKDF2_ITERATIONS
    )
    return hmac.compare_digest(f"{salt}${dk.hex()}", stored_hash)


LEVEL_XP_STEP = 250


def _compute_level(points: int) -> int:
    return max(1, 1 + points // LEVEL_XP_STEP)


def compute_level_progress(points: int) -> dict[str, Any]:
    level = _compute_level(points)
    xp_in_level = max(0, points % LEVEL_XP_STEP)
    return {
        "explorer_level": level,
        "xp_in_level": xp_in_level,
        "xp_per_level": LEVEL_XP_STEP,
        "points_to_next_level": LEVEL_XP_STEP - xp_in_level,
        "level_progress": round(xp_in_level / LEVEL_XP_STEP, 3),
    }


def _downsample_route_points(raw: list[list[float]] | None, max_points: int = 60) -> list[list[float]]:
    """Trim invalid points and evenly downsample public trails to cap feed payload size."""
    if not raw:
        return []
    valid = [
        [round(float(p[0]), 5), round(float(p[1]), 5)]
        for p in raw
        if len(p) >= 2 and -90.0 <= float(p[0]) <= 90.0 and -180.0 <= float(p[1]) <= 180.0
    ]
    if len(valid) <= max_points:
        return valid
    step = (len(valid) - 1) / (max_points - 1)
    return [valid[round(i * step)] for i in range(max_points)]


def _resolve_media_url(value: str | None, object_store: Any | None) -> str | None:
    """Sign GCS object keys on read so stored URLs never expire."""
    if not value or value.startswith(("data:", "http://", "https://")) or object_store is None:
        return value
    return str(object_store.get_signed_read_url(value))


class ProfileService:
    def __init__(
        self,
        store: InMemoryStore,
        settings: Settings,
        media: MediaService,
        object_store: Any | None = None,
        supabase_admin: Any | None = None,
        trip_repo: Any | None = None,
        session_factory: Any | None = None,
        map_snapshot_url_resolver: Any | None = None,
    ) -> None:
        self._store = store
        self._settings = settings
        self._media = media
        self._object_store = object_store
        self._supabase_admin = supabase_admin
        self._trip_repo = trip_repo
        self._session_factory = session_factory
        self._map_snapshot_url_resolver = map_snapshot_url_resolver

    def _load_db_badges(
        self, user_id: str, *, actor_id: str | None = None
    ) -> list[dict[str, Any]] | None:
        if self._session_factory is None:
            return None
        from sqlalchemy import select

        from app.infra.database import session_scope
        from app.infra.db_models import UserBadgeRow

        try:
            user_uuid = uuid.UUID(user_id)
        except ValueError:
            return []
        with session_scope(self._session_factory, actor_id=actor_id or user_id) as session:
            rows = (
                session.execute(
                    select(UserBadgeRow)
                    .where(UserBadgeRow.user_id == user_uuid)
                    .order_by(UserBadgeRow.created_at.desc())
                )
                .scalars()
                .all()
            )
        results: list[dict[str, Any]] = []
        with self._store.lock:
            for row in rows:
                badge = self._store.badges.get(str(row.badge_id))
                if badge is None:
                    continue
                results.append(
                    {
                        "id": str(row.id),
                        "user_id": user_id,
                        "badge": {
                            **badge.model_dump(),
                            "description": badge.subtitle,
                        },
                        "quest_id": str(row.quest_id),
                        "spot_id": str(row.spot_id or ""),
                        "earned_at_bucket": str(row.earned_at_bucket or "Recently"),
                        "points_awarded": int(row.points_awarded or 0),
                        "earned_via_trip_id": (
                            str(row.earned_via_trip_id) if row.earned_via_trip_id else None
                        ),
                    }
                )
        return results

    def _persist_profile_to_db(self, profile: UserProfile) -> None:
        if self._session_factory is None:
            return
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from app.infra.database import session_scope
        from app.infra.db_models import UsersProfileRow

        with session_scope(self._session_factory, actor_id=profile.id) as session:
            stmt = pg_insert(UsersProfileRow).values(
                id=uuid.UUID(profile.id),
                handle=profile.handle,
                display_name=profile.display_name[:40],
                avatar_preset_id=profile.avatar_preset_id[:40],
                avatar_object_key=profile.avatar_data_url,
                bio=profile.bio[:160],
                macro_region=profile.macro_region[:80],
                home_lat=profile.home_lat,
                home_lng=profile.home_lng,
                terrain_pref=profile.terrain_pref,
                birth_year=profile.birth_year,
                activity_interests=list(profile.activity_interests),
                pulse_visibility=profile.pulse_visibility,
                total_points=profile.total_points,
                explorer_level=profile.explorer_level,
                xp=profile.xp,
                level=profile.level,
                country_code=profile.country_code,
                current_streak_weeks=profile.current_streak_weeks,
                onboarding_completed_at=profile.onboarding_completed_at,
                created_at=profile.created_at,
                updated_at=profile.updated_at,
                deleted_at=profile.deleted_at,
            )
            session.execute(
                stmt.on_conflict_do_update(
                    index_elements=["id"],
                    set_={
                        "handle": stmt.excluded.handle,
                        "display_name": stmt.excluded.display_name,
                        "avatar_preset_id": stmt.excluded.avatar_preset_id,
                        "avatar_object_key": stmt.excluded.avatar_object_key,
                        "bio": stmt.excluded.bio,
                        "macro_region": stmt.excluded.macro_region,
                        "home_lat": stmt.excluded.home_lat,
                        "home_lng": stmt.excluded.home_lng,
                        "terrain_pref": stmt.excluded.terrain_pref,
                        "birth_year": stmt.excluded.birth_year,
                        "activity_interests": stmt.excluded.activity_interests,
                        "pulse_visibility": stmt.excluded.pulse_visibility,
                        "onboarding_completed_at": stmt.excluded.onboarding_completed_at,
                        "updated_at": stmt.excluded.updated_at,
                    },
                )
            )

    def validate_handle(self, raw_handle: str) -> str:
        handle = raw_handle.strip().lower().lstrip("@")
        if not HANDLE_PATTERN.match(handle):
            raise ValidationDomainError(
                "Handle must be 3-20 chars using lowercase letters, numbers, or underscores."
            )
        if handle in RESERVED_HANDLES:
            raise HandleTakenError("This handle is reserved.")
        return handle

    def is_handle_available(self, raw_handle: str, *, for_user_id: str | None = None) -> tuple[bool, str]:
        handle = self.validate_handle(raw_handle)
        with self._store.lock:
            owner = self._store.handle_to_user_id.get(handle)
            available = owner is None or owner == for_user_id
        return available, handle

    def get_me(self, user_id: str) -> UserProfile:
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None or profile.deleted_at is not None:
                raise NotFoundError("Profile not found.")
            return profile

    def complete_onboarding(
        self,
        *,
        user_id: str,
        handle: str,
        display_name: str,
        avatar_preset_id: str,
        macro_region: str,
        home_lat: float | None = None,
        home_lng: float | None = None,
        birth_year: int | None = None,
        activity_interests: list[str] | None = None,
        terrain_pref: TerrainPref,
        bio: str,
        pulse_visibility: PulseVisibility,
        avatar_base64: str | None,
        request_id: str,
    ) -> UserProfile:
        clean_handle = self.validate_handle(handle)
        clean_name = display_name.strip()
        if not (1 <= len(clean_name) <= 40):
            raise ValidationDomainError("Display name must be 1-40 characters.")
        if avatar_preset_id not in AVATAR_PRESETS:
            raise ValidationDomainError("Unknown avatar preset.")

        cleaned_avatar_url: str | None = None
        if avatar_base64:
            cleaned_avatar_url = self._media.finalize_data_url(avatar_base64)

        now = _utcnow()
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None or profile.deleted_at is not None:
                raise NotFoundError("Profile not found.")

            existing_owner = self._store.handle_to_user_id.get(clean_handle)
            if existing_owner is not None and existing_owner != user_id:
                raise HandleTakenError("That handle is already taken.")

            if profile.handle and profile.handle != clean_handle:
                self._store.handle_to_user_id.pop(profile.handle, None)

            # Round home coords to 2 decimal places (~1.1 km) so exact home GPS is never stored.
            coarse_lat = round(home_lat, 2) if home_lat is not None else profile.home_lat
            coarse_lng = round(home_lng, 2) if home_lng is not None else profile.home_lng
            updated = profile.model_copy(
                update={
                    "handle": clean_handle,
                    "display_name": clean_name,
                    "avatar_preset_id": avatar_preset_id,
                    "avatar_data_url": cleaned_avatar_url or profile.avatar_data_url,
                    "bio": bio.strip()[:160],
                    "macro_region": macro_region.strip() or "Global / Traveling",
                    "home_lat": coarse_lat,
                    "home_lng": coarse_lng,
                    "birth_year": birth_year if birth_year is not None else profile.birth_year,
                    "activity_interests": (
                        [str(i).strip()[:32] for i in activity_interests if str(i).strip()][:12]
                        if activity_interests is not None
                        else profile.activity_interests
                    ),
                    "terrain_pref": terrain_pref,
                    "pulse_visibility": pulse_visibility,
                    "onboarding_completed_at": profile.onboarding_completed_at or now,
                    "updated_at": now,
                }
            )
            self._store.profiles_by_id[user_id] = updated
            self._store.handle_to_user_id[clean_handle] = user_id
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=hash_user_id(user_id, self._settings.log_hash_secret),
                    action="profile_onboarded",
                    request_id=request_id,
                    created_at=now,
                )
            )
        self._persist_profile_to_db(updated)
        return updated

    def get_board_payload(self, user_id: str) -> dict[str, Any]:
        db_badges = self._load_db_badges(user_id)
        if self._trip_repo is not None:
            activity_count, total_distance_m = self._trip_repo.get_user_trip_stats(
                owner_id=user_id,
                include_private=True,
                include_followers=True,
            )
        else:
            with self._store.lock:
                my_trips = [
                    t
                    for t in self._store.trips.values()
                    if t.user_id == user_id and t.status == "published"
                ]
            activity_count = len(my_trips)
            total_distance_m = round(sum(float(t.distance_m or 0.0) for t in my_trips), 2)

        with self._store.lock:
            profile = self.get_me(user_id)
            if db_badges is not None:
                badges = db_badges
            else:
                # Backfill missing quest completion badge for any quest already fully cleared.
                user_cleared = {c.spot_id for c in self._store.check_ins if c.user_id == user_id}
                owned_badge_ids = {
                    b.badge.id for b in self._store.user_badges if b.user_id == user_id
                }
                for quest in self._store.quests.values():
                    if (
                        quest.spots
                        and all(s.id in user_cleared for s in quest.spots)
                        and quest.badge_id not in owned_badge_ids
                    ):
                        q_badge = self._store.badges[quest.badge_id]
                        self._store.user_badges.insert(
                            0,
                            UserBadge(
                                id=str(uuid.uuid4()),
                                user_id=user_id,
                                badge=q_badge,
                                quest_id=quest.id,
                                spot_id=quest.spots[-1].id,
                                earned_at_bucket=bucket_relative_time(_utcnow()),
                                points_awarded=0,
                            ),
                        )
                        owned_badge_ids.add(quest.badge_id)
                badges = [b.model_dump() for b in self._store.user_badges if b.user_id == user_id]
            snaps = [
                PrivacySanitizer.sanitize_gallery_snap(
                    {
                        **s.model_dump(),
                        "image_data_url": _resolve_media_url(s.image_data_url, self._object_store),
                    }
                )
                for s in self._store.gallery_snaps
                if s.user_id == user_id
            ]
            activity = [
                PrivacySanitizer.sanitize_activity(a)
                for a in self._store.activities
                if a.user_id == user_id
            ]
            return {
                "profile": PrivacySanitizer.sanitize_profile_public(profile),
                "onboarding_completed": profile.onboarding_completed_at is not None,
                "level_progress": compute_level_progress(profile.total_points),
                "activity_count": activity_count,
                "total_distance_m": total_distance_m,
                "badges": badges,
                "gallery": snaps,
                "activity": activity,
            }

    def update_profile(
        self,
        *,
        user_id: str,
        display_name: str | None = None,
        handle: str | None = None,
        bio: str | None = None,
        macro_region: str | None = None,
        avatar_preset_id: str | None = None,
        terrain_pref: TerrainPref | None = None,
        pulse_visibility: PulseVisibility | None = None,
        request_id: str = "",
    ) -> UserProfile:
        now = _utcnow()
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None or profile.deleted_at is not None:
                raise NotFoundError("Profile not found.")

            updates: dict[str, Any] = {"updated_at": now}
            if display_name is not None:
                clean_name = display_name.strip()
                if not (1 <= len(clean_name) <= 40):
                    raise ValidationDomainError("Display name must be 1-40 characters.")
                updates["display_name"] = clean_name

            if handle is not None:
                clean_handle = self.validate_handle(handle)
                existing_owner = self._store.handle_to_user_id.get(clean_handle)
                if existing_owner is not None and existing_owner != user_id:
                    raise HandleTakenError("That handle is already taken.")
                if profile.handle and profile.handle != clean_handle:
                    self._store.handle_to_user_id.pop(profile.handle, None)
                self._store.handle_to_user_id[clean_handle] = user_id
                updates["handle"] = clean_handle

            if bio is not None:
                updates["bio"] = bio.strip()[:160]
            if macro_region is not None:
                clean_region = macro_region.strip()[:60]
                if clean_region:
                    updates["macro_region"] = clean_region
            if avatar_preset_id is not None:
                if avatar_preset_id not in AVATAR_PRESETS:
                    raise ValidationDomainError("Unknown avatar preset.")
                updates["avatar_preset_id"] = avatar_preset_id
            if terrain_pref is not None:
                updates["terrain_pref"] = terrain_pref
            if pulse_visibility is not None:
                updates["pulse_visibility"] = pulse_visibility

            updated = profile.model_copy(update=updates)
            self._store.profiles_by_id[user_id] = updated
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=hash_user_id(user_id, self._settings.log_hash_secret),
                    action="profile_updated",
                    request_id=request_id,
                    created_at=now,
                )
            )
            return updated

    def get_public_profile_by_handle(self, raw_handle: str) -> dict[str, Any]:
        return self.get_profile_detail(raw_handle, viewer_id=None)

    def get_profile_detail(
        self,
        identifier: str,
        *,
        viewer_id: str | None = None,
    ) -> dict[str, Any]:
        raw = identifier.strip()
        if not raw:
            raise NotFoundError("Explorer not found.")
        with self._store.lock:
            profile = self._store.profiles_by_id.get(raw)
            if profile is not None and profile.deleted_at is not None:
                raise NotFoundError("Explorer not found.")
            if profile is None:
                if viewer_id is not None and raw == viewer_id:
                    now = _utcnow()
                    profile = UserProfile(
                        id=viewer_id,
                        display_name="Explorer",
                        created_at=now,
                        updated_at=now,
                    )
                    self._store.profiles_by_id[viewer_id] = profile
                else:
                    handle = raw.lower().lstrip("@")
                    owner_id = self._store.handle_to_user_id.get(handle)
                    if owner_id is None:
                        raise NotFoundError("Explorer not found.")
                    profile = self.get_me(owner_id)
            owner_id = profile.id

            is_self = viewer_id is not None and viewer_id == owner_id
            is_blocked = False
            if viewer_id is not None and not is_self:
                viewer_blocks = self._store.blocks_by_user.get(viewer_id, set())
                owner_blocks = self._store.blocks_by_user.get(owner_id, set())
                if owner_id in viewer_blocks:
                    is_blocked = True
                elif viewer_id in owner_blocks:
                    raise NotFoundError("Explorer not found.")

            followers_count = sum(
                1 for followees in self._store.follows_by_user.values() if owner_id in followees
            )
            following_count = len(self._store.follows_by_user.get(owner_id, set()))
            is_following = (
                viewer_id is not None
                and owner_id in self._store.follows_by_user.get(viewer_id, set())
            )

            snaps = [
                PrivacySanitizer.sanitize_gallery_snap(
                    {
                        **s.model_dump(),
                        "image_data_url": _resolve_media_url(s.image_data_url, self._object_store),
                    }
                )
                for s in self._store.gallery_snaps
                if s.user_id == owner_id and not is_blocked
            ]
            badges = [
                b.model_dump()
                for b in self._store.user_badges
                if b.user_id == owner_id and not is_blocked
            ]
            fallback_trips: list[Trip] = []
            if not is_blocked and self._trip_repo is None:
                fallback_trips = [
                    t
                    for t in self._store.trips.values()
                    if t.user_id == owner_id
                    and (
                        is_self
                        or (
                            t.status == "published"
                            and (
                                t.visibility == "public"
                                or (t.visibility == "followers" and is_following)
                            )
                        )
                    )
                ]
                fallback_trips.sort(key=lambda t: t.started_at, reverse=True)
                fallback_trips = fallback_trips[:20]

        if not is_blocked and self._trip_repo is not None:
            visible_trips = self._trip_repo.list_user_trips(
                owner_id=owner_id,
                include_private=is_self,
                include_followers=is_following,
                limit=20,
            )
            activity_count, total_distance_m = self._trip_repo.get_user_trip_stats(
                owner_id=owner_id,
                include_private=is_self,
                include_followers=is_following,
                viewer_id=viewer_id,
            )
        else:
            visible_trips = fallback_trips
            published_fallback = [t for t in fallback_trips if t.status == "published"]
            activity_count = len(published_fallback)
            total_distance_m = round(
                sum(float(t.distance_m or 0.0) for t in published_fallback), 2
            )

        db_badges = (
            None
            if is_blocked
            else self._load_db_badges(owner_id, actor_id=viewer_id or owner_id)
        )
        if db_badges is not None:
            badges = db_badges

        media_by_trip: dict[str, list[dict[str, Any]]] = {}
        badges_by_trip: dict[str, list[dict[str, Any]]] = {}
        if not is_blocked and self._trip_repo is not None and visible_trips:
            trip_ids = [t.id for t in visible_trips]
            raw_media = self._trip_repo.get_media_assets_by_trips(
                trip_ids=trip_ids, viewer_id=viewer_id
            )
            if isinstance(raw_media, dict):
                for tid, assets in raw_media.items():
                    media_by_trip[tid] = [
                        {
                            **asset,
                            "thumb_url": _resolve_media_url(
                                asset.get("thumb_url"), self._object_store
                            ),
                            "feed_url": _resolve_media_url(
                                asset.get("feed_url"), self._object_store
                            ),
                            "full_url": None,
                        }
                        for asset in assets
                    ]
            raw_badge_ids = self._trip_repo.get_earned_badge_ids_by_trips(
                trip_ids=trip_ids, viewer_id=viewer_id
            )
            if isinstance(raw_badge_ids, dict) and raw_badge_ids:
                with self._store.lock:
                    for tid, bids in raw_badge_ids.items():
                        resolved_list: list[dict[str, Any]] = []
                        for bid in bids:
                            badge = self._store.badges.get(bid)
                            if badge is not None:
                                resolved_list.append(
                                    {**badge.model_dump(), "description": badge.subtitle}
                                )
                        if resolved_list:
                            badges_by_trip[tid] = resolved_list

        from app.domain.trips.projection import project_trip_feed_item
        from app.domain.trips.stats import (
            compute_lifetime_totals,
            compute_longest_week_streak,
            compute_month_streak,
            compute_twelve_week_series,
            compute_weekly_streak,
        )

        trips = [
            project_trip_feed_item(
                t,
                author_handle=profile.handle,
                author_name=profile.display_name,
                author_avatar_preset=profile.avatar_preset_id,
                is_owner=is_self,
                media_assets=media_by_trip.get(t.id, []),
                earned_badges=badges_by_trip.get(t.id, []),
                map_snapshot_url_resolver=self._map_snapshot_url_resolver,
            )
            for t in visible_trips
        ]
        published_dates = [t.started_at for t in visible_trips if t.status == "published"]
        lifetime = compute_lifetime_totals(visible_trips)
        progress_summary: dict[str, Any] = {
            "twelve_week_series": compute_twelve_week_series(visible_trips),
            "current_week_streak": compute_weekly_streak(published_dates),
            "longest_week_streak": compute_longest_week_streak(published_dates),
            "current_month_streak": compute_month_streak(published_dates),
            **lifetime,
        }
        return {
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "level_progress": compute_level_progress(profile.total_points),
            "followers_count": followers_count,
            "following_count": following_count,
            "activity_count": activity_count,
            "total_activities": activity_count,
            "total_distance_m": total_distance_m,
            "is_following": is_following,
            "is_blocked": is_blocked,
            "is_self": is_self,
            "is_own_profile": is_self,
            "progress": progress_summary,
            "badges": badges,
            "trophy_case": badges,
            "ongoing_quests": [],
            "trips": trips,
            "gallery": snaps,
        }

    def export_my_data(self, user_id: str) -> dict[str, Any]:
        with self._store.lock:
            profile = self.get_me(user_id)
            public_profile = PrivacySanitizer.sanitize_profile_public(profile)
            store_trips = [
                PrivacySanitizer.sanitize_trip_detail(
                    t,
                    author_handle=profile.handle,
                    author_name=profile.display_name,
                    author_avatar_preset=profile.avatar_preset_id,
                    is_owner=True,
                )
                for t in self._store.trips.values()
                if t.user_id == user_id
            ]
            check_ins = [
                {
                    "id": c.id,
                    "quest_id": c.quest_id,
                    "spot_id": c.spot_id,
                    "points_awarded": c.points_awarded,
                    "accuracy_meters": c.accuracy_meters,
                    "created_at_bucket": bucket_relative_time(c.created_at),
                }
                for c in self._store.check_ins
                if c.user_id == user_id
            ]
            store_badges = [b.model_dump() for b in self._store.user_badges if b.user_id == user_id]
            pulse_comments = [
                {
                    "id": c.id,
                    "kind": "pulse",
                    "target_id": pid,
                    "body": c.body,
                    "created_at_bucket": bucket_relative_time(c.created_at),
                }
                for pid, items in self._store.comments_by_post.items()
                for c in items
                if c.user_id == user_id and c.deleted_at is None
            ]
            trip_comments = [
                {
                    "id": c.id,
                    "kind": "trip",
                    "target_id": tid,
                    "body": c.body,
                    "created_at_bucket": bucket_relative_time(c.created_at),
                }
                for tid, items in self._store.trip_comments_by_trip.items()
                for c in items
                if c.user_id == user_id and c.deleted_at is None
            ]
            gallery_meta = [
                {
                    "id": s.id,
                    "quest_id": s.quest_id,
                    "quest_title": s.quest_title,
                    "spot_id": s.spot_id,
                    "spot_name": s.spot_name,
                    "badge_name": s.badge_name,
                    "exif_stripped": s.exif_stripped,
                    "captured_at_bucket": s.captured_at_bucket,
                }
                for s in self._store.gallery_snaps
                if s.user_id == user_id
            ]

        trips = store_trips
        if self._trip_repo is not None:
            db_trips: list[Trip] = []
            page_size = 50
            offset = 0
            while True:
                page = self._trip_repo.list_user_trips(
                    owner_id=user_id,
                    include_private=True,
                    include_followers=True,
                    limit=page_size,
                    offset=offset,
                )
                db_trips.extend(page)
                if len(page) < page_size:
                    break
                offset += len(page)
            trips = [
                PrivacySanitizer.sanitize_trip_detail(
                    t,
                    author_handle=profile.handle,
                    author_name=profile.display_name,
                    author_avatar_preset=profile.avatar_preset_id,
                    is_owner=True,
                )
                for t in db_trips
            ]
            if db_trips:
                raw_media = self._trip_repo.get_media_assets_by_trips(
                    trip_ids=[t.id for t in db_trips], viewer_id=user_id
                )
                if isinstance(raw_media, dict):
                    seen_ids = {g["id"] for g in gallery_meta}
                    for tid, assets in raw_media.items():
                        for asset in assets:
                            mid = str(asset.get("media_id", ""))
                            if mid and mid not in seen_ids:
                                gallery_meta.append(
                                    {
                                        "id": mid,
                                        "trip_id": tid,
                                        "spot_id": asset.get("spot_id"),
                                        "exif_stripped": True,
                                        "captured_at_bucket": asset.get("captured_at_bucket"),
                                    }
                                )
                                seen_ids.add(mid)

        db_badges = self._load_db_badges(user_id)
        badges = db_badges if db_badges is not None else store_badges
        comments = pulse_comments + trip_comments

        if self._session_factory is not None:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import TripCommentRow

            try:
                user_uuid = uuid.UUID(user_id)
            except ValueError:
                user_uuid = None
            if user_uuid is not None:
                with session_scope(self._session_factory, actor_id=user_id) as session:
                    db_comment_rows = (
                        session.execute(
                            select(TripCommentRow)
                            .where(
                                TripCommentRow.user_id == user_uuid,
                                TripCommentRow.deleted_at.is_(None),
                            )
                            .order_by(TripCommentRow.created_at.desc())
                        )
                        .scalars()
                        .all()
                    )
                seen_comment_ids = {c["id"] for c in comments}
                for row in db_comment_rows:
                    cid = str(row.id)
                    if cid not in seen_comment_ids:
                        comments.append(
                            {
                                "id": cid,
                                "kind": "trip",
                                "target_id": str(row.trip_id),
                                "body": row.body,
                                "created_at_bucket": bucket_relative_time(row.created_at),
                            }
                        )
                        seen_comment_ids.add(cid)

        return {
            "profile": public_profile,
            "trips": trips,
            "check_ins": check_ins,
            "badges": badges,
            "comments": comments,
            "gallery": gallery_meta,
            "badges_count": len(badges),
            "snaps_count": len(gallery_meta),
            "check_ins_count": len(check_ins),
            "exported_at_bucket": bucket_relative_time(_utcnow()),
        }

    def _has_pending_auth_delete(self, user_id_hash: str) -> bool:
        """Return True if a deleted user still has an unresolved Supabase Auth deletion."""
        return _has_pending_auth_delete_for_store(self._store, user_id_hash)

    def _delete_remote_auth_with_reconciliation(
        self,
        user_id: str,
        user_id_hash: str,
        *,
        request_id: str,
    ) -> dict[str, bool]:
        if self._supabase_admin is None:
            return {"deleted": True, "auth_deletion_pending": False}
        try:
            self._supabase_admin.delete_auth_user(user_id, request_id=request_id)
        except DomainError as exc:
            logger = get_logger("supabase_admin")
            logger.error(
                "supabase_auth_delete_pending_retry",
                request_id=request_id,
                user_id_hash=user_id_hash,
                error_code=exc.code,
                status_code=exc.status_code,
            )
            with self._store.lock:
                self._store.audit_logs.append(
                    AuditLogEntry(
                        id=str(uuid.uuid4()),
                        actor_user_id_hash=user_id_hash,
                        action="account_auth_delete_pending",
                        request_id=request_id,
                        created_at=_utcnow(),
                    )
                )
            return {"deleted": True, "auth_deletion_pending": True}

        with self._store.lock:
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=user_id_hash,
                    action="account_auth_delete_completed",
                    request_id=request_id,
                    created_at=_utcnow(),
                )
            )
        return {"deleted": True, "auth_deletion_pending": False}

    def delete_account(self, user_id: str, request_id: str) -> dict[str, bool]:
        user_id_hash = hash_user_id(user_id, self._settings.log_hash_secret)
        # Validate local account state first so stale/duplicate calls never trigger remote deletes,
        # while allowing retries when a previous remote Supabase Auth delete is still pending.
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None:
                raise NotFoundError("Account not found.")
            if profile.deleted_at is not None:
                if (
                    self._supabase_admin is not None
                    and getattr(self._supabase_admin, "configured", True)
                    and self._has_pending_auth_delete(user_id_hash)
                ):
                    pending_retry = True
                else:
                    raise NotFoundError("Account not found.")
            else:
                pending_retry = False

        if pending_retry:
            return self._delete_remote_auth_with_reconciliation(
                user_id,
                user_id_hash,
                request_id=request_id,
            )

        # In production with Supabase Auth enabled, refuse to delete DB rows if remote auth
        # deletion is unconfigured so deleted emails are never left stranded in auth.users.
        if (
            self._settings.env == "production"
            and self._settings.supabase_url
            and (
                self._supabase_admin is None
                or not getattr(self._supabase_admin, "configured", True)
            )
        ):
            raise DomainError(
                "Account deletion is temporarily unavailable because auth admin access is not configured.",
                code="supabase_admin_unconfigured",
                status_code=503,
            )

        now = _utcnow()
        # 1. Purge durable PostgreSQL/PostGIS domain rows FIRST so any DB failure aborts before
        # touching remote auth state or in-memory state.
        if self._trip_repo is not None:
            self._trip_repo.delete_user_account_data(user_id=user_id, deleted_at=now)

        keys_to_delete: list[str] = []
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None or profile.deleted_at is not None:
                raise NotFoundError("Account not found.")
            if profile.handle:
                self._store.handle_to_user_id.pop(profile.handle, None)
            # Release email & OTP records so deleted accounts can cleanly re-register later.
            for acc_email, acc in list(self._store.accounts_by_email.items()):
                if acc.user_id == user_id:
                    self._store.accounts_by_email.pop(acc_email, None)
                    self._store.email_otps.pop(acc_email, None)
            # Revoke active refresh tokens.
            for rec in self._store.refresh_tokens.values():
                if rec.user_id == user_id and rec.revoked_at is None:
                    rec.revoked_at = now
            self._store.profiles_by_id[user_id] = profile.model_copy(
                update={
                    "handle": None,
                    "display_name": "Deleted Explorer",
                    "bio": "",
                    "avatar_data_url": None,
                    "home_lat": None,
                    "home_lng": None,
                    "deleted_at": now,
                    "updated_at": now,
                }
            )
            # Purge user's public/social artifacts on account deletion (store compliance).
            keys_to_delete = [
                s.image_data_url
                for s in self._store.gallery_snaps
                if s.user_id == user_id and not s.image_data_url.startswith(("data:", "http://", "https://"))
            ]
            self._store.pulse_posts = [p for p in self._store.pulse_posts if p.user_id != user_id]
            self._store.gallery_snaps = [s for s in self._store.gallery_snaps if s.user_id != user_id]
            self._store.user_badges = [b for b in self._store.user_badges if b.user_id != user_id]
            self._store.nominations = [n for n in self._store.nominations if n.user_id != user_id]
            self._store.mystery_by_user.pop(user_id, None)
            self._store.follows_by_user.pop(user_id, None)
            for followees in self._store.follows_by_user.values():
                followees.discard(user_id)
            self._store.blocks_by_user.pop(user_id, None)
            for blocked_set in self._store.blocks_by_user.values():
                blocked_set.discard(user_id)
            self._store.notifications_by_user.pop(user_id, None)
            # Delete user's trips and clean up trip likes/comments.
            deleted_trip_ids = [
                tid for tid, trip in self._store.trips.items() if trip.user_id == user_id
            ]
            for tid in deleted_trip_ids:
                self._store.trips.pop(tid, None)
                self._store.trip_points_by_trip.pop(tid, None)
                self._store.trip_comments_by_trip.pop(tid, None)
                self._store.trip_likes_by_trip.pop(tid, None)
            for tid, likes in self._store.trip_likes_by_trip.items():
                if user_id in likes:
                    likes.discard(user_id)
                    trip_row = self._store.trips.get(tid)
                    if trip_row is not None:
                        self._store.trips[tid] = trip_row.model_copy(
                            update={"like_count": max(0, trip_row.like_count - 1)}
                        )
            for tid, trip_comments in self._store.trip_comments_by_trip.items():
                remaining_before = sum(1 for c in trip_comments if c.deleted_at is None)
                self._store.trip_comments_by_trip[tid] = [
                    c for c in trip_comments if c.user_id != user_id
                ]
                remaining_after = sum(
                    1 for c in self._store.trip_comments_by_trip[tid] if c.deleted_at is None
                )
                trip_row = self._store.trips.get(tid)
                if trip_row is not None and remaining_after != remaining_before:
                    self._store.trips[tid] = trip_row.model_copy(
                        update={"comment_count": remaining_after}
                    )
            # Delete user's pulse comments.
            for pid, comments in self._store.comments_by_post.items():
                self._store.comments_by_post[pid] = [c for c in comments if c.user_id != user_id]
            # Remove user's media assets records and queue any raw/processed keys for deletion.
            for media_id, asset in list(self._store.media_assets.items()):
                if asset.owner_user_id == user_id:
                    if asset.raw_object_key:
                        keys_to_delete.append(asset.raw_object_key)
                    for variant_key in asset.variants.values():
                        if variant_key:
                            keys_to_delete.append(variant_key)
                    self._store.media_assets.pop(media_id, None)
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=user_id_hash,
                    action="account_deleted",
                    request_id=request_id,
                    created_at=now,
                )
            )
        # 3. Perform remote GCS object deletions best-effort outside the store lock.
        if self._object_store is not None and keys_to_delete:
            logger = get_logger("media")
            for key in keys_to_delete:
                try:
                    self._object_store.delete_object(key)
                except Exception as exc:  # noqa: BLE001 - best-effort remote cleanup after account delete
                    logger.error(
                        "gcs_delete_failed",
                        request_id=request_id,
                        error_code=exc.__class__.__name__,
                        object_key=key,
                    )

        # 4. Call Supabase Admin hard-delete LAST so a failed DB purge never orphans domain state.
        # Record a pending reconciliation entry instead of returning 502 so main.py persists the
        # store state cleanly and retries can finish deleting the remote auth user without 404.
        return self._delete_remote_auth_with_reconciliation(
            user_id,
            user_id_hash,
            request_id=request_id,
        )


