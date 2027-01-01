import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const mobileRoot = path.resolve(import.meta.dirname, '..');

function readMobileFile(relPath) {
  return fs.readFileSync(path.join(mobileRoot, relPath), 'utf8');
}

test('M7.7A P1 #1: App.tsx registers stable component props on RootStack/MainTab and isolates elapsedSeconds', () => {
  const appSrc = readMobileFile('App.tsx');

  assert.match(appSrc, /const ElapsedSecondsContext = createContext<number>\(0\);/);
  assert.match(appSrc, /<RootStack\.Screen name="MainTabs" component=\{MainTabsScreen\} \/>/);
  assert.match(appSrc, /component=\{CheckInRouteScreen\}/);
  assert.match(appSrc, /<MainTab\.Screen name="pulse" component=\{PulseTabScreen\} \/>/);
  assert.match(appSrc, /<MainTab\.Screen name="quests" component=\{QuestsTabScreen\} \/>/);
  assert.match(appSrc, /<MainTab\.Screen name="parties" component=\{PartiesTabScreen\} \/>/);
  assert.match(appSrc, /<MainTab\.Screen name="board" component=\{BoardScreen\} \/>/);
  assert.doesNotMatch(appSrc, /renderMainTabs/);
});

test('M7.7A P1 #2: CheckInModal intercepts Android hardwareBackPress when rendered as a screen', () => {
  const modalSrc = readMobileFile('src/screens/CheckInModal.tsx');

  assert.match(modalSrc, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(modalSrc, /if \(presentation !== 'screen' \|\| !visible\) return;/);
  assert.match(modalSrc, /handleRequestCloseRef\.current\(\);/);
  assert.match(modalSrc, /return true;/);
});

test('M7.7A P1 #3: routeScreens and CheckInRouteScreen fall back to MainTabs/pulse on cold-start deep links', () => {
  const routeScreensSrc = readMobileFile('src/navigation/routeScreens.tsx');
  const appSrc = readMobileFile('App.tsx');

  assert.match(routeScreensSrc, /export function goBackOrHome\(/);
  assert.match(routeScreensSrc, /if \(navigation\.canGoBack\(\)\) \{\s*navigation\.goBack\(\);\s*\} else \{\s*navigation\.navigate\('MainTabs', \{ screen: 'pulse' \}\);\s*\}/);
  assert.equal((routeScreensSrc.match(/goBackOrHome\(navigation\)/g) ?? []).length, 4);
  assert.match(appSrc, /goBackOrHome\(navigation\);/);
});
