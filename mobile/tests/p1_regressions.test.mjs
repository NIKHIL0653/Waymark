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
  const gpsStoreSrc = readMobileFile('src/services/gpsStore.ts');
  const locationTaskSrc = readMobileFile('src/tasks/locationTask.ts');
  const appSrc = readMobileFile('App.tsx');

  assert.match(gpsStoreSrc, /export async function getRecordingLocalTrip/);
  assert.match(gpsStoreSrc, /WHERE status = 'recording'/);
  assert.match(gpsStoreSrc, /WHERE owner_user_id = \? AND status = 'recording'/);

  assert.match(locationTaskSrc, /getRecordingLocalTrip\(\)/);
  assert.doesNotMatch(locationTaskSrc, /getActiveLocalTrip\(/);

  assert.match(appSrc, /prevOwnerIdRef\.current !== null && prevOwnerIdRef\.current !== currentOwnerId/);
  assert.match(appSrc, /stopTripLocationTracking\(\)/);
});

// P1 #3: finishTripAndSync handles in-flight sync without spurious error
test('P1 #3: syncLocalTrip marks in-flight sync as deferredInFlight and finishTripAndSync returns pending_complete', () => {
  const tripSyncSrc = readMobileFile('src/services/tripSync.ts');

  assert.match(tripSyncSrc, /deferredInFlight\?:\s*boolean/);
  assert.match(
    tripSyncSrc,
    /if\s*\(isSyncing\)\s*\{\s*return\s*\{\s*completed:\s*false,\s*unsyncedCount:\s*currentUnsynced,\s*deferredInFlight:\s*true\s*\};\s*\}/,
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
