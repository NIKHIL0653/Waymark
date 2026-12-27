"""Strict Pydantic v2 request/response schemas and API envelope."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from app.domain.models import PulseVisibility, TerrainPref


class ApiEnvelope(BaseModel):
    ok: bool
    data: Any | None = None
    error: dict[str, str] | None = None
    request_id: str


class SignupRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=40)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=1, max_length=128)


class OnboardingRequest(BaseModel):
    handle: str = Field(min_length=3, max_length=24)
    display_name: str = Field(min_length=1, max_length=40)
    avatar_preset_id: str = "pine_compass"
    macro_region: str = "Global / Traveling"
    terrain_pref: TerrainPref = "both"
    bio: str = Field(default="", max_length=160)
    pulse_visibility: PulseVisibility = "public_buffered"
    avatar_base64: str | None = None


class CheckInIntentRequest(BaseModel):
    quest_id: str = Field(min_length=1)
    spot_id: str = Field(min_length=1)


class CompleteCheckInRequest(BaseModel):
    nonce: str = Field(min_length=8)
    quest_id: str = Field(min_length=1)
    spot_id: str = Field(min_length=1)
    lat: float = Field(default=0.0, ge=-90.0, le=90.0)
    lng: float = Field(default=0.0, ge=-180.0, le=180.0)
    accuracy_meters: float = Field(default=12.0, ge=0.0, le=500.0)
    is_mock_location: bool = False
    simulate_at_spot: bool = False
    snap_base64: str | None = None
    snap_base64_list: list[str] = Field(default_factory=list, max_length=3)
    caption: str = Field(default="", max_length=200)
    publish_to_pulse: bool = True


class CreatePartyRequest(BaseModel):
    title: str = Field(min_length=2, max_length=50)
    quest_id: str = Field(min_length=1)
    mode: Literal["async_relay", "together"] = "async_relay"
