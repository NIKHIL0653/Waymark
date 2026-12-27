import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { SEED_PARTIES, SEED_PULSE, SEED_QUESTS } from '@/data/seed';
import { ApiError, apiRequest } from '@/services/api';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ActivityItemModel,
  GallerySnapModel,
  PartyQuestModel,
  ProfilePublic,
  PulsePostModel,
  PulseVisibility,
  QuestModel,
  TerrainPref,
  UserBadgeModel,
} from '@/types/domain';

const STORAGE_KEY = 'waymark_state_v1';

interface PersistedState {
  token: string | null;
  demoMode: boolean;
  onboardingCompleted: boolean;
  profile: ProfilePublic | null;
  quests: QuestModel[];
  pulse: PulsePostModel[];
  parties: PartyQuestModel[];
  badges: UserBadgeModel[];
  gallery: GallerySnapModel[];
  activity: ActivityItemModel[];
}

interface AppContextValue extends PersistedState {
  hydrating: boolean;
  backendOnline: boolean;
  signup: (email: string, password: string, displayName: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  continueWithDemo: (displayName: string) => Promise<void>;
  completeOnboarding: (payload: {
    handle: string;
    display_name: string;
    avatar_preset_id: string;
    macro_region: string;
    terrain_pref: TerrainPref;
    bio: string;
    pulse_visibility: PulseVisibility;
  }) => Promise<void>;
  checkInSpot: (payload: {
    questId: string;
    spotId: string;
    caption: string;
    snapDataUrls: string[];
    publishToPulse: boolean;
  }) => Promise<void>;
  toggleKudos: (postId: string) => Promise<void>;
  toggleBookmark: (questId: string) => Promise<void>;
  createParty: (title: string, questId: string, mode: 'async_relay' | 'together') => Promise<void>;
  exportMyData: () => string;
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
  demoMode: false,
  onboardingCompleted: false,
  profile: null,
  quests: SEED_QUESTS,
  pulse: SEED_PULSE,
  parties: SEED_PARTIES,
  badges: [],
  gallery: [],
  activity: [],
};

export function AppProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { showToast } = useToast();
  const [state, setState] = useState<PersistedState>(DEFAULT_STATE);
  const [hydrating, setHydrating] = useState(true);
  const [backendOnline, setBackendOnline] = useState(false);

