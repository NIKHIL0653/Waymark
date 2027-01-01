import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import {
  ApiError,
  apiRequest,
  isExplicitAuthRevocationError,
  pingBackend,
  setTokenRefreshHandler,
} from '@/services/api';
import { triggerLightHaptic } from '@/services/shareStudio';
import { MediaUploadError, MediaUploadState, uploadMediaBlobPresigned, uploadMediaPresigned } from '@/services/mediaUpload';
import {
  isSupabaseAuthConfigured,
  supabaseRefresh,
  supabaseSignIn,
  supabaseSignOut,
  supabaseSignUp,
} from '@/services/supabase';
import {
  clearOfflineQueue,
  enqueueCheckIn,
  flushOfflineQueue,
  loadOfflineQueue,
  mergeQuestProgressWithPending,
} from '@/services/offlineQueue';
import {
  getTripsPendingReview,
  LocalTripRow,
  updateLocalTripStatus,
  updatePendingMedia,
} from '@/services/gpsStore';
import { PendingReviewEvent, subscribePendingReview } from '@/services/tripSync';
import {
  configureForegroundNotifications,
  registerExistingPushTokenIfGranted,
  requestAndRegisterPushTokenSoftly,
  unregisterPushToken,
} from '@/services/pushNotifications';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ActivityItemModel,
  CheckInIntentRequestDto,
  GallerySnapModel,
  OnboardingRequestDto,
  UpdateProfileRequestDto,
  PaginatedQuestsResponse,
  PartyMode,
  PartyQuestModel,
  ProfilePublic,
  PulsePostModel,
  QuestModel,
  TripFeedItemDto,
  TripFeedResponseDto,
  UserBadgeModel,
} from '@/types/domain';

const STORAGE_KEY = 'waymark_state_v1';
export const DEMO_MODE_ENABLED = process.env.EXPO_PUBLIC_DEMO_MODE === 'true';

/** Returns true when a JWT's exp claim is missing, expired, or within skewSeconds of expiring. */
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

interface BoardResponse {
  profile: ProfilePublic;
  onboarding_completed: boolean;
  activity_count?: number;
  total_distance_m?: number;
  level_progress?: {
    explorer_level: number;
    xp_in_level: number;
    xp_per_level: number;
    points_to_next_level: number;
    level_progress: number;
  };
  badges: UserBadgeModel[];
  gallery: GallerySnapModel[];
  activity: ActivityItemModel[];
}

interface CompleteCheckInResponse {
  check_in_id: string;
  quest_completed: boolean;
  cleared_spots: number;
  total_spots: number;
  points_awarded: number;
  snap_bonus_points: number;
  total_award: number;
  new_total_points: number;
  explorer_level: number;
  badge_unlocked: { name: string };
}

interface PersistedState {
  token: string | null;
  refreshToken: string | null;
  authProvider: 'supabase' | 'legacy';
  demoMode: boolean;
  onboardingCompleted: boolean;
  profile: ProfilePublic | null;
  quests: QuestModel[];
  pulse: PulsePostModel[];
  stories: PulsePostModel[];
  tripFeed: TripFeedItemDto[];
  parties: PartyQuestModel[];
  badges: UserBadgeModel[];
  gallery: GallerySnapModel[];
  activity: ActivityItemModel[];
}

interface AppContextValue extends PersistedState {
  hydrating: boolean;
  backendOnline: boolean;
  syncError: string | null;
  retrySync: () => Promise<void>;
  pendingOfflineCount: number;
  pendingReviewEvent: PendingReviewEvent | null;
  pendingReviewTrips: LocalTripRow[];
  dismissPendingReview: (localTripId: string) => Promise<void>;
  pendingWelcome: boolean;
  dismissWelcome: () => void;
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
  continueWithDemo: (displayName: string) => Promise<void>;
  completeOnboarding: (payload: OnboardingRequestDto) => Promise<void>;
  checkInSpot: (payload: {
    questId: string;
    spotId: string;
    localTripId?: string | null;
    caption: string;
    snapDataUrls: string[];
    routePoints?: [number, number][];
    publishToPulse: boolean;
    coords?: { lat: number; lng: number; accuracyMeters: number; isMockLocation: boolean };
    capturedAtIso?: string;
    onUploadStateChange?: (state: MediaUploadState) => void;
  }) => Promise<'verified' | 'queued'>;
  toggleKudos: (postId: string) => Promise<void>;
  toggleBookmark: (questId: string) => Promise<void>;
  refreshFeed: () => Promise<void>;
  setFeedPollingActive: (active: boolean) => void;
  createParty: (title: string, questId: string, mode: PartyMode) => Promise<void>;
  updateProfile: (payload: UpdateProfileRequestDto) => Promise<void>;
  exportMyData: () => Promise<string>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}

const DEFAULT_STATE: PersistedState = {
  token: null,
  refreshToken: null,
  authProvider: 'legacy',
  demoMode: false,
  onboardingCompleted: false,
  profile: null,
  quests: [],
  pulse: [],
  stories: [],
  tripFeed: [],
  parties: [],
  badges: [],
  gallery: [],
  activity: [],
};

