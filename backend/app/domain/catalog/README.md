# Waymark Declarative Quest & Badge Catalog

Add new badges to `data/badges.json` and quests to `data/quests.json`:

```json
// data/badges.json entry
{ "id": "bdg_my_hike", "slug": "bdg_my_hike", "name": "My Hike", "description": "Summit pin", "tier": "silver", "emblem_key": "mountain" }

// data/quests.json entry
{ "id": "q_my_hike", "slug": "my-hike", "title": "My Hike", "region": "Global", "difficulty": "moderate", "badge_id": "bdg_my_hike", "checkpoints": [{ "slug": "start", "name": "Trailhead", "lat": 32.25, "lng": 76.33, "radius_meters": 100 }] }
```

Seed idempotently into PostgreSQL/PostGIS:
```powershell
cd backend
uv run python -m app.cli.seed_catalog
```
