"""FastAPI /v1 route handlers (transport layer only)."""

from __future__ import annotations

import asyncio
from typing import Annotated, Any, cast

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Query, Request, Response, status

from app.api.v1.schemas import (
    ApiEnvelope,
    CheckInIntentRequest,
    CommentCreateRequest,
    CompleteCheckInRequest,
    CreatePartyRequest,
    CreateTripRequest,
    EmailOtpSendRequest,
    EmailOtpVerifyRequest,
    JoinPartyRequest,
    LoginRequest,
    MediaFinalizeResponse,
    MediaPresignRequest,
    MediaPresignResponse,
    MediaStatusResponse,
    MysteryNoteRequest,
    OAuthLoginRequest,
    OnboardingRequest,
    PaginatedTripsFeedResponse,
    PasswordResetRequest,
    PushTokenDeleteRequest,
    PushTokenRegisterRequest,
    RefreshTokenRequest,
    RelicStampRequest,
    ReportCreateRequest,
    SignupRequest,
    SignupRequestOtpBody,
    SignupVerifyOtpBody,
    SpotNominationRequest,
    TripCommentCreateRequest,
    TripCompleteResponse,
    TripDetailDto,
    TripPointBatchRequest,
    UpdateProfileRequest,
    UpdateTripRequest,
    UserProfileDetailDto,
    UserStatsResponse,
)
from app.core.errors import AuthenticationError, DomainError
from app.core.logging import get_logger
from app.domain.constants import AVATAR_PRESETS, MACRO_REGIONS
from app.domain.media import MediaProcessor, MediaService
from app.domain.models import QuestTrack
from app.domain.phase2_services import (
    LeagueService,
    MysteryBuddyService,
    NominationService,
    RelicService,
)
from app.domain.privacy import PrivacySanitizer
from app.domain.services import (
    AuthService,
    CheckInService,
    PartyService,
    ProfileService,
    PulseService,
    QuestService,
)
from app.domain.social_services import SocialService
from app.domain.trip_service import TripPointInputData, TripService

router = APIRouter(prefix="/v1", tags=["v1"])


def _ok(request: Request, data: Any) -> ApiEnvelope:
    return ApiEnvelope(ok=True, data=data, error=None, request_id=getattr(request.state, "request_id", ""))


def _auth_service(request: Request) -> AuthService:
    return cast(AuthService, request.app.state.auth_service)


def _profile_service(request: Request) -> ProfileService:
    return cast(ProfileService, request.app.state.profile_service)


def _quest_service(request: Request) -> QuestService:
    return cast(QuestService, request.app.state.quest_service)


def _check_in_service(request: Request) -> CheckInService:
    return cast(CheckInService, request.app.state.check_in_service)


def _pulse_service(request: Request) -> PulseService:
    return cast(PulseService, request.app.state.pulse_service)


def _party_service(request: Request) -> PartyService:
    return cast(PartyService, request.app.state.party_service)


def _mystery_service(request: Request) -> MysteryBuddyService:
    return cast(MysteryBuddyService, request.app.state.mystery_service)


def _nomination_service(request: Request) -> NominationService:
    return cast(NominationService, request.app.state.nomination_service)


def _relic_service(request: Request) -> RelicService:
    return cast(RelicService, request.app.state.relic_service)


def _league_service(request: Request) -> LeagueService:
    return cast(LeagueService, request.app.state.league_service)


def _social_service(request: Request) -> SocialService:
    return cast(SocialService, request.app.state.social_service)


def _trip_service(request: Request) -> TripService:
    return cast(TripService, request.app.state.trip_service)


def _media_service(request: Request) -> MediaService:
    return cast(MediaService, request.app.state.media)


def _media_processor(request: Request) -> MediaProcessor:
    return cast(MediaProcessor, request.app.state.media_processor)


def _object_store(request: Request) -> Any:
    return getattr(request.app.state, "object_store", None)


def require_user_id(
    request: Request,
    authorization: str | None = Header(default=None),
) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AuthenticationError("Missing Bearer authentication token.")
    token = authorization.split(" ", 1)[1].strip()
    user_id = _auth_service(request).verify_token(token)
    request.state.user_id = user_id
    return user_id


