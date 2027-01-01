import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(MOBILE_ROOT, 'src');

function readSrc(relPath) {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

test('pushNotifications service is web-safe and never prompts on cold launch', () => {
  const source = readSrc('services/pushNotifications.ts');
  assert.match(source, /Platform\.OS === 'web'/);
  assert.match(source, /require\('expo-notifications'\)/);
  assert.match(source, /\/v1\/users\/me\/push-token/);
  assert.match(source, /method:\s*'DELETE'/);
  assert.match(source, /registerExistingPushTokenIfGranted/);
  assert.match(source, /requestAndRegisterPushTokenSoftly/);
  assert.match(source, /unregisterPushToken/);
});

test('AuthContext and useOfflineSync register push tokens silently and unregister before signOut', () => {
  const authSource = readSrc('context/AuthContext.tsx');
  const syncSource = readSrc('hooks/useOfflineSync.ts');
  assert.match(authSource, /registerExistingPushTokenIfGranted/);
  assert.match(authSource, /unregisterPushToken\(current\.token\)/);
  assert.match(syncSource, /requestAndRegisterPushTokenSoftly/);
});

test('CheckInModal supports Free Walk / Hike mode and uses SafeArea insets', () => {
  const source = readSrc('screens/CheckInModal.tsx');
  assert.match(source, /useSafeAreaInsets/);
  assert.match(source, /isFreeWalk/);
  assert.match(source, /Free Walk \/ Hike/);
  assert.match(source, /insets\.top/);
  assert.match(source, /insets\.bottom/);
});

test('TripDetailModal uses SafeArea insets for edge-to-edge compliance', () => {
  const source = readSrc('screens/TripDetailModal.tsx');
  assert.match(source, /useSafeAreaInsets/);
  assert.match(source, /insets\.top/);
  assert.match(source, /insets\.bottom/);
});

test('OnboardingScreen defaults to private and removes seed/Nominatim dependencies', () => {
  const source = readSrc('screens/OnboardingScreen.tsx');
  assert.match(source, /useState<PulseVisibility>\('private'\)/);
  assert.doesNotMatch(source, /@\/data\/seed/);
  assert.doesNotMatch(source, /nominatim\.openstreetmap\.org/);
  assert.match(source, /\/v1\/meta\/options/);
});

test('PulseScreen fetches unread notifications via query hook and displays accent unread dot on Bell', () => {
  const source = readSrc('screens/PulseScreen.tsx');
  const hookSource = readSrc('hooks/queries/useNotificationQueries.ts');
  assert.match(hookSource, /\/v1\/notifications/);
  assert.match(source, /useUnreadNotificationsCountQuery/);
  assert.match(source, /unreadDot/);
  assert.match(source, /backgroundColor:\s*theme\.colors\.accent/);
  assert.match(source, /Record your first walk/);
});

test('PartiesScreen filters co-op quests explicitly and gates v1.2 features', () => {
  const source = readSrc('screens/PartiesScreen.tsx');
  assert.match(source, /allow_coop !== false/);
  assert.match(source, /ENABLE_V1_2_FEATURES = false/);
  assert.match(source, /await refreshFeed\(\)/);
  assert.doesNotMatch(source, /createParty\(title,\s*quests\[0\]\.id/);
});

test('BoardScreen gates MysteryModal behind v1.2 feature flag', () => {
  const source = readSrc('screens/BoardScreen.tsx');
  assert.match(source, /EXPO_PUBLIC_ENABLE_V1_2/);
  assert.match(source, /<MysteryModal/);
});
