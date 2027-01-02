import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import {
  ApiError,
  apiRequest,
  isExplicitAuthRevocationError,
  pingBackend,
  setTokenRefreshHandler,
} from '@/services/api';
import {
  isSupabaseAuthConfigured,
  SupabaseAuthSession,
  supabaseRefresh,
  supabaseSignIn,
  supabaseSignOut,
  supabaseSignUp,
} from '@/services/supabase';
import { clearOfflineQueue } from '@/services/offlineQueue';
import {
  configureForegroundNotifications,
  registerExistingPushTokenIfGranted,
  unregisterPushToken,
} from '@/services/pushNotifications';
import { clearPersistedQueryCache, queryClient } from '@/lib/queryClient';
import { queryKeys } from '@/hooks/queries/keys';
import { useToast } from '@/components/ui/ToastProvider';
import {
  OnboardingRequestDto,
  ProfilePublic,
  UpdateProfileRequestDto,
} from '@/types/domain';

const AUTH_STORAGE_KEY = 'waymark_state_v1';
export const DEMO_MODE_ENABLED = process.env.EXPO_PUBLIC_DEMO_MODE === 'true';

/** Returns true when a JWT's exp claim is expired or within skewSeconds of expiring. */
function isJwtExpiringSoon(token: string, skewSeconds = 60): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    if (typeof globalThis.atob !== 'function') return false;
    const decoded = JSON.parse(globalThis.atob(padded)) as { exp?: unknown };
    if (typeof decoded.exp !== 'number') return false;
    return decoded.exp <= Math.floor(Date.now() / 1000) + skewSeconds;
  } catch {
    return false;
  }
}

interface PersistedAuthState {
  token: string | null;
  refreshToken: string | null;
  authProvider: 'supabase' | 'legacy';
  demoMode: boolean;
  onboardingCompleted: boolean;
  profile: ProfilePublic | null;
}

const DEFAULT_AUTH_STATE: PersistedAuthState = {
  token: null,
  refreshToken: null,
  authProvider: 'legacy',
  demoMode: false,
  onboardingCompleted: false,
  profile: null,
};