def require_user_id_for_delete(
    request: Request,
    authorization: str | None = Header(default=None),
) -> str:
    """Allow retrying DELETE /me when remote Supabase Auth deletion is still pending."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AuthenticationError("Missing Bearer authentication token.")
    token = authorization.split(" ", 1)[1].strip()
    user_id = _auth_service(request).verify_token(token, allow_pending_delete=True)
    request.state.user_id = user_id
    return user_id


def optional_user_id(
    request: Request,
    authorization: str | None = Header(default=None),
) -> str | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    try:
        user_id = _auth_service(request).verify_token(token)
        request.state.user_id = user_id
        return user_id
    except AuthenticationError:
        return None


@router.get("/meta/options", response_model=ApiEnvelope)
def get_meta_options(request: Request) -> ApiEnvelope:
    return _ok(
        request,
        {
            "avatar_presets": list(AVATAR_PRESETS),
            "macro_regions": list(MACRO_REGIONS),
        },
    )


@router.post("/auth/signup/request-otp", response_model=ApiEnvelope)
def signup_request_otp(body: SignupRequestOtpBody, request: Request) -> ApiEnvelope:
    res = _auth_service(request).request_signup_otp(
        email=body.email,
        request_id=request.state.request_id,
    )
    return _ok(request, res)


@router.post("/auth/signup/verify-otp", response_model=ApiEnvelope)
def signup_verify_otp(body: SignupVerifyOtpBody, request: Request) -> ApiEnvelope:
    supabase_admin = getattr(request.app.state, "supabase_admin", None)
    res = _auth_service(request).verify_signup_otp_and_create(
        email=body.email,
        otp=body.otp,
        password=body.password,
        display_name=body.display_name,
        request_id=request.state.request_id,
        supabase_admin=supabase_admin,
    )
    return _ok(request, res)


@router.post("/auth/signup", response_model=ApiEnvelope)
def signup(body: SignupRequest, request: Request) -> ApiEnvelope:
    auth = _auth_service(request)
    token, profile = auth.signup(
        email=body.email,
        password=body.password,
        display_name=body.display_name,
        request_id=request.state.request_id,
    )
    refresh_token = auth.issue_refresh_token(profile.id, "signup")
    return _ok(
        request,
        {
            "access_token": token,
            "refresh_token": refresh_token,
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "onboarding_completed": profile.onboarding_completed_at is not None,
        },
    )


@router.post("/auth/login", response_model=ApiEnvelope)
def login(body: LoginRequest, request: Request) -> ApiEnvelope:
    auth = _auth_service(request)
    token, profile = auth.login(email=body.email, password=body.password)
    refresh_token = auth.issue_refresh_token(profile.id, "login")
    return _ok(
        request,
        {
            "access_token": token,
            "refresh_token": refresh_token,
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "onboarding_completed": profile.onboarding_completed_at is not None,
        },
    )


@router.post("/auth/oauth", response_model=ApiEnvelope)
def oauth_login(body: OAuthLoginRequest, request: Request) -> ApiEnvelope:
    auth = _auth_service(request)
    token, profile = auth.oauth_login(
        provider=body.provider,
        id_token=body.id_token,
        display_name=body.display_name,
        request_id=request.state.request_id,
    )
    refresh_token = auth.issue_refresh_token(profile.id, body.provider)
    return _ok(
        request,
        {
            "access_token": token,
            "refresh_token": refresh_token,
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "onboarding_completed": profile.onboarding_completed_at is not None,
        },
    )


@router.post("/auth/email-otp/send", response_model=ApiEnvelope)
def send_email_otp(body: EmailOtpSendRequest, request: Request) -> ApiEnvelope:
    cfg = request.app.state.settings
    if cfg.supabase_url and cfg.env in {"staging", "production"}:
        raise DomainError(
            "Email verification is handled by Supabase Auth.",
            code="legacy_otp_disabled",
            status_code=410,
        )
    result = _auth_service(request).send_email_otp(
        email=body.email,
        purpose=body.purpose,
        request_id=request.state.request_id,
    )
    return _ok(request, result)


@router.post("/auth/email-otp/verify", response_model=ApiEnvelope)
def verify_email_otp(body: EmailOtpVerifyRequest, request: Request) -> ApiEnvelope:
    auth = _auth_service(request)
    token, profile = auth.verify_email_otp(
        email=body.email,
        code=body.code,
        purpose=body.purpose,
        request_id=request.state.request_id,
    )
    refresh_token = auth.issue_refresh_token(profile.id, "email_otp")
    return _ok(
        request,
        {
            "access_token": token,
            "refresh_token": refresh_token,
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "onboarding_completed": profile.onboarding_completed_at is not None,
        },
    )


@router.get("/profiles/check-handle", response_model=ApiEnvelope)
def check_handle(
    request: Request,
    handle: str = Query(min_length=1, max_length=24),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    available, normalized = _profile_service(request).is_handle_available(handle, for_user_id=user_id)
    return _ok(request, {"handle": normalized, "available": available})


@router.get("/users/username-available", response_model=ApiEnvelope)
def check_username_available(
    request: Request,
    username: str = Query(min_length=1, max_length=24),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    available, normalized = _profile_service(request).is_handle_available(username, for_user_id=user_id)
    return _ok(request, {"username": normalized, "available": available})


@router.post("/profiles/onboarding", response_model=ApiEnvelope)
async def complete_onboarding(
    body: OnboardingRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    profile = await asyncio.to_thread(
        _profile_service(request).complete_onboarding,
        user_id=user_id,
        handle=body.handle,
        display_name=body.display_name,
        avatar_preset_id=body.avatar_preset_id,
        macro_region=body.macro_region,
        home_lat=body.home_lat,
        home_lng=body.home_lng,
        birth_year=body.birth_year,
        activity_interests=body.activity_interests,
        terrain_pref=body.terrain_pref,
        bio=body.bio,
        pulse_visibility=body.pulse_visibility,
        avatar_base64=body.avatar_base64,
        request_id=request.state.request_id,
    )
    return _ok(
        request,
        {
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "onboarding_completed": True,
        },
    )


@router.get("/me/board", response_model=ApiEnvelope)
def get_my_board(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _profile_service(request).get_board_payload(user_id))


@router.get("/me/stats", response_model=ApiEnvelope[UserStatsResponse])
def get_my_stats(
    request: Request,
    tz: str = Query(default="UTC", min_length=1, max_length=64),
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _trip_service(request).get_user_analytics(user_id=user_id, tz_name=tz),
    )


@router.get("/me/export", response_model=ApiEnvelope)
def export_my_data(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _profile_service(request).export_my_data(user_id))


@router.delete("/me", response_model=ApiEnvelope)
def delete_my_account(
    request: Request, user_id: str = Depends(require_user_id_for_delete)
) -> ApiEnvelope:
    result = _profile_service(request).delete_account(user_id, request_id=request.state.request_id)
    return _ok(request, result)


@router.get("/quests/nearby", response_model=ApiEnvelope)
def list_quests_nearby(
    request: Request,
    track: Annotated[QuestTrack | None, Query()] = None,
    lat: float | None = Query(default=None, ge=-90.0, le=90.0),
    lng: float | None = Query(default=None, ge=-180.0, le=180.0),
    radius_km: float | None = Query(default=50.0, ge=1.0, le=20000.0),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=50),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _quest_service(request).list_nearby_paginated(
            user_id=user_id,
            track=track,
            lat=lat,
            lng=lng,
            radius_km=radius_km,
            page=page,
            page_size=page_size,
        ),
    )


@router.get("/quests/{slug}", response_model=ApiEnvelope)
def get_quest_by_slug(
    slug: str,
    request: Request,
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(request, _quest_service(request).get_by_slug(slug, user_id=user_id))


@router.get("/quests", response_model=ApiEnvelope)
def list_quests(
    request: Request,
    track: Annotated[QuestTrack | None, Query()] = None,
    lat: float | None = Query(default=None, ge=-90.0, le=90.0),
    lng: float | None = Query(default=None, ge=-180.0, le=180.0),
    radius_km: float | None = Query(default=None, ge=1.0, le=20000.0),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _quest_service(request).list_quests(
            user_id=user_id, track=track, lat=lat, lng=lng, radius_km=radius_km
        ),
    )


@router.post("/check-ins/intent", response_model=ApiEnvelope)
def create_check_in_intent(
    body: CheckInIntentRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    nonce_row = _check_in_service(request).create_intent(
        user_id=user_id, quest_id=body.quest_id, spot_id=body.spot_id
    )
    return _ok(
        request,
        {
            "nonce": nonce_row.nonce,
            "quest_id": nonce_row.quest_id,
            "spot_id": nonce_row.spot_id,
            "expires_in_seconds": request.app.state.settings.check_in_nonce_ttl_seconds,
        },
    )


@router.post("/check-ins/complete", response_model=ApiEnvelope)
async def complete_check_in(
    body: CompleteCheckInRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    result = await asyncio.to_thread(
        _check_in_service(request).complete_check_in,
        user_id=user_id,
        nonce=body.nonce,
        quest_id=body.quest_id,
        spot_id=body.spot_id,
        lat=body.lat,
        lng=body.lng,
        accuracy_meters=body.accuracy_meters,
        is_mock_location=body.is_mock_location,
        simulate_at_spot=body.simulate_at_spot,
        snap_base64=body.snap_base64,
        snap_base64_list=body.snap_base64_list,
        media_ids=body.media_ids,
        route_points=body.route_points,
        caption=body.caption,
        publish_to_pulse=body.publish_to_pulse,
        captured_at=body.captured_at,
        request_id=request.state.request_id,
    )
    return _ok(request, result)


@router.get("/pulse", response_model=ApiEnvelope)
def list_pulse(
    request: Request,
    response: Response,
    scope: str = Query(default="global"),
    limit: int = Query(default=20, ge=1, le=50),
    cursor: str | None = Query(default=None, max_length=64),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    items = _pulse_service(request).list_feed(
        user_id=user_id, scope=scope, limit=limit, cursor=cursor
    )
    if len(items) == limit and items:
        response.headers["X-Next-Cursor"] = str(items[-1]["id"])
    return _ok(request, items)


@router.get("/pulse/stories", response_model=ApiEnvelope)
def list_pulse_stories(
    request: Request,
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    trip_stories = _trip_service(request).list_stories_as_pulse(viewer_id=user_id, max_age_hours=24)
    return _ok(request, trip_stories)


@router.post("/auth/refresh", response_model=ApiEnvelope)
def refresh_session(body: RefreshTokenRequest, request: Request) -> ApiEnvelope:
    access_token, refresh_token, profile = _auth_service(request).rotate_refresh_token(body.refresh_token)
    return _ok(
        request,
        {
            "access_token": access_token,
            "refresh_token": refresh_token,
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
        },
    )


@router.post("/auth/logout", response_model=ApiEnvelope)
def logout_session(body: RefreshTokenRequest, request: Request) -> ApiEnvelope:
    _auth_service(request).revoke_refresh_token(body.refresh_token)
    return _ok(request, {"logged_out": True})


@router.post("/auth/password/reset", response_model=ApiEnvelope)
def reset_password(body: PasswordResetRequest, request: Request) -> ApiEnvelope:
    _auth_service(request).reset_password_with_otp(
        email=body.email,
        code=body.code,
        new_password=body.new_password,
        request_id=request.state.request_id,
    )
    return _ok(request, {"password_reset": True})


@router.get("/users/me/badges", response_model=ApiEnvelope)
def list_my_badges(
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _quest_service(request).list_user_badges(user_id))


@router.get("/users/me/following", response_model=ApiEnvelope)
def list_my_following(
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).list_following_handles(user_id))


@router.get("/users/search", response_model=ApiEnvelope)
def search_users(
    request: Request,
    q: str = Query(min_length=1, max_length=40),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).search_users(q, actor_id=user_id))


@router.patch("/users/me", response_model=ApiEnvelope)
def update_my_profile(
    body: UpdateProfileRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    profile = _profile_service(request).update_profile(
        user_id=user_id,
        display_name=body.display_name,
        handle=body.handle,
        bio=body.bio,
        macro_region=body.macro_region,
        avatar_preset_id=body.avatar_preset_id,
        terrain_pref=body.terrain_pref,
        pulse_visibility=body.pulse_visibility,
        request_id=request.state.request_id,
    )
    return _ok(request, {"profile": PrivacySanitizer.sanitize_profile_public(profile)})


@router.delete("/users/me", response_model=ApiEnvelope)
def delete_my_user_account(
    request: Request,
    user_id: str = Depends(require_user_id_for_delete),
) -> ApiEnvelope:
    result = _profile_service(request).delete_account(user_id, request_id=request.state.request_id)
    return _ok(request, result)


@router.get("/users/{user_id_or_handle}/profile", response_model=ApiEnvelope[UserProfileDetailDto])
def get_explorer_profile(
    user_id_or_handle: str,
    request: Request,
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _profile_service(request).get_profile_detail(user_id_or_handle, viewer_id=user_id),
    )


@router.get("/users/{handle}", response_model=ApiEnvelope)
def get_public_profile(
    handle: str,
    request: Request,
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _profile_service(request).get_profile_detail(handle, viewer_id=user_id),
    )


@router.post("/users/{user_id_or_handle}/follow", response_model=ApiEnvelope)
def follow_user(
    user_id_or_handle: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).follow(user_id, user_id_or_handle))


@router.delete("/users/{user_id_or_handle}/follow", response_model=ApiEnvelope)
def unfollow_user(
    user_id_or_handle: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).unfollow(user_id, user_id_or_handle))


@router.post("/users/{user_id_or_handle}/block", response_model=ApiEnvelope)
def block_user(
    user_id_or_handle: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).block(user_id, user_id_or_handle))


@router.delete("/users/{user_id_or_handle}/block", response_model=ApiEnvelope)
def unblock_user(
    user_id_or_handle: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).unblock(user_id, user_id_or_handle))


@router.get("/pulse/{post_id}/comments", response_model=ApiEnvelope)
def list_comments(
    post_id: str,
    request: Request,
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).list_comments(post_id, actor_id=user_id))


@router.post("/pulse/{post_id}/comments", response_model=ApiEnvelope)
def add_comment(
    post_id: str,
    body: CommentCreateRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).add_comment(user_id, post_id, body.body))


@router.delete("/pulse/{post_id}/comments/{comment_id}", response_model=ApiEnvelope)
def delete_comment(
    post_id: str,
    comment_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).delete_comment(user_id, post_id, comment_id))


@router.post("/users/me/push-token", response_model=ApiEnvelope)
def register_push_token(
    body: PushTokenRegisterRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _social_service(request).register_push_token(
            user_id,
            expo_push_token=body.expo_push_token,
            platform=body.platform,
        ),
    )


@router.delete("/users/me/push-token", response_model=ApiEnvelope)
def delete_push_token(
    body: PushTokenDeleteRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _social_service(request).delete_push_token(
            user_id,
            expo_push_token=body.expo_push_token,
        ),
    )


@router.get("/notifications", response_model=ApiEnvelope)
def list_notifications(
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).list_notifications(user_id))


@router.post("/notifications/read-all", response_model=ApiEnvelope)
def mark_notifications_read(
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).mark_all_notifications_read(user_id))


@router.post("/reports", response_model=ApiEnvelope)
def submit_report(
    body: ReportCreateRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _social_service(request).submit_report(
            user_id, body.target_kind, body.target_id, body.reason, body.details
        ),
    )


@router.post("/parties/join", response_model=ApiEnvelope)
def join_party(
    body: JoinPartyRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _social_service(request).join_party_by_code(user_id, body.invite_code))


@router.post("/pulse/{post_id}/kudos", response_model=ApiEnvelope)
def toggle_kudos(
    post_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _pulse_service(request).toggle_kudos(user_id, post_id))


@router.post("/quests/{quest_id}/bookmark", response_model=ApiEnvelope)
def toggle_bookmark(
    quest_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _pulse_service(request).toggle_bookmark(user_id, quest_id))


@router.get("/parties", response_model=ApiEnvelope)
def list_parties(request: Request) -> ApiEnvelope:
    return _ok(request, _party_service(request).list_parties())


@router.post("/parties", response_model=ApiEnvelope)
def create_party(
    body: CreatePartyRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _party_service(request).create_party(
            user_id=user_id,
            title=body.title,
            quest_id=body.quest_id,
            mode=body.mode,
        ),
    )


# --- Phase 2 Routes: Mystery Buddy, Nominations, Traveling Relics, Shadow Leagues ---


@router.get("/mystery", response_model=ApiEnvelope)
def get_mystery(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _mystery_service(request).get_state(user_id))


@router.post("/mystery/notes", response_model=ApiEnvelope)
def send_mystery_note(
    body: MysteryNoteRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _mystery_service(request).send_note(user_id, body.body))


@router.post("/mystery/advance", response_model=ApiEnvelope)
def advance_mystery(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _mystery_service(request).advance_stage(user_id))


@router.post("/mystery/repair", response_model=ApiEnvelope)
def repair_mystery(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _mystery_service(request).repair(user_id))


@router.get("/nominations", response_model=ApiEnvelope)
def list_nominations(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _nomination_service(request).list_mine(user_id))


@router.post("/nominations", response_model=ApiEnvelope)
def submit_nomination(
    body: SpotNominationRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _nomination_service(request).submit(
            user_id=user_id,
            name=body.name,
            region=body.region,
            access_type=body.access_type,
            recommended_hours=body.recommended_hours,
            rationale=body.rationale,
        ),
    )


@router.get("/relics", response_model=ApiEnvelope)
def list_relics(request: Request) -> ApiEnvelope:
    return _ok(request, _relic_service(request).list_relics())


@router.post("/relics/{relic_id}/stamp", response_model=ApiEnvelope)
def stamp_relic(
    relic_id: str,
    body: RelicStampRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _relic_service(request).stamp_relic(user_id=user_id, relic_id=relic_id, note=body.note))


@router.get("/leagues/me", response_model=ApiEnvelope)
def get_my_league(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _league_service(request).get_my_league(user_id))


# --- M2 Routes: Offline-First Trips & Simplified Polylines ---


@router.post("/trips", response_model=ApiEnvelope)
def create_trip(
    body: CreateTripRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _trip_service(request).create_trip(
            user_id=user_id,
            title=body.title,
            description=body.description,
            visibility=body.visibility,
            share_to_stories=body.share_to_stories,
            client_trip_id=body.client_trip_id,
        ),
    )


@router.post("/trips/{trip_id}/points/batch", response_model=ApiEnvelope)
def upload_trip_points_batch(
    trip_id: str,
    body: TripPointBatchRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    points = [
        TripPointInputData(
            seq=p.seq,
            recorded_at=p.recorded_at,
            lat=p.lat,
            lng=p.lng,
            elevation_m=p.elevation_m,
            accuracy_m=p.accuracy_m,
            speed_mps=p.speed_mps,
        )
        for p in body.points
    ]
    return _ok(
        request,
        _trip_service(request).ingest_points_batch(
            user_id=user_id,
            trip_id=trip_id,
            client_batch_id=body.client_batch_id,
            points=points,
        ),
    )


@router.post("/trips/{trip_id}/complete", response_model=ApiEnvelope[TripCompleteResponse])
def complete_trip(
    trip_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _trip_service(request).complete_trip(user_id=user_id, trip_id=trip_id))


@router.get("/trips/feed", response_model=ApiEnvelope[PaginatedTripsFeedResponse])
def get_trips_feed(
    request: Request,
    scope: str = Query(default="discover", pattern="^(following|discover|mine)$"),
    cursor: str | None = Query(default=None, max_length=256),
    limit: int | None = Query(default=None, ge=1, le=50),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=50),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    effective_limit = limit if limit is not None else page_size
    return _ok(
        request,
        _trip_service(request).list_feed(
            scope=scope,
            cursor=cursor,
            limit=effective_limit,
            page=page,
            page_size=page_size,
            viewer_id=user_id,
        ),
    )


@router.post("/trips/{trip_id}/like", response_model=ApiEnvelope)
def like_trip(
    trip_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    res, trip_owner_id, created = _trip_service(request).like_trip_with_meta(
        trip_id=trip_id,
        user_id=user_id,
    )
    if created and trip_owner_id != user_id:
        try:
            _social_service(request).notify_trip_like(
                actor_id=user_id,
                trip_id=trip_id,
                recipient_id=trip_owner_id,
            )
        except Exception as exc:  # noqa: BLE001
            get_logger("routes").warning(
                "post_commit_notification_failed",
                error_code="notification_side_effect_error",
                request_id=getattr(request.state, "request_id", ""),
                trip_id=trip_id,
                detail=str(exc),
            )
    return _ok(request, res)


@router.delete("/trips/{trip_id}/like", response_model=ApiEnvelope)
def unlike_trip(
    trip_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(request, _trip_service(request).unlike_trip(trip_id=trip_id, user_id=user_id))


@router.get("/trips/{trip_id}/comments", response_model=ApiEnvelope)
def list_trip_comments(
    trip_id: str,
    request: Request,
    cursor: str | None = Query(default=None, max_length=256),
    limit: int = Query(default=20, ge=1, le=50),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _trip_service(request).list_comments(
            trip_id=trip_id,
            viewer_id=user_id,
            cursor=cursor,
            limit=limit,
        ),
    )


@router.post("/trips/{trip_id}/comments", response_model=ApiEnvelope)
def add_trip_comment(
    trip_id: str,
    body: TripCommentCreateRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    res, trip_owner_id = _trip_service(request).add_comment_with_meta(
        trip_id=trip_id,
        user_id=user_id,
        body=body.body,
    )
    if trip_owner_id != user_id:
        try:
            _social_service(request).notify_trip_comment(
                actor_id=user_id,
                trip_id=trip_id,
                recipient_id=trip_owner_id,
                comment_id=str(res.get("id")) if isinstance(res, dict) and res.get("id") else None,
            )
        except Exception as exc:  # noqa: BLE001
            get_logger("routes").warning(
                "post_commit_notification_failed",
                error_code="notification_side_effect_error",
                request_id=getattr(request.state, "request_id", ""),
                trip_id=trip_id,
                detail=str(exc),
            )
    return _ok(request, res)


@router.delete("/comments/{comment_id}", response_model=ApiEnvelope)
def delete_trip_comment(
    comment_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _trip_service(request).delete_comment(
            comment_id=comment_id,
            user_id=user_id,
        ),
    )


@router.get("/trips/{trip_id}/gpx")
def export_trip_gpx(
    trip_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> Response:
    gpx_xml, filename = _trip_service(request).export_trip_gpx(
        trip_id=trip_id,
        user_id=user_id,
    )
    return Response(
        content=gpx_xml,
        media_type="application/gpx+xml",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


@router.get("/trips/{trip_id}", response_model=ApiEnvelope[TripDetailDto])
def get_trip_detail(
    trip_id: str,
    request: Request,
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(request, _trip_service(request).get_trip_detail(trip_id=trip_id, viewer_id=user_id))


@router.patch("/trips/{trip_id}", response_model=ApiEnvelope[TripDetailDto])
def update_trip_visibility(
    trip_id: str,
    body: UpdateTripRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _trip_service(request).update_trip_visibility(
            trip_id=trip_id,
            user_id=user_id,
            visibility=body.visibility,
            share_to_stories=body.share_to_stories,
        ),
    )


@router.delete("/trips/{trip_id}", response_model=ApiEnvelope)
def delete_trip(
    trip_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    return _ok(
        request,
        _trip_service(request).delete_trip(
            trip_id=trip_id,
            user_id=user_id,
        ),
    )


# --- M4 Routes: Direct Presigned Media Pipeline ---


@router.post("/media/presign", response_model=ApiEnvelope[MediaPresignResponse])
def presign_media_upload(
    body: MediaPresignRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    payload = _media_service(request).create_presigned_upload(
        store=request.app.state.store,
        object_store=_object_store(request),
        owner_user_id=user_id,
        content_type=body.content_type,
        size_bytes=body.size_bytes,
        trip_id=body.trip_id,
        spot_id=body.spot_id,
        captured_at=body.captured_at,
    )
    return _ok(request, payload)


@router.post(
    "/media/{media_id}/finalize",
    response_model=ApiEnvelope[MediaFinalizeResponse],
    status_code=status.HTTP_202_ACCEPTED,
)
async def finalize_media_upload(
    media_id: str,
    background_tasks: BackgroundTasks,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    asset, should_process = await asyncio.to_thread(
        _media_service(request).initiate_finalize,
        store=request.app.state.store,
        object_store=_object_store(request),
        owner_user_id=user_id,
        media_id=media_id,
    )
    if should_process:
        background_tasks.add_task(
            _media_processor(request).process_media,
            media_id,
            getattr(request.state, "request_id", ""),
        )
    return _ok(request, {"media_id": asset.id, "status": asset.status})


@router.get("/media/{media_id}", response_model=ApiEnvelope[MediaStatusResponse])
def get_media_status(
    media_id: str,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    payload = _media_service(request).get_media_asset_status(
        store=request.app.state.store,
        object_store=_object_store(request),
        owner_user_id=user_id,
        media_id=media_id,
    )
    return _ok(request, payload)
