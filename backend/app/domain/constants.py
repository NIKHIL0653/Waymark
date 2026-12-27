"""Core domain constants shared across validation and OpenAPI."""

from __future__ import annotations

import re

HANDLE_PATTERN = re.compile(r"^[a-z0-9_]{3,20}$")

RESERVED_HANDLES: frozenset[str] = frozenset(
    {
        "admin",
        "administrator",
        "waymark",
        "support",
        "help",
        "system",
        "root",
        "api",
        "auth",
        "me",
        "moderator",
        "official",
        "staff",
    }
)

AVATAR_PRESETS: tuple[str, ...] = (
    "pine_compass",
    "amber_summit",
    "midnight_lantern",
    "ridge_owl",
    "fjord_wave",
    "sunset_cairn",
)

MACRO_REGIONS: tuple[str, ...] = (
    "Himachal Pradesh, IN",
    "Mumbai Metropolitan, IN",
    "Bengaluru, IN",
    "Lisbon, PT",
    "Kyoto, JP",
    "Pacific Northwest, US",
    "Alps, CH",
    "Global / Traveling",
)

EARTH_RADIUS_METERS = 6_371_000.0
