import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const mobileRoot = path.resolve(import.meta.dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(mobileRoot, 'src', rel), 'utf8');

test('Layer 4: CheckInModal includes Free Walk mode and separate Log / Finish recording controls', () => {
  const src = readSrc('screens/CheckInModal.tsx');
  assert.match(src, /Free Walk/);
  assert.match(src, /finishTripAndSync/);
  assert.match(src, /PostTripSheet/);
  assert.match(src, /Log/);
  assert.match(src, /Finish/);
});

test('Layer 4: PostTripSheet renders full RouteMapPreview, photos, Post to Feed & Save Activity, visibility, and 24h Story toggle', () => {
  const src = readSrc('components/share/PostTripSheet.tsx');
  assert.match(src, /RouteMapPreview/);
  assert.match(src, /loggedPhotos/);
  assert.match(src, /Only me/);
  assert.match(src, /Followers/);
  assert.match(src, /Everyone/);
  assert.match(src, /share_to_stories/);
  assert.match(src, /label="Post to Feed"/);
  assert.match(src, /label="Save Activity"/);
});
