"""Modular profile service package reusing canonical `trips.projection`."""

from __future__ import annotations

from app.domain.services import ProfileService
from app.domain.trips.projection import project_trip_feed_item

__all__ = ["ProfileService", "project_trip_feed_item"]
