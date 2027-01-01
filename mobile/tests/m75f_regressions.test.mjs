import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const mobileRoot = path.resolve(import.meta.dirname, '..');

test('M7.5F P1: PulseScreen passes stable memoized callbacks to TripFeedCard and PulseFeedCard', () => {
  const src = fs.readFileSync(path.join(mobileRoot, 'src/screens/PulseScreen.tsx'), 'utf8');

  // Must not pass inline arrow wrappers that break React.memo on feed cards.
  assert.doesNotMatch(src, /onToggleFollow=\{\(h\)\s*=>/);
  assert.doesNotMatch(src, /onPressShare=\{\(p\)\s*=>/);

  // Must pass stable useCallback references directly.
  assert.match(src, /onToggleFollow=\{handleToggleFollow\}/);
  assert.match(src, /onPressShare=\{handlePressShare\}/);

  // toggleFollow must read followedHandles via ref so toggling one follow does not change callback identity.
  assert.match(src, /followedHandlesRef\.current\.includes\(handle\)/);
  assert.match(src, /\},\s*\[demoMode,\s*showToast,\s*token\],\s*\);/);
});
