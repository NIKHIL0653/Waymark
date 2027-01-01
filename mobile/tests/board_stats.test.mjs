import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const boardPath = resolve(import.meta.dirname, '../src/screens/BoardScreen.tsx');
const profileViewPath = resolve(import.meta.dirname, '../src/features/profile/ProfileView.tsx');
const tripDetailPath = resolve(import.meta.dirname, '../src/screens/TripDetailModal.tsx');
const checkInPath = resolve(import.meta.dirname, '../src/screens/CheckInModal.tsx');

test('BoardScreen binds TrendChart and streaks to server-computed /v1/me/stats', () => {
  const boardSrc = readFileSync(boardPath, 'utf8');
  const viewSrc = readFileSync(profileViewPath, 'utf8');
  assert.match(boardSrc, /\/v1\/me\/stats\?tz=/);
  assert.match(boardSrc, /weeklyBuckets=\{userStats\?\.weekly_buckets\s*\?\?\s*\[\]\}/);
  assert.match(viewSrc, /<TrendChart\s+buckets=\{weeklyBuckets\}\s*\/>/);
  assert.match(boardSrc, /userStats\.streak\.active_days_current_month/);
  assert.match(boardSrc, /userStats\.streak\.active_weekdays_current_week/);
  assert.match(boardSrc, /userStats\.streak\.current_streak_weeks/);
  // P1 fix: /v1/me/stats errors must surface via ErrorBanner with retry (no silent catch).
  assert.match(boardSrc, /setStatsError\(`Could not load weekly analytics/);
  assert.match(viewSrc, /<ErrorBanner message=\{statsError\} onRetry=\{onRetryStats\} \/>/);
  // Hardcoded zero-array baseline coordinates must be gone.
  assert.equal(boardSrc.includes('[44, 76]'), false);
  assert.equal(boardSrc.includes('[80, 76]'), false);
});

test('TripDetailModal exposes owner-only Export GPX option wired to /gpx endpoint', () => {
  const src = readFileSync(tripDetailPath, 'utf8');
  assert.match(src, /\/v1\/trips\/\$\{encodeURIComponent\(trip\.id\)\}\/gpx/);
  assert.match(src, /accessibilityLabel="Export GPX"/);
});

test('CheckInModal includes toggleable Auto-Pause switch and Auto-paused pill', () => {
  const src = readFileSync(checkInPath, 'utf8');
  assert.match(src, /useState<boolean>\(true\)/);
  assert.match(src, /Auto-paused ·/);
  assert.match(src, /Toggle stationary auto-pause/);
  // P1 fix: movingDurationMs ticks continuously before first GPS point and does not jump on toggle.
  assert.match(src, /if \(!latest\) \{[\s\S]*movingDurationMs: prev\.movingDurationMs \+ dtMs/);
  assert.equal(src.includes('autoPauseEnabled && recording\n                        ? Math.floor(autoPauseState.movingDurationMs / 1000)'), false);
});
