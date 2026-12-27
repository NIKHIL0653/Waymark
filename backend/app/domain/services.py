"""Pure domain services (zero FastAPI imports)."""

from __future__ import annotations

import hashlib
import hmac
import math
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt

from app.core.config import Settings
from app.core.errors import (
    AuthenticationError,
    ConflictError,
    ForbiddenError,
    GeofenceMissedError,
    HandleTakenError,
    MockLocationError,
    NonceInvalidError,
    NotFoundError,
    ValidationDomainError,
)
from app.core.logging import hash_user_id
from app.domain.constants import (
    AVATAR_PRESETS,
    EARTH_RADIUS_METERS,
    HANDLE_PATTERN,
    RESERVED_HANDLES,
)
from app.domain.media import MediaService
from app.domain.models import (
    ActivityItem,
    AuditLogEntry,
    AuthAccount,
    CheckInNonce,
    CheckInRecord,
    GallerySnap,
    PartyQuest,
    PulsePost,
    PulseVisibility,
    Quest,
    QuestTrack,
    Spot,
    TerrainPref,
    UserBadge,
    UserProfile,
)
from app.domain.privacy import PrivacySanitizer, bucket_relative_time
from app.infra.store import InMemoryStore


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _hash_password(password: str, salt: str) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}${dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    if "$" not in stored_hash:
        return False
    salt, _ = stored_hash.split("$", 1)
    candidate = _hash_password(password, salt)
    return hmac.compare_digest(candidate, stored_hash)


def _haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1 - a)))
    return EARTH_RADIUS_METERS * c


def _compute_level(points: int) -> int:
    return max(1, 1 + points // 250)


class AuthService:
    def __init__(self, store: InMemoryStore, settings: Settings) -> None:
        self._store = store
        self._settings = settings

    def _issue_token(self, user_id: str) -> str:
        now = int(_utcnow().timestamp())
        payload = {
            "sub": user_id,
            "iat": now,
            "exp": now + self._settings.jwt_ttl_seconds,
            "iss": self._settings.service_name,
        }
        return str(jwt.encode(payload, self._settings.app_secret_key, algorithm=self._settings.jwt_algorithm))

    def verify_token(self, token: str) -> str:
        try:
            payload = jwt.decode(
                token,
                self._settings.app_secret_key,
                algorithms=[self._settings.jwt_algorithm],
                issuer=self._settings.service_name,
            )
        except jwt.PyJWTError as exc:
            raise AuthenticationError("Invalid or expired session token.") from exc

        user_id = str(payload.get("sub", ""))
        if not user_id:
            raise AuthenticationError("Malformed session token.")
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None or profile.deleted_at is not None:
                raise AuthenticationError("Account not found or deleted.")
        return user_id

    def signup(self, email: str, password: str, display_name: str, request_id: str) -> tuple[str, UserProfile]:
        normalized_email = email.strip().lower()
        clean_name = display_name.strip()
        if "@" not in normalized_email or len(normalized_email) < 5:
            raise ValidationDomainError("Please provide a valid email address.")
        if len(password) < 8:
            raise ValidationDomainError("Password must be at least 8 characters.")
        if not (1 <= len(clean_name) <= 40):
            raise ValidationDomainError("Display name must be between 1 and 40 characters.")

        now = _utcnow()
        user_id = str(uuid.uuid4())
        salt = secrets.token_hex(12)
        account = AuthAccount(
            user_id=user_id,
            email=normalized_email,
            password_hash=_hash_password(password, salt),
            created_at=now,
        )
        profile = UserProfile(
            id=user_id,
            display_name=clean_name,
            created_at=now,
            updated_at=now,
        )
        with self._store.lock:
            if normalized_email in self._store.accounts_by_email:
                raise ConflictError("An account with this email already exists.", code="email_taken")
            self._store.accounts_by_email[normalized_email] = account
            self._store.profiles_by_id[user_id] = profile
            self._store.activities.insert(
                0,
                ActivityItem(
                    id=str(uuid.uuid4()),
                    user_id=user_id,
                    kind="profile",
                    title="Joined Waymark",
                    subtitle="Explorer passport created",
                    points_delta=0,
                    created_at=now,
                ),
            )
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=hash_user_id(user_id, self._settings.log_hash_secret),
                    action="account_created",
                    request_id=request_id,
                    created_at=now,
                )
            )
        return self._issue_token(user_id), profile

    def login(self, email: str, password: str) -> tuple[str, UserProfile]:
        normalized_email = email.strip().lower()
        with self._store.lock:
            account = self._store.accounts_by_email.get(normalized_email)
            if account is None or not _verify_password(password, account.password_hash):
                raise AuthenticationError("Invalid email or password.")
            profile = self._store.profiles_by_id.get(account.user_id)
            if profile is None or profile.deleted_at is not None:
                raise AuthenticationError("Account is inactive or deleted.")
        return self._issue_token(profile.id), profile


