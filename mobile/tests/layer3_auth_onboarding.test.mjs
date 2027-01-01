import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const mobileRoot = path.resolve(import.meta.dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(mobileRoot, 'src', rel), 'utf8');

test('Layer 3: AuthScreen defaults to signup and enforces 8+ chars, uppercase, and symbol', () => {
  const src = readSrc('screens/AuthScreen.tsx');
  assert.match(src, /initialMode\s*=\s*'signup'/);
  assert.match(src, /value\.length\s*<\s*8/);
  assert.match(src, /\/\[A-Z\]\/\.test/);
  assert.match(src, /\[\^A-Za-z0-9\]\/\.test/);
  assert.match(src, /At least 8 characters/);
  assert.match(src, /1 uppercase letter/);
  assert.match(src, /1 symbol/);
  assert.match(src, /disabled=\{mode === 'signup' && getPasswordValidationError\(password\) !== null\}/);
});

test('Layer 3: OnboardingScreen shows 3 steps, exact username error message, and optional location skip', () => {
  const src = readSrc('screens/OnboardingScreen.tsx');
  assert.match(src, /of 3/);
  assert.match(src, /username already exists/);
  assert.match(src, /What types of activities do you like\?/);
  assert.match(src, /What type of explorer are you\?/);
  assert.match(src, /Location access \(optional\)/);
  assert.match(src, /Allow location/);
  assert.match(src, /Not now/);
  assert.match(src, /status === 409/);
});
