import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const mobileRoot = path.resolve(import.meta.dirname, '..');

test('M8B P1 #1: apiRequestWithStatus resolves getApiBaseUrl before scheduling timeout', () => {
  const source = fs.readFileSync(path.join(mobileRoot, 'src', 'services', 'api.ts'), 'utf8');
  const fnStart = source.indexOf('export async function apiRequestWithStatus');
  assert.ok(fnStart >= 0, 'apiRequestWithStatus should exist in api.ts');

  const body = source.slice(fnStart, fnStart + 800);
  const baseIdx = body.indexOf('getApiBaseUrl()');
  const timeoutIdx = body.indexOf('setTimeout(');

  assert.ok(baseIdx >= 0, 'apiRequestWithStatus should call getApiBaseUrl()');
  assert.ok(timeoutIdx >= 0, 'apiRequestWithStatus should schedule a request timeout');
  assert.ok(
    baseIdx < timeoutIdx,
    'getApiBaseUrl() must run before setTimeout() so missing API URL never leaks a timer',
  );
});

test('M8B P1 #2: App.tsx renders API_CONFIG_ERROR ErrorBanner above Shell early returns', () => {
  const source = fs.readFileSync(path.join(mobileRoot, 'App.tsx'), 'utf8');
  const shellIdx = source.indexOf('function Shell():');
  const appIdx = source.indexOf('export default function App():');

  assert.ok(shellIdx >= 0 && appIdx > shellIdx, 'Shell and App components should exist');

  const shellSource = source.slice(shellIdx, appIdx);
  const appSource = source.slice(appIdx);

  assert.ok(
    !shellSource.includes('API_CONFIG_ERROR'),
    'API_CONFIG_ERROR banner should not sit behind Shell() early returns',
  );
  assert.ok(
    appSource.includes('API_CONFIG_ERROR') && appSource.includes('<ErrorBanner message={API_CONFIG_ERROR}'),
    'App() must render ErrorBanner for API_CONFIG_ERROR outside Shell() so fresh-install auth screens show it',
  );
});