class ProfileService:
    def __init__(self, store: InMemoryStore, settings: Settings, media: MediaService) -> None:
        self._store = store
        self._settings = settings
        self._media = media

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

            updated = profile.model_copy(
                update={
                    "handle": clean_handle,
                    "display_name": clean_name,
                    "avatar_preset_id": avatar_preset_id,
                    "avatar_data_url": cleaned_avatar_url or profile.avatar_data_url,
                    "bio": bio.strip()[:160],
                    "macro_region": macro_region.strip() or "Global / Traveling",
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
            return updated

    def get_board_payload(self, user_id: str) -> dict[str, Any]:
        with self._store.lock:
            profile = self.get_me(user_id)
            badges = [b.model_dump() for b in self._store.user_badges if b.user_id == user_id]
            snaps = [s.model_dump() for s in self._store.gallery_snaps if s.user_id == user_id]
            activity = [
                PrivacySanitizer.sanitize_activity(a)
                for a in self._store.activities
                if a.user_id == user_id
            ]
            return {
                "profile": PrivacySanitizer.sanitize_profile_public(profile),
                "onboarding_completed": profile.onboarding_completed_at is not None,
                "badges": badges,
                "gallery": snaps,
                "activity": activity,
            }

    def export_my_data(self, user_id: str) -> dict[str, Any]:
        with self._store.lock:
            profile = self.get_me(user_id)
            return {
                "profile": PrivacySanitizer.sanitize_profile_public(profile),
                "badges_count": sum(1 for b in self._store.user_badges if b.user_id == user_id),
                "snaps_count": sum(1 for s in self._store.gallery_snaps if s.user_id == user_id),
                "check_ins_count": sum(1 for c in self._store.check_ins if c.user_id == user_id),
                "exported_at_bucket": bucket_relative_time(_utcnow()),
            }

    def delete_account(self, user_id: str, request_id: str) -> None:
        now = _utcnow()
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
            if profile is None or profile.deleted_at is not None:
                raise NotFoundError("Account not found.")
            if profile.handle:
                self._store.handle_to_user_id.pop(profile.handle, None)
            self._store.profiles_by_id[user_id] = profile.model_copy(
                update={"deleted_at": now, "updated_at": now}
            )
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=hash_user_id(user_id, self._settings.log_hash_secret),
                    action="account_deleted",
                    request_id=request_id,
                    created_at=now,
                )
            )


class QuestService:
    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def list_quests(self, *, user_id: str | None = None, track: QuestTrack | None = None) -> list[dict[str, Any]]:
        with self._store.lock:
            cleared_spot_ids = {
                c.spot_id for c in self._store.check_ins if user_id is not None and c.user_id == user_id
            }
            bookmarked = self._store.bookmarks_by_user.get(user_id, set()) if user_id else set()
            result: list[dict[str, Any]] = []
            for quest in self._store.quests.values():
                if track is not None and quest.track != track:
                    continue
                badge = self._store.badges[quest.badge_id]
                cleared = sum(1 for s in quest.spots if s.id in cleared_spot_ids)
                result.append(
                    {
                        "id": quest.id,
                        "title": quest.title,
                        "subtitle": quest.subtitle,
                        "region": quest.region,
                        "track": quest.track,
                        "difficulty": quest.difficulty,
                        "estimated_time": quest.estimated_time,
                        "accent_color": quest.accent_color,
                        "badge": badge.model_dump(),
                        "cleared_spots": cleared,
                        "total_spots": len(quest.spots),
                        "bookmarked": quest.id in bookmarked,
                        "spots": [
                            {
                                "id": s.id,
                                "name": s.name,
                                "region": s.region,
                                "radius_meters": s.radius_meters,
                                "elevation_meters": s.elevation_meters,
                                "points": s.points,
                                "access_type": s.access_type,
                                "recommended_hours": s.recommended_hours,
                                "safety_note": s.safety_note,
                                "cleared": s.id in cleared_spot_ids,
                                "badge": self._store.badges[s.badge_id].model_dump(),
                            }
                            for s in quest.spots
                        ],
                    }
                )
            return result


