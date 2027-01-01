import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Plus, Settings, Sparkles, X } from 'lucide-react-native';
import { BadgeGrid, BadgeProps, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { PhotoLightboxModal, type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { ShareStudioModal } from '@/components/share/ShareStudioModal';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { RecapStoryModal } from '@/components/ui/StravaMotion';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { ProfileView, type ProfileGalleryItem } from '@/features/profile';
import {
  useBadgesQuery,
  useBoardQuery,
  usePulseFeedQuery,
  useQuestsQuery,
} from '@/hooks/queries';
import { EditProfileModal } from '@/screens/EditProfileModal';
import { MysteryModal } from '@/screens/MysteryModal';
import { SettingsModal } from '@/screens/SettingsModal';
import { TripDetailModal } from '@/screens/TripDetailModal';
import { ApiError, apiRequest } from '@/services/api';
import { theme } from '@/theme/tokens';
import type {
  TripFeedItemDto,
  TripFeedResponseDto,
  UserProfileDetailDto,
  UserStatsResponseDto,
} from '@/types/domain';

function resolveBadgeMonthGroup(
  bucket: string | undefined,
): { key: string; label: string; sortTs: number } {
  const raw = (bucket ?? '').trim().toLowerCase();
  const now = new Date();
  let daysAgo: number | null = null;
  if (raw === 'recently' || raw === 'just now' || /^\d+h\s+ago$/.test(raw)) {
    daysAgo = 0;
  } else {
    const dayMatch = raw.match(/^(\d+)d\s+ago$/);
    const weekMatch = raw.match(/^(\d+)w\s+ago$/);
    if (dayMatch) daysAgo = Number(dayMatch[1]);
    else if (weekMatch) daysAgo = Number(weekMatch[1]) * 7;
  }
  if (daysAgo === null || !Number.isFinite(daysAgo)) {
    return { key: 'earlier', label: 'Earlier', sortTs: 0 };
  }
  const dt = new Date(now.getTime() - daysAgo * 86_400_000);
  const year = dt.getFullYear();
  const month = dt.getMonth();
  return {
    key: `${year}-${String(month + 1).padStart(2, '0')}`,
    label: dt.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    sortTs: new Date(year, month, 1).getTime(),
  };
}

export function BoardScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, token, demoMode, hydrating, exportMyData, signOut, deleteAccount } = useAuth();
  const { data: board } = useBoardQuery();
  const { data: badges = [] } = useBadgesQuery();
  const { data: quests = [] } = useQuestsQuery();
  const { data: pulse = [] } = usePulseFeedQuery();
  const gallery = board?.gallery ?? [];
  const { showToast } = useToast();

  const [mysteryOpen, setMysteryOpen] = useState(false);
  const [trophyCaseOpen, setTrophyCaseOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [followersCount, setFollowersCount] = useState<number>(0);
  const [followingCount, setFollowingCount] = useState<number>(0);
  const [activityCount, setActivityCount] = useState<number | null>(null);
  const [totalDistanceM, setTotalDistanceM] = useState<number | null>(null);
  const [followingError, setFollowingError] = useState<string | null>(null);
  const [completedTrips, setCompletedTrips] = useState<TripFeedItemDto[]>([]);
  const [userStats, setUserStats] = useState<UserStatsResponseDto | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [tripsError, setTripsError] = useState<string | null>(null);
  const [selectedTrip, setSelectedTrip] = useState<TripFeedItemDto | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const profile404IdRef = useRef<string | null>(null);

  const loadCompletedTrips = () => {
    if (!token || demoMode) return;
    setTripsError(null);
    apiRequest<TripFeedResponseDto>('/v1/trips/feed?scope=mine&limit=20', { token })
      .then((feed) => setCompletedTrips(feed.items ?? []))
      .catch((err) => {
        const statusPart = err instanceof ApiError ? ` (HTTP ${err.status})` : '';
        const detail = err instanceof Error ? err.message : 'Please try again.';
        setTripsError(`Could not load completed trips${statusPart}: ${detail}`);
      });
  };

  const loadFollowing = (opts?: { force?: boolean }) => {
    if (!token || demoMode || !profile?.id) return;
    if (!opts?.force && profile404IdRef.current === profile.id) return;
    setFollowingError(null);
    apiRequest<UserProfileDetailDto>(`/v1/users/${encodeURIComponent(profile.id)}/profile`, {
      token,
    })
      .then((detail) => {
        profile404IdRef.current = null;
        setFollowersCount(detail.followers_count ?? 0);
        setFollowingCount(detail.following_count ?? 0);
        setActivityCount(detail.activity_count ?? 0);
        setTotalDistanceM(detail.total_distance_m ?? 0);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) {
          profile404IdRef.current = profile.id;
        }
        const statusPart = err instanceof ApiError ? ` (HTTP ${err.status})` : '';
        const detail = err instanceof Error ? err.message : 'Please try again.';
        setFollowingError(`Could not load follow counts${statusPart}: ${detail}`);
      });
  };

  const loadUserStats = () => {
    if (!token || demoMode) return;
    setStatsError(null);
    const rawTz =
      typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
        : 'UTC';
    const tz = rawTz === 'Asia/Calcutta' ? 'Asia/Kolkata' : rawTz;
    apiRequest<UserStatsResponseDto>(`/v1/me/stats?tz=${encodeURIComponent(tz)}`, { token })
      .then((res) => setUserStats(res))
      .catch((err) => {
        const statusPart = err instanceof ApiError ? ` (HTTP ${err.status})` : '';
        const detail = err instanceof Error ? err.message : 'Please try again.';
        setStatsError(`Could not load weekly analytics${statusPart}: ${detail}`);
      });
  };

  useEffect(() => {
    if (hydrating || !token || demoMode) return;
    if (profile404IdRef.current && profile404IdRef.current !== profile?.id) {
      profile404IdRef.current = null;
    }
    loadFollowing();
    loadCompletedTrips();
    loadUserStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, hydrating, profile?.id, token]);

  const myPosts = useMemo(
    () => pulse.filter((p) => p.author_handle === profile?.handle),
    [profile?.handle, pulse],
  );

  const displayActivityCount = activityCount ?? completedTrips.length;
  const totalKms = useMemo(() => {
    if (totalDistanceM !== null) return totalDistanceM / 1000;
    return completedTrips.reduce((acc, trip) => acc + (trip.distance_m ?? 0) / 1000, 0);
  }, [completedTrips, totalDistanceM]);

  const galleryItems = useMemo<ProfileGalleryItem[]>(() => {
    const items: ProfileGalleryItem[] = [];
    for (const trip of completedTrips) {
      for (const asset of trip.media_assets ?? []) {
        const thumbUri = asset.thumb_url ?? asset.feed_url ?? asset.full_url;
        const fullUri = asset.full_url ?? asset.feed_url ?? asset.thumb_url;
        if (thumbUri && fullUri) {
          items.push({ id: `media-${asset.media_id}`, thumbUri, fullUri });
        }
      }
    }
    for (const snap of gallery) {
      if (snap.image_data_url) {
        items.push({ id: snap.id, thumbUri: snap.image_data_url, fullUri: snap.image_data_url });
      }
    }
    return items;
  }, [completedTrips, gallery]);

  const galleryLightboxPhotos = useMemo<LightboxPhoto[]>(
    () => galleryItems.map((item) => ({ id: item.id, uri: item.fullUri })),
    [galleryItems],
  );

  const completedQuestsCount = useMemo(
    () => quests.filter((q) => q.total_spots > 0 && q.cleared_spots >= q.total_spots).length,
    [quests],
  );

  const { activeDaysOfMonth, activeWeekdays } = useMemo(() => {
    if (userStats) {
      return {
        activeDaysOfMonth: new Set<number>(userStats.streak.active_days_current_month),
        activeWeekdays: new Set<number>(userStats.streak.active_weekdays_current_week),
      };
    }
    return { activeDaysOfMonth: new Set<number>(), activeWeekdays: new Set<number>() };
  }, [userStats]);

  const badgesByMonth = useMemo(() => {
    const groups = new Map<string, { label: string; sortTs: number; items: BadgeProps[] }>();
    for (const ub of badges) {
      const { key, label, sortTs } = resolveBadgeMonthGroup(ub.earned_at_bucket);
      const badgeProp: BadgeProps = {
        name: ub.badge.name,
        tier: resolveBadgeTier(ub.badge.tier ?? ub.badge.rarity),
        emblem: resolveBadgeEmblem(ub.badge.emblem_key ?? ub.badge.icon),
        assetKey: ub.badge.asset_key ?? null,
        state: 'earned',
        progress: 1,
      };
      const existing = groups.get(key);
      if (existing) existing.items.push(badgeProp);
      else groups.set(key, { label, sortTs, items: [badgeProp] });
    }
    return Array.from(groups.values()).sort((a, b) => b.sortTs - a.sortTs);
  }, [badges]);

  if (!profile) return <></>;

  const earnedBadges: BadgeProps[] = badges.map((ub) => ({
    name: ub.badge.name,
    tier: resolveBadgeTier(ub.badge.tier ?? ub.badge.rarity),
    emblem: resolveBadgeEmblem(ub.badge.emblem_key ?? ub.badge.icon),
    assetKey: ub.badge.asset_key ?? null,
    state: 'earned',
    progress: 1,
  }));

  const displayStreakWeeks = userStats
    ? userStats.streak.current_streak_weeks
    : profile.current_streak_weeks;
  const activeQuest = quests[0] ?? null;
  const latestBadge = badges[0]?.badge ?? null;

  const handleExport = () => {
    void exportMyData()
      .then((payload) => {
        if (
          Platform.OS === 'web' &&
          typeof navigator !== 'undefined' &&
          typeof navigator.share !== 'function' &&
          typeof document !== 'undefined'
        ) {
          const blob = new Blob([payload], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = 'waymark-export.json';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          showToast({
            kind: 'success',
            title: 'Export ready',
            description: 'Your data export was downloaded.',
          });
          return;
        }
        return Share.share({ message: payload, title: 'Waymark data export' }).then((result) => {
          if (result.action === Share.sharedAction) {
            showToast({
              kind: 'success',
              title: 'Export ready',
              description: 'Your data export was shared.',
            });
          }
        });
      })
      .catch((err) => {
        showToast({
          kind: 'error',
          title: 'Could not export data',
          description: err instanceof Error ? err.message : 'Please try again.',
        });
      });
  };

  return (
    <View style={styles.root}>
      <ProfileView
        isSelf
        displayName={profile.display_name}
        handle={profile.handle}
        bio={profile.bio}
        region={profile.macro_region}
        explorerLevel={profile.explorer_level}
        totalPoints={profile.total_points}
        activityCount={displayActivityCount}
        totalDistanceKm={totalKms}
        completedQuestsCount={completedQuestsCount}
        followersCount={followersCount}
        followingCount={followingCount}
        streakWeeks={displayStreakWeeks}
        weeklyBuckets={userStats?.weekly_buckets ?? []}
        activeDaysOfMonth={activeDaysOfMonth}
        activeWeekdays={activeWeekdays}
        trips={completedTrips}
        pulsePosts={myPosts}
        galleryItems={galleryItems}
        earnedBadges={earnedBadges}
        activeQuest={activeQuest}
        questsCount={quests.length}
        followingError={followingError}
        statsError={statsError}
        tripsError={tripsError}
        onRetryFollowing={() => loadFollowing({ force: true })}
        onRetryStats={loadUserStats}
        onRetryTrips={loadCompletedTrips}
        onPressEditProfile={() => setEditProfileOpen(true)}
        onPressShareProfile={() => setShareOpen(true)}
        onPressExportData={handleExport}
        onPressSignOut={() => void signOut()}
        onPressDeleteAccount={() => setConfirmDeleteOpen(true)}
        onPressTrip={(trip) => setSelectedTrip(trip)}
        onPressGalleryPhoto={(idx) => setLightboxIndex(idx)}
        onPressOpenTrophyCase={() => setTrophyCaseOpen(true)}
        topSlot={
          <View style={[styles.topUtility, { paddingTop: Math.max(12, insets.top + 6) }]}>
            <Pressable
              onPress={() => setShareOpen(true)}
              style={styles.circleBtn}
              accessibilityLabel="Share profile"
            >
              <Plus size={19} color={theme.colors.ink900} strokeWidth={1.9} />
            </Pressable>
            <Text style={styles.topCenterName} numberOfLines={1}>
              {profile.display_name}
            </Text>
            <View style={styles.headerIcons}>
              <Pressable
                onPress={() => setRecapOpen(true)}
                style={styles.circleBtn}
                accessibilityLabel="Recap"
              >
                <Sparkles size={17} color={theme.colors.ink900} strokeWidth={1.85} />
              </Pressable>
              <Pressable
                onPress={() => setSettingsOpen(true)}
                style={styles.circleBtn}
                accessibilityLabel="Settings"
              >
                <Settings size={17} color={theme.colors.ink900} strokeWidth={1.85} />
              </Pressable>
            </View>
          </View>
        }
      />

      {Boolean(process.env.EXPO_PUBLIC_ENABLE_V1_2 === 'true') ? (
        <MysteryModal visible={mysteryOpen} onClose={() => setMysteryOpen(false)} />
      ) : null}

      <Modal
        visible={trophyCaseOpen}
        animationType="slide"
        onRequestClose={() => setTrophyCaseOpen(false)}
      >
        <View style={styles.trophyModalRoot}>
          <View style={[styles.trophyModalHeader, { paddingTop: Math.max(16, insets.top + 8) }]}>
            <View style={styles.trophyModalTitleWrap}>
              <Text style={styles.trophyModalTitle}>Trophy Case</Text>
              <Text style={styles.trophyModalCount}>
                {earnedBadges.length} {earnedBadges.length === 1 ? 'badge' : 'badges'} earned
              </Text>
            </View>
            <Pressable
              onPress={() => setTrophyCaseOpen(false)}
              style={styles.circleBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close Trophy Case"
            >
              <X size={18} color={theme.colors.ink900} strokeWidth={2} />
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={[
              styles.trophyModalScroll,
              { paddingBottom: Math.max(32, insets.bottom + 24) },
            ]}
            showsVerticalScrollIndicator={false}
          >
            {badgesByMonth.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyTitle}>No badges earned yet</Text>
                <Text style={styles.emptySub}>Complete a quest to unlock your first badge.</Text>
              </View>
            ) : (
              badgesByMonth.map((group) => (
                <View key={group.label} style={styles.trophyMonthCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.trophyMonthHeading}>{group.label}</Text>
                    <Text style={styles.countMeta}>{group.items.length}</Text>
                  </View>
                  <BadgeGrid badges={group.items} size={96} />
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </Modal>

      <EditProfileModal visible={editProfileOpen} onClose={() => setEditProfileOpen(false)} />
      <SettingsModal visible={settingsOpen} onClose={() => setSettingsOpen(false)} />

      <Modal
        visible={confirmDeleteOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmDeleteOpen(false)}
      >
        <View style={styles.confirmBackdrop}>
          <View style={styles.confirmCard}>
            <AppText variant="h2" color="primary">
              Delete account?
            </AppText>
            <AppText variant="body" color="secondary">
              This permanently removes your profile, badges, snaps, and check-ins. This action
              cannot be undone.
            </AppText>
            <View style={styles.confirmActions}>
              <AppButton
                label="Cancel"
                variant="secondary"
                size="sm"
                disabled={deleting}
                onPress={() => setConfirmDeleteOpen(false)}
              />
              <AppButton
                label="Delete account"
                variant="danger"
                size="sm"
                loading={deleting}
                onPress={() => {
                  setDeleting(true);
                  void deleteAccount()
                    .then(() => setConfirmDeleteOpen(false))
                    .catch((err) => {
                      showToast({
                        kind: 'error',
                        title: 'Could not delete account',
                        description: err instanceof Error ? err.message : 'Please try again.',
                      });
                    })
                    .finally(() => setDeleting(false));
                }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <ShareStudioModal
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        title={profile.display_name}
        subtitle={`@${profile.handle} · ${profile.macro_region}`}
        distanceLabel={`${totalKms.toFixed(1)} km`}
        elevationLabel={`${completedQuestsCount} quests`}
        durationLabel={`${displayStreakWeeks}w streak`}
        badgeLabel={latestBadge?.name ?? null}
      />

      <RecapStoryModal
        visible={recapOpen}
        onClose={() => setRecapOpen(false)}
        displayName={profile.display_name}
        macroRegion={profile.macro_region}
        totalPoints={profile.total_points}
        explorerLevel={profile.explorer_level}
        streakWeeks={displayStreakWeeks}
        badgesCount={badges.length}
        snapsCount={galleryItems.length}
        latestBadgeName={latestBadge?.name ?? null}
        latestBadgeIcon={latestBadge?.icon ?? null}
      />

      <TripDetailModal
        visible={selectedTrip !== null}
        tripId={selectedTrip?.id ?? null}
        initialTrip={selectedTrip}
        onClose={() => setSelectedTrip(null)}
      />

      <PhotoLightboxModal
        visible={lightboxIndex !== null}
        photos={galleryLightboxPhotos}
        initialIndex={lightboxIndex ?? 0}
        onClose={() => setLightboxIndex(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  topUtility: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space.lg,
    paddingBottom: theme.space.xs,
    backgroundColor: theme.colors.canvas,
  },
  topCenterName: {
    flex: 1,
    textAlign: 'center',
    fontFamily: theme.font.sansSemibold,
    fontSize: 15,
    color: theme.colors.ink900,
    paddingHorizontal: 8,
  },
  headerIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  circleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trophyModalRoot: {
    flex: 1,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  trophyModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space.lg,
    paddingBottom: theme.space.md,
    backgroundColor: theme.colors.canvas,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  trophyModalTitleWrap: {
    gap: 2,
  },
  trophyModalTitle: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 20,
    color: theme.colors.ink900,
  },
  trophyModalCount: {
    fontFamily: theme.font.family,
    fontSize: 13,
    color: theme.colors.ink400,
  },
  trophyModalScroll: {
    padding: theme.space.md,
    gap: theme.space.md,
  },
  trophyMonthCard: {
    backgroundColor: theme.colors.canvas,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.space.md,
    gap: 12,
  },
  trophyMonthHeading: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 16,
    color: theme.colors.ink900,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  countMeta: {
    fontFamily: theme.font.sansMedium,
    fontSize: 14,
    color: theme.colors.ink400,
    fontVariant: ['tabular-nums'],
  },
  emptyWrap: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 16,
    color: theme.colors.ink900,
  },
  emptySub: {
    fontFamily: theme.font.family,
    fontSize: 13.5,
    color: theme.colors.ink400,
  },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: theme.colors.surfaceOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space.lg,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: theme.colors.canvas,
    borderRadius: theme.radius.lg,
    padding: theme.space.lg,
    gap: theme.space.md,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.space.sm,
  },
});
