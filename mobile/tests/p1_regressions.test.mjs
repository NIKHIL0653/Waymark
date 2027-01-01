import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { shouldKeepPoint } from '../src/services/gpsFilter.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(__dirname, '..');

function readMobileFile(relPath) {
  return fs.readFileSync(path.join(mobileRoot, relPath), 'utf8');
}

// P1 #1: Duplicate GPS watcher & inline onAddRoutePoint prop
test('P1 #1: CheckInModal removes duplicate GPS watcher and App.tsx removes inline onAddRoutePoint', () => {
  const appSrc = readMobileFile('App.tsx');
  const modalSrc = readMobileFile('src/screens/CheckInModal.tsx');

  assert.doesNotMatch(appSrc, /onAddRoutePoint=/);
  assert.doesNotMatch(modalSrc, /onAddRoutePoint/);
  assert.doesNotMatch(modalSrc, /Location\.watchPositionAsync/);
  assert.doesNotMatch(modalSrc, /navigator\.geolocation\.watchPosition/);
});

// P1 #2: Cross-user background GPS leak & pinned paused trip
test('P1 #2: locationTask queries recording-only trips and App.tsx stops tracking on user change/logout', () => {
  const gpsStoreSrc = readMobileFile('src/services/gpsStore.native.ts');
  const locationTaskSrc = readMobileFile('src/tasks/locationTask.native.ts');
  const appSrc = readMobileFile('App.tsx');

  assert.match(gpsStoreSrc, /export async function getRecordingLocalTrip/);
  assert.match(gpsStoreSrc, /WHERE status = 'recording'/);
  assert.match(gpsStoreSrc, /WHERE owner_user_id = \? AND status = 'recording'/);

  assert.match(locationTaskSrc, /getRecordingLocalTrip\(\)/);
  assert.doesNotMatch(locationTaskSrc, /getActiveLocalTrip\(/);

  assert.match(appSrc, /prevOwnerId !== null && prevOwnerId !== currentOwnerId/);
  assert.match(appSrc, /stopTripLocationTracking\(\)/);
});

// P1 #3: finishTripAndSync handles in-flight sync without spurious error
test('P1 #3: syncLocalTrip marks in-flight sync as deferredInFlight and finishTripAndSync returns pending_complete', () => {
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');

  assert.match(tripSyncSrc, /deferredInFlight\?:\s*boolean/);
  assert.match(
    tripSyncSrc,
    /if\s*\(isSyncing\)\s*\{[\s\S]*?return\s*\{\s*completed:\s*false,\s*unsyncedCount:\s*currentUnsynced,\s*deferredInFlight:\s*true\s*\};\s*\}/,
  );
  assert.match(
    tripSyncSrc,
    /if\s*\(result\.deferredOffline\s*\|\|\s*result\.deferredInFlight\)\s*\{\s*return\s*\{\s*status:\s*'pending_complete'\s*\};\s*\}/,
  );
});

// P1 #4: shouldKeepPoint validates finiteness & lat/lng bounds
test('P1 #4: shouldKeepPoint rejects non-finite or out-of-bounds coordinates and timestamps', () => {
  const base = {
    lat: 12.9716,
    lng: 77.5946,
    recordedAtMs: 1_700_000_000_000,
    accuracyM: 10,
  };

  assert.equal(shouldKeepPoint(null, { ...base, lat: Number.NaN }), false);
  assert.equal(shouldKeepPoint(null, { ...base, lat: Number.POSITIVE_INFINITY }), false);
  assert.equal(shouldKeepPoint(null, { ...base, lat: -90.1 }), false);
  assert.equal(shouldKeepPoint(null, { ...base, lat: 90.1 }), false);

  assert.equal(shouldKeepPoint(null, { ...base, lng: Number.NaN }), false);
  assert.equal(shouldKeepPoint(null, { ...base, lng: Number.NEGATIVE_INFINITY }), false);
  assert.equal(shouldKeepPoint(null, { ...base, lng: -180.1 }), false);
  assert.equal(shouldKeepPoint(null, { ...base, lng: 180.1 }), false);

  assert.equal(shouldKeepPoint(null, { ...base, recordedAtMs: Number.NaN }), false);
  assert.equal(shouldKeepPoint(null, { ...base, recordedAtMs: Number.POSITIVE_INFINITY }), false);

  assert.equal(shouldKeepPoint(null, { ...base, lat: -90, lng: -180 }), true);
  assert.equal(shouldKeepPoint(null, { ...base, lat: 90, lng: 180 }), true);
  assert.equal(shouldKeepPoint(null, base), true);
});

// P1 #5: Trip request DTOs re-exported from ApiSchemas
test('P1 #5: domain.ts re-exports trip request DTOs from ApiSchemas', () => {
  const domainSrc = readMobileFile('src/types/domain.ts');

  assert.match(domainSrc, /export type TripVisibility = ApiSchemas\['CreateTripRequest'\]\['visibility'\];/);
  assert.match(domainSrc, /export type CreateTripRequestDto = ApiSchemas\['CreateTripRequest'\];/);
  assert.match(domainSrc, /export type TripPointInputDto = ApiSchemas\['TripPointInput'\];/);
  assert.match(domainSrc, /export type TripPointBatchRequestDto = ApiSchemas\['TripPointBatchRequest'\];/);
});

// P1 #6: userLocation tracks live SQLite routePoints during recording
test('P1 #6: CheckInModal prefers routePoints over initial lastCoords while recording', () => {
  const modalSrc = readMobileFile('src/screens/CheckInModal.tsx');

  assert.match(
    modalSrc,
    /const userLocation:\s*RoutePoint \| null =\s*recording && routePoints\.length > 0\s*\?\s*routePoints\[routePoints\.length - 1\]\s*:\s*lastCoords/,
  );
});

// P1 #7: App.tsx clears recording UI state and pauses SQLite trip on logout / account switch
test('P1 #7: App.tsx pauses active SQLite trip and calls resetSession when active user changes or logs out', () => {
  const appSrc = readMobileFile('App.tsx');

  assert.match(appSrc, /const resetSession = useCallback\(/);
  assert.match(appSrc, /activeLocalTripIdRef\.current = activeLocalTripId;/);
  assert.match(
    appSrc,
    /if \(prevOwnerId !== null && prevOwnerId !== currentOwnerId\) \{[\s\S]*?stopTripLocationTracking\(\);[\s\S]*?updateLocalTripStatus\(tripIdToPause, 'paused'\)[\s\S]*?getRecordingLocalTrip\(prevOwnerId\)[\s\S]*?resetSession\(\);\s*\}/,
  );
});

// P1 #8: deferredInFlight emits pending_complete and skips immediate flush after error termination
test('P1 #8: tripSync emits pending_complete and only flushes after non-error in-flight sync', () => {
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');

  assert.match(tripSyncSrc, /let pendingFlushRequested = false;/);
  assert.match(tripSyncSrc, /let terminatedWithError = false;/);
  assert.match(tripSyncSrc, /if \(isPermanentClientError\(err\) \|\| attempt >= MAX_BACKOFF_RETRIES\) \{\s*terminatedWithError = true;/);
  assert.match(tripSyncSrc, /if \(isSyncing\) \{\s*pendingFlushRequested = true;/);
  assert.match(
    tripSyncSrc,
    /if \(options\?\.completeAfterSync \|\| trip\.status === 'pending_complete'\) \{\s*emitStatus\(\{\s*state: 'pending_complete'/,
  );
  assert.match(
    tripSyncSrc,
    /finally \{\s*isSyncing = false;\s*if \(pendingFlushRequested\) \{\s*pendingFlushRequested = false;\s*if \(!terminatedWithError && activeOwnerUserId && activeAuthToken && isOnline\) \{\s*void flushAllPendingTrips\(\);\s*\}\s*\}\s*\}/,
  );
});

// P1 #9: CheckInModal keeps accuracy/coords synced with latest accepted SQLite point during recording
test('P1 #9: CheckInModal updates lastCoords from getLatestAcceptedPoint and submits effectiveCoords', () => {
  const gpsStoreSrc = readMobileFile('src/services/gpsStore.native.ts');
  const modalSrc = readMobileFile('src/screens/CheckInModal.tsx');

  assert.match(gpsStoreSrc, /export async function getLatestAcceptedPoint/);
  assert.match(modalSrc, /const latest = await getLatestAcceptedPoint\(activeLocalTripId\);/);
  assert.match(modalSrc, /const effectiveCoords =[\s\S]*?recording && routePoints\.length > 0/);
  assert.match(modalSrc, /effectiveCoords\?\.accuracyMeters \?\? 0/);
  assert.match(modalSrc, /coords: effectiveCoords \?\? undefined/);
});

// M5.5: Tightened accuracy threshold (25m) and indoor/roof spike guard without trimming endpoints
test('M5.5: shouldKeepPoint enforces 25m accuracy cap and rejects multipath speed spikes', () => {
  const start = {
    lat: 12.9716,
    lng: 77.5946,
    recordedAtMs: 1_700_000_000_000,
    accuracyM: 25,
  };

  // Start point at exactly 25m accuracy is kept (never trimmed)
  assert.equal(shouldKeepPoint(null, start), true);
  // 26m accuracy is discarded
  assert.equal(shouldKeepPoint(null, { ...start, accuracyM: 26 }), false);

  // Sudden ~111m jump in 2 seconds (~55 m/s > 12 m/s) is rejected as a spike
  const spike = {
    lat: 12.9726,
    lng: 77.5946,
    recordedAtMs: 1_700_000_002_000,
    accuracyM: 12,
  };
  assert.equal(shouldKeepPoint(start, spike), false);

  // Legitimate ~111m walk in 60 seconds (~1.85 m/s) is kept
  const validWalk = {
    lat: 12.9726,
    lng: 77.5946,
    recordedAtMs: 1_700_000_060_000,
    accuracyM: 12,
  };
  assert.equal(shouldKeepPoint(start, validWalk), true);
});

// P1 #1/#2/#3: BoardScreen uses server-side scope=mine without client-side handle filtering
test('M5.5 P1 #1: BoardScreen uses scope=mine, uses feed_polyline, and surfaces tripsError', () => {
  const boardSrc = readMobileFile('src/screens/BoardScreen.tsx');
  const viewSrc = readMobileFile('src/features/profile/ProfileView.tsx');
  assert.match(boardSrc, /\/v1\/trips\/feed\?scope=mine&limit=20/);
  assert.doesNotMatch(boardSrc, /items\.filter\(\(t\) => t\.author_handle === profile\.handle\)/);
  assert.match(boardSrc, /setTripsError\(/);
  assert.match(boardSrc, /tripsError=\{tripsError\}/);
  assert.match(boardSrc, /onRetryTrips=\{loadCompletedTrips\}/);
  assert.match(viewSrc, /<ErrorBanner message=\{tripsError\} onRetry=\{onRetryTrips\} \/>/);
  assert.doesNotMatch(boardSrc, /trip\.detail_polyline/);
  assert.doesNotMatch(viewSrc, /trip\.detail_polyline/);
});

// P1 #2: Generated OpenAPI types include trip DTOs and domain.ts aliases them
test('M5.5 P1 #2: domain.ts aliases regenerated OpenAPI trip DTOs', () => {
  const domainSrc = readMobileFile('src/types/domain.ts');
  const genSrc = readMobileFile('src/types/api.generated.ts');
  assert.match(domainSrc, /export type TripFeedItemDto = ApiSchemas\['TripFeedItemDto'\];/);
  assert.match(domainSrc, /export type TripDetailDto = ApiSchemas\['TripDetailDto'\];/);
  assert.match(domainSrc, /export type TripCompleteResponseDto = ApiSchemas\['TripCompleteResponse'\];/);
  assert.match(domainSrc, /export type TripFeedResponseDto = ApiSchemas\['PaginatedTripsFeedResponse'\];/);
  assert.match(genSrc, /PaginatedTripsFeedResponse:/);
  assert.match(genSrc, /TripFeedItemDto:/);
  assert.match(genSrc, /TripDetailDto:/);
  assert.match(genSrc, /duration_seconds\?: number \| null;/);
});

// P1 #3: TripDetailModal formats duration_seconds instead of ended_bucket
test('M5.5 P1 #3: TripDetailModal formats duration_seconds and never uses ended_bucket as duration', () => {
  const detailSrc = readMobileFile('src/screens/TripDetailModal.tsx');
  assert.match(detailSrc, /formatDurationSeconds\(durationSeconds\)/);
  assert.doesNotMatch(detailSrc, /durationLabel\s*=\s*trip\?\.ended_bucket/);
});

// P1 #4: ShareStudioModal disables draw animation to avoid captureRef race
test('M5.5 P1 #4: ShareStudioModal renders ShareCardTemplate with animated={false}', () => {
  const studioSrc = readMobileFile('src/components/share/ShareStudioModal.tsx');
  assert.match(studioSrc, /<ShareCardTemplate[\s\S]*?animated=\{false\}/);
});

// M6 P1 #1: updateProfile must never silently fall back to local mock when !current.token
test('M6 P1 #1: AuthContext.updateProfile gates local fallback on current.demoMode only', () => {
  const ctxSrc = readMobileFile('src/context/AuthContext.tsx');
  assert.doesNotMatch(ctxSrc, /if \(current\.demoMode \|\| !current\.token\)/);
  assert.match(ctxSrc, /if \(!current\.token\) \{\s*throw new Error\(/);
});

// M6 P1 #4: ProfileView preserves the More profile sub-tab and account controls
test('M6 P1 #4: BoardScreen preserves More sub-tab with Export my data, Sign out, and Delete account', () => {
  const boardSrc = readMobileFile('src/features/profile/ProfileView.tsx');
  assert.match(boardSrc, /\['more',\s*'More',\s*Menu\]/);
  assert.match(boardSrc, /subTab === 'more'/);
  assert.match(boardSrc, /Export my data/);
  assert.match(boardSrc, /Sign out/);
  assert.match(boardSrc, /Delete account/);
});

// M6 P1 #3: BoardScreen Export my data must await exportMyData() and share or download JSON
test('M6 P1 #3: BoardScreen shares exportMyData() JSON payload with web download fallback', () => {
  const boardSrc = readMobileFile('src/screens/BoardScreen.tsx');
  assert.match(boardSrc, /void exportMyData\(\)\s*\.then\(\(payload\) =>/);
  assert.match(boardSrc, /Share\.share\(\{\s*message:\s*payload,\s*title:\s*'Waymark data export'\s*\}\)/);
  assert.match(boardSrc, /anchor\.download\s*=\s*'waymark-export\.json'/);
  assert.match(boardSrc, /URL\.revokeObjectURL\(url\)/);
});

// P1 #2: Discarded drafts must never be resurrected by getTripsPendingSync
test('Review P1 #2: getTripsPendingSync excludes discarded/completed trips and CheckInModal handles discard errors', () => {
  const nativeStoreSrc = readMobileFile('src/services/gpsStore.native.ts');
  const webStoreSrc = readMobileFile('src/services/gpsStore.web.ts');
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');
  const modalSrc = readMobileFile('src/screens/CheckInModal.tsx');

  assert.match(nativeStoreSrc, /AND t\.status IN \('recording', 'paused', 'pending_complete'\)/);
  assert.match(
    webStoreSrc,
    /t\.status !== 'recording' && t\.status !== 'paused' && t\.status !== 'pending_complete'/,
  );
  assert.match(
    tripSyncSrc,
    /export async function discardLocalTripDraft[\s\S]*?await updateLocalTripStatus\(localTripId, 'discarded', \{[\s\S]*?\}\);/,
  );
  assert.doesNotMatch(
    tripSyncSrc,
    /export async function discardLocalTripDraft[\s\S]*?\.catch\(\(\) => \{\}\)/,
  );
  assert.match(
    modalSrc,
    /const handleDiscardDraft = async \(\) => \{[\s\S]*?try \{[\s\S]*?await discardLocalTripDraft\(activeLocalTripId\);[\s\S]*?\} catch \(err\) \{[\s\S]*?setSaveError\(message\);[\s\S]*?return;/,
  );
});

// P1 #3 & P2 #4: 401 pauses auth without backoff loop; permanent 4xx only quarantines pending_complete drafts
test('Review P1 #3 / P2 #4: 401 pauses auth immediately without retry loop and recording trips are not quarantined', () => {
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');

  assert.match(tripSyncSrc, /function isAuthError\(err: unknown\): boolean/);
  assert.match(tripSyncSrc, /err\.status !== 401/);
  assert.match(
    tripSyncSrc,
    /if \(isAuthError\(err\)\) \{[\s\S]*?pausedForAuth = true;[\s\S]*?return \{ completed: false, unsyncedCount: remaining \};/,
  );
  assert.match(
    tripSyncSrc,
    /if \(!activeOwnerUserId \|\| !activeAuthToken \|\| !isOnline \|\| isSyncing \|\| pausedForAuth\)/,
  );
  assert.match(
    tripSyncSrc,
    /if \(params\.token !== activeAuthToken\) \{[\s\S]*?pausedForAuth = false;[\s\S]*?backoffAttempt = 0;/,
  );
  assert.match(
    tripSyncSrc,
    /const latestTrip = await getLocalTrip\(localTripId\);\s*if \(latestTrip\?\.status === 'pending_complete'\) \{\s*permanentlyFailedTripIds\.add\(localTripId\);\s*await updateLocalTripStatus\(localTripId, 'paused'/,
  );
});

// M7.5B: PostTripSheet restores backend-backed share_to_stories switch (default OFF, disabled when private)
test('M7.5B: PostTripSheet wires backend-backed share_to_stories switch disabled when private', () => {
  const sheetSrc = readMobileFile('src/components/share/PostTripSheet.tsx');

  assert.match(sheetSrc, /Share to Status \/ Stories/);
  assert.match(sheetSrc, /share_to_stories/);
  assert.match(sheetSrc, /disabled=\{visibility === 'private'\}/);
  assert.match(sheetSrc, /useState<boolean>\(false\)/);
  assert.doesNotMatch(sheetSrc, /requires a backend migration/);
});

// MapLibre + MapTiler migration regression checks
function listSourceFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test('Map stack: LiveMapView.web mounts once, updates via setData, cleans up on unmount, and falls back gracefully', () => {
  const webMapSrc = readMobileFile('src/components/ui/LiveMapView.web.tsx');

  // Mount-once MapLibre instance with GeoJSON setData updates
  assert.match(webMapSrc, /new maplibregl\.Map\(/);
  assert.match(webMapSrc, /source\.setData\(data\)/);
  assert.doesNotMatch(webMapSrc, /<iframe|createElement\('iframe'/);

  // Strict unmount cleanup & WebGL context loss handling
  assert.match(webMapSrc, /map\.remove\(\)/);
  assert.match(webMapSrc, /removeEventListener\('webglcontextlost'/);
  assert.match(webMapSrc, /clearTimeout\(fitTimerRef\.current\)/);

  // Credit protection: clamped zoom, debounced camera, background pause
  assert.match(webMapSrc, /FIT_DEBOUNCE_MS/);
  assert.match(webMapSrc, /document\.hidden/);

  // Graceful fallback to RoutePolyline on missing styleUrl or mapFailed
  assert.match(webMapSrc, /if \(!styleUrl \|\| mapFailed/);
  assert.match(webMapSrc, /<RoutePolyline/);
});

test('Map stack: Feed, Profile Activities, and Share Studio render lightweight previews without direct maplibre-gl imports', () => {
  const pulseSrc = readMobileFile('src/screens/PulseScreen.tsx');
  const tripCardSrc = readMobileFile('src/features/feed/TripFeedCard.tsx');
  assert.match(tripCardSrc, /TripMediaCarousel/, 'TripFeedCard must use TripMediaCarousel');
  assert.doesNotMatch(pulseSrc, /maplibre-gl/, 'PulseScreen must not import maplibre-gl directly');
  assert.doesNotMatch(tripCardSrc, /maplibre-gl/, 'TripFeedCard must not import maplibre-gl directly');

  const boardSrc = readMobileFile('src/screens/BoardScreen.tsx');
  const profileViewSrc = readMobileFile('src/features/profile/ProfileView.tsx');
  assert.match(profileViewSrc, /RouteMapPreview/, 'ProfileView must use RouteMapPreview for map parity');
  assert.doesNotMatch(boardSrc, /maplibre-gl/, 'BoardScreen must not import maplibre-gl directly');
  assert.doesNotMatch(profileViewSrc, /maplibre-gl/, 'ProfileView must not import maplibre-gl directly');

  const shareTemplatesSrc = readMobileFile('src/components/share/ShareCardTemplates.tsx');
  assert.match(shareTemplatesSrc, /RouteMapPreview/, 'ShareCardTemplates.tsx must use RouteMapPreview for map parity');
  assert.doesNotMatch(shareTemplatesSrc, /maplibre-gl/, 'ShareCardTemplates.tsx must not import maplibre-gl directly');
  assert.match(shareTemplatesSrc, /<RoutePolyline[\s\S]*?animated=\{false\}/);
});

test('Map stack: zero tile.openstreetmap.org or unpkg.com/leaflet references remain in mobile/src', () => {
  const srcRoot = path.join(mobileRoot, 'src');
  const files = listSourceFiles(srcRoot);
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(mobileRoot, file);
    assert.doesNotMatch(content, /tile\.openstreetmap\.org/, `${rel} still references tile.openstreetmap.org`);
    assert.doesNotMatch(content, /unpkg\.com\/leaflet/, `${rel} still references unpkg.com/leaflet`);
  }
});

test('Map stack: RouteMapPreview always renders lightweight vector RoutePolyline (no WebGL)', () => {
  const previewSrc = readMobileFile('src/components/ui/RouteMapPreview.tsx');
  assert.doesNotMatch(previewSrc, /import[^\n]*LiveMapView/);
  assert.doesNotMatch(previewSrc, /<LiveMapView/);
  assert.match(previewSrc, /<RoutePolyline/);
});

test('Map stack: mapConfig resolves validated env vars without hardcoded keys', () => {
  const cfgSrc = readMobileFile('src/config/mapConfig.ts');
  assert.match(cfgSrc, /EXPO_PUBLIC_MAP_STYLE_URL/);
  assert.match(cfgSrc, /EXPO_PUBLIC_MAPTILER_KEY/);
  assert.match(cfgSrc, /MIN_MAP_ZOOM\s*=\s*3/);
  assert.match(cfgSrc, /MAX_MAP_ZOOM\s*=\s*17/);
});

test('M7.5C: RouteMapPreview removes IntersectionObserver WebGL gate in favor of pure vector rendering', () => {
  const previewSrc = readMobileFile('src/components/ui/RouteMapPreview.tsx');
  assert.doesNotMatch(previewSrc, /new IntersectionObserver/);
  assert.match(previewSrc, /<RoutePolyline/);
});

test('Audit fixes: Badge and QuestDetailModal use WebP assets and App uses Geist subpath imports', () => {
  const badgeSrc = readMobileFile('src/components/Badge.tsx');
  const questModalSrc = readMobileFile('src/screens/QuestDetailModal.tsx');
  const appSrc = readMobileFile('App.tsx');

  assert.match(badgeSrc, /badge-rookie\.webp/);
  assert.doesNotMatch(badgeSrc, /badge-.*\.png/);
  assert.match(badgeSrc, /theme\.colors\.badge\./);
  assert.doesNotMatch(badgeSrc, /theme\.colors\.difficultyTier/);
  assert.match(badgeSrc, /function resolveBadgeTier\(tierOrRarity: string\)/);
  assert.match(badgeSrc, /<BadgeIcon/);
  assert.match(questModalSrc, /triund-trail\.webp/);
  assert.match(questModalSrc, /group-trail\.webp/);
  assert.doesNotMatch(questModalSrc, /(triund|group)-trail\.png/);
  assert.match(appSrc, /@expo-google-fonts\/geist\/400Regular/);
  assert.doesNotMatch(appSrc, /from '@expo-google-fonts\/geist';/);
});

test('P1 #6: BoardScreen uses canonical nullable backend KPI counters without myPosts drift', () => {
  const boardSrc = readMobileFile('src/screens/BoardScreen.tsx');
  const profileQuerySrc = readMobileFile('src/hooks/queries/useProfileQueries.ts');

  assert.match(profileQuerySrc, /interface BoardResponse[\s\S]*?activity_count\?: number;/);
  assert.match(profileQuerySrc, /interface BoardResponse[\s\S]*?total_distance_m\?: number;/);
  assert.match(boardSrc, /activityCount \?\? completedTrips\.length/);
  assert.doesNotMatch(boardSrc, /activityCount > 0 \?/);
  assert.doesNotMatch(boardSrc, /haversineKm\(/);
});

test('P1 #6 / #7: thumbnail grids prefer thumb_url and PulseScreen fallback tier is bronze', () => {
  const boardSrc = readMobileFile('src/screens/BoardScreen.tsx');
  const explorerSrc = readMobileFile('src/screens/ExplorerProfileModal.tsx');
  const pulseSrc = readMobileFile('src/screens/PulseScreen.tsx');

  assert.match(boardSrc, /asset\.thumb_url \?\? asset\.feed_url \?\? asset\.full_url/);
  assert.doesNotMatch(boardSrc, /asset\.feed_url \?\? asset\.thumb_url \?\? asset\.full_url/);
  assert.match(explorerSrc, /asset\.thumb_url \?\? asset\.feed_url \?\? asset\.full_url/);
  assert.doesNotMatch(explorerSrc, /asset\.feed_url \?\? asset\.thumb_url \?\? asset\.full_url/);
  assert.match(pulseSrc, /\? resolveBadgeTier\(questMatch\.badge\.tier \?\? questMatch\.badge\.rarity\)\s*: 'bronze'/);
  assert.doesNotMatch(pulseSrc, /\? resolveBadgeTier\(questMatch\.badge\.tier \?\? questMatch\.badge\.rarity\)\s*: 'obsidian'/);
});

// --- M7.5A Regressions: IndexedDB, idempotency, unified presigned queue, sync order, single completion handoff ---

test('M7.5A: gpsStore.web uses IndexedDB with all 4 object stores and graceful fallback without native leaks', () => {
  const webStoreSrc = readMobileFile('src/services/gpsStore.web.ts');

  assert.match(webStoreSrc, /waymark_gps_web_v1/);
  assert.match(webStoreSrc, /STORE_TRIPS\s*=\s*'local_trips'/);
  assert.match(webStoreSrc, /STORE_POINTS\s*=\s*'pending_points'/);
  assert.match(webStoreSrc, /STORE_CHECKPOINTS\s*=\s*'pending_checkpoints'/);
  assert.match(webStoreSrc, /STORE_MEDIA\s*=\s*'pending_media'/);
  assert.match(webStoreSrc, /usingMemoryFallback/);
  assert.match(webStoreSrc, /resetIdbConnectionForTest/);
  assert.doesNotMatch(webStoreSrc, /from\s+['"](expo-sqlite|expo-task-manager|react-native-share)['"]/);
});

test('M7.5A: offlineQueue retires 100 KB photo drop, useQuestQueries removes snap_base64 and __DEV__ simulate_at_spot', () => {
  const queueSrc = readMobileFile('src/services/offlineQueue.ts');
  const ctxSrc = readMobileFile('src/hooks/queries/useQuestQueries.ts');
  const mediaSrc = readMobileFile('src/services/mediaUpload.ts');

  assert.doesNotMatch(queueSrc, /MAX_INLINE_SNAP_CHARS/);
  assert.match(queueSrc, /savePendingMedia/);
  assert.match(queueSrc, /savePendingCheckpoint/);
  assert.match(queueSrc, /mergeQuestProgressWithPending/);

  assert.doesNotMatch(ctxSrc, /snap_base64_list/);
  assert.doesNotMatch(ctxSrc, /snap_base64/);
  assert.doesNotMatch(ctxSrc, /simulate_at_spot:\s*!.*__DEV__/);
  assert.match(ctxSrc, /uploadMediaPresigned/);
  assert.match(ctxSrc, /mergeQuestProgressWithPending/);

  assert.match(mediaSrc, /components\['schemas'\]\['MediaFinalizeResponse'\]/);
  assert.match(mediaSrc, /components\['schemas'\]\['MediaStatusResponse'\]/);
  assert.match(mediaSrc, /POLL_MAX_TOTAL_MS\s*=\s*30_000/);
  assert.match(mediaSrc, /uploadMediaBlobPresigned/);
});

test('M7.5A: tripSync sends client_trip_id and executes strict dependency-ordered sync with pending_review', () => {
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');

  assert.match(tripSyncSrc, /client_trip_id:\s*localTripId/);
  const ensureIdx = tripSyncSrc.indexOf('await ensureRemoteTripId(localTripId, token);');
  const batchIdx = tripSyncSrc.indexOf('await uploadPendingBatches(localTripId, remoteTripId, token);');
  const mediaCpIdx = tripSyncSrc.indexOf('await uploadPendingMediaAndCheckpoints(localTripId, trip.owner_user_id, token);');
  const completeIdx = tripSyncSrc.indexOf('/v1/trips/${remoteTripId}/complete');
  assert.ok(ensureIdx > -1 && batchIdx > ensureIdx && mediaCpIdx > batchIdx && completeIdx > mediaCpIdx);
  assert.match(tripSyncSrc, /subscribePendingReview/);
  assert.match(tripSyncSrc, /'pending_review'/);
  assert.match(tripSyncSrc, /captured_at:\s*cp\.captured_at_iso/);
  assert.match(tripSyncSrc, /simulate_at_spot:\s*false/);
});

test('M7.5A: CheckInModal removes QuestCompleteModal no-op path and hands off solely to PostTripSheet', () => {
  const modalSrc = readMobileFile('src/screens/CheckInModal.tsx');

  assert.doesNotMatch(modalSrc, /QuestCompleteModal/);
  assert.doesNotMatch(modalSrc, /questCompleteData/);
  assert.match(modalSrc, /pendingReviewEvent/);
  assert.match(modalSrc, /dismissPendingReview/);
  assert.match(modalSrc, /<PostTripSheet/);
  assert.match(modalSrc, /finishTripAndSync\(activeLocalTripId\)/);
  assert.match(modalSrc, /Discard draft/);
});

test('M7.5A: mergeQuestProgressWithPending preserves 2/2 progress union offline without regressing', () => {
  const queueSrc = readMobileFile('src/services/offlineQueue.ts');
  assert.match(queueSrc, /export function mergeQuestProgressWithPending/);
  assert.match(queueSrc, /if \(cp\.ownerUserId !== activeOwnerUserId\) continue;/);
  assert.match(queueSrc, /if \(cp\.status === 'failed'\) continue;/);
  assert.match(queueSrc, /cleared_spots:\s*clearedCount/);
});

test('M7.5A: OpenAPI generated schema includes client_trip_id and typed media responses', () => {
  const genSrc = readMobileFile('src/types/api.generated.ts');

  assert.match(genSrc, /client_trip_id\?:\s*string \| null;/);
  assert.match(genSrc, /MediaFinalizeResponse:/);
  assert.match(genSrc, /MediaStatusResponse:/);
});

test('P1 fixes: native gpsStore persists last_error_code and includes queued checkpoints in getTripsPendingSync', () => {
  const nativeSrc = readMobileFile('src/services/gpsStore.native.ts');
  assert.match(nativeSrc, /last_error_code TEXT,/);
  assert.match(nativeSrc, /PRAGMA table_info\(local_trips\)/);
  assert.match(nativeSrc, /ALTER TABLE local_trips ADD COLUMN last_error_code TEXT/);
  assert.match(nativeSrc, /LEFT JOIN pending_checkpoints c/);
  assert.match(nativeSrc, /c\.id IS NOT NULL/);
  assert.doesNotMatch(nativeSrc, /_errorCode\?: string \| null/);
});

test('P1 fixes: tripSync isolates terminal 4xx checkpoints without aborting the trip', () => {
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');
  assert.match(
    tripSyncSrc,
    /if \(isPermanentClientError\(err\)\) \{[\s\S]*?status:\s*'failed'[\s\S]*?continue;/,
  );
});

test('P1 fixes: useOfflineSync persists remote_media_id on flush and recovers pending_review at root level', () => {
  const ctxSrc = readMobileFile('src/hooks/useOfflineSync.ts');
  assert.match(ctxSrc, /updatePendingMedia\(media\.id,\s*\{[\s\S]*?remote_media_id:\s*uploaded\.mediaId/);
  assert.match(ctxSrc, /subscribePendingReview/);
  assert.match(ctxSrc, /getTripsPendingReview\(activeUserId\)/);
  assert.match(ctxSrc, /dismissPendingReview/);
});

test('P1 fixes: gpsStore.web has no silent IDB-to-memory split-brain fallback', () => {
  const webStoreSrc = readMobileFile('src/services/gpsStore.web.ts');
  assert.doesNotMatch(webStoreSrc, /function handleIdbError\(/);
  assert.doesNotMatch(webStoreSrc, /catch\s*\{\s*handleIdbError\(\);/);
});

test('P1 fixes: tripSync isolates terminal MediaUploadError inside media upload loop', () => {
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');
  assert.match(tripSyncSrc, /TERMINAL_MEDIA_ERROR_CODES/);
  assert.match(tripSyncSrc, /err instanceof MediaUploadError/);
  assert.match(tripSyncSrc, /let checkpointMediaFailed = false;/);
  assert.match(tripSyncSrc, /if \(checkpointMediaFailed\)\s*\{\s*continue;\s*\}/);
});

test('P1 fixes: gpsStore.native persists offline base64 media to expo-file-system URIs', () => {
  const nativeSrc = readMobileFile('src/services/gpsStore.native.ts');
  assert.match(nativeSrc, /import \* as FileSystem from 'expo-file-system';/);
  assert.match(nativeSrc, /persistDataUrlToFileUri/);
  assert.match(nativeSrc, /deleteMediaFileIfLocal/);
  const webStoreSrc = readMobileFile('src/services/gpsStore.web.ts');
  assert.doesNotMatch(webStoreSrc, /expo-file-system/);
});

test('P1 fixes: CheckInModal guards pendingReviewEvent once per trip and surfaces pendingReviewTrips', () => {
  const modalSrc = readMobileFile('src/screens/CheckInModal.tsx');
  assert.match(modalSrc, /handledReviewTripIdRef/);
  assert.match(modalSrc, /\}, \[pendingReviewEvent\]\);/);
  assert.match(modalSrc, /pendingReviewTrips\.length > 0/);
  assert.match(modalSrc, /Review synced trip/);
});

// --- M7.5D Regressions: Export download, offline refresh preservation, paused 60s polling, signup fake-200/429 ---

test('M7.5D: SettingsModal awaits exportMyData() with Blob download and Share fallback', () => {
  const settingsSrc = readMobileFile('src/screens/SettingsModal.tsx');
  const ctxSrc = readMobileFile('src/context/AuthContext.tsx');

  assert.match(ctxSrc, /apiRequest<Record<string, unknown>>\('\/v1\/me\/export'/);
  assert.match(settingsSrc, /const payload = await exportMyData\(\);/);
  assert.match(settingsSrc, /new Blob\(\[payload\], \{ type: 'application\/json' \}\)/);
  assert.match(settingsSrc, /URL\.revokeObjectURL\(url\)/);
  assert.match(settingsSrc, /Share\.share\(\{ message: payload, title: 'Waymark data export' \}\)/);
});

test('M7.5D: offline-safe token refresh only wipes session on explicit 401/403 revocation', () => {
  const apiSrc = readMobileFile('src/services/api.ts');
  const ctxSrc = readMobileFile('src/context/AuthContext.tsx');

  assert.match(apiSrc, /export function isExplicitAuthRevocationError/);
  assert.match(apiSrc, /return err\.status === 401 \|\| err\.status === 403;/);
  assert.doesNotMatch(apiSrc, /status === 400/);
  assert.match(ctxSrc, /isExplicitAuthRevocationError\(refreshErr\)/);
  assert.doesNotMatch(ctxSrc, /refreshErr\.status === 400/);
});

test('M7.5D: Feed polling pauses when off Feed tab, backgrounded, or hidden and uses 60s via TanStack Query', () => {
  const feedQuerySrc = readMobileFile('src/hooks/queries/useFeedQueries.ts');
  const qcSrc = readMobileFile('src/lib/queryClient.ts');
  const pulseSrc = readMobileFile('src/screens/PulseScreen.tsx');

  assert.doesNotMatch(feedQuerySrc, /15_000/);
  assert.match(feedQuerySrc, /FEED_POLL_INTERVAL_MS = 60_000/);
  assert.match(feedQuerySrc, /refetchIntervalInBackground: false/);
  assert.match(qcSrc, /AppState\.addEventListener/);
  assert.match(qcSrc, /document\.visibilityState === 'visible'/);
  assert.match(pulseSrc, /setFeedPollingActive\(true\)/);
  assert.match(pulseSrc, /setFeedPollingActive\(false\)/);
});

test('M7.5D: supabase.ts detects fake-200 duplicate signup and 429 rate-limit errors', () => {
  const supaSrc = readMobileFile('src/services/supabase.ts');
  const authSrc = readMobileFile('src/screens/AuthScreen.tsx');

  assert.match(supaSrc, /data\.user\.identities\.length === 0/);
  assert.match(supaSrc, /res\.status === 429/);
  assert.match(authSrc, /status === 409/);
  assert.match(authSrc, /status === 429/);
});

test('M7.7B: LiveMapView.native.tsx guards MapLibre behind Expo Go & MapTiler key checks with layer parity', () => {
  const nativeSrc = readMobileFile('src/components/ui/LiveMapView.native.tsx');
  const appJson = JSON.parse(readMobileFile('app.json'));
  const pkgJson = JSON.parse(readMobileFile('package.json'));

  assert.ok(pkgJson.dependencies['@maplibre/maplibre-react-native']);
  assert.ok(pkgJson.dependencies['expo-constants']);
  assert.ok(appJson.expo.plugins.includes('@maplibre/maplibre-react-native'));

  // No runtime top-level import of @maplibre/maplibre-react-native (type-only import allowed)
  assert.doesNotMatch(nativeSrc, /^import\s+(?!type\b).*@maplibre\/maplibre-react-native/m);
  // Explicit runtime guards for Expo Go and missing EXPO_PUBLIC_MAPTILER_KEY
  assert.match(nativeSrc, /ExecutionEnvironment\.StoreClient/);
  assert.match(nativeSrc, /getMapProviderConfig\(\)\.hasKey/);
  assert.match(nativeSrc, /require\('@maplibre\/maplibre-react-native'\)/);
  assert.match(nativeSrc, /onDidFailLoadingMap=\{\(\) => setMapFailed\(true\)\}/);
  // Layer parity with LiveMapView.web.tsx
  assert.match(nativeSrc, /id="wm-cp-ring-fill"/);
  assert.match(nativeSrc, /id="wm-cp-ring-line"/);
  assert.match(nativeSrc, /id="wm-route-line"/);
  assert.match(nativeSrc, /id="wm-cp-dot"/);
  assert.match(nativeSrc, /id="wm-endpoint-dot"/);
  assert.match(nativeSrc, /id="wm-user-diamond"/);
  assert.match(nativeSrc, /<RoutePolyline/);
});

// --- M7.7C P1 Review Fixes ---

test('M7.7C P1 #1: setupQueryOnlineManager cleans up NetInfo subscription on unmount', () => {
  const qcSrc = readMobileFile('src/lib/queryClient.ts');
  assert.match(qcSrc, /let unsubscribe: \(\(\) => void\) \| undefined;/);
  assert.match(qcSrc, /unsubscribe = nextUnsub;/);
  assert.match(qcSrc, /return \(\) => \{\s*unsubscribe\?\.\(\);/);
});

test('M7.7C P1 #2: OfflineSyncProvider mounts at app root so offline flushes run on launch', () => {
  const appSrc = readMobileFile('App.tsx');
  const syncSrc = readMobileFile('src/hooks/useOfflineSync.ts');
  assert.match(appSrc, /<OfflineSyncProvider>/);
  assert.match(syncSrc, /export function OfflineSyncProvider/);
  assert.match(syncSrc, /useContext\(OfflineSyncContext\)/);
});

test('M7.7C P1 #3: toggleKudos and toggleBookmark enforce per-ID in-flight guards', () => {
  const feedSrc = readMobileFile('src/hooks/queries/useFeedQueries.ts');
  const questSrc = readMobileFile('src/hooks/queries/useQuestQueries.ts');
  assert.match(feedSrc, /kudosInFlightRef = useRef<Set<string>>\(new Set\(\)\)/);
  assert.match(feedSrc, /if \(kudosInFlightRef\.current\.has\(postId\)\) return null;/);
  assert.match(feedSrc, /kudosInFlightRef\.current\.delete\(postId\);/);
  assert.match(questSrc, /bookmarkInFlightRef = useRef<Set<string>>\(new Set\(\)\)/);
  assert.match(questSrc, /if \(bookmarkInFlightRef\.current\.has\(questId\)\) return null;/);
  assert.match(questSrc, /bookmarkInFlightRef\.current\.delete\(questId\);/);
});

test('M7.7C P1 #4: setAuthProfile compares full profile payload without dropping fields', () => {
  const authSrc = readMobileFile('src/context/AuthContext.tsx');
  assert.match(authSrc, /JSON\.stringify\(current\.profile\) === JSON\.stringify\(profile\)/);
});