class CheckInService:
    def __init__(self, store: InMemoryStore, settings: Settings, media: MediaService) -> None:
        self._store = store
        self._settings = settings
        self._media = media

    def create_intent(self, user_id: str, quest_id: str, spot_id: str) -> CheckInNonce:
        now = _utcnow()
        with self._store.lock:
            stale = [k for k, v in self._store.nonces.items() if v.used or v.expires_at < now]
            for stale_key in stale:
                del self._store.nonces[stale_key]

            quest = self._store.quests.get(quest_id)
            if quest is None:
                raise NotFoundError("Quest not found.")
            if not any(s.id == spot_id for s in quest.spots):
                raise NotFoundError("Spot not found.")

            nonce = secrets.token_urlsafe(24)
            record = CheckInNonce(
                nonce=nonce,
                user_id=user_id,
                quest_id=quest_id,
                spot_id=spot_id,
                expires_at=now + timedelta(seconds=self._settings.check_in_nonce_ttl_seconds),
                used=False,
            )
            self._store.nonces[nonce] = record
            return record

    def complete_check_in(
        self,
        *,
        user_id: str,
        nonce: str,
        quest_id: str,
        spot_id: str,
        lat: float,
        lng: float,
        accuracy_meters: float,
        is_mock_location: bool,
        simulate_at_spot: bool,
        snap_base64: str | None = None,
        snap_base64_list: list[str] | None = None,
        caption: str,
        publish_to_pulse: bool,
        request_id: str,
    ) -> dict[str, Any]:
        if is_mock_location:
            raise MockLocationError("Mock GPS locations are not allowed for verified check-ins.")
        if simulate_at_spot and self._settings.env not in {"development", "test"}:
            raise ForbiddenError(
                "Simulated check-ins are disabled outside development/test.",
                code="simulation_disabled",
            )

        now = _utcnow()
        raw_snaps = list(snap_base64_list or [])
        if not raw_snaps and snap_base64:
            raw_snaps = [snap_base64]
        cleaned_snap_urls: list[str] = [
            self._media.finalize_data_url(item) for item in raw_snaps[:3]
        ]
        primary_snap_url: str | None = cleaned_snap_urls[0] if cleaned_snap_urls else None

        with self._store.lock:
            nonce_row = self._store.nonces.get(nonce)
            if nonce_row is None or nonce_row.used:
                raise NonceInvalidError("Check-in nonce is invalid or already used.")
            if nonce_row.expires_at < now:
                raise NonceInvalidError("Check-in nonce has expired. Start a new check-in.")
            if (
                nonce_row.user_id != user_id
                or nonce_row.quest_id != quest_id
                or nonce_row.spot_id != spot_id
            ):
                raise NonceInvalidError("Check-in nonce does not match this user/quest/spot.")

            quest = self._store.quests.get(quest_id)
            if quest is None:
                raise NotFoundError("Quest not found.")
            spot = next((s for s in quest.spots if s.id == spot_id), None)
            if spot is None:
                raise NotFoundError("Spot not found.")

            if any(c.user_id == user_id and c.spot_id == spot_id for c in self._store.check_ins):
                raise ConflictError("You have already checked in at this spot.", code="spot_already_cleared")

            if not simulate_at_spot:
                distance = _haversine_meters(lat, lng, spot.lat, spot.lng)
                if distance > spot.radius_meters:
                    raise GeofenceMissedError(
                        f"You are {int(distance)}m from the safe spot (limit {spot.radius_meters}m)."
                    )

            # Consume nonce atomically (single-use).
            self._store.nonces[nonce] = nonce_row.model_copy(update={"used": True})

            badge = self._store.badges[spot.badge_id]
            snap_bonus = int(round(spot.points * 0.15)) if cleaned_snap_urls else 0
            total_award = spot.points + snap_bonus

            record = CheckInRecord(
                id=str(uuid.uuid4()),
                user_id=user_id,
                quest_id=quest_id,
                spot_id=spot_id,
                spot_name=spot.name,
                region=spot.region,
                lat_raw=spot.lat if simulate_at_spot else lat,
                lng_raw=spot.lng if simulate_at_spot else lng,
                accuracy_meters=accuracy_meters,
                altitude_raw=float(spot.elevation_meters),
                points_awarded=spot.points,
                snap_bonus_points=snap_bonus,
                created_at=now,
            )
            self._store.check_ins.append(record)

            profile = self._store.profiles_by_id[user_id]
            new_points = profile.total_points + total_award
            updated_profile = profile.model_copy(
                update={
                    "total_points": new_points,
                    "explorer_level": _compute_level(new_points),
                    "updated_at": now,
                }
            )
            self._store.profiles_by_id[user_id] = updated_profile

            already_has_badge = any(
                b.user_id == user_id and b.badge.id == badge.id for b in self._store.user_badges
            )
            earned_badge: UserBadge | None = None
            if not already_has_badge:
                earned_badge = UserBadge(
                    id=str(uuid.uuid4()),
                    user_id=user_id,
                    badge=badge,
                    quest_id=quest_id,
                    spot_id=spot_id,
                    earned_at_bucket=bucket_relative_time(now),
                    points_awarded=total_award,
                )
                self._store.user_badges.insert(0, earned_badge)

            saved_snaps: list[GallerySnap] = []
            for url in cleaned_snap_urls:
                snap_model = GallerySnap(
                    id=str(uuid.uuid4()),
                    user_id=user_id,
                    quest_id=quest_id,
                    quest_title=quest.title,
                    spot_id=spot_id,
                    spot_name=spot.name,
                    badge_icon=badge.icon,
                    badge_name=badge.name,
                    image_data_url=url,
                    exif_stripped=True,
                    captured_at_bucket=bucket_relative_time(now),
                )
                self._store.gallery_snaps.insert(0, snap_model)
                saved_snaps.append(snap_model)
            first_snap_model = saved_snaps[0] if saved_snaps else None

            self._store.activities.insert(
                0,
                ActivityItem(
                    id=str(uuid.uuid4()),
                    user_id=user_id,
                    kind="check_in",
                    title=f"Cleared {spot.name}",
                    subtitle=f"{quest.title} · {spot.region}",
                    points_delta=total_award,
                    created_at=now,
                ),
            )

            pulse_post: PulsePost | None = None
            if publish_to_pulse and updated_profile.pulse_visibility != "private":
                cleared_count = sum(
                    1 for s in quest.spots if any(c.user_id == user_id and c.spot_id == s.id for c in self._store.check_ins)
                )
                pulse_post = PulsePost(
                    id=str(uuid.uuid4()),
                    user_id=user_id,
                    author_handle=updated_profile.handle or "explorer",
                    author_name=updated_profile.display_name,
                    author_avatar_preset=updated_profile.avatar_preset_id,
                    quest_id=quest_id,
                    quest_title=quest.title,
                    spot_name=spot.name,
                    region=spot.region,
                    badge_icon=badge.icon,
                    badge_name=badge.name,
                    points_awarded=total_award,
                    elevation_label=f"{spot.elevation_meters}m",
                    quest_progress=f"{cleared_count} / {len(quest.spots)} cleared",
                    caption=caption.strip() or f"Verified check-in at {spot.name}.",
                    image_url=primary_snap_url,
                    feed_scope="global",
                    kudos_count=1,
                    created_at=now,
                )
                self._store.pulse_posts.insert(0, pulse_post)

            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=hash_user_id(user_id, self._settings.log_hash_secret),
                    action="check_in_verified",
                    request_id=request_id,
                    created_at=now,
                )
            )

            return {
                "check_in_id": record.id,
                "points_awarded": spot.points,
                "snap_bonus_points": snap_bonus,
                "total_award": total_award,
                "new_total_points": updated_profile.total_points,
                "explorer_level": updated_profile.explorer_level,
                "badge_unlocked": badge.model_dump(),
                "snap_saved": first_snap_model.model_dump() if first_snap_model else None,
                "snaps_saved": [s.model_dump() for s in saved_snaps],
                "pulse_post": PrivacySanitizer.sanitize_pulse_post(pulse_post) if pulse_post else None,
            }


