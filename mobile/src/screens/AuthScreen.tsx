import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import * as AppleAuthentication from 'expo-apple-authentication';
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ShieldCheck, X } from 'lucide-react-native';
import { DEMO_MODE_ENABLED, useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import { isOAuthConfigured, OAuthProvider } from '@/services/oauth';
import { isSupabaseAuthConfigured, SupabaseAuthError } from '@/services/supabase';
import { BrandSplashMark } from '@/screens/SplashScreen';
import { PRIVACY_POLICY_URL, TERMS_URL } from '@/screens/SettingsModal';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

WebBrowser.maybeCompleteAuthSession();

const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

function getPasswordValidationError(value: string): string | null {
  if (value.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Z]/.test(value)) return 'Include at least 1 uppercase letter.';
  if (!/[^A-Za-z0-9]/.test(value)) return 'Include at least 1 symbol (e.g. ! @ # $).';
  return null;
}

function GoogleLogo(): React.ReactElement {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.8-5.5 3.8-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.8 3.1 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.7 0 9.4-4 9.4-9.6 0-.6-.1-1.1-.2-1.6H12z"
      />
      <Path
        fill="#4285F4"
        d="M21.4 12.2c0-.6-.1-1.1-.2-1.6H12v3.9h5.5c-.3 1.4-1.1 2.6-2.3 3.4l3.5 2.7c2.1-1.9 2.7-4.8 2.7-8.4z"
      />
      <Path
        fill="#FBBC05"
        d="M6 14.1a6.1 6.1 0 0 1 0-4.2L2.5 7.2a9.8 9.8 0 0 0 0 9.6L6 14.1z"
      />
      <Path
        fill="#34A853"
        d="M12 21.8c2.7 0 5-.9 6.7-2.4l-3.5-2.7c-.9.6-2 .9-3.2.9-2.5 0-4.7-1.7-5.5-4L3 16.3a9.8 9.8 0 0 0 9 5.5z"
      />
    </Svg>
  );
}

function AppleLogo(): React.ReactElement {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill={theme.colors.textPrimary}>
      <Path d="M16.36 12.7c0-2.1 1.7-3.1 1.78-3.16-.97-1.42-2.48-1.62-3.02-1.64-1.28-.13-2.5.76-3.16.76-.65 0-1.66-.74-2.73-.72-1.4.02-2.7.82-3.42 2.08-1.46 2.53-.37 6.27 1.04 8.32.7 1.01 1.52 2.14 2.6 2.1 1.05-.04 1.44-.67 2.71-.67 1.27 0 1.62.67 2.72.65 1.12-.02 1.83-1.02 2.52-2.03.8-1.16 1.12-2.29 1.14-2.35-.02-.01-2.18-.84-2.18-3.34zM14.28 6.45c.58-.7.97-1.67.86-2.65-.83.03-1.85.55-2.45 1.25-.53.62-1 1.61-.87 2.56.93.07 1.88-.47 2.46-1.16z" />
    </Svg>
  );
}

function GoogleAuthBridge({
  redirectUri,
  onPromptReady,
  onToken,
  onError,
  onCancel,
}: {
  redirectUri: string | undefined;
  onPromptReady: (prompt: (() => Promise<unknown>) | null) => void;
  onToken: (idToken: string) => void;
  onError: (message: string) => void;
  onCancel: () => void;
}): null {
  const [googleRequest, googleResponse, promptGoogleAsync] = Google.useIdTokenAuthRequest({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || undefined,
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || undefined,
    androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || undefined,
    redirectUri,
  });

  useEffect(() => {
    onPromptReady(googleRequest ? () => promptGoogleAsync() : null);
    return () => onPromptReady(null);
  }, [googleRequest, onPromptReady, promptGoogleAsync]);

  useEffect(() => {
    if (!googleResponse) return;
    if (googleResponse.type === 'success') {
      const idToken = googleResponse.params?.id_token;
      if (!idToken) {
        onError('No ID token returned.');
        return;
      }
      onToken(idToken);
    } else if (googleResponse.type === 'error') {
      onError(googleResponse.error?.message || 'Please check OAuth redirect URI settings.');
    } else {
      onCancel();
    }
  }, [googleResponse, onCancel, onError, onToken]);

  return null;
}

