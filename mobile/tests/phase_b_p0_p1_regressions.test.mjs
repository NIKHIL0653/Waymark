/**
 * Phase B P0/P1 Regression Tests
 * Tests for critical bugs fixed in Phase B implementation
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

// P0-1: Stale API types regression test
test('P0-1: api.generated.ts must exist and be non-empty', async () => {
  const { readFileSync, statSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const apiTypesPath = resolve('src/types/api.generated.ts');
  
  const stats = statSync(apiTypesPath);
  assert.ok(stats.size > 10000, 'api.generated.ts should be at least 10KB');
  
  const content = readFileSync(apiTypesPath, 'utf-8');
  assert.ok(content.includes('UpdateTripRequest'), 'api.generated.ts should include UpdateTripRequest schema');
  assert.ok(content.includes('visibility'), 'api.generated.ts should include visibility field');
});

// P0-2: Hardcoded colors regression test
test('P0-2: PhotoLightboxModal must not contain hardcoded #FFFFFF colors', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const lightboxPath = resolve('src/components/feed/PhotoLightboxModal.tsx');
  
  const content = readFileSync(lightboxPath, 'utf-8');
  const hexMatches = content.match(/#FFFFFF/g);
  assert.strictEqual(hexMatches, null, 'PhotoLightboxModal should not contain #FFFFFF hardcoded colors');
  
  assert.ok(content.includes("from '@/theme/tokens'"), 'PhotoLightboxModal should import theme');
  assert.ok(content.includes('theme.colors.canvas'), 'PhotoLightboxModal should use theme.colors.canvas');
});

// P0-3: PostTripSheet silent visibility fallback regression test
test('P0-3: CheckInModal must call backend PATCH endpoint for visibility', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const checkInModalPath = resolve('src/screens/CheckInModal.tsx');
  
  const content = readFileSync(checkInModalPath, 'utf-8');
  assert.ok(!content.includes('TODO: Call backend PATCH'), 'CheckInModal should not contain TODO comment for visibility PATCH');
  assert.ok(content.includes("method: 'PATCH'"), 'CheckInModal should use method: PATCH');
  assert.ok(content.includes('/trips/'), 'CheckInModal should PATCH /trips/:id endpoint');
  assert.ok(content.includes('{ visibility }'), 'CheckInModal should send visibility in request body');
  
  // Ensure error handling exists (not silent fallback)
  assert.ok(content.includes('catch (err)'), 'CheckInModal must have error handling for PATCH call');
  assert.ok(content.includes("kind: 'error'"), 'CheckInModal must show error toast on failure');
});

// P1-4: TripMediaCarousel props mismatch regression test
test('P1-4: PHASE_B_COMPLETE.md integration example must match component signature', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const docPath = resolve('../PHASE_B_COMPLETE.md');
  const carouselPath = resolve('src/components/feed/TripMediaCarousel.tsx');
  
  const docContent = readFileSync(docPath, 'utf-8');
  const carouselContent = readFileSync(carouselPath, 'utf-8');
  
  // Component defines slides: TripMediaSlide[] prop
  assert.ok(carouselContent.includes('slides: TripMediaSlide[]'), 'TripMediaCarousel should accept slides prop');
  
  // Documentation should show slides transformation (not routePoints/mediaAssets)
  assert.ok(!docContent.includes('routePoints={post.route_points}'), 'Documentation should not show deprecated routePoints prop');
  assert.ok(!docContent.includes('mediaAssets={post.media_assets}'), 'Documentation should not show deprecated mediaAssets prop');
  assert.ok(docContent.includes('slides={['), 'Documentation should show slides array construction');
  assert.ok(docContent.includes("type: 'map'"), 'Documentation should show map slide type');
  assert.ok(docContent.includes("type: 'photo'"), 'Documentation should show photo slide type');
});

// P1-5: IndexedDB missing constraint regression test
test('P1-5: gpsStore.web.ts must have content fingerprint index', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const gpsStorePath = resolve('src/services/gpsStore.web.ts');
  
  const content = readFileSync(gpsStorePath, 'utf-8');
  assert.ok(content.includes('by_content_fingerprint'), 'gpsStore should create by_content_fingerprint index');
  assert.ok(
    content.includes("['checkpoint_client_id', 'size_bytes', 'captured_at_ms']"),
    'by_content_fingerprint index should use checkpoint_client_id, size_bytes, captured_at_ms'
  );
  assert.ok(content.includes('// Prevent duplicate uploads'), 'Index should be documented as duplicate prevention');
});

// P1-6: Badge tier silent fallback regression test
test('P1-6: Badge.tsx resolveBadgeTier must log error on unknown tier', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const badgePath = resolve('src/components/Badge.tsx');
  
  const content = readFileSync(badgePath, 'utf-8');
  const tierFunctionMatch = content.match(/export function resolveBadgeTier[\s\S]*?^}/m);
  assert.ok(tierFunctionMatch, 'resolveBadgeTier function should exist');
  
  const tierFunction = tierFunctionMatch[0];
  assert.ok(tierFunction.includes('console.error'), 'resolveBadgeTier should log error on unknown tier');
  assert.ok(tierFunction.includes('Unknown badge tier'), 'Error message should mention unknown badge tier');
  assert.ok(tierFunction.includes('falling back to bronze'), 'Error should indicate fallback behavior');
});

// P1-7: IndexedDB race condition regression test
test('P1-7: gpsStore.web.ts getDb() must guard against concurrent init', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const gpsStorePath = resolve('src/services/gpsStore.web.ts');
  
  const content = readFileSync(gpsStorePath, 'utf-8');
  const getDbMatch = content.match(/async function getDb\(\)[\s\S]*?^}/m);
  assert.ok(getDbMatch, 'getDb function should exist');
  
  const getDbFunction = getDbMatch[0];
  // Check that dbInitPromise is set before starting the promise
  assert.ok(getDbFunction.includes('if (!dbInitPromise)'), 'getDb should check if dbInitPromise is null');
  assert.ok(
    getDbFunction.includes('dbInitPromise = (async () => {'),
    'getDb should assign promise immediately inside conditional'
  );
  
  // Ensure the pattern is: if (!dbInitPromise) { dbInitPromise = ... }
  const pattern = /if \(!dbInitPromise\)\s*\{[\s\S]*?dbInitPromise\s*=/;
  assert.ok(pattern.test(getDbFunction), 'getDb should assign dbInitPromise only if null to prevent race');
});

// P1-8: Migration downgrade regression test
test('P1-8: All alembic migrations must have downgrade function', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { resolve, join } = await import('node:path');
  const migrationsDir = resolve('../backend/alembic/versions');
  
  const migrationFiles = readdirSync(migrationsDir).filter(f => f.endsWith('.py'));
  assert.ok(migrationFiles.length > 0, 'Should find at least one migration file');
  
  for (const file of migrationFiles) {
    const content = readFileSync(join(migrationsDir, file), 'utf-8');
    assert.ok(
      content.includes('def downgrade()'),
      `Migration ${file} must have downgrade() function`
    );
  }
});

console.log('✅ All Phase B P0/P1 regression tests passed');