class PulseService:
    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def list_feed(self, *, user_id: str | None = None, scope: str = "global") -> list[dict[str, Any]]:
        with self._store.lock:
            liked = self._store.kudos_by_user.get(user_id, set()) if user_id else set()
            bookmarked = self._store.bookmarks_by_user.get(user_id, set()) if user_id else set()
            posts = self._store.pulse_posts
            if scope in {"following", "near_you"}:
                posts = [p for p in posts if p.feed_scope == scope]
            return [
                PrivacySanitizer.sanitize_pulse_post(
                    p,
                    liked_by_me=p.id in liked,
                    bookmarked_by_me=p.quest_id in bookmarked,
                )
                for p in posts
            ]

    def toggle_kudos(self, user_id: str, post_id: str) -> dict[str, Any]:
        with self._store.lock:
            idx = next((i for i, p in enumerate(self._store.pulse_posts) if p.id == post_id), None)
            if idx is None:
                raise NotFoundError("Post not found.")
            liked = self._store.kudos_by_user.setdefault(user_id, set())
            post = self._store.pulse_posts[idx]
            if post_id in liked:
                liked.remove(post_id)
                updated = post.model_copy(update={"kudos_count": max(0, post.kudos_count - 1)})
                is_liked = False
            else:
                liked.add(post_id)
                updated = post.model_copy(update={"kudos_count": post.kudos_count + 1})
                is_liked = True
            self._store.pulse_posts[idx] = updated
            return {"post_id": post_id, "kudos_count": updated.kudos_count, "liked_by_me": is_liked}

    def toggle_bookmark(self, user_id: str, quest_id: str) -> dict[str, Any]:
        with self._store.lock:
            if quest_id not in self._store.quests:
                raise NotFoundError("Quest not found.")
            saved = self._store.bookmarks_by_user.setdefault(user_id, set())
            if quest_id in saved:
                saved.remove(quest_id)
                return {"quest_id": quest_id, "bookmarked": False}
            saved.add(quest_id)
            return {"quest_id": quest_id, "bookmarked": True}


class PartyService:
    def __init__(self, store: InMemoryStore) -> None:
        self._store = store

    def list_parties(self) -> list[dict[str, Any]]:
        with self._store.lock:
            return [p.model_dump() for p in self._store.party_quests]

    def create_party(self, *, user_id: str, title: str, quest_id: str, mode: str) -> dict[str, Any]:
        clean_title = title.strip()
        if not (2 <= len(clean_title) <= 50):
            raise ValidationDomainError("Party title must be 2-50 characters.")
        with self._store.lock:
            quest = self._store.quests.get(quest_id)
            if quest is None:
                raise NotFoundError("Quest not found.")
            profile = self._store.profiles_by_id.get(user_id)
            handle = profile.handle if profile and profile.handle else "explorer"
            party = PartyQuest(
                id=str(uuid.uuid4()),
                title=clean_title,
                quest_id=quest.id,
                region=quest.region,
                mode="together" if mode == "together" else "async_relay",
                members=[handle],
                cleared_spots=0,
                total_spots=len(quest.spots),
                invite_code=f"WAYMARK-{secrets.token_hex(2).upper()}",
            )
            self._store.party_quests.insert(0, party)
            return party.model_dump()
