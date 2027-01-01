"""Waymark FastAPI application entrypoint."""

from __future__ import annotations

import asyncio
import os
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.routes import router as v1_router
from app.core.config import Settings, get_settings
from app.core.errors import DomainError
from app.core.logging import configure_logging, get_logger, hash_user_id
from app.domain.media import AsyncMediaProcessor, MediaService
from app.domain.phase2_services import (
    LeagueService,
    MysteryBuddyService,
    NominationService,
    RelicService,
)
from app.domain.quest_evaluation import (
    EvaluationResult,
    InMemoryQuestEvaluationRepository,
    PostGISQuestEvaluationRepository,
    QuestEvaluationRepository,
    QuestEvaluationService,
)
from app.domain.services import (
    AuthService,
    CheckInService,
    PartyService,
    ProfileService,
    PulseService,
    QuestService,
)
from app.domain.social_services import SocialService
from app.domain.trip_service import (
    InMemoryTripRepository,
    PostGISTripRepository,
    TripRepository,
    TripService,
)
from app.infra.push import ExpoPushNotifier, NoOpPushNotifier, PushNotifier
from app.infra.rate_limit import InMemorySlidingWindowRateLimiter
from app.infra.store import InMemoryStore


def _init_sentry_if_configured(cfg: Settings, logger: Any) -> None:
    if not cfg.sentry_dsn:
        return
    try:
        import sentry_sdk

        sentry_sdk.init(
            dsn=cfg.sentry_dsn,
            environment=cfg.env,
            release=cfg.api_version,
            traces_sample_rate=0.1,
            send_default_pii=False,
        )
        logger.info("sentry_initialized", env=cfg.env)
    except ImportError:
        logger.warning(
            "sentry_sdk_not_installed",
            detail="SENTRY_DSN is set but sentry-sdk is not installed; install extra [observability].",
        )


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    configure_logging(cfg.log_level, cfg.service_name)
    logger = get_logger("http")
    _init_sentry_if_configured(cfg, logger)

    db_store = None
    db_engine = None
    db_session_factory = None
    if cfg.database_url and cfg.env in {"staging", "production"}:
        from app.infra.database import create_db_engine, create_session_factory
        from app.infra.postgres import PostgresStore

        db_store = PostgresStore(cfg.database_url)
        db_engine = create_db_engine(cfg.database_url)
        db_session_factory = create_session_factory(db_engine)
    elif cfg.database_url and cfg.env != "test":
        from app.infra.database import create_db_engine, create_session_factory

        db_engine = create_db_engine(cfg.database_url)
        db_session_factory = create_session_factory(db_engine)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            if db_store is not None:
                db_store.close()
            if db_engine is not None:
                db_engine.dispose()

    is_prod = cfg.env == "production"
    app = FastAPI(
        title="Waymark API",
        version=cfg.api_version,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        lifespan=lifespan,
    )

    store = InMemoryStore()
    sqlite_store = None
    if db_store is not None:
        try:
            db_store.load_into(store)
        except Exception as exc:
            logger.error("postgres_load_failed", error_code="db_load_failed", detail=str(exc))
            raise RuntimeError("Failed to load state from PostgreSQL on startup.") from exc
    elif cfg.env != "test" and cfg.sqlite_path.strip():
        from app.infra.persistence import SQLitePersistence

        sqlite_store = SQLitePersistence(cfg.sqlite_path)
        sqlite_store.load_into(store)
    media = MediaService(
        max_bytes=cfg.max_media_bytes,
        max_presigned_bytes=cfg.max_presigned_media_bytes,
        presign_ttl_seconds=cfg.media_presign_ttl_seconds,
        raw_prefix=cfg.media_raw_prefix,
        processed_prefix=cfg.media_processed_prefix,
    )
    persist_lock = asyncio.Lock()
    rate_limiter = InMemorySlidingWindowRateLimiter(
        max_requests=cfg.rate_limit_requests,
        window_seconds=cfg.rate_limit_window_seconds,
    )
    auth_rate_limiter = InMemorySlidingWindowRateLimiter(
        max_requests=cfg.auth_rate_limit_requests,
        window_seconds=cfg.rate_limit_window_seconds,
    )
    presign_rate_limiter = InMemorySlidingWindowRateLimiter(
        max_requests=cfg.presign_rate_limit_requests,
        window_seconds=cfg.rate_limit_window_seconds,
    )
    comment_rate_limiter = InMemorySlidingWindowRateLimiter(
        max_requests=cfg.comment_rate_limit_requests,
        window_seconds=cfg.rate_limit_window_seconds,
    )
    report_rate_limiter = InMemorySlidingWindowRateLimiter(
        max_requests=cfg.report_rate_limit_requests,
        window_seconds=cfg.rate_limit_window_seconds,
    )

    app.state.settings = cfg
    app.state.store = store
    app.state.media = media
    app.state.sqlite_store = sqlite_store
    app.state.db = db_store
    app.state.db_engine = db_engine
    app.state.rate_limiter = rate_limiter
    is_hosted = cfg.env in {"staging", "production"} or bool(os.environ.get("K_SERVICE"))
    if cfg.resend_api_key.strip() and cfg.env != "test":
        from app.infra.email import ResendEmailSender

        email_sender: Any = ResendEmailSender(cfg.resend_api_key, cfg.email_from_address)
    elif is_hosted:
        from app.infra.email import UnconfiguredEmailSender

        logger.warning(
            "resend_api_key_missing",
            detail="Set RESEND_API_KEY in Cloud Run / GitHub Secrets so OTP emails are delivered.",
        )
        email_sender = UnconfiguredEmailSender()
    else:
        from app.infra.email import DevLogEmailSender

        email_sender = DevLogEmailSender(log_code=cfg.env in {"development", "test"})
    app.state.auth_service = AuthService(store, cfg, email_sender=email_sender)
    object_store = None
    if cfg.gcs_bucket_name and cfg.env in {"staging", "production"}:
        from app.infra.gcs import GCSMediaStore

        object_store = GCSMediaStore(cfg.gcs_bucket_name, cfg.gcp_project_id or None)
    elif cfg.env == "production":
        logger.warning(
            "gcs_not_configured_in_production",
            detail="Set GCS_BUCKET_NAME to keep photos out of DB/API payloads.",
        )
    if cfg.env == "production" and not cfg.database_url:
        logger.warning(
            "database_url_missing_in_production",
            detail="Set DATABASE_URL so state survives container restarts.",
        )
    def _persist_store_sync() -> None:
        if db_store is not None:
            db_store.save_from(store)
        elif sqlite_store is not None:
            sqlite_store.save_from(store)

    def _reload_store_sync() -> None:
        if db_store is not None:
            db_store.load_into(store)
        elif sqlite_store is not None:
            sqlite_store.load_into(store)

    has_persistent_store = db_store is not None or sqlite_store is not None
    app.state.object_store = object_store
    supabase_admin = None
    if cfg.env != "test" and cfg.supabase_url and cfg.supabase_service_role_key:
        from app.infra.supabase_admin import HttpSupabaseAdminClient

        supabase_admin = HttpSupabaseAdminClient(
            supabase_url=cfg.supabase_url,
            service_role_key=cfg.supabase_service_role_key,
        )
    app.state.supabase_admin = supabase_admin
    quest_eval_repo: QuestEvaluationRepository
    trip_repo: TripRepository
    if db_session_factory is not None:
        quest_eval_repo = PostGISQuestEvaluationRepository(db_session_factory)
        trip_repo = PostGISTripRepository(db_session_factory)
        logger.info("trip_repositories_wired", backend="postgis")
    else:
        quest_eval_repo = InMemoryQuestEvaluationRepository(store)
        trip_repo = InMemoryTripRepository(store)
        logger.info("trip_repositories_wired", backend="in_memory")
    app.state.media_processor = AsyncMediaProcessor(
        store=store,
        media_service=media,
        object_store=object_store,
        persist_lock=persist_lock,
        persist_fn=_persist_store_sync if has_persistent_store else None,
        reload_fn=_reload_store_sync if has_persistent_store else None,
        trip_repo=trip_repo,
    )
    app.state.profile_service = ProfileService(
        store,
        cfg,
        media,
        object_store=object_store,
        supabase_admin=supabase_admin,
        trip_repo=trip_repo,
        session_factory=db_session_factory,
    )
    app.state.quest_service = QuestService(store, session_factory=db_session_factory)
    logger.info(
        "quest_catalog_initialized",
        source="disk_catalog",
        quests_loaded=len(store.quests),
        badges_loaded=len(store.badges),
    )
    app.state.quest_evaluation_service = QuestEvaluationService(quest_eval_repo)
    app.state.trip_service = TripService(
        trip_repo,
        store,
        app.state.quest_evaluation_service,
        object_store=object_store,
        maptiler_api_key=cfg.maptiler_api_key,
    )
    app.state.profile_service._map_snapshot_url_resolver = (
        lambda trip: app.state.trip_service.resolve_map_snapshot_url(trip)
    )
    app.state.check_in_service = CheckInService(
        store,
        cfg,
        media,
        object_store=object_store,
        trip_repo=trip_repo,
        session_factory=db_session_factory,
    )
    app.state.pulse_service = PulseService(store, object_store=object_store)
    app.state.party_service = PartyService(store)
    app.state.mystery_service = MysteryBuddyService(store, cfg)
    app.state.nomination_service = NominationService(store)
    app.state.relic_service = RelicService(store)
    app.state.league_service = LeagueService(store)
    push_notifier: PushNotifier = (
        ExpoPushNotifier() if (cfg.expo_push_enabled and cfg.env != "test") else NoOpPushNotifier()
    )
    app.state.push_notifier = push_notifier
    app.state.social_service = SocialService(
        store,
        push_notifier=push_notifier,
        session_factory=db_session_factory,
    )

    class _BadgeNotificationHook:
        def on_quest_evaluated(self, result: EvaluationResult) -> None:
            for badge_id in result.newly_awarded_badge_ids:
                app.state.social_service.notify_badge_earned(
                    user_id=result.user_id,
                    badge_id=badge_id,
                    trip_id=result.trip_id,
                )

    app.state.quest_evaluation_service.register_hook(_BadgeNotificationHook())

    def _security_headers(req_id: str) -> dict[str, str]:
        headers = {
            "X-Request-ID": req_id,
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        }
        if cfg.env == "production":
            headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return headers

    @app.middleware("http")
    async def observability_and_rate_limit(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        req_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
        request.state.request_id = req_id
        start = time.perf_counter()

        forwarded = request.headers.get("X-Forwarded-For", "")
        # Behind Cloud Run/LB, take the rightmost proxy-appended IP (leftmost is client-spoofable).
        client_ip = (
            forwarded.split(",")[-1].strip()
            if forwarded
            else (request.client.host if request.client else "unknown")
        )
        path = request.url.path
        method = request.method
        is_auth_path = path.startswith("/v1/auth/")
        is_presign_path = path == "/v1/media/presign" and method == "POST"
        is_comment_write = path.endswith("/comments") and method == "POST"
        is_report_write = path == "/v1/reports" and method == "POST"
        is_limited = (
            path not in {"/health", "/healthz", "/readyz"}
            and (
                not rate_limiter.allow(client_ip)
                or (is_auth_path and not auth_rate_limiter.allow(f"auth:{client_ip}"))
                or (is_presign_path and not presign_rate_limiter.allow(f"presign:{client_ip}"))
                or (is_comment_write and not comment_rate_limiter.allow(f"comment:{client_ip}"))
                or (is_report_write and not report_rate_limiter.allow(f"report:{client_ip}"))
            )
        )
        if is_limited:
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
                headers=_security_headers(req_id),
            )

        should_persist = request.method in {"POST", "DELETE", "PUT", "PATCH"} and (
            db_store is not None or sqlite_store is not None
        )
        if should_persist:
            # Phase 0 temporary serialization: hold persist_lock across call_next, save_from,
            # and rollback load_into so concurrent mutating requests cannot interleave with a
            # rollback reload. Will be removed once InMemoryStore is replaced by per-request
            # PostgreSQL transactions in M1/M2.
            async with persist_lock:
                response = await call_next(request)
                if response.status_code < 400:
                    try:
                        if db_store is not None:
                            await asyncio.to_thread(db_store.save_from, store)
                        elif sqlite_store is not None:
                            await asyncio.to_thread(sqlite_store.save_from, store)
                    except Exception as exc:  # noqa: BLE001 - reload last durable state on any persistence failure
                        try:
                            if db_store is not None:
                                await asyncio.to_thread(db_store.load_into, store)
                            elif sqlite_store is not None:
                                await asyncio.to_thread(sqlite_store.load_into, store)
                        except Exception as reload_exc:  # noqa: BLE001 - still return 503 without masking failure
                            logger.critical(
                                "persistence_reload_failed",
                                request_id=req_id,
                                method=request.method,
                                path=request.url.path,
                                status_code=503,
                                error_code="db_reload_failed",
                                save_error=str(exc),
                                reload_error=str(reload_exc),
                            )
                        latency_ms = round((time.perf_counter() - start) * 1000, 2)
                        logger.error(
                            "persistence_save_failed",
                            request_id=req_id,
                            method=request.method,
                            path=request.url.path,
                            status_code=503,
                            latency_ms=latency_ms,
                            error_code="db_save_failed",
                            detail=str(exc),
                        )
                        return JSONResponse(
                            status_code=503,
                            content={
                                "ok": False,
                                "data": None,
                                "error": {
                                    "code": "db_save_failed",
                                    "message": "Could not persist changes. Please retry.",
                                },
                                "request_id": req_id,
                            },
                            headers=_security_headers(req_id),
                        )
        else:
            response = await call_next(request)
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        for header_name, header_val in _security_headers(req_id).items():
            response.headers[header_name] = header_val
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

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origin_list,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        req_id = getattr(request.state, "request_id", "") or uuid.uuid4().hex[:12]
        logger.error(
            "unhandled_exception",
            request_id=req_id,
            method=request.method,
            path=request.url.path,
            status_code=500,
            error_code="internal_error",
            detail=type(exc).__name__,
        )
        headers = _security_headers(req_id)
        origin = request.headers.get("origin")
        if origin and origin in cfg.cors_origin_list:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Vary"] = "Origin"
        return JSONResponse(
            status_code=500,
            content={
                "ok": False,
                "data": None,
                "error": {"code": "internal_error", "message": "An unexpected server error occurred."},
                "request_id": req_id,
            },
            headers=headers,
        )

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
        first = exc.errors()[0] if exc.errors() else None
        if first:
            loc = [str(part) for part in first.get("loc", ()) if part != "body"]
            field = loc[-1].replace("_", " ").capitalize() if loc else "Field"
            raw_msg = str(first.get("msg", "invalid value"))
            message = f"{field}: {raw_msg}" if field else raw_msg
        else:
            message = "Invalid request payload."
        return JSONResponse(
            status_code=422,
            content={
                "ok": False,
                "data": None,
                "error": {"code": "validation_error", "message": message},
                "request_id": req_id,
            },
            headers={"X-Request-ID": req_id},
        )

    @app.get("/health", tags=["ops"])
    @app.get("/healthz", tags=["ops"])
    def healthz() -> dict[str, str]:
        return {"status": "ok", "service": cfg.service_name}

    @app.get("/readyz", tags=["ops"])
    def readyz() -> dict[str, Any]:
        db_status = "in_memory"
        if db_store is not None:
            db_status = "ok" if db_store.ping() else "down"
        return {
            "status": "ready" if db_status != "down" else "degraded",
            "service": cfg.service_name,
            "db_status": db_status,
            "quests_loaded": len(store.quests),
            "badges_loaded": len(store.badges),
        }

    app.include_router(v1_router)
    return app


app = create_app()
