"""Phase 2 regression tests: Mystery Buddy, Nominations Safety Gate, Relics, Shadow Leagues."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.privacy import FORBIDDEN_PUBLIC_KEYS
from app.main import create_app


def _make_client_and_headers(email: str, handle: str) -> tuple[TestClient, dict[str, str]]:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-phase2-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-phase2-1234",
    )
    client = TestClient(create_app(settings))
    signup = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": "Gaurav"},
    )
    token = signup.json()["data"]["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    client.post(
        "/v1/profiles/onboarding",
        headers=headers,
        json={
            "handle": handle,
            "display_name": "Gaurav",
            "macro_region": "Himachal Pradesh, IN",
            "terrain_pref": "both",
        },
    )
    return client, headers


def test_mystery_buddy_note_token_gating_and_privacy() -> None:
    client, headers = _make_client_and_headers("mys@example.com", "mys_user")

    initial = client.get("/v1/mystery", headers=headers)
    assert initial.status_code == 200
    state = initial.json()["data"]
    assert not FORBIDDEN_PUBLIC_KEYS.intersection(state.keys())
    assert state["note_tokens"] == 1

    sent = client.post("/v1/mystery/notes", headers=headers, json={"body": "Cleared a ridge today."})
    assert sent.status_code == 200
    assert sent.json()["data"]["note_tokens"] == 0

    blocked = client.post("/v1/mystery/notes", headers=headers, json={"body": "Second note."})
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "note_token_required"

    adv = client.post("/v1/mystery/advance", headers=headers)
    assert adv.status_code == 200
    assert adv.json()["data"]["stage"] == 2

    repaired = client.post("/v1/mystery/repair", headers=headers)
    assert repaired.status_code == 200
    assert repaired.json()["data"]["stage"] == 0


def test_nomination_safety_gate_blocks_restricted_and_accepts_public() -> None:
    client, headers = _make_client_and_headers("nom@example.com", "nom_user")

    bad = client.post(
        "/v1/nominations",
        headers=headers,
        json={
            "name": "Private School Roof",
            "region": "Mumbai Metropolitan, IN",
            "access_type": "Public Outdoor",
            "rationale": "Cool view from the school gate",
        },
    )
    assert bad.status_code == 200
    assert bad.json()["data"]["status"] == "rejected_safety"

    good = client.post(
        "/v1/nominations",
        headers=headers,
        json={
            "name": "Marine Drive Sunrise Deck",
            "region": "Mumbai Metropolitan, IN",
            "access_type": "Public Outdoor",
            "recommended_hours": "Daylight Only",
            "rationale": "Open public promenade with wide sidewalk",
        },
    )
    assert good.status_code == 200
    assert good.json()["data"]["status"] == "pending_review"
    assert len(client.get("/v1/nominations", headers=headers).json()["data"]) == 2


def test_traveling_relic_chain_of_custody_and_shadow_league() -> None:
    client, headers = _make_client_and_headers("rel@example.com", "rel_user")

    relics = client.get("/v1/relics").json()["data"]
    assert relics == []

    league = client.get("/v1/leagues/me", headers=headers)
    assert league.status_code == 200
    standings = league.json()["data"]["standings"]
    assert any(m["is_me"] for m in standings)
    points_list = [m["points"] for m in standings]
    assert points_list == sorted(points_list, reverse=True)


def test_mystery_advance_blocked_in_production() -> None:
    settings = Settings.model_construct(
        env="production",
        app_secret_key="prod-secret-key-for-waymark-phase2-1234",
        log_hash_secret="prod-log-hash-secret-for-waymark-phase2-1234",
        gcs_bucket_name="",
        database_url="",
        sqlite_path="",
        cors_origins="https://nikhil0653.github.io",
    )
    client = TestClient(create_app(settings))
    signup = client.post(
        "/v1/auth/signup",
        json={"email": "p2prod@example.com", "password": "StrongPassword123!", "display_name": "Prod"},
    )
    headers = {"Authorization": f"Bearer {signup.json()['data']['access_token']}"}
    res = client.post("/v1/mystery/advance", headers=headers)
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "stage_advance_disabled"


def test_nomination_word_boundary_and_user_cap() -> None:
    client, headers = _make_client_and_headers("wb@example.com", "wb_user")

    safe = client.post(
        "/v1/nominations",
        headers=headers,
        json={
            "name": "Old Schoolhouse Cafe",
            "region": "Lisbon, PT",
            "access_type": "Public Indoor",
            "rationale": "Historic public bakery near Privateers Cove",
        },
    )
    assert safe.status_code == 200
    assert safe.json()["data"]["status"] == "pending_review"

    for i in range(19):
        ok = client.post(
            "/v1/nominations",
            headers=headers,
            json={"name": f"Public Overlook {i}", "region": "Lisbon, PT", "access_type": "Public Outdoor"},
        )
        assert ok.status_code == 200

    capped = client.post(
        "/v1/nominations",
        headers=headers,
        json={"name": "Public Overlook 20", "region": "Lisbon, PT", "access_type": "Public Outdoor"},
    )
    assert capped.status_code == 403
    assert capped.json()["error"]["code"] == "nomination_limit"


def test_check_in_uses_object_store_when_configured() -> None:
    import base64
    import io

    from PIL import Image

    class FakeObjectStore:
        def __init__(self) -> None:
            self.uploaded: list[str] = []
            self.deleted: list[str] = []

        def upload_webp(self, object_key: str, data: bytes) -> str:
            assert data[:4] == b"RIFF"
            self.uploaded.append(object_key)
            return object_key

        def get_signed_read_url(self, object_key: str, expires_minutes: int = 15) -> str:
            return f"https://storage.example/{object_key}?signed=1&exp={expires_minutes}"

        def delete_object(self, object_key: str) -> None:
            self.deleted.append(object_key)

    client, headers = _make_client_and_headers("gcs@example.com", "gcs_user")
    fake = FakeObjectStore()
    client.app.state.check_in_service._object_store = fake  # type: ignore[attr-defined]

    buf = io.BytesIO()
    Image.new("RGB", (32, 32), color=(10, 120, 80)).save(buf, format="JPEG")
    snap = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    nonce = intent.json()["data"]["nonce"]
    res = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "snap_base64_list": [snap],
        },
    )
    assert res.status_code == 200
    assert len(fake.uploaded) == 1
    stored_key = fake.uploaded[0]
    # Stored record holds the permanent object key, while responses return fresh signed URLs.
    assert client.app.state.store.gallery_snaps[0].image_data_url == stored_key
    assert res.json()["data"]["snaps_saved"][0]["image_data_url"].startswith("https://storage.example/snaps/")

    # Replayed / bad nonce must reject BEFORE uploading any media (zero orphan blobs).
    replayed = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "snap_base64_list": [snap],
        },
    )
    assert replayed.status_code == 403
    assert replayed.json()["error"]["code"] == "check_in_nonce_invalid"
    assert len(fake.uploaded) == 1

    # Deleting the account must purge public feed posts and gallery snaps.
    client.app.state.profile_service._object_store = fake  # type: ignore[attr-defined]
    client.app.state.pulse_service._object_store = fake  # type: ignore[attr-defined]
    board_before = client.get("/v1/me/board", headers=headers).json()["data"]
    assert board_before["gallery"][0]["image_data_url"].startswith("https://storage.example/snaps/")

    assert client.delete("/v1/me", headers=headers).status_code == 200
    assert not any(s.image_data_url == stored_key for s in client.app.state.store.gallery_snaps)
    assert not any(p.author_handle == "gcs_user" for p in client.app.state.store.pulse_posts)
    assert fake.deleted == [stored_key]


def test_gcs_media_store_calls_sdk_methods(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    import sys
    import types

    calls: list[tuple[str, object]] = []

    class FakeBlob:
        def __init__(self, key: str) -> None:
            self.key = key
            self.cache_control = ""

        def upload_from_string(self, data: bytes, content_type: str, timeout: int) -> None:
            calls.append(("upload", (self.key, content_type, len(data), timeout)))

        def generate_signed_url(self, version: str, expiration, method: str) -> str:  # type: ignore[no-untyped-def]
            calls.append(("sign", (self.key, version, method)))
            return f"https://gcs.example/{self.key}"

        def delete(self, timeout: int) -> None:
            calls.append(("delete", (self.key, timeout)))
            raise RuntimeError("404 Not Found")

    class FakeBucket:
        def blob(self, key: str) -> FakeBlob:
            return FakeBlob(key)

    class FakeClient:
        def __init__(self, project=None) -> None:  # type: ignore[no-untyped-def]
            self._credentials = None
            calls.append(("init", project))

        def bucket(self, name: str) -> FakeBucket:
            calls.append(("bucket", name))
            return FakeBucket()

    fake_storage = types.SimpleNamespace(Client=FakeClient)
    fake_cloud = types.SimpleNamespace(storage=fake_storage)
    fake_google = types.SimpleNamespace(cloud=fake_cloud)
    monkeypatch.setitem(sys.modules, "google", fake_google)
    monkeypatch.setitem(sys.modules, "google.cloud", fake_cloud)
    monkeypatch.setitem(sys.modules, "google.cloud.storage", fake_storage)

    from app.infra.gcs import GCSMediaStore

    store = GCSMediaStore("waymark-bucket", "proj-1")
    assert store.upload_webp("snaps/u1/a.webp", b"RIFFdata") == "snaps/u1/a.webp"
    assert store.get_signed_read_url("snaps/u1/a.webp") == "https://gcs.example/snaps/u1/a.webp"
    store.delete_object("snaps/u1/a.webp")  # 404 ignored cleanly
    assert ("upload", ("snaps/u1/a.webp", "image/webp", 8, 10)) in calls
    assert ("sign", ("snaps/u1/a.webp", "v4", "GET")) in calls
    assert ("delete", ("snaps/u1/a.webp", 10)) in calls


def test_gcs_media_store_iam_signing_on_cloud_run_adc(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    import sys
    import types

    refreshed: list[bool] = []
    requested_scopes: list[list[str] | None] = []
    sign_kwargs: list[dict[str, object]] = []

    class FakeCreds:
        valid = False
        service_account_email = "runner@proj.iam.gserviceaccount.com"
        token: str | None = None

        def refresh(self, req: object) -> None:
            refreshed.append(True)
            self.token = "ya29.scoped-token"
            self.valid = True

    def fake_default(scopes=None):  # type: ignore[no-untyped-def]
        requested_scopes.append(list(scopes) if scopes is not None else None)
        return FakeCreds(), "proj-1"

    class FakeBlob:
        def generate_signed_url(self, **kwargs: object) -> str:
            sign_kwargs.append(kwargs)
            return "https://gcs.example/signed-iam"

    class FakeBucket:
        def blob(self, key: str) -> FakeBlob:
            return FakeBlob()

    class FakeClient:
        def __init__(self, project=None) -> None:  # type: ignore[no-untyped-def]
            self._credentials = FakeCreds()

        def bucket(self, name: str) -> FakeBucket:
            return FakeBucket()

    fake_storage = types.SimpleNamespace(Client=FakeClient)
    fake_cloud = types.SimpleNamespace(storage=fake_storage)
    fake_requests = types.SimpleNamespace(Request=lambda: object())
    fake_transport = types.SimpleNamespace(requests=fake_requests)
    fake_auth = types.SimpleNamespace(default=fake_default, transport=fake_transport)
    fake_google = types.SimpleNamespace(cloud=fake_cloud, auth=fake_auth)
    monkeypatch.setitem(sys.modules, "google", fake_google)
    monkeypatch.setitem(sys.modules, "google.cloud", fake_cloud)
    monkeypatch.setitem(sys.modules, "google.cloud.storage", fake_storage)
    monkeypatch.setitem(sys.modules, "google.auth", fake_auth)
    monkeypatch.setitem(sys.modules, "google.auth.transport", fake_transport)
    monkeypatch.setitem(sys.modules, "google.auth.transport.requests", fake_requests)

    from app.infra.gcs import GCSMediaStore

    store = GCSMediaStore("waymark-bucket", "proj-1")
    put_url = store.generate_presigned_put_url("raw/u1/a.jpg", "image/jpeg", max_bytes=1024)
    get_url = store.get_signed_read_url("snaps/u1/a.webp")
    assert put_url == "https://gcs.example/signed-iam"
    assert get_url == "https://gcs.example/signed-iam"
    assert requested_scopes == [["https://www.googleapis.com/auth/cloud-platform"]]
    assert refreshed == [True]
    assert sign_kwargs[0]["method"] == "PUT"
    assert sign_kwargs[0]["service_account_email"] == "runner@proj.iam.gserviceaccount.com"
    assert sign_kwargs[0]["access_token"] == "ya29.scoped-token"
    assert sign_kwargs[1]["method"] == "GET"
    assert sign_kwargs[1]["service_account_email"] == "runner@proj.iam.gserviceaccount.com"
    assert sign_kwargs[1]["access_token"] == "ya29.scoped-token"
