import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeSmoothedElevationGainM,
  createAutoPauseState,
  evaluateAutoPause,
} from '../src/services/gpsFilter.ts';

test('auto-pause triggers after 20s stationary and resumes on movement', () => {
  const baseMs = 1_700_000_000_000;
  let state = createAutoPauseState();

  // First sample establishes anchor.
  state = evaluateAutoPause(
    state,
    { lat: 12.9716, lng: 77.5946, recordedAtMs: baseMs, speedMps: 0.1 },
    true,
  );
  assert.equal(state.isPaused, false);

  // Stationary for 10s -> not yet paused.
  state = evaluateAutoPause(
    state,
    { lat: 12.97161, lng: 77.59461, recordedAtMs: baseMs + 10_000, speedMps: 0.1 },
    true,
  );
  assert.equal(state.isPaused, false);
  assert.equal(state.movingDurationMs, 10_000);

  // Stationary for 21s -> auto-paused, moving duration stops accruing.
  state = evaluateAutoPause(
    state,
    { lat: 12.97161, lng: 77.59461, recordedAtMs: baseMs + 21_000, speedMps: 0.1 },
    true,
  );
  assert.equal(state.isPaused, true);
  assert.equal(state.movingDurationMs, 10_000);

  // Movement resumes -> auto-pause clears immediately and moving duration resumes.
  state = evaluateAutoPause(
    state,
    { lat: 12.9718, lng: 77.5948, recordedAtMs: baseMs + 31_000, speedMps: 1.4 },
    true,
  );
  assert.equal(state.isPaused, false);
  assert.equal(state.movingDurationMs, 20_000);
});

test('auto-pause disabled never pauses slow explorers', () => {
  const baseMs = 1_700_000_000_000;
  let state = createAutoPauseState();

  state = evaluateAutoPause(
    state,
    { lat: 12.9716, lng: 77.5946, recordedAtMs: baseMs, speedMps: 0.0 },
    false,
  );
  state = evaluateAutoPause(
    state,
    { lat: 12.9716, lng: 77.5946, recordedAtMs: baseMs + 60_000, speedMps: 0.0 },
    false,
  );
  assert.equal(state.isPaused, false);
  assert.equal(state.movingDurationMs, 60_000);
});

test('client elevation smoothing rejects flat walk +/-25m jitter', () => {
  const flatNoisy = [920, 945, 920, 895, 920.5, 945, 920, 896, 921, 920];
  assert.equal(computeSmoothedElevationGainM(flatNoisy), 0);

  const realClimb = [100, 100, 105, 110, 140, 115, 120, 121.5, 119, 120.5, 120];
  const gain = computeSmoothedElevationGainM(realClimb);
  assert.ok(gain >= 19.5 && gain <= 21.0, `Expected ~20m gain, got ${gain}`);
});
