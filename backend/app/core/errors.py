"""Typed domain exceptions mapped cleanly at the HTTP boundary."""

from __future__ import annotations


class DomainError(Exception):
    """Base typed error for all domain failures."""

    code: str = "domain_error"
    status_code: int = 400

    def __init__(self, message: str, *, code: str | None = None, status_code: int | None = None) -> None:
        super().__init__(message)
        self.message = message
        if code is not None:
            self.code = code
        if status_code is not None:
            self.status_code = status_code


class AuthenticationError(DomainError):
    code = "unauthorized"
    status_code = 401


class ForbiddenError(DomainError):
    code = "forbidden"
    status_code = 403


class NotFoundError(DomainError):
    code = "not_found"
    status_code = 404


class ConflictError(DomainError):
    code = "conflict"
    status_code = 409


class ValidationDomainError(DomainError):
    code = "validation_error"
    status_code = 422


class RateLimitError(DomainError):
    code = "rate_limited"
    status_code = 429


class HandleTakenError(ConflictError):
    code = "handle_taken"


class GeofenceMissedError(ValidationDomainError):
    code = "geofence_missed"


class MockLocationError(ForbiddenError):
    code = "mock_location_rejected"


class NonceInvalidError(ForbiddenError):
    code = "check_in_nonce_invalid"


class MediaValidationError(ValidationDomainError):
    code = "media_invalid"
