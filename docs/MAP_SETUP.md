# Map Setup & Operations Guide (MapLibre + MapTiler)

Waymark uses **MapLibre (`maplibre-gl`)** to render **MapTiler** light-mode vector tiles on web, with **`RoutePolyline`** (lightweight SVG) for scrolling feeds, Share Studio, Expo Go, and automatic fallback when map configuration is missing or quota/network errors occur.

---

## 1. MapTiler Account & Key Setup

1. Sign up or log in at **https://cloud.maptiler.com** (Free tier — no credit card required for starter usage).
2. Under **Maps**, pick a clean light-mode style for Waymark's Strava-style aesthetic:
   - Recommended: **`streets-v2-light`** (`https://api.maptiler.com/maps/streets-v2-light/style.json?key={key}`)
   - Minimal alternative: **`dataviz-light`** (`https://api.maptiler.com/maps/dataviz-light/style.json?key={key}`)
3. Under **API keys**, create or edit a key and configure **restrictions**:
   - **Allowed HTTP Origins (Web — bare hostnames only, no `https://` or `/*`):**
     - `nikhil0653.github.io`
     - `localhost`
     - `127.0.0.1`
   - **Mobile app key (separate key when shipping native builds):**
     - Leave Allowed HTTP Origins empty and restrict via `Allowed user-agent header` when putting the key in EAS secrets (`com.waymark.app`).

---

## 2. Environment Variables (No Backend / Cloud Run Changes)

These are **public client build-time variables** (`EXPO_PUBLIC_*`). **Never commit `.env` files** and **never hardcode keys in source code**. No backend, database, or Cloud Run Secret Manager changes are required.

| Variable | Description | Example |
|---|---|---|
| `EXPO_PUBLIC_MAPTILER_KEY` | Restricted MapTiler API key | *(from MapTiler Cloud)* |
| `EXPO_PUBLIC_MAP_STYLE_URL` | Optional style URL override (supports `{key}`) | `https://api.maptiler.com/maps/streets-v2-light/style.json?key={key}` |

Where to set them:
- **Local development:** `mobile/.env` (copy from `mobile/.env.example`).
- **GitHub Pages deploy:** GitHub repo → **Settings → Secrets and variables → Actions** (pass into the web export step).
- **EAS native builds:** `eas.json` / Expo Dashboard environment secrets per profile (`development`, `preview`, `production`).

If `EXPO_PUBLIC_MAPTILER_KEY` (and `EXPO_PUBLIC_MAP_STYLE_URL`) are left empty, Waymark **cleanly falls back to SVG `RoutePolyline`** everywhere with zero broken screens or console errors.

---

## 3. Free-Tier Credit Protection & Monitoring

Waymark is engineered to minimize MapTiler map loads and tile requests:
- **Mount once, update in place:** `LiveMapView.web.tsx` updates routes, endpoints, checkpoints, selected location, and user location via GeoJSON `source.setData(...)`. It never destroys/recreates the map on GPS ticks or React re-renders.
- **Strict unmount cleanup:** Always calls `map.remove()`, removes `webglcontextlost` listeners, and clears debounced camera timers.
- **Scrolling feeds stay SVG-only:** `PulseScreen` (Feed), `BoardScreen` (Profile → Activities), and `ExplorerProfileModal` use `RoutePolyline` (0 WebGL map loads).
- **Share Studio stays capture-safe:** `ShareCardTemplates` and `shareStudio.web.ts` use vector-only rendering (0 WebGL maps, 0 external tile fetches).
- **Static previews:** `RouteMapPreview` mounts MapLibre with `interactive={false}` so pan/zoom never fetches extra tiles.
- **Clamped zoom & debounced camera:** `minZoom = 3`, `maxZoom = 17`, `fitBounds`/`easeTo` debounced by `350ms`, and camera updates paused when `document.hidden` is true.
- **No cache-busting params:** Style URLs remain static so browser HTTP caching works normally.

**What to monitor in MapTiler Cloud:**
- Monthly **Map loads / Sessions** and **Tile requests**
- HTTP **403** spikes (origin restriction mismatch) or **429** spikes (rate/quota hit)
- If quota is hit or a key is missing, `LiveMapView.web.tsx` catches the error and falls back cleanly to `RoutePolyline`.

---

## 4. Native Build Step (Optional — When Shipping iOS/Android Maps)

Currently `mobile/src/components/ui/LiveMapView.native.tsx` uses `RoutePolyline` so Expo Go continues to work with zero native rebuilds. When you are ready to enable native MapLibre vector maps on iOS/Android:

1. Install the native package (requires a custom dev client; **Expo Go does not include custom native map modules**):
   ```bash
   cd mobile
   npx expo install @maplibre/maplibre-react-native
   ```
2. Add `"@maplibre/maplibre-react-native"` to `plugins` in `mobile/app.json`.
3. Generate native projects and build a dev/production client:
   ```bash
   npx expo prebuild --clean
   eas build --profile development --platform ios
   eas build --profile development --platform android
   ```
4. Replace the body of `LiveMapView.native.tsx` using `@maplibre/maplibre-react-native` (`MapView`, `ShapeSource`, `LineLayer`, `CircleLayer`) while preserving the shared `LiveMapViewProps` interface in `LiveMapView.types.ts`.

---

## 5. Verification Checklist

- [ ] **Active GPS recording (`CheckInModal` → `LiveMapView`):** Live path traces smoothly in `#5848CC`, blue dot updates via `setData`, zero tile flashing or map remounts.
- [ ] **Explore / Quests selection:** Selecting a quest/spot with 0 route points centers smoothly (`easeTo`) on the selected pin + checkpoint geofence ring.
- [ ] **Past activity `Trip Detail`:** Renders full `detail_polyline` path cleanly inside static `RouteMapPreview` (`interactive={false}`).
- [ ] **Main Feed & Profile → Activities:** Render crisp, fast SVG `RoutePolyline` previews (0 WebGL/MapLibre instances).
- [ ] **Share Studio (`captureRef` / Web PNG export):** Exports cleanly with vector route artwork and zero external tile fetches.
- [ ] **Missing key / offline fallback:** Clearing `EXPO_PUBLIC_MAPTILER_KEY` falls back cleanly to `RoutePolyline` with no blank white screens.