interface AuthContextValue extends PersistedAuthState {
  hydrating: boolean;
  backendOnline: boolean;
  syncError: string | null;
  pendingWelcome: boolean;
  dismissWelcome: () => void;
  setSyncError: (err: string | null) => void;
  retrySync: () => Promise<void>;
  updateLocalProfile: (updater: (prev: ProfilePublic) => ProfilePublic) => Promise<void>;
  setAuthProfile: (profile: ProfilePublic, onboardingCompleted?: boolean) => Promise<void>;
  signup: (email: string, password: string, displayName: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  loginWithOAuth: (
    provider: 'google' | 'apple',
    idToken: string,
    displayName?: string,
  ) => Promise<void>;
  sendEmailOtp: (
    email: string,
    purpose?: 'verify_email' | 'login',
  ) => Promise<{ cooldownSeconds: number; devCode?: string }>;
  verifyEmailOtp: (
    email: string,
    code: string,
    purpose?: 'verify_email' | 'login',
  ) => Promise<void>;
  hydrateSupabaseSession: (session: SupabaseAuthSession) => Promise<void>;
  continueWithDemo: (displayName: string) => Promise<void>;
  completeOnboarding: (payload: OnboardingRequestDto) => Promise<void>;
  updateProfile: (payload: UpdateProfileRequestDto) => Promise<void>;
  exportMyData: () => Promise<string>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { showToast } = useToast();
  const [state, setState] = useState<PersistedAuthState>(DEFAULT_AUTH_STATE);
  const [hydrating, setHydrating] = useState(true);
  const [backendOnline, setBackendOnline] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [pendingWelcome, setPendingWelcome] = useState(false);

  const stateRef = useRef<PersistedAuthState>(state);
  stateRef.current = state;

  const persist = useCallback(async (next: PersistedAuthState) => {
    stateRef.current = next;
    setState(next);
    try {
      await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Non-blocking storage fallback
    }
  }, []);

  const clearSessionState = useCallback(
    async (toast?: { kind: 'info' | 'warning'; title: string; description?: string }) => {
      await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
      await clearOfflineQueue();
      await clearPersistedQueryCache();
      setPendingWelcome(false);
      setSyncError(null);
      stateRef.current = DEFAULT_AUTH_STATE;
      setState(DEFAULT_AUTH_STATE);
      if (toast) showToast(toast);
    },
    [showToast],
  );

  const dismissWelcome = useCallback(() => {
    setPendingWelcome(false);
  }, []);

  const refreshAccessToken = useCallback(
    async (current: PersistedAuthState): Promise<string | null> => {
      if (!current.refreshToken || current.demoMode) return null;
      if (current.authProvider === 'supabase' && isSupabaseAuthConfigured()) {
        const refreshed = await supabaseRefresh(current.refreshToken);
        await persist({
          ...current,
          token: refreshed.access_token,
          refreshToken: refreshed.refresh_token,
        });
        return refreshed.access_token;
      }
      const refreshed = await apiRequest<{ access_token: string; refresh_token: string }>(
        '/v1/auth/refresh',
        { method: 'POST', body: { refresh_token: current.refreshToken } },
      );
      await persist({
        ...current,
        token: refreshed.access_token,
        refreshToken: refreshed.refresh_token,
      });
      return refreshed.access_token;
    },
    [persist],
  );

  useEffect(() => {
    setTokenRefreshHandler(async () => {
      const current = stateRef.current;
      if (!current.refreshToken || current.demoMode) return null;
      try {
        return await refreshAccessToken(current);
      } catch (refreshErr) {
        if (isExplicitAuthRevocationError(refreshErr)) {
          await clearSessionState({
            kind: 'info',
            title: 'Session expired',
            description: 'Please sign in again.',
          });
        }
        return null;
      }
    });
    return () => setTokenRefreshHandler(null);
  }, [clearSessionState, refreshAccessToken]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
        let nextHydrated: PersistedAuthState = DEFAULT_AUTH_STATE;
        if (raw && active) {
          const parsed = JSON.parse(raw) as Partial<PersistedAuthState>;
          const restoredDemo = DEMO_MODE_ENABLED && Boolean(parsed.demoMode);
          nextHydrated = {
            token: parsed.token ?? null,
            refreshToken: parsed.refreshToken ?? null,
            authProvider: parsed.authProvider === 'supabase' ? 'supabase' : 'legacy',
            demoMode: restoredDemo,
            onboardingCompleted: Boolean(parsed.onboardingCompleted),
            profile: parsed.profile ?? null,
          };
          stateRef.current = nextHydrated;
          setState(nextHydrated);
        }

        const online = await pingBackend();
        if (active) setBackendOnline(online);

        if (nextHydrated.token && !nextHydrated.demoMode && active) {
          if (!online) {
            setSyncError('Could not reach the Waymark server. Check your connection and retry.');
          } else if (nextHydrated.refreshToken && isJwtExpiringSoon(nextHydrated.token)) {
            try {
              await refreshAccessToken(nextHydrated);
            } catch (refreshErr) {
              if (isExplicitAuthRevocationError(refreshErr)) {
                await clearSessionState({
                  kind: 'info',
                  title: 'Session expired',
                  description: 'Please sign in again.',
                });
                return;
              }
              if (active) {
                setSyncError(
                  refreshErr instanceof Error
                    ? refreshErr.message
                    : 'Failed to refresh your session.',
                );
              }
            }
          }
        }
      } catch {
        // Ignore corrupt cache
      }
      if (active) setHydrating(false);
    })();
    return () => {
      active = false;
    };
  }, [clearSessionState, refreshAccessToken]);

  useEffect(() => {
    configureForegroundNotifications();
  }, []);

  useEffect(() => {
    if (!state.token || state.demoMode) return;
    void registerExistingPushTokenIfGranted(state.token);
  }, [state.demoMode, state.token]);

  const setAuthProfile = useCallback(
    async (profile: ProfilePublic, onboardingCompleted?: boolean) => {
      const current = stateRef.current;
      const nextOnboarding = onboardingCompleted ?? current.onboardingCompleted;
      if (
        current.onboardingCompleted === nextOnboarding &&
        JSON.stringify(current.profile) === JSON.stringify(profile)
      ) {
        return;
      }
      await persist({
        ...current,
        profile,
        onboardingCompleted: nextOnboarding,
      });
    },
    [persist],
  );

  const updateLocalProfile = useCallback(
    async (updater: (prev: ProfilePublic) => ProfilePublic) => {
      const current = stateRef.current;
      if (!current.profile) return;
      await persist({
        ...current,
        profile: updater(current.profile),
      });
    },
    [persist],
  );

  const hydrateMeAfterAuth = useCallback(
    async (token: string, base: PersistedAuthState) => {
      const board = await apiRequest<{
        profile: ProfilePublic;
        onboarding_completed: boolean;
      }>('/v1/me/board', { token });
      setSyncError(null);
      await persist({
        ...base,
        token,
        demoMode: false,
        profile: board.profile,
        onboardingCompleted: board.onboarding_completed,
      });
      void queryClient.invalidateQueries();
    },
    [persist],
  );

  const retrySync = useCallback(async () => {
    const current = stateRef.current;
    if (!current.token || current.demoMode) return;
    const online = await pingBackend();
    setBackendOnline(online);
    if (!online) {
      setSyncError('Could not reach the Waymark server. Check your connection and retry.');
      return;
    }
    try {
      await hydrateMeAfterAuth(current.token, current);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync your latest data.');
    }
  }, [hydrateMeAfterAuth]);

  const signup = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (isSupabaseAuthConfigured()) {
        try {
          const { session, needsEmailConfirm } = await supabaseSignUp(email, password, displayName);
          setBackendOnline(true);
          if (session) {
            const nextBase: PersistedAuthState = {
              ...stateRef.current,
              token: session.access_token,
              refreshToken: session.refresh_token,
              authProvider: 'supabase',
            };
            await persist(nextBase);
            try {
              await hydrateMeAfterAuth(session.access_token, nextBase);
            } catch (syncErr) {
              showToast({
                kind: 'warning',
                title: 'Account created — reconnecting',
                description: 'Tap Log in if the feed does not load right away.',
              });
              throw syncErr;
            }
            setPendingWelcome(true);
            return;
          }
          if (needsEmailConfirm) {
            showToast({
              kind: 'info',
              title: 'Check your email',
              description: 'Confirm your email link, then log in.',
            });
          }
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not create account.';
          showToast({ kind: 'error', title: msg });
          throw err;
        }
      }
      try {
        await apiRequest<{
          access_token: string;
          refresh_token?: string;
          profile: ProfilePublic;
          onboarding_completed: boolean;
        }>('/v1/auth/signup', {
          method: 'POST',
          body: { email: email.trim().toLowerCase(), password, display_name: displayName },
        });
        setBackendOnline(true);
      } catch (err) {
        if (err instanceof ApiError) {
          showToast({ kind: 'error', title: err.message, description: `Ref: ${err.requestId}` });
          throw err;
        }
        showToast({
          kind: 'error',
          title: 'Could not reach server',
          description: 'Start the backend or use "Try instant local demo".',
        });
        throw err;
      }
    },
    [hydrateMeAfterAuth, persist, showToast],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      if (isSupabaseAuthConfigured()) {
        try {
          const session = await supabaseSignIn(email, password);
          setBackendOnline(true);
          const nextBase: PersistedAuthState = {
            ...stateRef.current,
            token: session.access_token,
            refreshToken: session.refresh_token,
            authProvider: 'supabase',
          };
          await persist(nextBase);
          await hydrateMeAfterAuth(session.access_token, nextBase);
          showToast({ kind: 'success', title: 'Welcome back' });
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Invalid email or password.';
          showToast({ kind: 'error', title: msg });
          throw err;
        }
      }
      try {
        const res = await apiRequest<{
          access_token: string;
          refresh_token?: string;
          profile: ProfilePublic;
          onboarding_completed: boolean;
        }>('/v1/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        setBackendOnline(true);
        await hydrateMeAfterAuth(res.access_token, {
          ...stateRef.current,
          token: res.access_token,
          refreshToken: res.refresh_token ?? null,
          authProvider: 'legacy',
          profile: res.profile,
          onboardingCompleted: res.onboarding_completed,
        });
        showToast({
          kind: 'success',
          title: 'Welcome back',
          description: `Signed in as ${res.profile.display_name}`,
        });
      } catch (err) {
        if (err instanceof ApiError) {
          showToast({ kind: 'error', title: err.message, description: `Ref: ${err.requestId}` });
          throw err;
        }
        showToast({
          kind: 'warning',
          title: 'Backend not reachable',
          description: 'Use "Try Instant Local Demo" or start uvicorn.',
        });
        throw err;
      }
    },
    [hydrateMeAfterAuth, persist, showToast],
  );

  const loginWithOAuth = useCallback(
    async (provider: 'google' | 'apple', idToken: string, displayName?: string) => {
      try {
        const res = await apiRequest<{
          access_token: string;
          refresh_token?: string;
          profile: ProfilePublic;
          onboarding_completed: boolean;
        }>('/v1/auth/oauth', {
          method: 'POST',
          body: { provider, id_token: idToken, display_name: displayName },
        });
        setBackendOnline(true);
        await hydrateMeAfterAuth(res.access_token, {
          ...stateRef.current,
          token: res.access_token,
          refreshToken: res.refresh_token ?? null,
          authProvider: 'legacy',
          profile: res.profile,
          onboardingCompleted: res.onboarding_completed,
        });
        showToast({
          kind: 'success',
          title: res.onboarding_completed ? 'Welcome back' : 'Account ready',
          description: `Signed in with ${provider === 'google' ? 'Google' : 'Apple'}`,
        });
      } catch (err) {
        if (err instanceof ApiError) {
          showToast({ kind: 'error', title: err.message, description: `Ref: ${err.requestId}` });
          throw err;
        }
        throw err;
      }
    },
    [hydrateMeAfterAuth, showToast],
  );

  const sendEmailOtp = useCallback(
    async (email: string, purpose: 'verify_email' | 'login' = 'verify_email') => {
      const res = await apiRequest<{ cooldown_seconds: number; dev_code?: string }>(
        '/v1/auth/email-otp/send',
        { method: 'POST', body: { email: email.trim().toLowerCase(), purpose } },
      );
      showToast({
        kind: 'info',
        title: 'Verification code sent',
        description: 'Check your email inbox for the 6-digit code.',
      });
      return { cooldownSeconds: res.cooldown_seconds, devCode: res.dev_code };
    },
    [showToast],
  );

  const verifyEmailOtp = useCallback(
    async (email: string, code: string, purpose: 'verify_email' | 'login' = 'verify_email') => {
      const res = await apiRequest<{
        access_token: string;
        refresh_token?: string;
        profile: ProfilePublic;
        onboarding_completed: boolean;
      }>('/v1/auth/email-otp/verify', {
        method: 'POST',
        body: { email: email.trim().toLowerCase(), code: code.trim(), purpose },
      });
      setBackendOnline(true);
      await hydrateMeAfterAuth(res.access_token, {
        ...stateRef.current,
        token: res.access_token,
        refreshToken: res.refresh_token ?? null,
        authProvider: 'legacy',
        profile: res.profile,
        onboardingCompleted: res.onboarding_completed,
      });
      if (!res.onboarding_completed) {
        setPendingWelcome(true);
      } else {
        showToast({
          kind: 'success',
          title: 'Welcome back',
          description: `Signed in as ${res.profile.display_name}`,
        });
      }
    },
    [hydrateMeAfterAuth, showToast],
  );

  const hydrateSupabaseSession = useCallback(
    async (session: SupabaseAuthSession) => {
      setBackendOnline(true);
      const nextBase: PersistedAuthState = {
        ...stateRef.current,
        token: session.access_token,
        refreshToken: session.refresh_token,
        authProvider: 'supabase',
      };
      await persist(nextBase);
      await hydrateMeAfterAuth(session.access_token, nextBase);
    },
    [hydrateMeAfterAuth, persist],
  );

  const continueWithDemo = useCallback(
    async (displayName: string) => {
      if (!DEMO_MODE_ENABLED) {
        showToast({
          kind: 'error',
          title: 'Demo mode disabled',
          description: 'Set EXPO_PUBLIC_DEMO_MODE=true to use local demo mode.',
        });
        return;
      }
      const localProfile: ProfilePublic = {
        id: `demo_${Date.now()}`,
        handle: null,
        display_name: displayName.trim() || 'Explorer',
        avatar_preset_id: 'pine_compass',
        avatar_data_url: null,
        bio: '',
        macro_region: 'Himachal Pradesh, IN',
        terrain_pref: 'both',
        pulse_visibility: 'public_buffered',
        show_exact_gps: false,
        total_points: 0,
        explorer_level: 1,
        current_streak_weeks: 1,
        member_since_bucket: 'Recently',
      };
      await persist({
        ...DEFAULT_AUTH_STATE,
        demoMode: true,
        profile: localProfile,
        onboardingCompleted: false,
      });
      queryClient.setQueryData(queryKeys.board.me(localProfile.id), {
        profile: localProfile,
        onboarding_completed: false,
        badges: [],
        gallery: [],
        activity: [
          {
            id: `act_${Date.now()}`,
            kind: 'profile',
            title: 'Joined Waymark',
            subtitle: 'Explorer passport initialized',
            points_delta: 0,
            time_bucket: 'Recently',
          },
        ],
      });
      showToast({
        kind: 'info',
        title: 'Demo workspace ready',
        description: 'Complete your profile passport.',
      });
    },
    [persist, showToast],
  );

  const completeOnboarding = useCallback(
    async (payload: OnboardingRequestDto) => {
      const current = stateRef.current;
      if (current.token && !current.demoMode) {
        try {
          await apiRequest('/v1/profiles/onboarding', {
            method: 'POST',
            token: current.token,
            body: payload,
          });
          await hydrateMeAfterAuth(current.token, current);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          showToast({
            kind: 'success',
            title: 'Passport unlocked',
            description: `@${payload.handle} is live.`,
          });
          return;
        } catch (err) {
          if (err instanceof ApiError) {
            showToast({ kind: 'error', title: err.message, description: `Ref: ${err.requestId}` });
          } else {
            showToast({
              kind: 'error',
              title: 'Could not save passport',
              description: 'Check your connection and try again.',
            });
          }
          throw err;
        }
      }

      if (!current.profile) return;
      const cleanHandle = payload.handle.trim().toLowerCase().replace(/^@/, '');
      const updatedProfile: ProfilePublic = {
        ...current.profile,
        handle: cleanHandle,
        display_name: payload.display_name.trim(),
        avatar_preset_id: payload.avatar_preset_id,
        macro_region: payload.macro_region,
        terrain_pref: payload.terrain_pref,
        bio: payload.bio.trim(),
        pulse_visibility: payload.pulse_visibility,
      };
      await persist({
        ...current,
        profile: updatedProfile,
        onboardingCompleted: true,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        kind: 'success',
        title: 'Passport unlocked',
        description: `Welcome, @${cleanHandle}`,
      });
    },
    [hydrateMeAfterAuth, persist, showToast],
  );

  const updateProfile = useCallback(
    async (payload: UpdateProfileRequestDto) => {
      const current = stateRef.current;
      if (current.demoMode) {
        if (!current.profile) return;
        const nextProfile: ProfilePublic = {
          ...current.profile,
          display_name: payload.display_name ?? current.profile.display_name,
          handle: payload.handle ?? current.profile.handle,
          bio: payload.bio ?? current.profile.bio,
          macro_region: payload.macro_region ?? current.profile.macro_region,
          avatar_preset_id: payload.avatar_preset_id ?? current.profile.avatar_preset_id,
          terrain_pref: payload.terrain_pref ?? current.profile.terrain_pref,
          pulse_visibility: payload.pulse_visibility ?? current.profile.pulse_visibility,
        };
        await persist({ ...current, profile: nextProfile });
        showToast({ kind: 'success', title: 'Profile updated' });
        return;
      }
      if (!current.token) {
        throw new Error('You must be signed in to update your profile.');
      }
      const res = await apiRequest<{ profile: ProfilePublic }>('/v1/users/me', {
        method: 'PATCH',
        token: current.token,
        body: payload,
      });
      await persist({ ...current, profile: res.profile });
      void queryClient.invalidateQueries({ queryKey: queryKeys.board.all });
      showToast({ kind: 'success', title: 'Profile updated' });
    },
    [persist, showToast],
  );

  const exportMyData = useCallback(async (): Promise<string> => {
    const current = stateRef.current;
    if (current.token && !current.demoMode) {
      const serverExport = await apiRequest<Record<string, unknown>>('/v1/me/export', {
        token: current.token,
      });
      return JSON.stringify(serverExport, null, 2);
    }
    return JSON.stringify({ profile: current.profile }, null, 2);
  }, []);

  const signOut = useCallback(async () => {
    const current = stateRef.current;
    if (current.token && !current.demoMode) {
      await unregisterPushToken(current.token);
    }
    if (current.token && current.authProvider === 'supabase' && isSupabaseAuthConfigured()) {
      await supabaseSignOut(current.token);
    }
    await clearSessionState({ kind: 'info', title: 'Signed out' });
  }, [clearSessionState]);

  const deleteAccount = useCallback(async () => {
    const current = stateRef.current;
    if (current.token && !current.demoMode) {
      await apiRequest('/v1/users/me', { method: 'DELETE', token: current.token });
    }
    await clearSessionState({
      kind: 'warning',
      title: 'Account deleted',
      description: 'Local & session data removed.',
    });
  }, [clearSessionState]);

  return (
    <AuthContext.Provider
      value={{
        ...state,
        hydrating,
        backendOnline,
        syncError,
        pendingWelcome,
        dismissWelcome,
        setSyncError,
        retrySync,
        updateLocalProfile,
        setAuthProfile,
        signup,
        login,
        loginWithOAuth,
        sendEmailOtp,
        verifyEmailOtp,
        hydrateSupabaseSession,
        continueWithDemo,
        completeOnboarding,
        updateProfile,
        exportMyData,
        signOut,
        deleteAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