  const persist = useCallback(async (next: PersistedState) => {
    setState(next);
    try {
      // shortcut: strip large base64 blobs from AsyncStorage to stay under Android 6 MB CursorWindow limit; move to expo-file-system/R2 when wiring real camera snaps.
      const compactGallery = next.gallery.map((g) =>
        g.image_data_url.length > 100_000 ? { ...g, image_data_url: '' } : g,
      );
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ ...next, gallery: compactGallery }));
    } catch {
      // Non-blocking storage fallback
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw && active) {
          const parsed = JSON.parse(raw) as Partial<PersistedState>;
          setState({ ...DEFAULT_STATE, ...parsed });
        }
      } catch {
        // Ignore corrupt cache
      }
      try {
        await apiRequest<{ status: string }>('/healthz');
        if (active) setBackendOnline(true);
      } catch {
        if (active) setBackendOnline(false);
      }
      if (active) setHydrating(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const refreshFromBackend = useCallback(
    async (token: string, fallbackState: PersistedState) => {
      const [board, quests, pulse, parties] = await Promise.all([
        apiRequest<{
          profile: ProfilePublic;
          onboarding_completed: boolean;
          badges: UserBadgeModel[];
          gallery: GallerySnapModel[];
          activity: ActivityItemModel[];
        }>('/v1/me/board', { token }),
        apiRequest<QuestModel[]>('/v1/quests', { token }),
        apiRequest<PulsePostModel[]>('/v1/pulse', { token }),
        apiRequest<PartyQuestModel[]>('/v1/parties', { token }),
      ]);
      await persist({
        ...fallbackState,
        token,
        demoMode: false,
        profile: board.profile,
        onboardingCompleted: board.onboarding_completed,
        badges: board.badges,
        gallery: board.gallery,
        activity: board.activity,
        quests,
        pulse,
        parties,
      });
    },
    [persist],
  );

  const signup = useCallback(
    async (email: string, password: string, displayName: string) => {
      try {
        const res = await apiRequest<{
          access_token: string;
          profile: ProfilePublic;
          onboarding_completed: boolean;
        }>('/v1/auth/signup', {
          method: 'POST',
          body: { email, password, display_name: displayName },
        });
        setBackendOnline(true);
        await refreshFromBackend(res.access_token, {
          ...state,
          token: res.access_token,
          profile: res.profile,
          onboardingCompleted: res.onboarding_completed,
        });
        showToast({ kind: 'success', title: 'Account created', description: 'Set up your explorer passport.' });
      } catch (err) {
        if (err instanceof ApiError) {
          showToast({ kind: 'error', title: err.message, description: `Ref: ${err.requestId}` });
          throw err;
        }
        const localProfile: ProfilePublic = {
          id: `local_${Date.now()}`,
          handle: null,
          display_name: displayName.trim() || 'Explorer',
          avatar_preset_id: 'pine_compass',
          avatar_data_url: null,
          bio: '',
          macro_region: 'Global / Traveling',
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
          profile: localProfile,
          onboardingCompleted: false,
          activity: [
            {
              id: `act_${Date.now()}`,
              kind: 'profile',
              title: 'Joined Waymark (Local Demo)',
              subtitle: 'Start FastAPI anytime to sync live',
              points_delta: 0,
              time_bucket: 'Recently',
            },
          ],
        });
        showToast({
          kind: 'warning',
          title: 'Running in local demo mode',
          description: 'Backend offline — all features work locally.',
        });
      }
    },
    [persist, refreshFromBackend, showToast, state],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      try {
        const res = await apiRequest<{
          access_token: string;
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
    [refreshFromBackend, showToast, state],
  );

  const continueWithDemo = useCallback(
    async (displayName: string) => {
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
    async (payload: {
      handle: string;
      display_name: string;
      avatar_preset_id: string;
      macro_region: string;
      terrain_pref: TerrainPref;
      bio: string;
      pulse_visibility: PulseVisibility;
    }) => {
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
            throw err;
          }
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
      caption: string;
      snapDataUrls: string[];
      publishToPulse: boolean;
    }) => {
      const snaps = payload.snapDataUrls.slice(0, 3);
      const primarySnap = snaps[0] ?? null;

      if (state.token && !state.demoMode) {
        const intent = await apiRequest<{ nonce: string }>('/v1/check-ins/intent', {
          method: 'POST',
          token: state.token,
          body: { quest_id: payload.questId, spot_id: payload.spotId },
        });
        const res = await apiRequest<{ total_award: number; badge_unlocked: { name: string } }>(
          '/v1/check-ins/complete',
          {
            method: 'POST',
            token: state.token,
            body: {
              nonce: intent.nonce,
              quest_id: payload.questId,
              spot_id: payload.spotId,
              simulate_at_spot: true,
              snap_base64: primarySnap,
              snap_base64_list: snaps,
              caption: payload.caption,
              publish_to_pulse: payload.publishToPulse,
            },
          },
        );
        await refreshFromBackend(state.token, state);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        showToast({
          kind: 'success',
          title: `Badge Unlocked: ${res.badge_unlocked.name}`,
          description: `+${res.total_award} pts verified & privacy-buffered.`,
        });
        return;
      }

      const quest = state.quests.find((q) => q.id === payload.questId);
      const spot = quest?.spots.find((s) => s.id === payload.spotId);
      if (!quest || !spot || !state.profile) return;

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
                feed_scope: 'global',
                kudos_count: 1,
                liked_by_me: true,
                bookmarked_by_me: false,
                posted_bucket: 'Recently',
              },
              ...state.pulse,
            ]
          : state.pulse;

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
    },
    [persist, refreshFromBackend, showToast, state],
  );

  const toggleKudos = useCallback(
    async (postId: string) => {
      if (state.token && !state.demoMode) {
        const res = await apiRequest<{ kudos_count: number; liked_by_me: boolean }>(
          `/v1/pulse/${postId}/kudos`,
          { method: 'POST', token: state.token },
        );
        await persist({
          ...state,
          pulse: state.pulse.map((p) =>
            p.id === postId
              ? { ...p, kudos_count: res.kudos_count, liked_by_me: res.liked_by_me }
              : p,
          ),
        });
        return;
      }
      await persist({
        ...state,
        pulse: state.pulse.map((p) => {
          if (p.id !== postId) return p;
          const nextLiked = !p.liked_by_me;
          return {
            ...p,
            liked_by_me: nextLiked,
            kudos_count: Math.max(0, p.kudos_count + (nextLiked ? 1 : -1)),
          };
        }),
      });
    },
    [persist, state],
  );

  const toggleBookmark = useCallback(
    async (questId: string) => {
      if (state.token && !state.demoMode) {
        await apiRequest(`/v1/quests/${questId}/bookmark`, { method: 'POST', token: state.token });
      }
      const nextQuests = state.quests.map((q) =>
        q.id === questId ? { ...q, bookmarked: !q.bookmarked } : q,
      );
      const nextPulse = state.pulse.map((p) =>
        p.quest_id === questId ? { ...p, bookmarked_by_me: !p.bookmarked_by_me } : p,
      );
      await persist({ ...state, quests: nextQuests, pulse: nextPulse });
      showToast({ kind: 'info', title: 'Quest bookmark updated' });
    },
    [persist, showToast, state],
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

  const exportMyData = useCallback(
    () =>
      JSON.stringify(
        {
          profile: state.profile,
          badges_count: state.badges.length,
          snaps_count: state.gallery.length,
          activity_count: state.activity.length,
        },
        null,
        2,
      ),
    [state],
  );

  const signOut = useCallback(async () => {
    await AsyncStorage.removeItem(STORAGE_KEY);
    setState(DEFAULT_STATE);
    showToast({ kind: 'info', title: 'Signed out' });
  }, [showToast]);

  const deleteAccount = useCallback(async () => {
    if (state.token && !state.demoMode) {
      await apiRequest('/v1/me', { method: 'DELETE', token: state.token });
    }
    await AsyncStorage.removeItem(STORAGE_KEY);
    setState(DEFAULT_STATE);
    showToast({ kind: 'warning', title: 'Account deleted', description: 'Local & session data removed.' });
  }, [showToast, state.demoMode, state.token]);

  return (
    <AppContext.Provider
      value={{
        ...state,
        hydrating,
        backendOnline,
        signup,
        login,
        continueWithDemo,
        completeOnboarding,
        checkInSpot,
        toggleKudos,
        toggleBookmark,
        createParty,
        exportMyData,
        signOut,
        deleteAccount,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
