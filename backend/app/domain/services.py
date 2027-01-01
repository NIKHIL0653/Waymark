"""Pure domain services (zero FastAPI imports)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import math
import re
import secrets
import threading
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt

from app.core.config import Settings
from app.core.errors import (
    AuthenticationError,
    ConflictError,
    DomainError,
    ForbiddenError,
    GeofenceMissedError,
    HandleTakenError,
    MockLocationError,
    NonceInvalidError,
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
    ActivityItem,
    AuditLogEntry,
    AuthAccount,
    CheckInNonce,
    CheckInRecord,
    EmailOtpRecord,
    GallerySnap,
    PartyQuest,
    PulsePost,
    PulseVisibility,
    QuestTrack,
    RefreshTokenRecord,
    TerrainPref,
    Trip,
    UserBadge,
    UserProfile,
)
from app.domain.privacy import (
    PrivacySanitizer,
    bucket_relative_time,
    get_symmetric_blocked_ids,
    sanitize_route_points,
)
from app.domain.privacy import haversine_meters as _haversine_meters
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


class AuthService:
    def __init__(
        self,
        store: InMemoryStore,
        settings: Settings,
        email_sender: Any | None = None,
        *,
        session_factory: Any | None = None,
    ) -> None:
        self._store = store
        self._settings = settings
        self._email_sender = email_sender
        self._session_factory = session_factory

    def _hash_otp(self, email: str, code: str) -> str:
        msg = f"{email.strip().lower()}:{code}".encode()
        return hmac.new(self._settings.app_secret_key.encode("utf-8"), msg, hashlib.sha256).hexdigest()

    def send_email_otp(self, email: str, purpose: str, request_id: str) -> dict[str, Any]:
        normalized_email = email.strip().lower()
        if "@" not in normalized_email or len(normalized_email) < 5:
            raise ValidationDomainError("Please provide a valid email address.")
        if purpose not in {"verify_email", "login", "reset_password"}:
            raise ValidationDomainError("Unsupported OTP purpose.")

        now = _utcnow()
        with self._store.lock:
            account = self._store.accounts_by_email.get(normalized_email)
            if account is None:
                raise NotFoundError("No account found for this email address.")
            profile = self._store.profiles_by_id.get(account.user_id)
            if profile is None or profile.deleted_at is not None:
                raise NotFoundError("No active account found for this email address.")
            if purpose == "verify_email" and account.email_verified:
                raise ConflictError(
                    "This email is already verified. Please log in instead.",
                    code="email_already_verified",
                )
            existing = self._store.email_otps.get(normalized_email)
            if existing is not None:
                elapsed = (now - existing.last_sent_at).total_seconds()
                if elapsed < self._settings.email_otp_resend_cooldown_seconds:
                    wait = math.ceil(self._settings.email_otp_resend_cooldown_seconds - elapsed)
                    raise ValidationDomainError(f"Please wait {wait}s before requesting another code.")

            code = f"{secrets.randbelow(1_000_000):06d}"
            self._store.email_otps[normalized_email] = EmailOtpRecord(
                email=normalized_email,
                code_hash=self._hash_otp(normalized_email, code),
                purpose=purpose,  # type: ignore[arg-type]
                expires_at=now + timedelta(seconds=self._settings.email_otp_ttl_seconds),
                attempts=0,
                consumed=False,
                last_sent_at=now,
            )

        if self._email_sender is not None:
            try:
                self._email_sender.send_otp(normalized_email, code, purpose, request_id)
            except Exception:
                with self._store.lock:
                    self._store.email_otps.pop(normalized_email, None)
                raise

        payload: dict[str, Any] = {
            "sent": True,
            "email": normalized_email,
            "expires_in_seconds": self._settings.email_otp_ttl_seconds,
            "cooldown_seconds": self._settings.email_otp_resend_cooldown_seconds,
        }
        # Security: NEVER expose OTP codes in API responses outside automated unit tests.
        if self._settings.env == "test":
            payload["dev_code"] = code
        return payload

    def verify_email_otp(
        self,
        email: str,
        code: str,
        purpose: str,
        request_id: str,
    ) -> tuple[str, UserProfile]:
        normalized_email = email.strip().lower()
        clean_code = code.strip()
        now = _utcnow()
        with self._store.lock:
            record = self._store.email_otps.get(normalized_email)
            if record is None or record.consumed or record.purpose != purpose:
                raise AuthenticationError("Invalid or expired verification code.")
            if now > record.expires_at:
                raise AuthenticationError("Verification code has expired. Please request a new one.")
            if record.attempts >= self._settings.email_otp_max_attempts:
                raise AuthenticationError("Too many failed attempts. Please request a new code.")

            expected = self._hash_otp(normalized_email, clean_code)
            if not hmac.compare_digest(expected, record.code_hash):
                record.attempts += 1
                raise AuthenticationError("Incorrect verification code.")

            record.consumed = True
            account = self._store.accounts_by_email.get(normalized_email)
            if account is None:
                raise AuthenticationError("Account not found.")
            account.email_verified = True
            profile = self._store.profiles_by_id.get(account.user_id)
            if profile is None or profile.deleted_at is not None:
                raise AuthenticationError("Account is inactive or deleted.")
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=hash_user_id(profile.id, self._settings.log_hash_secret),
                    action=f"email_otp_verified_{purpose}",
                    request_id=request_id,
                    created_at=now,
                )
            )
        return self._issue_token(profile.id), profile

    def _persist_refresh_token_row(self, rec: RefreshTokenRecord) -> None:
        if self._session_factory is None:
            return
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from app.infra.database import ensure_users_profile_row, session_scope
        from app.infra.db_models import RefreshTokenRow

        with session_scope(self._session_factory, actor_id=rec.user_id) as session:
            ensure_users_profile_row(session, rec.user_id)
            session.execute(
                pg_insert(RefreshTokenRow)
                .values(
                    token_hash=rec.token_hash,
                    user_id=uuid.UUID(rec.user_id),
                    device_label=rec.device_label[:80],
                    expires_at=rec.expires_at,
                    revoked_at=rec.revoked_at,
                    created_at=rec.created_at,
                )
                .on_conflict_do_nothing(index_elements=["token_hash"])
            )

    def _persist_account_and_profile(
        self,
        profile: UserProfile,
        account: AuthAccount | None = None,
        audit_entry: AuditLogEntry | None = None,
    ) -> None:
        if self._session_factory is None:
            return
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from app.infra.database import session_scope
        from app.infra.db_models import AuditLogRow, AuthAccountRow, UsersProfileRow

        with session_scope(self._session_factory, actor_id=profile.id) as session:
            session.execute(
                pg_insert(UsersProfileRow)
                .values(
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
                .on_conflict_do_nothing(index_elements=["id"])
            )
            if account is not None:
                session.execute(
                    pg_insert(AuthAccountRow)
                    .values(
                        user_id=uuid.UUID(account.user_id),
                        email=account.email.strip().lower(),
                        password_hash=account.password_hash,
                        email_verified=account.email_verified,
                        created_at=account.created_at,
                    )
                    .on_conflict_do_nothing(index_elements=["user_id"])
                )
            if audit_entry is not None:
                session.execute(
                    pg_insert(AuditLogRow)
                    .values(
                        id=uuid.UUID(audit_entry.id),
                        actor_user_id_hash=audit_entry.actor_user_id_hash,
                        action=audit_entry.action,
                        request_id=audit_entry.request_id,
                        created_at=audit_entry.created_at,
                    )
                    .on_conflict_do_nothing(index_elements=["id"])
                )

    def issue_refresh_token(self, user_id: str, device_label: str = "app") -> str:
        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        now = _utcnow()
        rec = RefreshTokenRecord(
            token_hash=token_hash,
            user_id=user_id,
            device_label=device_label[:80],
            expires_at=now + timedelta(days=30),
            created_at=now,
        )
        with self._store.lock:
            self._store.refresh_tokens[token_hash] = rec
        self._persist_refresh_token_row(rec)
        return raw_token

    def rotate_refresh_token(self, raw_token: str) -> tuple[str, str, UserProfile]:
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        now = _utcnow()
        rec: RefreshTokenRecord | None = None
        profile: UserProfile | None = None
        if self._session_factory is not None:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import RefreshTokenRow, UsersProfileRow

            with session_scope(self._session_factory) as session:
                db_rec = session.execute(
                    select(RefreshTokenRow)
                    .where(RefreshTokenRow.token_hash == token_hash)
                    .with_for_update()
                ).scalar_one_or_none()
                if db_rec is not None:
                    if db_rec.revoked_at is not None or now > db_rec.expires_at:
                        raise AuthenticationError("Invalid or expired refresh token.")
                    db_rec.revoked_at = now
                    db_prof = session.get(UsersProfileRow, db_rec.user_id)
                    if db_prof is None or db_prof.deleted_at is not None:
                        raise AuthenticationError("Account is inactive or deleted.")
                    rec = RefreshTokenRecord(
                        token_hash=db_rec.token_hash,
                        user_id=str(db_rec.user_id),
                        device_label=db_rec.device_label,
                        expires_at=db_rec.expires_at,
                        revoked_at=now,
                        created_at=db_rec.created_at,
                    )
                    profile = UserProfile(
                        id=str(db_prof.id),
                        handle=db_prof.handle,
                        display_name=db_prof.display_name,
                        avatar_preset_id=db_prof.avatar_preset_id,
                        avatar_data_url=db_prof.avatar_object_key,
                        bio=db_prof.bio,
                        macro_region=db_prof.macro_region,
                        home_lat=db_prof.home_lat,
                        home_lng=db_prof.home_lng,
                        terrain_pref=db_prof.terrain_pref,  # type: ignore[arg-type]
                        birth_year=db_prof.birth_year,
                        activity_interests=list(db_prof.activity_interests or []),
                        pulse_visibility=db_prof.pulse_visibility,  # type: ignore[arg-type]
                        total_points=db_prof.total_points,
                        explorer_level=db_prof.explorer_level,
                        xp=db_prof.xp,
                        level=db_prof.level,
                        country_code=db_prof.country_code,
                        current_streak_weeks=db_prof.current_streak_weeks,
                        onboarding_completed_at=db_prof.onboarding_completed_at,
                        created_at=db_prof.created_at,
                        updated_at=db_prof.updated_at,
                        deleted_at=db_prof.deleted_at,
                    )
        if rec is None or profile is None:
            with self._store.lock:
                rec = self._store.refresh_tokens.get(token_hash)
                if rec is None or rec.revoked_at is not None or now > rec.expires_at:
                    raise AuthenticationError("Invalid or expired refresh token.")
                rec.revoked_at = now
                profile = self._store.profiles_by_id.get(rec.user_id)
                if profile is None or profile.deleted_at is not None:
                    raise AuthenticationError("Account is inactive or deleted.")
        else:
            with self._store.lock:
                self._store.refresh_tokens[token_hash] = rec
                self._store.profiles_by_id[profile.id] = profile
        new_access = self._issue_token(profile.id)
        new_refresh = self.issue_refresh_token(profile.id, rec.device_label)
        return new_access, new_refresh, profile

    def revoke_refresh_token(self, raw_token: str) -> None:
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        now = _utcnow()
        with self._store.lock:
            rec = self._store.refresh_tokens.get(token_hash)
            if rec is not None:
                rec.revoked_at = now
        if self._session_factory is not None:
            from app.infra.database import session_scope
            from app.infra.db_models import RefreshTokenRow

            with session_scope(self._session_factory) as session:
                db_rec = session.get(RefreshTokenRow, token_hash)
                if db_rec is not None and db_rec.revoked_at is None:
                    db_rec.revoked_at = now

    def reset_password_with_otp(self, email: str, code: str, new_password: str, request_id: str) -> None:
        if len(new_password) < 8:
            raise ValidationDomainError("Password must be at least 8 characters.")
        _, profile = self.verify_email_otp(email, code, "reset_password", request_id)
        normalized_email = email.strip().lower()
        salt = secrets.token_hex(12)
        with self._store.lock:
            account = self._store.accounts_by_email.get(normalized_email)
            if account is None:
                raise NotFoundError("Account not found.")
            self._store.accounts_by_email[normalized_email] = account.model_copy(
                update={"password_hash": _hash_password(new_password, salt)}
            )
            # Revoke all existing refresh tokens on password change
            now = _utcnow()
            for rec in self._store.refresh_tokens.values():
                if rec.user_id == profile.id and rec.revoked_at is None:
                    rec.revoked_at = now

    def _issue_token(self, user_id: str) -> str:
        now = int(_utcnow().timestamp())
        payload = {
            "sub": user_id,
            "iat": now,
            "exp": now + self._settings.jwt_ttl_seconds,
            "iss": self._settings.service_name,
        }
        return str(jwt.encode(payload, self._settings.app_secret_key, algorithm=self._settings.jwt_algorithm))

    def _verify_supabase_token(
        self, token: str, *, allow_pending_delete: bool = False
    ) -> str | None:
        """Verify a Supabase Auth JWT (HS256 secret or JWKS) and auto-provision profile."""
        if not self._settings.supabase_jwt_secret and not self._settings.supabase_url:
            return None
        payload: dict[str, Any] | None = None
        if self._settings.supabase_jwt_secret:
            try:
                payload = jwt.decode(
                    token,
                    self._settings.supabase_jwt_secret,
                    algorithms=["HS256"],
                    audience="authenticated",
                )
            except jwt.PyJWTError:
                payload = None
        if payload is None and self._settings.supabase_url:
            try:
                jwks_client = _get_jwks_client(
                    f"{self._settings.supabase_url}/auth/v1/.well-known/jwks.json"
                )
                signing_key = jwks_client.get_signing_key_from_jwt(token)
                payload = jwt.decode(
                    token,
                    signing_key.key,
                    algorithms=["RS256", "ES256"],
                    audience="authenticated",
                )
            except jwt.PyJWTError:
                return None
        if payload is None:
            return None
        user_id = str(payload.get("sub", "")).strip()
        if not user_id:
            return None
        email = str(payload.get("email", "")).strip().lower()
        raw_meta = payload.get("user_metadata")
        meta: dict[str, Any] = raw_meta if isinstance(raw_meta, dict) else {}
        display_name = str(meta.get("full_name") or meta.get("name") or "").strip()
        if not display_name:
            display_name = (email.split("@", 1)[0] if email else "Explorer")[:40]
        now = _utcnow()
        with self._store.lock:
            existing = self._store.profiles_by_id.get(user_id)
            if existing is not None:
                if existing.deleted_at is not None:
                    user_id_hash = hash_user_id(user_id, self._settings.log_hash_secret)
                    if allow_pending_delete and _has_pending_auth_delete_for_store(
                        self._store, user_id_hash
                    ):
                        return user_id
                    raise AuthenticationError("Account not found or deleted.")
                return user_id
            profile = UserProfile(
                id=user_id,
                display_name=display_name[:40],
                created_at=now,
                updated_at=now,
            )
            self._store.profiles_by_id[user_id] = profile
            created_account: AuthAccount | None = None
            if email and email not in self._store.accounts_by_email:
                created_account = AuthAccount(
                    user_id=user_id,
                    email=email,
                    password_hash="supabase_managed",
                    email_verified=bool(payload.get("email_confirmed_at") or meta.get("email_verified", True)),
                    created_at=now,
                )
                self._store.accounts_by_email[email] = created_account
            self._store.activities.insert(
                0,
                ActivityItem(
                    id=str(uuid.uuid4()),
                    user_id=user_id,
                    kind="profile",
                    title="Joined Waymark",
                    subtitle="Explorer passport created via Supabase Auth",
                    points_delta=0,
                    created_at=now,
                ),
            )
        self._persist_account_and_profile(profile, created_account)
        return user_id

    def verify_token(self, token: str, *, allow_pending_delete: bool = False) -> str:
        try:
            payload = jwt.decode(
                token,
                self._settings.app_secret_key,
                algorithms=[self._settings.jwt_algorithm],
                issuer=self._settings.service_name,
            )
        except jwt.PyJWTError as exc:
            supabase_user_id = self._verify_supabase_token(
                token, allow_pending_delete=allow_pending_delete
            )
            if supabase_user_id is not None:
                return supabase_user_id
            raise AuthenticationError("Invalid or expired session token.") from exc

        user_id = str(payload.get("sub", ""))
        if not user_id:
            raise AuthenticationError("Malformed session token.")
        with self._store.lock:
            profile = self._store.profiles_by_id.get(user_id)
        if profile is None and self._session_factory is not None:
            from app.infra.database import session_scope
            from app.infra.db_models import UsersProfileRow

            try:
                user_uuid = uuid.UUID(user_id)
            except ValueError as exc:
                raise AuthenticationError("Malformed session token.") from exc
            with session_scope(self._session_factory, actor_id=user_id) as session:
                db_prof = session.get(UsersProfileRow, user_uuid)
                if db_prof is not None:
                    profile = UserProfile(
                        id=str(db_prof.id),
                        handle=db_prof.handle,
                        display_name=db_prof.display_name,
                        avatar_preset_id=db_prof.avatar_preset_id,
                        avatar_data_url=db_prof.avatar_object_key,
                        bio=db_prof.bio,
                        macro_region=db_prof.macro_region,
                        home_lat=db_prof.home_lat,
                        home_lng=db_prof.home_lng,
                        terrain_pref=db_prof.terrain_pref,  # type: ignore[arg-type]
                        birth_year=db_prof.birth_year,
                        activity_interests=list(db_prof.activity_interests or []),
                        pulse_visibility=db_prof.pulse_visibility,  # type: ignore[arg-type]
                        total_points=db_prof.total_points,
                        explorer_level=db_prof.explorer_level,
                        xp=db_prof.xp,
                        level=db_prof.level,
                        country_code=db_prof.country_code,
                        current_streak_weeks=db_prof.current_streak_weeks,
                        onboarding_completed_at=db_prof.onboarding_completed_at,
                        created_at=db_prof.created_at,
                        updated_at=db_prof.updated_at,
                        deleted_at=db_prof.deleted_at,
                    )
            if profile is not None:
                with self._store.lock:
                    self._store.profiles_by_id[user_id] = profile
        if profile is None:
            raise AuthenticationError("Account not found or deleted.")
        if profile.deleted_at is not None:
            user_id_hash = hash_user_id(user_id, self._settings.log_hash_secret)
            with self._store.lock:
                has_pending = _has_pending_auth_delete_for_store(self._store, user_id_hash)
            if not (allow_pending_delete and has_pending):
                raise AuthenticationError("Account not found or deleted.")
        return user_id

    def signup(self, email: str, password: str, display_name: str, request_id: str) -> tuple[str, UserProfile]:
        normalized_email = email.strip().lower()
        clean_name = display_name.strip()
        if not EMAIL_PATTERN.match(normalized_email):
            raise ValidationDomainError("Please provide a valid email address (e.g. name@example.com).")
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
        audit_entry = AuditLogEntry(
            id=str(uuid.uuid4()),
            actor_user_id_hash=hash_user_id(user_id, self._settings.log_hash_secret),
            action="account_created",
            request_id=request_id,
            created_at=now,
        )
        if self._session_factory is not None:
            from sqlalchemy.exc import IntegrityError

            try:
                self._persist_account_and_profile(profile, account, audit_entry)
            except IntegrityError as exc:
                raise ConflictError(
                    "An account with this email already exists.", code="email_taken"
                ) from exc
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
            self._store.audit_logs.append(audit_entry)
        return self._issue_token(user_id), profile

    def login(self, email: str, password: str) -> tuple[str, UserProfile]:
        normalized_email = email.strip().lower()
        account: AuthAccount | None = None
        profile: UserProfile | None = None
        if self._session_factory is not None:
            from sqlalchemy import func, select

            from app.infra.database import session_scope
            from app.infra.db_models import AuthAccountRow, UsersProfileRow

            with session_scope(self._session_factory) as session:
                db_acc = session.execute(
                    select(AuthAccountRow).where(func.lower(AuthAccountRow.email) == normalized_email)
                ).scalar_one_or_none()
                if db_acc is not None:
                    db_prof = session.get(UsersProfileRow, db_acc.user_id)
                    if db_prof is not None and db_prof.deleted_at is None:
                        account = AuthAccount(
                            user_id=str(db_acc.user_id),
                            email=str(db_acc.email),
                            password_hash=db_acc.password_hash,
                            email_verified=db_acc.email_verified,
                            created_at=db_acc.created_at,
                        )
                        profile = UserProfile(
                            id=str(db_prof.id),
                            handle=db_prof.handle,
                            display_name=db_prof.display_name,
                            avatar_preset_id=db_prof.avatar_preset_id,
                            avatar_data_url=db_prof.avatar_object_key,
                            bio=db_prof.bio,
                            macro_region=db_prof.macro_region,
                            home_lat=db_prof.home_lat,
                            home_lng=db_prof.home_lng,
                            terrain_pref=db_prof.terrain_pref,  # type: ignore[arg-type]
                            birth_year=db_prof.birth_year,
                            activity_interests=list(db_prof.activity_interests or []),
                            pulse_visibility=db_prof.pulse_visibility,  # type: ignore[arg-type]
                            total_points=db_prof.total_points,
                            explorer_level=db_prof.explorer_level,
                            xp=db_prof.xp,
                            level=db_prof.level,
                            country_code=db_prof.country_code,
                            current_streak_weeks=db_prof.current_streak_weeks,
                            onboarding_completed_at=db_prof.onboarding_completed_at,
                            created_at=db_prof.created_at,
                            updated_at=db_prof.updated_at,
                            deleted_at=db_prof.deleted_at,
                        )
        if account is None or profile is None:
            with self._store.lock:
                account = self._store.accounts_by_email.get(normalized_email)
                if account is None or not _verify_password(password, account.password_hash):
                    raise AuthenticationError("Invalid email or password.")
                profile = self._store.profiles_by_id.get(account.user_id)
                if profile is None or profile.deleted_at is not None:
                    raise AuthenticationError("Account is inactive or deleted.")
        else:
            if not _verify_password(password, account.password_hash):
                raise AuthenticationError("Invalid email or password.")
            with self._store.lock:
                self._store.accounts_by_email[normalized_email] = account
                self._store.profiles_by_id[profile.id] = profile
        return self._issue_token(profile.id), profile

    def _verify_oauth_id_token(self, provider: str, id_token: str) -> dict[str, Any]:
        """Verify Google or Apple RS256 ID token against official JWKS."""
        issuers: tuple[str, ...]
        if provider == "google":
            jwks_url = "https://www.googleapis.com/oauth2/v3/certs"
            issuers = ("https://accounts.google.com", "accounts.google.com")
            allowed_audiences = self._settings.google_client_id_list
        elif provider == "apple":
            jwks_url = "https://appleid.apple.com/auth/keys"
            issuers = ("https://appleid.apple.com",)
            allowed_audiences = self._settings.apple_client_id_list
        else:
            raise ValidationDomainError("Unsupported OAuth provider.")

        if not allowed_audiences:
            raise AuthenticationError(
                f"{provider.title()} OAuth client IDs are not configured on the server."
            )

        try:
            jwks_client = _get_jwks_client(jwks_url)
            signing_key = jwks_client.get_signing_key_from_jwt(id_token)
            claims: dict[str, Any] = jwt.decode(
                id_token,
                signing_key.key,
                algorithms=["RS256"],
                audience=allowed_audiences,
                options={"require": ["exp", "iat", "sub", "iss"]},
            )
        except Exception as exc:
            raise AuthenticationError(f"Invalid {provider.title()} ID token.") from exc

        if claims.get("iss") not in issuers:
            raise AuthenticationError(f"Unexpected {provider.title()} token issuer.")
        if claims.get("email_verified") is False:
            raise AuthenticationError("OAuth account email must be verified.")
        return claims

    def oauth_login(
        self,
        provider: str,
        id_token: str,
        display_name: str | None,
        request_id: str,
    ) -> tuple[str, UserProfile]:
        claims = self._verify_oauth_id_token(provider, id_token)
        sub = str(claims.get("sub", "")).strip()
        raw_email = str(claims.get("email") or f"{provider}_{sub}@privaterelay.waymark.local").strip().lower()
        clean_name = (
            (display_name or "").strip()
            or str(claims.get("name") or "").strip()
            or raw_email.split("@", 1)[0].replace(".", " ").replace("_", " ").title()
            or "Explorer"
        )[:40]

        now = _utcnow()
        with self._store.lock:
            existing = self._store.accounts_by_email.get(raw_email)
            if existing is not None:
                profile = self._store.profiles_by_id.get(existing.user_id)
                if profile is None or profile.deleted_at is not None:
                    raise AuthenticationError("Account is inactive or deleted.")
                user_id = profile.id
            else:
                user_id = str(uuid.uuid4())
                salt = secrets.token_hex(12)
                account = AuthAccount(
                    user_id=user_id,
                    email=raw_email,
                    password_hash=_hash_password(secrets.token_urlsafe(32), salt),
                    created_at=now,
                )
                profile = UserProfile(
                    id=user_id,
                    display_name=clean_name,
                    created_at=now,
                    updated_at=now,
                )
                self._store.accounts_by_email[raw_email] = account
                self._store.profiles_by_id[user_id] = profile
                self._store.activities.insert(
                    0,
                    ActivityItem(
                        id=str(uuid.uuid4()),
                        user_id=user_id,
                        kind="profile",
                        title="Joined Waymark",
                        subtitle=f"Signed up with {provider.title()}",
                        points_delta=0,
                        created_at=now,
                    ),
                )
            self._store.audit_logs.append(
                AuditLogEntry(
                    id=str(uuid.uuid4()),
                    actor_user_id_hash=hash_user_id(user_id, self._settings.log_hash_secret),
                    action=f"oauth_login_{provider}",
                    request_id=request_id,
                    created_at=now,
                )
            )
        return self._issue_token(user_id), profile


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

        trips = [
            PrivacySanitizer.sanitize_trip_feed_item(
                t,
                author_handle=profile.handle,
                author_name=profile.display_name,
                author_avatar_preset=profile.avatar_preset_id,
                is_owner=is_self,
                media_assets=media_by_trip.get(t.id, []),
                earned_badges=badges_by_trip.get(t.id, []),
                map_snapshot_url=(
                    self._map_snapshot_url_resolver(t)
                    if self._map_snapshot_url_resolver is not None
                    else None
                ),
            )
            for t in visible_trips
        ]
        return {
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "level_progress": compute_level_progress(profile.total_points),
            "followers_count": followers_count,
            "following_count": following_count,
            "activity_count": activity_count,
            "total_distance_m": total_distance_m,
            "is_following": is_following,
            "is_blocked": is_blocked,
            "is_self": is_self,
            "badges": badges,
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


class QuestService:
    def __init__(self, store: InMemoryStore, *, session_factory: Any | None = None) -> None:
        self._store = store
        self._session_factory = session_factory

    def _load_db_cleared_spot_ids(self, user_id: str | None) -> set[str] | None:
        if self._session_factory is None or not user_id:
            return None
        from sqlalchemy import select

        from app.infra.database import session_scope
        from app.infra.db_models import QuestWaypointRow, UserWaypointCompletionRow

        try:
            user_uuid = uuid.UUID(user_id)
        except ValueError:
            return set()
        with session_scope(self._session_factory, actor_id=user_id) as session:
            rows = session.execute(
                select(QuestWaypointRow.quest_id, QuestWaypointRow.order_index).join(
                    UserWaypointCompletionRow,
                    UserWaypointCompletionRow.waypoint_id == QuestWaypointRow.id,
                ).where(UserWaypointCompletionRow.user_id == user_uuid)
            ).all()
        cleared: set[str] = set()
        with self._store.lock:
            for quest_id, order_index in rows:
                quest = self._store.quests.get(str(quest_id))
                if quest is None:
                    continue
                for spot in quest.spots:
                    if spot.order_index == int(order_index):
                        cleared.add(spot.id)
        return cleared

    def list_quests(
        self,
        *,
        user_id: str | None = None,
        track: QuestTrack | None = None,
        lat: float | None = None,
        lng: float | None = None,
        radius_km: float | None = None,
    ) -> list[dict[str, Any]]:
        db_cleared = self._load_db_cleared_spot_ids(user_id)
        with self._store.lock:
            cleared_spot_ids = (
                db_cleared
                if db_cleared is not None
                else {
                    c.spot_id
                    for c in self._store.check_ins
                    if user_id is not None and c.user_id == user_id
                }
            )
            bookmarked = self._store.bookmarks_by_user.get(user_id, set()) if user_id else set()
            origin_lat, origin_lng = lat, lng
            if (origin_lat is None or origin_lng is None) and user_id is not None:
                profile = self._store.profiles_by_id.get(user_id)
                if profile is not None and profile.home_lat is not None and profile.home_lng is not None:
                    origin_lat = profile.home_lat
                    origin_lng = profile.home_lng
            result: list[dict[str, Any]] = []
            now = _utcnow()
            for quest in self._store.quests.values():
                if not _is_quest_active_now(quest, now):
                    continue
                if track is not None and quest.track != track:
                    continue
                distance_km: float | None = None
                if origin_lat is not None and origin_lng is not None and quest.spots:
                    nearest_m = min(
                        _haversine_meters(origin_lat, origin_lng, s.lat, s.lng) for s in quest.spots
                    )
                    distance_km = round(nearest_m / 1000.0, 1)
                    if (
                        radius_km is not None
                        and quest.track not in {"anywhere", "seasonal"}
                        and distance_km > radius_km
                    ):
                        continue
                badge = self._store.badges[quest.badge_id]
                cleared = sum(1 for s in quest.spots if s.id in cleared_spot_ids)
                slug = quest.slug or quest.id
                result.append(
                    {
                        "id": quest.id,
                        "slug": slug,
                        "title": quest.title,
                        "subtitle": quest.subtitle,
                        "description": quest.subtitle,
                        "region": quest.region,
                        "track": quest.track,
                        "difficulty": quest.difficulty.lower(),
                        "min_waypoints_required": quest.min_waypoints_required,
                        "is_ordered": quest.is_ordered,
                        "is_active": quest.is_active,
                        "xp_reward": quest.xp_reward,
                        "allow_coop": quest.allow_coop,
                        "estimated_time": quest.estimated_time,
                        "accent_color": quest.accent_color,
                        "badge": badge.model_dump(),
                        "cleared_spots": cleared,
                        "total_spots": len(quest.spots),
                        "bookmarked": quest.id in bookmarked,
                        "distance_km": distance_km,
                        "spots": [
                            {
                                "id": s.id,
                                "slug": s.slug or s.id,
                                "name": s.name,
                                "region": s.region,
                                "lat": s.lat,
                                "lng": s.lng,
                                "radius_meters": s.radius_meters,
                                "order_index": s.order_index,
                                "requires_photo": s.requires_photo,
                                "elevation_meters": s.elevation_meters,
                                "points": s.points,
                                "access_type": s.access_type,
                                "recommended_hours": s.recommended_hours,
                                "safety_note": s.safety_note,
                                "cleared": s.id in cleared_spot_ids,
                                "badge": self._store.badges[s.badge_id].model_dump(),
                            }
                            for s in sorted(quest.spots, key=lambda wp: wp.order_index)
                        ],
                    }
                )
            return result

    def list_nearby_paginated(
        self,
        *,
        user_id: str | None = None,
        track: QuestTrack | None = None,
        lat: float | None = None,
        lng: float | None = None,
        radius_km: float | None = 50.0,
        page: int = 1,
        page_size: int = 20,
    ) -> dict[str, Any]:
        all_items = self.list_quests(
            user_id=user_id,
            track=track,
            lat=lat,
            lng=lng,
            radius_km=radius_km if (lat is not None and lng is not None) else None,
        )
        all_items.sort(key=lambda q: (q["distance_km"] is None, q["distance_km"] or 0.0, q["title"]))
        total = len(all_items)
        safe_page = max(1, page)
        safe_size = max(1, min(page_size, 50))
        start = (safe_page - 1) * safe_size
        page_items = all_items[start : start + safe_size]
        return {
            "items": page_items,
            "total": total,
            "page": safe_page,
            "page_size": safe_size,
            "has_next": start + safe_size < total,
        }

    def get_by_slug(self, slug: str, *, user_id: str | None = None) -> dict[str, Any]:
        target = slug.strip().lower()
        items = self.list_quests(user_id=user_id, radius_km=None)
        match = next(
            (q for q in items if q["slug"].lower() == target or q["id"].lower() == target),
            None,
        )
        if match is None:
            raise NotFoundError("Quest not found.")
        return match

    def list_user_badges(self, user_id: str) -> list[dict[str, Any]]:
        if self._session_factory is not None:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import UserBadgeRow

            try:
                user_uuid = uuid.UUID(user_id)
            except ValueError:
                return []
            with session_scope(self._session_factory, actor_id=user_id) as session:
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
        with self._store.lock:
            return [
                {
                    **b.model_dump(),
                    "badge": {
                        **b.badge.model_dump(),
                        "description": b.badge.subtitle,
                    },
                    "earned_via_trip_id": None,
                }
                for b in self._store.user_badges
                if b.user_id == user_id
            ]


class CheckInService:
    def __init__(
        self,
        store: InMemoryStore,
        settings: Settings,
        media: MediaService,
        object_store: Any | None = None,
        supabase_admin: Any | None = None,
        trip_repo: Any | None = None,
        session_factory: Any | None = None,
    ) -> None:
        self._store = store
        self._settings = settings
        self._media = media
        self._object_store = object_store
        self._supabase_admin = supabase_admin
        self._trip_repo = trip_repo
        self._session_factory = session_factory

    def create_intent(self, user_id: str, quest_id: str, spot_id: str) -> CheckInNonce:
        now = _utcnow()
        with self._store.lock:
            stale = [k for k, v in self._store.nonces.items() if v.used or v.expires_at < now]
            for stale_key in stale:
                del self._store.nonces[stale_key]

            quest = self._store.quests.get(quest_id)
            if quest is None:
                raise NotFoundError("Quest not found.")
            if not _is_quest_active_now(quest, now):
                raise ForbiddenError("This quest is not currently active.", code="quest_inactive")
            spot = next((s for s in quest.spots if s.id == spot_id), None)
            if spot is None:
                raise NotFoundError("Spot not found.")
            if getattr(quest, "is_ordered", False):
                cleared_spot_ids = {
                    c.spot_id for c in self._store.check_ins if c.user_id == user_id
                }
                if any(
                    s.order_index < spot.order_index and s.id not in cleared_spot_ids
                    for s in quest.spots
                ):
                    raise ConflictError(
                        "Complete earlier waypoints before checking in here.",
                        code="waypoint_out_of_order",
                    )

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

    def _cleanup_uploaded_keys(self, keys: list[str], request_id: str) -> None:
        if self._object_store is None or not keys:
            return
        logger = get_logger("media")
        for key in keys:
            try:
                self._object_store.delete_object(key)
            except Exception as exc:  # noqa: BLE001 - best-effort rollback cleanup
                logger.warning(
                    "gcs_rollback_delete_failed",
                    request_id=request_id,
                    error_code=exc.__class__.__name__,
                    object_key=key,
                )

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
        media_ids: list[str] | None = None,
        route_points: list[list[float]] | None = None,
        caption: str,
        publish_to_pulse: bool,
        captured_at: datetime | None = None,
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
        effective_captured_at = now
        if captured_at is not None:
            normalized_captured = (
                captured_at if captured_at.tzinfo is not None else captured_at.replace(tzinfo=UTC)
            ).astimezone(UTC)
            if normalized_captured <= now:
                effective_captured_at = normalized_captured
        # Validate nonce, quest/spot, duplicate check-in, and geofence BEFORE uploading any media.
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
            if not _is_quest_active_now(quest, now):
                raise ForbiddenError("This quest is not currently active.", code="quest_inactive")
            spot = next((s for s in quest.spots if s.id == spot_id), None)
            if spot is None:
                raise NotFoundError("Spot not found.")

            cleared_spot_ids = {
                c.spot_id for c in self._store.check_ins if c.user_id == user_id
            }
            if spot_id in cleared_spot_ids:
                raise ConflictError("You have already checked in at this spot.", code="spot_already_cleared")

            if getattr(quest, "is_ordered", False) and any(
                s.order_index < spot.order_index and s.id not in cleared_spot_ids
                for s in quest.spots
            ):
                raise ConflictError(
                    "Complete earlier waypoints before checking in here.",
                    code="waypoint_out_of_order",
                )

            candidate_media_ids = [m for m in (media_ids or []) if isinstance(m, str) and m.strip()][:3]
            candidate_snaps = [s for s in (snap_base64_list or []) if isinstance(s, str) and s.strip()]
            if not candidate_snaps and isinstance(snap_base64, str) and snap_base64.strip():
                candidate_snaps = [snap_base64]
            if getattr(spot, "requires_photo", False) and not candidate_snaps and not candidate_media_ids:
                raise ValidationDomainError(
                    "A photo is required to complete this waypoint.",
                    code="photo_required",
                    status_code=400,
                )

            if not simulate_at_spot:
                max_accuracy = 40.0 if spot.radius_meters <= 30 else 80.0
                if accuracy_meters > max_accuracy:
                    raise GeofenceMissedError(
                        f"GPS signal too weak (±{int(accuracy_meters)} m). Step outdoors near {spot.name} and try again."
                    )
                distance = _haversine_meters(lat, lng, spot.lat, spot.lng)
                # Account for real-world urban GPS drift (capped at +25 m so spoofing stays blocked).
                effective_radius = spot.radius_meters + min(max(0.0, accuracy_meters), 25.0)
                if distance > effective_radius:
                    raise GeofenceMissedError(
                        f"You are {int(distance)} m from {spot.name}. Move within {spot.radius_meters} m to verify."
                    )

        raw_snaps = candidate_snaps
        cleaned_snap_urls: list[str] = []
        uploaded_keys: list[str] = []

        # Preferred M4 path: resolve presigned MediaAsset references (zero image bytes in FastAPI RAM).
        if candidate_media_ids:
            with self._store.lock:
                for mid in candidate_media_ids:
                    asset = self._store.media_assets.get(mid)
                    if asset is None:
                        raise NotFoundError(f"Media asset '{mid}' not found.")
                    if asset.owner_user_id != user_id:
                        raise ForbiddenError("You do not have permission to attach this media asset.")
                    if asset.status == "failed":
                        raise ValidationDomainError(
                            "One of the uploaded photos failed processing.",
                            code="media_processing_failed",
                            status_code=400,
                        )
                    if asset.status != "ready":
                        raise ConflictError(
                            "One of the uploaded photos is not ready yet. Wait for processing to finish.",
                            code="media_not_ready",
                        )
                    variant_key = (
                        asset.variants.get("feed")
                        or asset.variants.get("full")
                        or asset.variants.get("thumb")
                    )
                    if not variant_key:
                        raise ConflictError(
                            "One of the uploaded photos is not ready yet. Wait for processing to finish.",
                            code="media_not_ready",
                        )
                    cleaned_snap_urls.append(variant_key)

        # Deprecated legacy base64 path (retained temporarily until all offline clients migrate).
        try:
            for item in raw_snaps[: max(0, 3 - len(cleaned_snap_urls))]:
                data_url = self._media.finalize_data_url(item)
                if self._object_store is not None:
                    raw_webp = base64.b64decode(data_url.split(",", 1)[1])
                    key = f"snaps/{user_id}/{uuid.uuid4().hex}.webp"
                    self._object_store.upload_webp(key, raw_webp)
                    uploaded_keys.append(key)
                    cleaned_snap_urls.append(key)
                else:
                    cleaned_snap_urls.append(data_url)
        except Exception:
            self._cleanup_uploaded_keys(uploaded_keys, request_id)
            raise
        primary_snap_url: str | None = cleaned_snap_urls[0] if cleaned_snap_urls else None

        try:
            with self._store.lock:
                nonce_row = self._store.nonces.get(nonce)
                if nonce_row is None or nonce_row.used or nonce_row.expires_at < now:
                    raise NonceInvalidError("Check-in nonce is invalid or already used.")
                if any(c.user_id == user_id and c.spot_id == spot_id for c in self._store.check_ins):
                    raise ConflictError(
                        "You have already checked in at this spot.", code="spot_already_cleared"
                    )

                # Consume nonce atomically (single-use).
                self._store.nonces[nonce] = nonce_row.model_copy(update={"used": True})

                badge = self._store.badges[spot.badge_id]
                snap_bonus = round(spot.points * 0.15) if cleaned_snap_urls else 0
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
                    created_at=effective_captured_at,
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

                # Award quest completion badge when all spots in the quest are cleared.
                visited_spot_objs = [
                    s
                    for s in quest.spots
                    if any(c.user_id == user_id and c.spot_id == s.id for c in self._store.check_ins)
                ]
                cleared_count = len(visited_spot_objs)
                is_quest_completed = cleared_count >= quest.min_waypoints_required
                quest_badge = self._store.badges[quest.badge_id]
                post_badge = quest_badge if is_quest_completed else badge
                if is_quest_completed and not any(
                    b.user_id == user_id and b.badge.id == quest_badge.id
                    for b in self._store.user_badges
                ):
                    self._store.user_badges.insert(
                        0,
                        UserBadge(
                            id=str(uuid.uuid4()),
                            user_id=user_id,
                            badge=quest_badge,
                            quest_id=quest_id,
                            spot_id=spot_id,
                            earned_at_bucket=bucket_relative_time(now),
                            points_awarded=total_award,
                        ),
                    )
                post_route = sanitize_route_points(route_points or [])
                if len(post_route) < 2 and len(visited_spot_objs) >= 2:
                    post_route = [[round(s.lat, 5), round(s.lng, 5)] for s in visited_spot_objs]

                pulse_post: PulsePost | None = None
                if publish_to_pulse and updated_profile.pulse_visibility != "private":
                    visited_names = [s.name for s in visited_spot_objs]
                    default_caption = (
                        f"Completed {quest.title}."
                        if is_quest_completed
                        else f"Verified check-in at {spot.name}."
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
                        badge_icon=post_badge.icon,
                        badge_name=post_badge.name,
                        points_awarded=total_award,
                        elevation_label=f"{spot.elevation_meters}m",
                        quest_progress=f"{cleared_count} / {len(quest.spots)} cleared",
                        visited_spots=visited_names,
                        quest_completed=is_quest_completed,
                        caption=caption.strip() or default_caption,
                        image_url=primary_snap_url,
                        route_points=post_route,
                        feed_scope="global",
                        kudos_count=0,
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
                    "quest_completed": is_quest_completed,
                    "cleared_spots": cleared_count,
                    "total_spots": len(quest.spots),
                    "points_awarded": spot.points,
                    "snap_bonus_points": snap_bonus,
                    "total_award": total_award,
                    "new_total_points": updated_profile.total_points,
                    "explorer_level": updated_profile.explorer_level,
                    "badge_unlocked": badge.model_dump(),
                    "snap_saved": (
                        {
                            **first_snap_model.model_dump(),
                            "image_data_url": _resolve_media_url(
                                first_snap_model.image_data_url, self._object_store
                            ),
                        }
                        if first_snap_model
                        else None
                    ),
                    "snaps_saved": [
                        {
                            **s.model_dump(),
                            "image_data_url": _resolve_media_url(s.image_data_url, self._object_store),
                        }
                        for s in saved_snaps
                    ],
                    "pulse_post": (
                        PrivacySanitizer.sanitize_pulse_post(
                            pulse_post.model_copy(
                                update={
                                    "image_url": _resolve_media_url(
                                        pulse_post.image_url, self._object_store
                                    )
                                }
                            )
                        )
                        if pulse_post
                        else None
                    ),
                }
        except Exception:
            self._cleanup_uploaded_keys(uploaded_keys, request_id)
            raise


class PulseService:
    def __init__(self, store: InMemoryStore, object_store: Any | None = None) -> None:
        self._store = store
        self._object_store = object_store

    def _is_post_visible_to_viewer(
        self,
        post: PulsePost,
        *,
        user_id: str | None,
        viewer_blocks: set[str],
        following: set[str],
    ) -> bool:
        if user_id is not None and post.user_id != user_id:
            owner_blocks = self._store.blocks_by_user.get(post.user_id, set())
            if post.user_id in viewer_blocks or user_id in owner_blocks:
                return False
        owner_profile = self._store.profiles_by_id.get(post.user_id)
        if (
            owner_profile is not None
            and owner_profile.pulse_visibility == "private"
            and (user_id is None or post.user_id != user_id)
        ):
            return False
        if (
            owner_profile is not None
            and owner_profile.pulse_visibility == "friends_only"
            and (user_id is None or (post.user_id != user_id and post.user_id not in following))
        ):
            return False
        return not (
            post.feed_scope == "following"
            and (user_id is None or (post.user_id != user_id and post.user_id not in following))
        )

    def list_feed(
        self,
        *,
        user_id: str | None = None,
        scope: str = "global",
        limit: int = 20,
        cursor: str | None = None,
    ) -> list[dict[str, Any]]:
        safe_limit = max(1, min(limit, 50))
        with self._store.lock:
            liked = self._store.kudos_by_user.get(user_id, set()) if user_id else set()
            bookmarked = self._store.bookmarks_by_user.get(user_id, set()) if user_id else set()
            viewer_blocks = get_symmetric_blocked_ids(self._store, user_id)
            following = self._store.follows_by_user.get(user_id, set()) if user_id else set()
            posts = [
                p
                for p in self._store.pulse_posts
                if self._is_post_visible_to_viewer(
                    p,
                    user_id=user_id,
                    viewer_blocks=viewer_blocks,
                    following=following,
                )
            ]
            if scope in {"following", "near_you"}:
                posts = [p for p in posts if p.feed_scope == scope]
            if cursor:
                idx = next((i for i, p in enumerate(posts) if p.id == cursor), None)
                if idx is not None:
                    posts = posts[idx + 1 :]
            page = posts[:safe_limit]
            return [
                PrivacySanitizer.sanitize_pulse_post(
                    p.model_copy(update={"image_url": _resolve_media_url(p.image_url, self._object_store)}),
                    liked_by_me=p.id in liked,
                    bookmarked_by_me=p.quest_id in bookmarked,
                )
                for p in page
            ]

    def list_stories(self, *, user_id: str | None = None, max_age_hours: int = 24) -> list[dict[str, Any]]:
        """Return each user's single latest opted-in activity posted within the last 24 hours."""
        cutoff = _utcnow() - timedelta(hours=max_age_hours)
        with self._store.lock:
            liked = self._store.kudos_by_user.get(user_id, set()) if user_id else set()
            bookmarked = self._store.bookmarks_by_user.get(user_id, set()) if user_id else set()
            viewer_blocks = get_symmetric_blocked_ids(self._store, user_id)
            following = self._store.follows_by_user.get(user_id, set()) if user_id else set()
            latest_by_user: dict[str, PulsePost] = {}
            for post in self._store.pulse_posts:
                if post.created_at < cutoff:
                    continue
                if not self._is_post_visible_to_viewer(
                    post,
                    user_id=user_id,
                    viewer_blocks=viewer_blocks,
                    following=following,
                ):
                    continue
                if post.user_id not in latest_by_user:
                    latest_by_user[post.user_id] = post
            return [
                PrivacySanitizer.sanitize_pulse_post(
                    p.model_copy(update={"image_url": _resolve_media_url(p.image_url, self._object_store)}),
                    liked_by_me=p.id in liked,
                    bookmarked_by_me=p.quest_id in bookmarked,
                )
                for p in latest_by_user.values()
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
    def __init__(
        self,
        store: InMemoryStore,
        *,
        session_factory: Any | None = None,
    ) -> None:
        self._store = store
        self._session_factory = session_factory

    def list_parties(self) -> list[dict[str, Any]]:
        if self._session_factory is not None:
            from sqlalchemy import select

            from app.infra.database import session_scope
            from app.infra.db_models import PartyQuestRow

            with session_scope(self._session_factory) as session:
                rows = session.execute(
                    select(PartyQuestRow).order_by(PartyQuestRow.created_at.desc())
                ).scalars().all()
                return [
                    PrivacySanitizer.sanitize_party(
                        PartyQuest(
                            id=str(r.id),
                            title=r.title,
                            quest_id=r.quest_id,
                            region=r.region,
                            mode="together" if r.mode == "together" else "async_relay",
                            members=list(r.members or []),
                            cleared_spots=r.cleared_spots,
                            total_spots=r.total_spots,
                            invite_code=r.invite_code,
                        ).model_dump()
                    )
                    for r in rows
                ]
        with self._store.lock:
            return [PrivacySanitizer.sanitize_party(p.model_dump()) for p in self._store.party_quests]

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
        if self._session_factory is not None:
            from app.infra.database import session_scope
            from app.infra.db_models import PartyQuestRow

            with session_scope(self._session_factory, actor_id=user_id) as session:
                session.add(
                    PartyQuestRow(
                        id=uuid.UUID(party.id),
                        title=party.title,
                        quest_id=party.quest_id,
                        region=party.region,
                        mode=party.mode,
                        members=list(party.members),
                        cleared_spots=party.cleared_spots,
                        total_spots=party.total_spots,
                        invite_code=party.invite_code,
                    )
                )
        with self._store.lock:
            self._store.party_quests.insert(0, party)
        return PrivacySanitizer.sanitize_party(party.model_dump())