export function AuthScreen({
  initialMode = 'signup',
  onClose,
}: {
  initialMode?: 'signup' | 'login';
  onClose?: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const {
    signup,
    login,
    loginWithOAuth,
    sendEmailOtp,
    verifyEmailOtp,
    continueWithDemo,
    backendOnline,
  } = useAuth();
  const { showToast } = useToast();
  const [mode, setMode] = useState<'signup' | 'login' | 'otp'>(initialMode);
  const [otpPurpose, setOtpPurpose] = useState<'verify_email' | 'login'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<OAuthProvider | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const googleConfigured = isOAuthConfigured('google');
  const googlePromptRef = useRef<(() => Promise<unknown>) | null>(null);

  const webRedirectUri =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname.startsWith('/Waymark') ? '/Waymark' : ''}`
      : undefined;

  const handleGooglePromptReady = useCallback((prompt: (() => Promise<unknown>) | null) => {
    googlePromptRef.current = prompt;
  }, []);

  const handleGoogleToken = useCallback(
    (idToken: string) => {
      loginWithOAuth('google', idToken)
        .catch(() => {})
        .finally(() => setOauthLoading(null));
    },
    [loginWithOAuth]
  );

  const handleGoogleError = useCallback(
    (description: string) => {
      showToast({ kind: 'error', title: 'Google sign-in failed', description });
      setOauthLoading(null);
    },
    [showToast]
  );

  const handleGoogleCancel = useCallback(() => {
    setOauthLoading(null);
  }, []);

  const handleOAuth = async (provider: OAuthProvider) => {
    if (provider === 'google') {
      if (!googleConfigured || !googlePromptRef.current) {
        showToast({
          kind: 'warning',
          title: 'Google sign-in not ready',
          description: 'Verify EXPO_PUBLIC_GOOGLE_CLIENT_ID is set and reload.',
        });
        return;
      }
      setOauthLoading('google');
      try {
        await googlePromptRef.current();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Please try again.';
        showToast({ kind: 'error', title: 'Google sign-in failed', description: msg });
        setOauthLoading(null);
      }
      return;
    }

    // Apple Sign-In (native on iOS; honest message on Web/Android without Services ID)
    if (Platform.OS !== 'ios') {
      showToast({
        kind: 'info',
        title: 'Apple Sign-In is iOS native',
        description: 'Use Google or Email + OTP on Web/Android.',
      });
      return;
    }

    setOauthLoading('apple');
    try {
      const cred = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!cred.identityToken) {
        showToast({ kind: 'error', title: 'Apple sign-in failed', description: 'No identity token returned.' });
        return;
      }
      const fullName = [cred.fullName?.givenName, cred.fullName?.familyName].filter(Boolean).join(' ');
      await loginWithOAuth('apple', cred.identityToken, fullName || undefined);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code !== 'ERR_REQUEST_CANCELED') {
        const msg = err instanceof Error ? err.message : 'Please try again.';
        showToast({ kind: 'error', title: 'Apple sign-in failed', description: msg });
      }
    } finally {
      setOauthLoading(null);
    }
  };

  const handleRequestOtp = async (purpose: 'verify_email' | 'login' = 'login') => {
    if (!email.trim() || !email.includes('@')) {
      showToast({ kind: 'warning', title: 'Enter a valid email first' });
      return;
    }
    setLoading(true);
    try {
      const { cooldownSeconds } = await sendEmailOtp(email.trim(), purpose);
      setOtpPurpose(purpose);
      setOtpCode('');
      setOtpSent(true);
      setResendCooldown(cooldownSeconds);
      setMode('otp');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send code.';
      showToast({ kind: 'error', title: msg });
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (otpCode.trim().length !== 6) {
      showToast({ kind: 'warning', title: 'Enter the 6-digit code' });
      return;
    }
    setLoading(true);
    try {
      await verifyEmailOtp(email.trim(), otpCode.trim(), otpPurpose);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Incorrect code.';
      showToast({ kind: 'error', title: msg });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (mode === 'otp') {
      await handleVerifyOtp();
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      showToast({
        kind: 'warning',
        title: 'Invalid email address',
        description: 'Enter a valid email like name@example.com.',
      });
      return;
    }
    if (!password.trim()) {
      showToast({ kind: 'warning', title: 'Enter your password' });
      return;
    }
    if (mode === 'signup') {
      const pwError = getPasswordValidationError(password);
      if (pwError) {
        showToast({
          kind: 'warning',
          title: 'Weak password',
          description: pwError,
        });
        return;
      }
    }
    setLoading(true);
    try {
      if (mode === 'signup') {
        const derivedName = cleanEmail.split('@')[0]?.replace(/[._-]+/g, ' ') || 'Explorer';
        try {
          await signup(cleanEmail, password, derivedName);
        } catch (err) {
          const code = (err as { code?: string })?.code;
          const status = err instanceof SupabaseAuthError ? err.status : (err as { status?: number })?.status;
          if (code === 'email_taken' || status === 409) {
            setPassword('');
            setMode('login');
            showToast({
              kind: 'info',
              title: 'Account already exists',
              description: 'Sign in with your password instead.',
            });
            return;
          }
          if (status === 429) {
            showToast({
              kind: 'warning',
              title: 'Email limit reached',
              description: 'Too many signup emails were sent. Please wait a minute and retry.',
            });
            return;
          }
          throw err;
        }
        if (isSupabaseAuthConfigured()) {
          return;
        }
        setOtpPurpose('verify_email');
        setOtpCode('');
        setOtpSent(false);
        setMode('otp');
        try {
          const { cooldownSeconds } = await sendEmailOtp(cleanEmail, 'verify_email');
          setOtpSent(true);
          setResendCooldown(cooldownSeconds);
        } catch (otpErr) {
          const msg = otpErr instanceof Error ? otpErr.message : 'Could not send verification code. Tap Resend.';
          showToast({ kind: 'error', title: 'Email delivery failed', description: msg });
        }
      } else {
        await login(cleanEmail, password);
      }
    } catch {
      // Surfaced via toast
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {googleConfigured ? (
        <GoogleAuthBridge
          redirectUri={webRedirectUri}
          onPromptReady={handleGooglePromptReady}
          onToken={handleGoogleToken}
          onError={handleGoogleError}
          onCancel={handleGoogleCancel}
        />
      ) : null}
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: Math.max(22, insets.top + 10),
            paddingBottom: Math.max(28, insets.bottom + 18),
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Top Bar with Close button */}
        <View style={styles.topRow}>
          <View style={styles.brandChip}>
            <BrandSplashMark size={16} />
            <Text style={styles.brandChipText}>Waymark</Text>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: backendOnline ? theme.colors.positive : theme.colors.gold },
              ]}
            />
          </View>
          {onClose ? (
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.72 }]}
              hitSlop={10}
              accessibilityLabel="Back to welcome"
            >
              <X size={20} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
          ) : null}
        </View>

        {/* Bold Heading */}
        <View style={styles.headerBlock}>
          <Text style={styles.headline}>
            {mode === 'otp'
              ? 'Check your email'
              : mode === 'signup'
                ? 'Create an Account'
                : 'Welcome back'}
          </Text>
          <Text style={styles.subhead}>
            {mode === 'otp'
              ? otpSent
                ? `Enter the 6-digit code sent to ${email.trim().toLowerCase()}.`
                : `Could not deliver a code to ${email.trim().toLowerCase()} yet. Tap Resend below.`
              : mode === 'signup'
                ? 'Save your quests, badges, and streaks securely.'
                : Platform.OS === 'ios'
                  ? 'Sign in with Google, Apple, password, or a 6-digit email code.'
                  : 'Sign in with Google, password, or a 6-digit email code.'}
          </Text>
        </View>

        {mode === 'otp' ? (
          <View style={styles.form}>
            <InputField
              label="6-digit verification code"
              placeholder="000000"
              value={otpCode}
              onChangeText={(t) => setOtpCode(t.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              maxLength={6}
              style={{ letterSpacing: 6, textAlign: 'center', fontSize: 20 }}
            />
            <Button
              label="Verify & Continue"
              variant="accent"
              onPress={() => void handleVerifyOtp()}
              loading={loading}
              disabled={otpCode.length !== 6}
              style={{ marginTop: 6 }}
            />
            <View style={styles.switchRow}>
              <Pressable
                onPress={() => void handleRequestOtp(otpPurpose)}
                disabled={resendCooldown > 0 || loading}
                hitSlop={8}
              >
                <Text style={[styles.switchAccent, resendCooldown > 0 && { opacity: 0.45 }]}>
                  {resendCooldown > 0 ? `Resend code (${resendCooldown}s)` : 'Resend code'}
                </Text>
              </Pressable>
              <Text style={styles.switchMuted}>  ·  </Text>
              <Pressable onPress={() => setMode('login')} hitSlop={8}>
                <Text style={styles.switchMuted}>Change email</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <>
            {/* Social SSO Pill Buttons */}
            <View style={styles.socialGroup}>
              <Button
                label="Continue with Google"
                variant="social"
                icon={<GoogleLogo />}
                loading={oauthLoading === 'google'}
                disabled={oauthLoading !== null}
                onPress={() => void handleOAuth('google')}
              />
              {Platform.OS === 'ios' ? (
                <Button
                  label="Continue with Apple"
                  variant="social"
                  icon={<AppleLogo />}
                  loading={oauthLoading === 'apple'}
                  disabled={oauthLoading !== null}
                  onPress={() => void handleOAuth('apple')}
                />
              ) : null}
            </View>

            {/* Clean Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or</Text>
              <View style={styles.dividerLine} />
            </View>

            {/* Email Form */}
            <View style={styles.form}>
              <InputField
                label="Email"
                placeholder="you@example.com"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />
              <InputField
                label="Password"
                placeholder={mode === 'signup' ? '8+ chars, 1 capital, 1 symbol' : 'Your password'}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                hint={
                  mode === 'signup' && password.length > 0
                    ? (getPasswordValidationError(password) ?? undefined)
                    : undefined
                }
                hintTone="danger"
              />
              {mode === 'signup' ? (
                <View style={styles.pwChecklist}>
                  <Text
                    style={[
                      styles.pwCheckItem,
                      password.length >= 8 && styles.pwCheckItemPass,
                    ]}
                  >
                    {password.length >= 8 ? '\u2713' : '\u2022'} At least 8 characters
                  </Text>
                  <Text
                    style={[
                      styles.pwCheckItem,
                      /[A-Z]/.test(password) && styles.pwCheckItemPass,
                    ]}
                  >
                    {/[A-Z]/.test(password) ? '\u2713' : '\u2022'} 1 uppercase letter
                  </Text>
                  <Text
                    style={[
                      styles.pwCheckItem,
                      /[^A-Za-z0-9]/.test(password) && styles.pwCheckItemPass,
                    ]}
                  >
                    {/[^A-Za-z0-9]/.test(password) ? '\u2713' : '\u2022'} 1 symbol (e.g. ! @ # $)
                  </Text>
                </View>
              ) : null}
              <Button
                label={mode === 'signup' ? 'Sign Up' : 'Log In'}
                variant="accent"
                onPress={() => void handleSubmit()}
                loading={loading}
                disabled={mode === 'signup' && getPasswordValidationError(password) !== null}
                style={{ marginTop: 6 }}
              />
              {mode === 'login' ? (
                <Button
                  label="Send 6-digit email OTP instead"
                  variant="ghost"
                  onPress={() => void handleRequestOtp('login')}
                  disabled={loading}
                />
              ) : null}
            </View>

            {/* Mode Toggle */}
            <Pressable
              onPress={() => setMode((m) => (m === 'signup' ? 'login' : 'signup'))}
              style={styles.switchRow}
              hitSlop={8}
            >
              <Text style={styles.switchMuted}>
                {mode === 'signup' ? 'Already have an account? ' : 'New to Waymark? '}
              </Text>
              <Text style={styles.switchAccent}>
                {mode === 'signup' ? 'Log in' : 'Create account'}
              </Text>
            </Pressable>
          </>
        )}

        {/* Legal + Privacy Footnote */}
        <View style={styles.legalBlock}>
          <Text style={styles.legalText}>
            By continuing, you agree to our{' '}
            <Text
              style={styles.legalLink}
              onPress={() => void Linking.openURL(TERMS_URL)}
            >
              Terms of Service
            </Text>{' '}
            and{' '}
            <Text
              style={styles.legalLink}
              onPress={() => void Linking.openURL(PRIVACY_POLICY_URL)}
            >
              Privacy Policy
            </Text>
            .
          </Text>
          <View style={styles.privacyRow}>
            <ShieldCheck size={14} color={theme.colors.accent} strokeWidth={2} />
            <Text style={styles.privacyText}>Exact GPS is never exposed publicly</Text>
          </View>
          {DEMO_MODE_ENABLED ? (
            <Pressable
              onPress={() => void continueWithDemo('Explorer')}
              hitSlop={8}
              style={styles.demoLink}
            >
              <Text style={styles.demoLinkText}>Try instant local demo →</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 22,
    gap: 20,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  brandChipText: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 13,
    fontWeight: '500',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBlock: {
    gap: 6,
    marginTop: 4,
  },
  headline: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 28,
    fontWeight: '500',
    letterSpacing: -0.6,
    lineHeight: 34,
  },
  subhead: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 24,
  },
  pwChecklist: {
    gap: 3,
    marginTop: -6,
  },
  pwCheckItem: {
    fontFamily: theme.font.family,
    fontSize: 12,
    lineHeight: 16,
    color: theme.colors.textMuted,
  },
  pwCheckItemPass: {
    color: theme.colors.positive,
    fontWeight: '600',
  },
  socialGroup: {
    gap: 12,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: theme.colors.glassBorderSubtle,
  },
  dividerText: {
    color: theme.colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  form: {
    gap: 14,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  switchMuted: {
    color: theme.colors.textSecondary,
    fontSize: 14,
  },
  switchAccent: {
    fontFamily: theme.font.family,
    color: theme.colors.accent,
    fontSize: 14,
    fontWeight: '500',
  },
  legalBlock: {
    marginTop: 'auto',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
  },
  legalText: {
    color: theme.colors.textMuted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  legalLink: {
    color: theme.colors.textSecondary,
    textDecorationLine: 'underline',
  },
  privacyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  privacyText: {
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  demoLink: {
    paddingVertical: 4,
  },
  demoLinkText: {
    color: theme.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
});
