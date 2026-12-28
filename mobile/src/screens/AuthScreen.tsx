import React, { useEffect, useRef, useState } from 'react';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import * as AppleAuthentication from 'expo-apple-authentication';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ArrowLeft, ShieldCheck, X } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { isOAuthConfigured } from '@/services/oauth';
import { BrandSplashMark } from '@/screens/SplashScreen';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

WebBrowser.maybeCompleteAuthSession();

const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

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

function GoogleSignInButton(): React.ReactElement {
  const { loginWithOAuth } = useApp();
  const { showToast } = useToast();
  const [oauthLoading, setOauthLoading] = useState(false);
  const webRedirectUri =
    Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : undefined;
  const [googleRequest, googleResponse, promptGoogleAsync] = Google.useIdTokenAuthRequest({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || undefined,
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || undefined,
    androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || undefined,
    redirectUri: webRedirectUri,
  });

  useEffect(() => {
    if (!googleResponse) return;
    if (googleResponse.type === 'success') {
      const idToken = googleResponse.params?.id_token;
      if (!idToken) {
        showToast({ kind: 'error', title: 'Google sign-in failed', description: 'No ID token returned.' });
        setOauthLoading(false);
        return;
      }
      loginWithOAuth('google', idToken)
        .catch(() => {})
        .finally(() => setOauthLoading(false));
    } else if (googleResponse.type === 'error') {
      showToast({
        kind: 'error',
        title: 'Google sign-in failed',
        description: googleResponse.error?.message || 'Please check OAuth redirect URI settings.',
      });
      setOauthLoading(false);
    } else {
      setOauthLoading(false);
    }
  }, [googleResponse, loginWithOAuth, showToast]);

  const handlePress = async () => {
    if (!googleRequest) return;
    setOauthLoading(true);
    try {
      await promptGoogleAsync();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Google sign-in failed', description: msg });
      setOauthLoading(false);
    }
  };

  return (
    <Button
      label="Continue with Google"
      variant="social"
      icon={<GoogleLogo />}
      loading={oauthLoading}
      disabled={!googleRequest || oauthLoading}
      onPress={() => void handlePress()}
    />
  );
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
  } = useApp();
  const { showToast } = useToast();
  const [mode, setMode] = useState<'signup' | 'login' | 'otp'>(initialMode);
  const [otpPurpose, setOtpPurpose] = useState<'verify_email' | 'login'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const otpInputRef = useRef<TextInput | null>(null);
  const [otpFocused, setOtpFocused] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'apple' | null>(null);
  const showGoogleAuth = isOAuthConfigured('google');
  const showAppleAuth = Platform.OS === 'ios' || Boolean(process.env.EXPO_PUBLIC_APPLE_CLIENT_ID);
  const showSocialAuth = showGoogleAuth || showAppleAuth;

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const handleAppleOAuth = async () => {
    // Apple Sign-In is native on iOS; Web and Android use email sign-in.
    if (Platform.OS !== 'ios') {
      showToast({
        kind: 'info',
        title: 'Apple Sign-In is iOS native',
        description: 'Use Email + OTP on Web/Android.',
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
      const { cooldownSeconds, devCode } = await sendEmailOtp(email.trim(), purpose);
      setOtpPurpose(purpose);
      setOtpCode('');
      setDevOtpHint(devCode ?? null);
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
    if (mode === 'signup' && password.length < 8) {
      showToast({
        kind: 'warning',
        title: 'Password too short',
        description: 'Use at least 8 characters to create your account.',
      });
      return;
    }
    setLoading(true);
    try {
      if (mode === 'signup') {
        const derivedName = cleanEmail.split('@')[0]?.replace(/[._-]+/g, ' ') || 'Explorer';
        await signup(cleanEmail, password, derivedName);
        const { cooldownSeconds, devCode } = await sendEmailOtp(cleanEmail, 'verify_email');
        setOtpPurpose('verify_email');
        setOtpCode('');
        setDevOtpHint(devCode ?? null);
        setResendCooldown(cooldownSeconds);
        setMode('otp');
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
          <View style={styles.brandRow}>
            <BrandSplashMark size={18} />
            <Text style={styles.brandName}>Waymark</Text>
            <View style={[styles.statusDot, { backgroundColor: backendOnline ? theme.colors.positive : theme.colors.textMuted }]} />
          </View>
          {onClose ? (
            <Pressable
              onPress={() => (mode === 'otp' ? setMode('login') : onClose())}
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={mode === 'otp' ? 'Back to sign in' : 'Back to welcome'}
            >
              {mode === 'otp' ? <ArrowLeft size={21} color={theme.colors.textPrimary} strokeWidth={1.8} /> : <X size={20} color={theme.colors.textPrimary} strokeWidth={1.8} />}
            </Pressable>
          ) : null}
        </View>

        {/* Bold Heading */}
        <View style={styles.headerBlock}>
          <Text style={styles.headline}>
            {mode === 'otp'
              ? 'We sent you a code'
              : mode === 'signup'
                ? 'Create an Account'
                : 'Welcome back'}
          </Text>
          <Text style={styles.subhead}>
            {mode === 'otp' ? (
              <>Please enter the 6-digit code sent to{' '}<Text style={styles.emailEmphasis}>{email.trim().toLowerCase()}.</Text></>
            ) : mode === 'signup' ? (
              'Save your quests, badges, and streaks securely.'
            ) : (
              'Sign in with your email and password, or request a one-time code.'
            )}
          </Text>
        </View>

        {mode === 'otp' ? (
          <View style={styles.otpForm}>
            <Text style={styles.otpLabel}>6-digit verification code</Text>
            <Pressable onPress={() => otpInputRef.current?.focus()} style={styles.otpCellRow} accessibilityLabel="Enter your six-digit code">
              <TextInput
                ref={otpInputRef}
                value={otpCode}
                onChangeText={(value) => setOtpCode(value.replace(/\D/g, '').slice(0, 6))}
                onFocus={() => setOtpFocused(true)}
                onBlur={() => setOtpFocused(false)}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="sms-otp"
                maxLength={6}
                accessibilityLabel="Six-digit verification code"
                style={styles.otpInput}
              />
              <View style={styles.otpCells} pointerEvents="none">
                {Array.from({ length: 6 }, (_, index) => (
                  <View key={index} style={[styles.otpCell, otpFocused && index === Math.min(otpCode.length, 5) && styles.otpCellActive]}>
                    <Text style={styles.otpDigit}>{otpCode[index] ?? ''}</Text>
                  </View>
                ))}
              </View>
            </Pressable>
            {devOtpHint ? (
              <Text style={styles.legalText}>
                Dev mode code: <Text style={styles.switchAccent}>{devOtpHint}</Text> (add{' '}
                <Text style={styles.legalLink}>RESEND_API_KEY</Text> to send real emails)
              </Text>
            ) : null}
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
            {showSocialAuth ? (
              <>
                <View style={styles.socialGroup}>
                  {showGoogleAuth ? <GoogleSignInButton /> : null}
                  {showAppleAuth ? (
                    <Button
                      label="Continue with Apple"
                      variant="social"
                      icon={<AppleLogo />}
                      loading={oauthLoading === 'apple'}
                      disabled={oauthLoading !== null}
                      onPress={() => void handleAppleOAuth()}
                    />
                  ) : null}
                </View>
                <View style={styles.dividerRow}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>or</Text>
                  <View style={styles.dividerLine} />
                </View>
              </>
            ) : null}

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
                placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                hint={
                  mode === 'signup' && password.length > 0 && password.length < 8
                    ? `${8 - password.length} more character${8 - password.length === 1 ? '' : 's'} required`
                    : undefined
                }
                hintTone="danger"
              />
              <Button
                label={mode === 'signup' ? 'Sign Up' : 'Log In'}
                variant="accent"
                onPress={() => void handleSubmit()}
                loading={loading}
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
            <Text style={styles.legalLink}>Terms of Service</Text> and{' '}
            <Text style={styles.legalLink}>Privacy Policy</Text>.
          </Text>
          <View style={styles.privacyRow}>
            <ShieldCheck size={14} color={theme.colors.accent} strokeWidth={2} />
            <Text style={styles.privacyText}>Exact GPS is never exposed publicly</Text>
          </View>
          <Pressable
            onPress={() => void continueWithDemo('Explorer')}
            hitSlop={8}
            style={styles.demoLink}
          >
            <Text style={styles.demoLinkText}>Try instant local demo →</Text>
          </Pressable>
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
    paddingHorizontal: 20,
    gap: 22,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandName: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 16, fontWeight: '700' },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerBlock: {
    gap: 6,
    marginTop: 4,
  },
  headline: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.7,
    lineHeight: 36,
  },
  emailEmphasis: { color: theme.colors.textPrimary, fontWeight: '700' },
  otpForm: { gap: 18, paddingTop: 8 },
  otpLabel: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 14, fontWeight: '600' },
  otpCellRow: { position: 'relative' },
  otpInput: { ...StyleSheet.absoluteFillObject, zIndex: 1, opacity: 0.01, color: 'transparent', fontSize: 24 },
  otpCells: { flexDirection: 'row', gap: 7 },
  otpCell: { flex: 1, minWidth: 0, height: 56, borderWidth: 1, borderColor: theme.colors.glassBorder, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surface },
  otpCellActive: { borderColor: theme.colors.accent, borderBottomWidth: 2 },
  otpDigit: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 23, fontWeight: '600', fontVariant: ['tabular-nums'] },
  subhead: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 15,
    fontWeight: '400',
    lineHeight: 22,
  },
  socialGroup: {
    gap: 12,
  },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 },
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
