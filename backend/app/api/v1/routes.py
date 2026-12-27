"""FastAPI /v1 route handlers (transport layer only)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Header, Query, Request

from app.api.v1.schemas import (
    ApiEnvelope,
    CheckInIntentRequest,
    CompleteCheckInRequest,
    CreatePartyRequest,
    LoginRequest,
    OnboardingRequest,
    SignupRequest,
)
from app.core.errors import AuthenticationError
from app.domain.constants import AVATAR_PRESETS, MACRO_REGIONS
from app.domain.models import QuestTrack
from app.domain.privacy import PrivacySanitizer
from app.domain.services import (
    AuthService,
    CheckInService,
    PartyService,
    ProfileService,
    PulseService,
    QuestService,
)

router = APIRouter(prefix="/v1", tags=["v1"])


def _ok(request: Request, data: Any) -> ApiEnvelope:
    return ApiEnvelope(ok=True, data=data, error=None, request_id=getattr(request.state, "request_id", ""))


def _auth_service(request: Request) -> AuthService:
    return request.app.state.auth_service


def _profile_service(request: Request) -> ProfileService:
    return request.app.state.profile_service


def _quest_service(request: Request) -> QuestService:
    return request.app.state.quest_service


def _check_in_service(request: Request) -> CheckInService:
    return request.app.state.check_in_service


def _pulse_service(request: Request) -> PulseService:
    return request.app.state.pulse_service


def _party_service(request: Request) -> PartyService:
    return request.app.state.party_service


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


@router.post("/auth/signup", response_model=ApiEnvelope)
def signup(body: SignupRequest, request: Request) -> ApiEnvelope:
    token, profile = _auth_service(request).signup(
        email=body.email,
        password=body.password,
        display_name=body.display_name,
        request_id=request.state.request_id,
    )
    return _ok(
        request,
        {
            "access_token": token,
            "profile": PrivacySanitizer.sanitize_profile_public(profile),
            "onboarding_completed": profile.onboarding_completed_at is not None,
        },
    )


@router.post("/auth/login", response_model=ApiEnvelope)
def login(body: LoginRequest, request: Request) -> ApiEnvelope:
    token, profile = _auth_service(request).login(email=body.email, password=body.password)
    return _ok(
        request,
        {
            "access_token": token,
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


@router.post("/profiles/onboarding", response_model=ApiEnvelope)
def complete_onboarding(
    body: OnboardingRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    profile = _profile_service(request).complete_onboarding(
        user_id=user_id,
        handle=body.handle,
        display_name=body.display_name,
        avatar_preset_id=body.avatar_preset_id,
        macro_region=body.macro_region,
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


@router.get("/me/export", response_model=ApiEnvelope)
def export_my_data(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    return _ok(request, _profile_service(request).export_my_data(user_id))


@router.delete("/me", response_model=ApiEnvelope)
def delete_my_account(request: Request, user_id: str = Depends(require_user_id)) -> ApiEnvelope:
    _profile_service(request).delete_account(user_id, request_id=request.state.request_id)
    return _ok(request, {"deleted": True})


@router.get("/quests", response_model=ApiEnvelope)
def list_quests(
    request: Request,
    track: QuestTrack | None = Query(default=None),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(request, _quest_service(request).list_quests(user_id=user_id, track=track))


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
def complete_check_in(
    body: CompleteCheckInRequest,
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ApiEnvelope:
    result = _check_in_service(request).complete_check_in(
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
        caption=body.caption,
        publish_to_pulse=body.publish_to_pulse,
        request_id=request.state.request_id,
    )
    return _ok(request, result)


@router.get("/pulse", response_model=ApiEnvelope)
def list_pulse(
    request: Request,
    scope: str = Query(default="global"),
    user_id: str | None = Depends(optional_user_id),
) -> ApiEnvelope:
    return _ok(request, _pulse_service(request).list_feed(user_id=user_id, scope=scope))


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
