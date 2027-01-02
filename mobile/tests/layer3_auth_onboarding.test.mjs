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

test('Layer 3: Reusable 6-digit OTP view is shared by signup and recovery', () => {
  const otpSrc = readSrc('components/auth/OtpVerificationView.tsx');
  assert.match(otpSrc, /We sent you a code/);
  assert.match(otpSrc, /Get a new code/);
  assert.match(otpSrc, /Open email app/);
  assert.match(otpSrc, /mailto:/);
  assert.match(otpSrc, /OTP_LENGTH = 6/);
  assert.match(otpSrc, /minWidth:\s*0/);
  assert.match(otpSrc, /flexBasis:\s*0/);

  const authSrc = readSrc('screens/AuthScreen.tsx');
  assert.match(authSrc, /<OtpVerificationView/);
  assert.match(authSrc, /\/v1\/auth\/signup\/request-otp/);
  assert.match(authSrc, /\/v1\/auth\/signup\/verify-otp/);
  assert.match(authSrc, /supabaseVerifyOtp\(cleanEmail, cleanCode, 'recovery'\)/);
});

test('Layer 3: Login uses password without OTP button', () => {
  const authSrc = readSrc('screens/AuthScreen.tsx');
  assert.doesNotMatch(authSrc, /Send 6-digit email OTP instead/);
  assert.match(authSrc, /Forgot password\?/);
});

test('Layer 3: Forgot password flow verifies OTP, matches passwords, and returns to login', () => {
  const authSrc = readSrc('screens/AuthScreen.tsx');
  assert.match(authSrc, /supabaseResetPasswordForEmail/);
  assert.match(authSrc, /supabaseUpdatePassword\(recoveryToken, newPassword\)/);
  assert.match(authSrc, /supabaseSignOut\(recoveryToken\)/);
  assert.match(authSrc, /Re-enter new password/);
  assert.match(authSrc, /Passwords do not match\./);
  assert.match(authSrc, /Password updated\. Please log in with your new password\./);
});

test('Layer 3: Continue with Apple button is present and wired to apple provider', () => {
  const authSrc = readSrc('screens/AuthScreen.tsx');
  assert.match(authSrc, /Continue with Apple/);
  assert.match(authSrc, /getSupabaseOAuthUrl\('apple', oauthRedirectUri\)/);
  assert.match(authSrc, /handleOAuth\('apple'\)/);
});

test('Layer 3: OnboardingScreen shows 4 steps, optional last name, birthday wheel page, exact username error, and optional location skip', () => {
  const src = readSrc('screens/OnboardingScreen.tsx');
  assert.match(src, /TOTAL_STEPS = 4/);
  assert.match(src, /Last name \(optional\)/);
  assert.match(src, /DateWheelPicker/);
  assert.match(src, /When's your birthday\?/);
  assert.match(src, /username already exists/);
  assert.match(src, /What types of activities do you like\?/);
  assert.match(src, /What type of explorer are you\?/);
  assert.match(src, /Location access \(optional\)/);
  assert.match(src, /Allow location/);
  assert.match(src, /Not now/);
  assert.match(src, /status === 409/);
});