export function AppProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { showToast } = useToast();
  const [state, setState] = useState<PersistedState>(DEFAULT_STATE);
  const [hydrating, setHydrating] = useState(true);
  const [backendOnline, setBackendOnline] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [pendingReviewEvent, setPendingReviewEvent] = useState<PendingReviewEvent | null>(null);
  const [pendingReviewTrips, setPendingReviewTrips] = useState<LocalTripRow[]>([]);
  const [pendingWelcome, setPendingWelcome] = useState(false);
  const flushingRef = useRef(false);
  const kudosInFlightRef = useRef<Set<string>>(new Set());
  const bookmarkInFlightRef = useRef<Set<string>>(new Set());
  const [feedPollingActive, setFeedPollingActive] = useState(true);

  const dismissPendingReview = useCallback(async (localTripId: string) => {
    await updateLocalTripStatus(localTripId, 'completed', {
      lastError: null,
      lastErrorCode: null,
    });
    setPendingReviewEvent((prev) => (prev?.localTripId === localTripId ? null : prev));
    setPendingReviewTrips((prev) => prev.filter((t) => t.local_id !== localTripId));
  }, []);

  const dismissWelcome = useCallback(() => {
    setPendingWelcome(false);
  }, []);
  const stateRef = useRef<PersistedState>(state);
  stateRef.current = state;

  const persist = useCallback(async (next: PersistedState) => {
    setState(next);
    try {
      // shortcut: strip large base64 blobs from AsyncStorage to stay under Android 6 MB CursorWindow limit; move to expo-file-system/GCS signed URLs before beta.
      const compactGallery = next.gallery.map((g) =>
        g.image_data_url.length > 100_000 ? { ...g, image_data_url: '' } : g,
      );
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ ...next, gallery: compactGallery }));
    } catch {
      // Non-blocking storage fallback
    }
  }, []);

  useEffect(() => {
    setTokenRefreshHandler(async () => {
      const current = stateRef.current;
      if (!current.refreshToken || current.demoMode) return null;
      try {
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
      } catch (refreshErr) {
        if (isExplicitAuthRevocationError(refreshErr)) {
          await AsyncStorage.removeItem(STORAGE_KEY);
          await clearOfflineQueue();
          setPendingWelcome(false);
          setPendingOfflineCount(0);
          setSyncError(null);
          setState(DEFAULT_STATE);
          showToast({
            kind: 'info',
            title: 'Session expired',
            description: 'Please sign in again.',
          });
        }
        return null;
      }
    });
    return () => setTokenRefreshHandler(null);
  }, [persist, showToast]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        let hydratedToken: string | null = null;
        let hydratedDemo = false;
        let nextHydrated: PersistedState = DEFAULT_STATE;
        if (raw && active) {
          const parsed = JSON.parse(raw) as Partial<PersistedState>;
          const restoredDemo = DEMO_MODE_ENABLED && Boolean(parsed.demoMode);
          nextHydrated = {
            ...DEFAULT_STATE,
            ...parsed,
            demoMode: restoredDemo,
            quests: Array.isArray(parsed.quests) ? parsed.quests : [],
          };
          hydratedToken = nextHydrated.token;
          hydratedDemo = restoredDemo;
          setState(nextHydrated);
        }
        const online = await pingBackend();
        if (active) setBackendOnline(online);
        // Always sync fresh profile/onboarding state, quests & feed from backend when online with a real session.
        if (hydratedToken && !hydratedDemo && active) {
          if (!online) {
            setSyncError('Could not reach the Waymark server. Check your connection and retry.');
          } else {
            try {
              let sessionToken = hydratedToken;
              if (
                nextHydrated.refreshToken &&
                isJwtExpiringSoon(hydratedToken)
              ) {
                try {
                  if (nextHydrated.authProvider === 'supabase' && isSupabaseAuthConfigured()) {
                    const refreshed = await supabaseRefresh(nextHydrated.refreshToken);
                    sessionToken = refreshed.access_token;
                    nextHydrated = {
                      ...nextHydrated,
                      token: refreshed.access_token,
                      refreshToken: refreshed.refresh_token,
                    };
                    await persist(nextHydrated);
                  } else {
                    const refreshed = await apiRequest<{ access_token: string; refresh_token: string }>(
                      '/v1/auth/refresh',
                      { method: 'POST', body: { refresh_token: nextHydrated.refreshToken } },
                    );
                    sessionToken = refreshed.access_token;
                    nextHydrated = {
                      ...nextHydrated,
                      token: refreshed.access_token,
                      refreshToken: refreshed.refresh_token,
                    };
                    await persist(nextHydrated);
                  }
                } catch (refreshErr) {
                  // Only clear session & offline queue on explicit 401/403 revocation; never wipe on
                  // transient network drops, timeouts, 5xx, or HTTP 400 refresh glitches.
                  const isExplicitAuthFailure = isExplicitAuthRevocationError(refreshErr);
                  if (isExplicitAuthFailure) {
                    await AsyncStorage.removeItem(STORAGE_KEY);
                    await clearOfflineQueue();
                    if (active) {
                      setPendingWelcome(false);
                      setPendingOfflineCount(0);
                      setSyncError(null);
                      setState(DEFAULT_STATE);
                      showToast({
                        kind: 'info',
                        title: 'Session expired',
                        description: 'Please sign in again.',
                      });
                    }
                    return;
                  }
                  throw refreshErr;
                }
              }
              const [board, nearbyQuests, myBadges, pulse, stories, tripsFeedResp] = await Promise.all([
                apiRequest<BoardResponse>('/v1/me/board', { token: sessionToken }),
                apiRequest<PaginatedQuestsResponse>('/v1/quests/nearby?page=1&page_size=50', {
                  token: sessionToken,
                }),
                apiRequest<UserBadgeModel[]>('/v1/users/me/badges', { token: sessionToken }),
                apiRequest<PulsePostModel[]>('/v1/pulse', { token: sessionToken }),
                apiRequest<PulsePostModel[]>('/v1/pulse/stories', { token: sessionToken }),
                apiRequest<TripFeedResponseDto>('/v1/trips/feed?scope=discover&limit=20', {
                  token: sessionToken,
                }),
              ]);
              if (active) {
                const pendingCps = await loadOfflineQueue(board.profile.id);
                setPendingOfflineCount(pendingCps.length);
                setSyncError(null);
                setState((prev) => ({
                  ...prev,
                  profile: board.profile,
                  onboardingCompleted: board.onboarding_completed,
                  badges: myBadges,
                  gallery: board.gallery,
                  activity: board.activity,
                  quests: mergeQuestProgressWithPending(
                    nearbyQuests.items,
                    pendingCps,
                    board.profile.id,
                  ),
                  pulse,
                  stories,
                  tripFeed: tripsFeedResp.items ?? [],
                }));
              }
            } catch (err) {
              if (active) {
                setSyncError(
                  err instanceof Error ? err.message : 'Failed to sync your latest data.',
                );
              }
            }
          }
        }
      } catch {
        // Ignore corrupt cache
      }
      const queued = await loadOfflineQueue();
      if (active) setPendingOfflineCount(queued.length);
      if (active) setHydrating(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const refreshFromBackend = useCallback(
    async (token: string, fallbackState: PersistedState) => {
      const [board, nearbyQuests, myBadges, pulse, stories, parties, tripsFeedResp] = await Promise.all([
        apiRequest<BoardResponse>('/v1/me/board', { token }),
        apiRequest<PaginatedQuestsResponse>('/v1/quests/nearby?page=1&page_size=50', { token }),
        apiRequest<UserBadgeModel[]>('/v1/users/me/badges', { token }),
        apiRequest<PulsePostModel[]>('/v1/pulse', { token }),
        apiRequest<PulsePostModel[]>('/v1/pulse/stories', { token }),
        apiRequest<PartyQuestModel[]>('/v1/parties', { token }),
        apiRequest<TripFeedResponseDto>('/v1/trips/feed?scope=discover&limit=20', { token }),
      ]);
      const pendingCps = await loadOfflineQueue(board.profile.id);
      setPendingOfflineCount(pendingCps.length);
      setSyncError(null);
      await persist({
        ...fallbackState,
        token,
        demoMode: false,
        profile: board.profile,
        onboardingCompleted: board.onboarding_completed,
        badges: myBadges,
        gallery: board.gallery,
        activity: board.activity,
        quests: mergeQuestProgressWithPending(
          nearbyQuests.items,
          pendingCps,
          board.profile.id,
        ),
        pulse,
        stories,
        tripFeed: tripsFeedResp.items ?? [],
        parties,
      });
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
      await refreshFromBackend(current.token, current);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync your latest data.');
    }
  }, [refreshFromBackend]);

  const signup = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (isSupabaseAuthConfigured()) {
        try {
          const { session, needsEmailConfirm } = await supabaseSignUp(email, password, displayName);
          setBackendOnline(true);
          if (session) {
            const nextBase: PersistedState = {
              ...stateRef.current,
              token: session.access_token,
              refreshToken: session.refresh_token,
              authProvider: 'supabase',
            };
            await persist(nextBase);
            try {
              await refreshFromBackend(session.access_token, nextBase);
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
        // Do NOT set profile or skip straight to Onboarding — require 6-digit Email OTP verification first.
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
    [persist, refreshFromBackend, showToast],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      if (isSupabaseAuthConfigured()) {
        try {
          const session = await supabaseSignIn(email, password);
          setBackendOnline(true);
          const nextBase: PersistedState = {
            ...stateRef.current,
            token: session.access_token,
            refreshToken: session.refresh_token,
            authProvider: 'supabase',
          };
          await persist(nextBase);
          await refreshFromBackend(session.access_token, nextBase);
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
        await refreshFromBackend(res.access_token, {
          ...state,
          token: res.access_token,
          refreshToken: res.refresh_token ?? null,
          authProvider: 'legacy',
          profile: res.profile,
          onboardingCompleted: res.onboarding_completed,
        });
        showToast({ kind: 'success', title: 'Welcome back', description: `Signed in as ${res.profile.display_name}` });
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
    [persist, refreshFromBackend, showToast, state],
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
        await refreshFromBackend(res.access_token, {
          ...state,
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
    [persist, refreshFromBackend, showToast, state],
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
      await refreshFromBackend(res.access_token, {
        ...state,
        token: res.access_token,
        refreshToken: res.refresh_token ?? null,
        authProvider: 'legacy',
        profile: res.profile,
        onboardingCompleted: res.onboarding_completed,
      });
      if (!res.onboarding_completed) {
        setPendingWelcome(true);
      } else {
        showToast({ kind: 'success', title: 'Welcome back', description: `Signed in as ${res.profile.display_name}` });
      }
    },
    [persist, refreshFromBackend, showToast, state],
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
        ...DEFAULT_STATE,
        demoMode: true,
        quests: [],
        profile: localProfile,
        onboardingCompleted: false,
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
      showToast({ kind: 'info', title: 'Demo workspace ready', description: 'Complete your profile passport.' });
    },
    [persist, showToast],
  );

  const completeOnboarding = useCallback(
    async (payload: OnboardingRequestDto) => {
      if (state.token && !state.demoMode) {
        try {
          await apiRequest('/v1/profiles/onboarding', {
            method: 'POST',
            token: state.token,
            body: payload,
          });
          await refreshFromBackend(state.token, state);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          showToast({ kind: 'success', title: 'Passport unlocked', description: `@${payload.handle} is live.` });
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

      if (!state.profile) return;
      const cleanHandle = payload.handle.trim().toLowerCase().replace(/^@/, '');
      const updatedProfile: ProfilePublic = {
        ...state.profile,
        handle: cleanHandle,
        display_name: payload.display_name.trim(),
        avatar_preset_id: payload.avatar_preset_id,
        macro_region: payload.macro_region,
        terrain_pref: payload.terrain_pref,
        bio: payload.bio.trim(),
        pulse_visibility: payload.pulse_visibility,
      };
      await persist({
        ...state,
        profile: updatedProfile,
        onboardingCompleted: true,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ kind: 'success', title: 'Passport unlocked', description: `Welcome, @${cleanHandle}` });
    },
    [persist, refreshFromBackend, showToast, state],
  );

  const checkInSpot = useCallback(
    async (payload: {
      questId: string;
      spotId: string;
      localTripId?: string | null;
      caption: string;
      snapDataUrls: string[];
      routePoints?: [number, number][];
      publishToPulse: boolean;
      coords?: { lat: number; lng: number; accuracyMeters: number; isMockLocation: boolean };
      capturedAtIso?: string;
      onUploadStateChange?: (state: MediaUploadState) => void;
    }) => {
      const snaps = payload.snapDataUrls.slice(0, 3);
      const primarySnap = snaps[0] ?? null;
      const capturedAtIso = payload.capturedAtIso ?? new Date().toISOString();

      if (state.token && !state.demoMode) {
        try {
          const mediaIds: string[] = [];
          if (snaps.length > 0) {
            for (const snap of snaps) {
              const uploaded = await uploadMediaPresigned(
                snap,
                state.token,
                payload.onUploadStateChange,
              );
              mediaIds.push(uploaded.mediaId);
            }
          }
          const intentBody: CheckInIntentRequestDto = {
            quest_id: payload.questId,
            spot_id: payload.spotId,
          };
          const intent = await apiRequest<{ nonce: string }>('/v1/check-ins/intent', {
            method: 'POST',
            token: state.token,
            body: intentBody,
          });
          const res = await apiRequest<CompleteCheckInResponse>(
            '/v1/check-ins/complete',
            {
              method: 'POST',
              token: state.token,
              body: {
                nonce: intent.nonce,
                quest_id: payload.questId,
                spot_id: payload.spotId,
                lat: payload.coords?.lat ?? 0,
                lng: payload.coords?.lng ?? 0,
                accuracy_meters: payload.coords?.accuracyMeters ?? 15,
                is_mock_location: payload.coords?.isMockLocation ?? false,
                simulate_at_spot: false,
                media_ids: mediaIds,
                route_points: payload.routePoints ?? [],
                caption: payload.caption,
                publish_to_pulse: payload.publishToPulse,
                captured_at: capturedAtIso,
              },
            },
          );
          payload.onUploadStateChange?.('ready');
          await refreshFromBackend(state.token, state);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          showToast({
            kind: 'success',
            title: `Badge Unlocked: ${res.badge_unlocked.name}`,
            description: `+${res.total_award} pts verified & privacy-buffered.`,
          });
          return 'verified';
        } catch (err) {
          if (err instanceof ApiError || err instanceof MediaUploadError) throw err;
          // Network failure on the trail: persist checkpoint + photos (Blobs on web) in gpsStore.
          const ownerId = state.profile?.id ?? 'unknown';
          const queuedEntry = await enqueueCheckIn({
            localTripId: payload.localTripId ?? null,
            ownerUserId: ownerId,
            questId: payload.questId,
            spotId: payload.spotId,
            caption: payload.caption,
            snapDataUrls: snaps,
            publishToPulse: payload.publishToPulse,
            coords: payload.coords,
            capturedAtIso,
          });
          const updated = await loadOfflineQueue(ownerId);
          setPendingOfflineCount(updated.length);
          setState((prev) => ({
            ...prev,
            quests: mergeQuestProgressWithPending(prev.quests, [queuedEntry], ownerId),
          }));
          showToast({
            kind: 'warning',
            title: 'Saved offline',
            description: 'Check-in and photos saved locally and will sync when signal returns.',
          });
          return 'queued';
        }
      }

      const quest = state.quests.find((q) => q.id === payload.questId);
      const spot = quest?.spots.find((s) => s.id === payload.spotId);
      if (!quest || !spot || !state.profile) return 'verified';

      const snapBonus = snaps.length > 0 ? Math.round(spot.points * 0.15) : 0;
      const totalAward = spot.points + snapBonus;
      const newPoints = state.profile.total_points + totalAward;

      const updatedQuests = state.quests.map((q) => {
        if (q.id !== quest.id) return q;
        const spots = q.spots.map((s) => (s.id === spot.id ? { ...s, cleared: true } : s));
        return { ...q, spots, cleared_spots: spots.filter((s) => s.cleared).length };
      });
      const updatedQuest = updatedQuests.find((q) => q.id === quest.id) ?? quest;

      const hasBadge = state.badges.some((b) => b.badge.id === spot.badge.id);
      const nextBadges: UserBadgeModel[] = hasBadge
        ? state.badges
        : [
            {
              id: `ub_${Date.now()}`,
              user_id: state.profile.id,
              badge: spot.badge,
              quest_id: quest.id,
              spot_id: spot.id,
              earned_at_bucket: 'Recently',
              points_awarded: totalAward,
            },
            ...state.badges,
          ];

      const nowMs = Date.now();
      const newSnaps: GallerySnapModel[] = snaps.map((uri, idx) => ({
        id: `snp_${nowMs}_${idx}`,
        user_id: state.profile!.id,
        quest_id: quest.id,
        quest_title: quest.title,
        spot_id: spot.id,
        spot_name: spot.name,
        badge_icon: spot.badge.icon,
        badge_name: spot.badge.name,
        image_data_url: uri,
        exif_stripped: true,
        captured_at_bucket: 'Recently',
      }));
      const nextGallery: GallerySnapModel[] = [...newSnaps, ...state.gallery];

      const nextPulse: PulsePostModel[] =
        payload.publishToPulse && state.profile.pulse_visibility !== 'private'
          ? [
              {
                id: `pp_${nowMs}`,
                author_handle: state.profile.handle ?? 'explorer',
                author_name: state.profile.display_name,
                author_avatar_preset: state.profile.avatar_preset_id,
                quest_id: quest.id,
                quest_title: quest.title,
                spot_name: spot.name,
                region: spot.region,
                badge_icon: spot.badge.icon,
                badge_name: spot.badge.name,
                points_awarded: totalAward,
                elevation_label: `${spot.elevation_meters}m`,
                quest_progress: `${updatedQuest.cleared_spots} / ${updatedQuest.total_spots} cleared`,
                caption: payload.caption.trim() || `Verified check-in at ${spot.name}.`,
                image_url: primarySnap,
                route_points: payload.routePoints ?? [],
                feed_scope: 'global',
                kudos_count: 0,
                liked_by_me: false,
                bookmarked_by_me: false,
                posted_bucket: 'Recently',
              },
              ...state.pulse,
            ]
          : state.pulse;

      const nextStories: PulsePostModel[] =
        payload.publishToPulse && state.profile.pulse_visibility !== 'private'
          ? [nextPulse[0], ...state.stories]
          : state.stories;

      await persist({
        ...state,
        profile: {
          ...state.profile,
          total_points: newPoints,
          explorer_level: Math.max(1, 1 + Math.floor(newPoints / 250)),
        },
        quests: updatedQuests,
        badges: nextBadges,
        gallery: nextGallery,
        pulse: nextPulse,
        stories: nextStories,
        activity: [
          {
            id: `act_${Date.now()}`,
            kind: 'check_in',
            title: `Cleared ${spot.name}`,
            subtitle: `${quest.title} · ${spot.region}`,
            points_delta: totalAward,
            time_bucket: 'Recently',
          },
          ...state.activity,
        ],
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        kind: 'success',
        title: `Badge Unlocked: ${spot.badge.name}`,
        description: snapBonus > 0 ? `+${totalAward} pts (includes +15% live snap bonus)` : `+${totalAward} pts`,
      });
      return 'verified';
    },
    [persist, refreshFromBackend, showToast, state],
  );

  const toggleKudos = useCallback(
    async (postId: string) => {
      if (kudosInFlightRef.current.has(postId)) return;
      const current = stateRef.current;
      const target = current.pulse.find((p) => p.id === postId);
      if (!target) return;
      kudosInFlightRef.current.add(postId);
      void triggerLightHaptic();
      const prevLiked = target.liked_by_me;
      const prevCount = target.kudos_count;
      const nextLiked = !prevLiked;
      const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));
      const optimisticState: PersistedState = {
        ...current,
        pulse: current.pulse.map((p) =>
          p.id === postId
            ? { ...p, liked_by_me: nextLiked, kudos_count: nextCount }
            : p,
        ),
      };
      stateRef.current = optimisticState;
      await persist(optimisticState);

      if (current.token && !current.demoMode) {
        try {
          const res = await apiRequest<{ kudos_count: number; liked_by_me: boolean }>(
            `/v1/pulse/${postId}/kudos`,
            { method: 'POST', token: current.token },
          );
          const latest = stateRef.current;
          const reconciledState: PersistedState = {
            ...latest,
            pulse: latest.pulse.map((p) =>
              p.id === postId
                ? { ...p, kudos_count: res.kudos_count, liked_by_me: res.liked_by_me }
                : p,
            ),
          };
          stateRef.current = reconciledState;
          await persist(reconciledState);
        } catch (err) {
          const latest = stateRef.current;
          const rolledBackState: PersistedState = {
            ...latest,
            pulse: latest.pulse.map((p) =>
              p.id === postId
                ? { ...p, liked_by_me: prevLiked, kudos_count: prevCount }
                : p,
            ),
          };
          stateRef.current = rolledBackState;
          await persist(rolledBackState);
          throw err;
        } finally {
          kudosInFlightRef.current.delete(postId);
        }
      } else {
        kudosInFlightRef.current.delete(postId);
      }
    },
    [persist],
  );

  const refreshFeed = useCallback(async () => {
    const activeToken = stateRef.current.token;
    if (!activeToken || stateRef.current.demoMode) return;
    try {
      const [pulse, stories, tripsFeedResp] = await Promise.all([
        apiRequest<PulsePostModel[]>('/v1/pulse', { token: activeToken }),
        apiRequest<PulsePostModel[]>('/v1/pulse/stories', { token: activeToken }),
        apiRequest<TripFeedResponseDto>('/v1/trips/feed?scope=discover&limit=20', {
          token: activeToken,
        }),
      ]);
      setState((prev) => ({
        ...prev,
        pulse,
        stories,
        tripFeed: tripsFeedResp.items ?? [],
      }));
    } catch {
      // Non-blocking refresh failure
    }
  }, []);

  useEffect(() => {
    if (!state.token || state.demoMode || !feedPollingActive) return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let appActive = AppState.currentState === 'active';

    const isWebVisible = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible';

    const clearTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (cancelled || !appActive || !isWebVisible()) return;
      const jitterMs = Math.floor(Math.random() * 10_000);
      timerId = setTimeout(() => {
        if (cancelled || !appActive || !isWebVisible()) return;
        void refreshFeed().finally(() => {
          scheduleNext();
        });
      }, 60_000 + jitterMs);
    };

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      appActive = nextState === 'active';
      if (appActive && isWebVisible()) {
        scheduleNext();
      } else {
        clearTimer();
      }
    });

    const onVisibilityChange = () => {
      if (appActive && isWebVisible()) {
        scheduleNext();
      } else {
        clearTimer();
      }
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    scheduleNext();

    return () => {
      cancelled = true;
      clearTimer();
      appStateSub.remove();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [feedPollingActive, refreshFeed, state.demoMode, state.token]);

  const toggleBookmark = useCallback(
    async (questId: string) => {
      if (bookmarkInFlightRef.current.has(questId)) return;
      const current = stateRef.current;
      const target = current.quests.find((q) => q.id === questId);
      if (!target) return;
      bookmarkInFlightRef.current.add(questId);
      void triggerLightHaptic();
      const prevBookmarked = Boolean(target.bookmarked);
      const nextBookmarked = !prevBookmarked;

      const optimisticState: PersistedState = {
        ...current,
        quests: current.quests.map((q) =>
          q.id === questId ? { ...q, bookmarked: nextBookmarked } : q,
        ),
        pulse: current.pulse.map((p) =>
          p.quest_id === questId ? { ...p, bookmarked_by_me: nextBookmarked } : p,
        ),
      };
      stateRef.current = optimisticState;
      await persist(optimisticState);

      if (current.token && !current.demoMode) {
        try {
          await apiRequest(`/v1/quests/${questId}/bookmark`, {
            method: 'POST',
            token: current.token,
          });
          showToast({
            kind: 'info',
            title: nextBookmarked ? 'Quest saved' : 'Removed from saved',
          });
        } catch (err) {
          const latest = stateRef.current;
          const rolledBackState: PersistedState = {
            ...latest,
            quests: latest.quests.map((q) =>
              q.id === questId ? { ...q, bookmarked: prevBookmarked } : q,
            ),
            pulse: latest.pulse.map((p) =>
              p.quest_id === questId ? { ...p, bookmarked_by_me: prevBookmarked } : p,
            ),
          };
          stateRef.current = rolledBackState;
          await persist(rolledBackState);
          showToast({
            kind: 'error',
            title: 'Could not update bookmark',
            description: err instanceof Error ? err.message : 'Please try again.',
          });
        } finally {
          bookmarkInFlightRef.current.delete(questId);
        }
      } else {
        bookmarkInFlightRef.current.delete(questId);
        showToast({
          kind: 'info',
          title: nextBookmarked ? 'Quest saved' : 'Removed from saved',
        });
      }
    },
    [persist, showToast],
  );

  const createParty = useCallback(
    async (title: string, questId: string, mode: 'async_relay' | 'together') => {
      if (state.token && !state.demoMode) {
        const created = await apiRequest<PartyQuestModel>('/v1/parties', {
          method: 'POST',
          token: state.token,
          body: { title, quest_id: questId, mode },
        });
        await persist({ ...state, parties: [created, ...state.parties] });
        showToast({ kind: 'success', title: 'Party Quest created', description: `Code: ${created.invite_code}` });
        return;
      }
      const quest = state.quests.find((q) => q.id === questId);
      if (!quest) return;
      const party: PartyQuestModel = {
        id: `pty_${Date.now()}`,
        title: title.trim(),
        quest_id: quest.id,
        region: quest.region,
        mode,
        members: [state.profile?.handle ?? 'you'],
        cleared_spots: 0,
        total_spots: quest.total_spots,
        invite_code: `WAYMARK-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      };
      await persist({ ...state, parties: [party, ...state.parties] });
      showToast({ kind: 'success', title: 'Party Quest created', description: `Invite: ${party.invite_code}` });
    },
    [persist, showToast, state],
  );

  const updateProfile = useCallback(
    async (payload: UpdateProfileRequestDto) => {
      if (state.demoMode) {
        setState((prev) => {
          if (!prev.profile) return prev;
          const nextProfile: ProfilePublic = {
            ...prev.profile,
            display_name: payload.display_name ?? prev.profile.display_name,
            handle: payload.handle ?? prev.profile.handle,
            bio: payload.bio ?? prev.profile.bio,
            macro_region: payload.macro_region ?? prev.profile.macro_region,
            avatar_preset_id: payload.avatar_preset_id ?? prev.profile.avatar_preset_id,
            terrain_pref: payload.terrain_pref ?? prev.profile.terrain_pref,
            pulse_visibility: payload.pulse_visibility ?? prev.profile.pulse_visibility,
          };
          const next = { ...prev, profile: nextProfile };
          void persist(next);
          return next;
        });
        showToast({ kind: 'success', title: 'Profile updated' });
        return;
      }
      if (!state.token) {
        throw new Error('You must be signed in to update your profile.');
      }
      const res = await apiRequest<{ profile: ProfilePublic }>('/v1/users/me', {
        method: 'PATCH',
        token: state.token,
        body: payload,
      });
      setState((prev) => {
        const next = { ...prev, profile: res.profile };
        void persist(next);
        return next;
      });
      showToast({ kind: 'success', title: 'Profile updated' });
    },
    [persist, showToast, state.demoMode, state.token],
  );

  const exportMyData = useCallback(async (): Promise<string> => {
    if (state.token && !state.demoMode) {
      const serverExport = await apiRequest<Record<string, unknown>>('/v1/me/export', {
        token: state.token,
      });
      return JSON.stringify(serverExport, null, 2);
    }
    return JSON.stringify(
      {
        profile: state.profile,
        badges_count: state.badges.length,
        snaps_count: state.gallery.length,
        activity_count: state.activity.length,
      },
      null,
      2,
    );
  }, [state]);

  const signOut = useCallback(async () => {
    if (state.token && !state.demoMode) {
      await unregisterPushToken(state.token);
    }
    if (state.token && state.authProvider === 'supabase' && isSupabaseAuthConfigured()) {
      await supabaseSignOut(state.token);
    }
    await AsyncStorage.removeItem(STORAGE_KEY);
    await clearOfflineQueue();
    setPendingWelcome(false);
    setPendingOfflineCount(0);
    setState(DEFAULT_STATE);
    showToast({ kind: 'info', title: 'Signed out' });
  }, [showToast, state.authProvider, state.demoMode, state.token]);

  const deleteAccount = useCallback(async () => {
    if (state.token && !state.demoMode) {
      await apiRequest('/v1/users/me', { method: 'DELETE', token: state.token });
    }
    await AsyncStorage.removeItem(STORAGE_KEY);
    await clearOfflineQueue();
    setPendingWelcome(false);
    setPendingOfflineCount(0);
    setState(DEFAULT_STATE);
    showToast({ kind: 'warning', title: 'Account deleted', description: 'Local & session data removed.' });
  }, [showToast, state.demoMode, state.token]);

  const activeUserId = state.profile?.id ?? null;

  useEffect(() => {
    configureForegroundNotifications();
  }, []);

  useEffect(() => {
    if (!state.token || state.demoMode) return;
    void registerExistingPushTokenIfGranted(state.token);
  }, [state.demoMode, state.token]);

  useEffect(() => {
    const unsub = subscribePendingReview((event) => {
      setPendingReviewEvent(event);
      if (stateRef.current.token && !stateRef.current.demoMode) {
        void requestAndRegisterPushTokenSoftly(stateRef.current.token);
      }
      showToast({
        kind: 'success',
        title: 'Offline trip synced',
        description: 'Your saved trip finished syncing and is ready to review.',
      });
    });
    return unsub;
  }, [showToast]);

  useEffect(() => {
    if (!activeUserId) {
      setPendingReviewTrips([]);
      return;
    }
    let active = true;
    void getTripsPendingReview(activeUserId)
      .then((rows) => {
        if (!active) return;
        setPendingReviewTrips(rows);
        if (rows.length > 0) {
          showToast({
            kind: 'success',
            title: 'Synced trip ready to review',
            description: 'Open tracking to review your completed offline trip.',
          });
        }
      })
      .catch(() => {
        // Non-blocking recovery check
      });
    return () => {
      active = false;
    };
  }, [activeUserId, showToast]);

  useEffect(() => {
    if (!backendOnline || !state.token || state.demoMode || !activeUserId || flushingRef.current) {
      return;
    }
    let active = true;
    flushingRef.current = true;
    const activeToken = state.token;

    flushOfflineQueue(
      activeUserId,
      async (item, mediaItems) => {
        const mediaIds: string[] = [];
        for (const media of mediaItems) {
          if (media.remote_media_id) {
            mediaIds.push(media.remote_media_id);
            continue;
          }
          await updatePendingMedia(media.id, { status: 'uploading', last_error: null });
          try {
            const uploaded = media.blob
              ? await uploadMediaBlobPresigned(media.blob, activeToken, undefined, media.content_type)
              : media.data_url
                ? await uploadMediaPresigned(media.data_url, activeToken, undefined, media.content_type)
                : null;
            if (uploaded) {
              await updatePendingMedia(media.id, {
                remote_media_id: uploaded.mediaId,
                status: 'ready',
                last_error: null,
              });
              mediaIds.push(uploaded.mediaId);
            }
          } catch (err) {
            await updatePendingMedia(media.id, {
              status: 'failed',
              last_error: err instanceof Error ? err.message : 'Media upload failed',
            });
            throw err;
          }
        }
        const intent = await apiRequest<{ nonce: string }>('/v1/check-ins/intent', {
          method: 'POST',
          token: activeToken,
          body: { quest_id: item.questId, spot_id: item.spotId },
        });
        await apiRequest('/v1/check-ins/complete', {
          method: 'POST',
          token: activeToken,
          body: {
            nonce: intent.nonce,
            quest_id: item.questId,
            spot_id: item.spotId,
            lat: item.coords?.lat ?? 0,
            lng: item.coords?.lng ?? 0,
            accuracy_meters: item.coords?.accuracyMeters ?? 15,
            is_mock_location: item.coords?.isMockLocation ?? false,
            simulate_at_spot: false,
            media_ids: mediaIds,
            caption: item.caption,
            publish_to_pulse: item.publishToPulse,
            captured_at: item.createdAt,
          },
        });
      },
      { localTripId: null },
    )
      .then(({ synced, remaining }) => {
        if (!active) return;
        setPendingOfflineCount(remaining.length);
        if (synced > 0) {
          void refreshFromBackend(activeToken, stateRef.current);
          showToast({ kind: 'success', title: `Synced ${synced} offline check-in${synced === 1 ? '' : 's'}` });
        }
      })
      .catch((err) => {
        if (!active) return;
        showToast({
          kind: 'warning',
          title: 'Offline sync delayed',
          description: err instanceof Error ? err.message : 'Will retry when back online.',
        });
      })
      .finally(() => {
        flushingRef.current = false;
      });
    return () => {
      active = false;
    };
  }, [activeUserId, backendOnline, refreshFromBackend, showToast, state.demoMode, state.token]);

  return (
    <AppContext.Provider
      value={{
        ...state,
        hydrating,
        backendOnline,
        syncError,
        retrySync,
        pendingOfflineCount,
        pendingReviewEvent,
        pendingReviewTrips,
        dismissPendingReview,
        pendingWelcome,
        dismissWelcome,
        signup,
        login,
        loginWithOAuth,
        sendEmailOtp,
        verifyEmailOtp,
        continueWithDemo,
        completeOnboarding,
        checkInSpot,
        toggleKudos,
        toggleBookmark,
        refreshFeed,
        setFeedPollingActive,
        createParty,
        updateProfile,
        exportMyData,
        signOut,
        deleteAccount,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
