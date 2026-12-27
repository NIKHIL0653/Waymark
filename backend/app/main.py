"""Waymark FastAPI application entrypoint."""

from __future__ import annotations

import time
import uuid
from typing import Any, Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.routes import router as v1_router
from app.core.config import Settings, get_settings
from app.core.errors import DomainError
from app.core.logging import configure_logging, get_logger, hash_user_id
from app.domain.media import MediaService
from app.domain.services import (
    AuthService,
    CheckInService,
    PartyService,
    ProfileService,
    PulseService,
    QuestService,
)
from app.infra.rate_limit import InMemorySlidingWindowRateLimiter
from app.infra.store import InMemoryStore


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    configure_logging(cfg.log_level, cfg.service_name)
    logger = get_logger("http")

    app = FastAPI(
        title="Waymark API",
        version=cfg.api_version,
        docs_url="/docs",
        redoc_url="/redoc",
    )

    store = InMemoryStore()
    media = MediaService(max_bytes=cfg.max_media_bytes)
    rate_limiter = InMemorySlidingWindowRateLimiter(
        max_requests=cfg.rate_limit_requests,
        window_seconds=cfg.rate_limit_window_seconds,
    )

    app.state.settings = cfg
    app.state.store = store
    app.state.rate_limiter = rate_limiter
    app.state.auth_service = AuthService(store, cfg)
    app.state.profile_service = ProfileService(store, cfg, media)
    app.state.quest_service = QuestService(store)
    app.state.check_in_service = CheckInService(store, cfg, media)
    app.state.pulse_service = PulseService(store)
    app.state.party_service = PartyService(store)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def observability_and_rate_limit(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        req_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
        request.state.request_id = req_id
        start = time.perf_counter()

        client_ip = request.client.host if request.client else "unknown"
        if request.url.path not in {"/healthz", "/readyz"} and not rate_limiter.allow(client_ip):
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            logger.warning(
                "request_rate_limited",
                request_id=req_id,
                method=request.method,
                path=request.url.path,
                status_code=429,
                latency_ms=latency_ms,
                error_code="rate_limited",
            )
            return JSONResponse(
                status_code=429,
                content={
                    "ok": False,
                    "data": None,
                    "error": {"code": "rate_limited", "message": "Too many requests. Please slow down."},
                    "request_id": req_id,
                },
                headers={"X-Request-ID": req_id},
            )

        response = await call_next(request)
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Request-ID"] = req_id
        user_id = getattr(request.state, "user_id", None)
        logger.info(
            "http_request",
            request_id=req_id,
            method=request.method,
            path=request.url.path,
            status_code=response.status_code,
            latency_ms=latency_ms,
            error_code="",
            user_id_hash=hash_user_id(user_id, cfg.log_hash_secret) if user_id else "",
        )
        return response

    @app.exception_handler(DomainError)
    async def domain_error_handler(request: Request, exc: DomainError) -> JSONResponse:
        req_id = getattr(request.state, "request_id", "")
        logger.warning(
            "domain_error",
            request_id=req_id,
            path=request.url.path,
            error_code=exc.code,
            status_code=exc.status_code,
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "ok": False,
                "data": None,
                "error": {"code": exc.code, "message": exc.message},
                "request_id": req_id,
            },
            headers={"X-Request-ID": req_id},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        req_id = getattr(request.state, "request_id", "")
        return JSONResponse(
            status_code=422,
            content={
                "ok": False,
                "data": None,
                "error": {"code": "validation_error", "message": "Invalid request payload."},
                "request_id": req_id,
            },
            headers={"X-Request-ID": req_id},
        )

    @app.get("/healthz", tags=["ops"])
    def healthz() -> dict[str, str]:
        return {"status": "ok", "service": cfg.service_name}

    @app.get("/readyz", tags=["ops"])
    def readyz() -> dict[str, Any]:
        return {
            "status": "ready",
            "service": cfg.service_name,
            "quests_loaded": len(store.quests),
            "badges_loaded": len(store.badges),
        }

    app.include_router(v1_router)
    return app


app = create_app()
