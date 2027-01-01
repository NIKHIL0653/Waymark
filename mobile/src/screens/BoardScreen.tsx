import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiRequest } from '@/services/api';
import { Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { AppImage } from '@/components/ui/AppImage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import {
  Activity,
  BarChart3,
  ChevronRight,
  Flame,
  Grid3x3,
  Menu,
  Plus,
  Settings,
  Sparkles,
  X,
} from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import {
  useBadgesQuery,
  useBoardQuery,
  usePulseFeedQuery,
  useQuestsQuery,
} from '@/hooks/queries';
import { useToast } from '@/components/ui/ToastProvider';
import { BadgeGrid, BadgeProps, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { ErrorBanner } from '@/components/ui/StateViews';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { ProgressBar } from '@/components/ui/Primitives';
import { PhotoLightboxModal, type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { ShareStudioModal } from '@/components/share/ShareStudioModal';
import { RecapStoryModal } from '@/components/ui/StravaMotion';
import { EditProfileModal } from '@/screens/EditProfileModal';
import { MysteryModal } from '@/screens/MysteryModal';
import { SettingsModal } from '@/screens/SettingsModal';
import { TripDetailModal } from '@/screens/TripDetailModal';
import { triggerLightHaptic } from '@/services/shareStudio';
import { theme } from '@/theme/tokens';
import type {
  TripFeedItemDto,
  TripFeedResponseDto,
  UserProfileDetailDto,
  UserStatsResponseDto,
  WeeklyStatBucketDto,
} from '@/types/domain';

type ProfileTab = 'progress' | 'activities' | 'gallery' | 'more';

const WEEK_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

function resolveBadgeMonthGroup(bucket: string | undefined): { key: string; label: string; sortTs: number } {
  const raw = (bucket ?? '').trim().toLowerCase();
  const now = new Date();
  let daysAgo: number | null = null;
  if (raw === 'recently' || raw === 'just now' || /^\d+h\s+ago$/.test(raw)) {
    daysAgo = 0;
  } else {
    const dayMatch = raw.match(/^(\d+)d\s+ago$/);
    const weekMatch = raw.match(/^(\d+)w\s+ago$/);
    if (dayMatch) {
      daysAgo = Number(dayMatch[1]);
    } else if (weekMatch) {
      daysAgo = Number(weekMatch[1]) * 7;
    }
  }
  if (daysAgo === null || !Number.isFinite(daysAgo)) {
    return { key: 'earlier', label: 'Earlier', sortTs: 0 };
  }
  const dt = new Date(now.getTime() - daysAgo * 86_400_000);
  const year = dt.getFullYear();
  const month = dt.getMonth();
  const key = `${year}-${String(month + 1).padStart(2, '0')}`;
  const label = dt.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const sortTs = new Date(year, month, 1).getTime();
  return { key, label, sortTs };
}

function MonthlyStreakMatrix({ activeDaysOfMonth }: { activeDaysOfMonth: Set<number> }): React.ReactElement {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const weeks: Array<Array<number | null>> = [];
  for (let i = 0; i < cells.length; i += 7) {
    const slice = cells.slice(i, i + 7);
    while (slice.length < 7) slice.push(null);
    weeks.push(slice);
  }
  const todayDate = now.getDate();

  return (
    <View style={styles.monthMatrix}>
      {weeks.map((row, rIdx) => (
        <View key={`wk-${rIdx}`} style={styles.monthRow}>
          {row.map((dayNum, cIdx) => {
            if (dayNum === null) {
              return <View key={`empty-${rIdx}-${cIdx}`} style={styles.monthDotSpacer} />;
            }
            const isToday = dayNum === todayDate;
            const hasActivity = activeDaysOfMonth.has(dayNum);
            return (
              <View
                key={`day-${dayNum}`}
                style={[
                  styles.monthDot,
                  hasActivity && !isToday && styles.monthDotLogged,
                  isToday && styles.monthDotToday,
                ]}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}

function TrendChart({ buckets }: { buckets: readonly WeeklyStatBucketDto[] }): React.ReactElement {
  const safeBuckets = buckets.slice(-12);
  const maxDistance = Math.max(100, ...safeBuckets.map((b) => b.distance_m));
  const hasData = safeBuckets.some((b) => b.distance_m > 0 || b.trip_count > 0 || b.points_earned > 0);
  const count = safeBuckets.length;
  const coords: [number, number][] =
    count === 0
      ? [
          [8, 76],
          [292, 76],
        ]
      : safeBuckets.map((b, idx) => {
          const x = count === 1 ? 292 : 8 + (idx / (count - 1)) * 284;
          const ratio = Math.min(1, Math.max(0, b.distance_m / maxDistance));
          const y = hasData ? 76 - Math.round(ratio * 58) : 76;
          return [Math.round(x * 10) / 10, y];
        });

  const linePath = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
  const lastX = coords[coords.length - 1]?.[0] ?? 292;
  const firstX = coords[0]?.[0] ?? 8;
  const areaPath = `${linePath} L ${lastX} 84 L ${firstX} 84 Z`;

  return (
    <View style={styles.chartSection}>
      <Text style={styles.chartSub}>Past 12 weeks</Text>
      <Svg width="100%" height={104} viewBox="0 0 300 96" preserveAspectRatio="xMidYMid meet">
        <Defs>
          <LinearGradient id="profileTrendGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={theme.colors.purple500} stopOpacity={hasData ? '0.2' : '0.02'} />
            <Stop offset="1" stopColor={theme.colors.purple500} stopOpacity="0.0" />
          </LinearGradient>
        </Defs>
        <Path d="M8 76 H292" stroke={theme.colors.ink200} strokeWidth={1} />
        <Path d={areaPath} fill="url(#profileTrendGrad)" />
        <Path
          d={linePath}
          fill="none"
          stroke={theme.colors.purple500}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {coords.map(([x, y], idx) => (
          <Circle
            key={safeBuckets[idx]?.week_start ?? String(idx)}
            cx={x}
            cy={y}
            r={idx === coords.length - 1 ? 4 : 3}
            fill={
              (safeBuckets[idx]?.trip_count ?? 0) > 0 || (idx === coords.length - 1 && hasData)
                ? theme.colors.purple500
                : theme.colors.canvas
            }
            stroke={theme.colors.purple500}
            strokeWidth={1.8}
          />
        ))}
      </Svg>
      <View style={styles.chartAxisRow}>
        <Text style={styles.chartAxisLabel}>12w ago</Text>
        <Text style={styles.chartAxisLabel}>6w ago</Text>
        <Text style={styles.chartAxisLabel}>This week</Text>
      </View>
    </View>
  );
}

export function BoardScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const {
    profile,
    token,
    demoMode,
    hydrating,
    exportMyData,
    signOut,
    deleteAccount,
  } = useAuth();
  const { data: board } = useBoardQuery();
  const { data: badges = [] } = useBadgesQuery();
  const { data: quests = [] } = useQuestsQuery();
  const { data: pulse = [] } = usePulseFeedQuery();
  const gallery = board?.gallery ?? [];
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<ProfileTab>('progress');
  const [streakView, setStreakView] = useState<'month' | 'week'>('month');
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
      .then((feed) => {
        setCompletedTrips(feed.items ?? []);
      })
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
    apiRequest<UserProfileDetailDto>(`/v1/users/${encodeURIComponent(profile.id)}/profile`, { token })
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
    const tz =
      typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
        : 'UTC';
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

  // Derive real KPIs from canonical backend trip counters (zero client-filtered drift)
  const displayActivityCount = activityCount ?? completedTrips.length;
  const totalKms = useMemo(() => {
    if (totalDistanceM !== null) return totalDistanceM / 1000;
    let km = 0;
    for (const trip of completedTrips) {
      km += (trip.distance_m ?? 0) / 1000;
    }
    return km;
  }, [completedTrips, totalDistanceM]);

  const galleryItems = useMemo(() => {
    const items: Array<{ id: string; thumbUri: string; fullUri: string }> = [];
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

  const todayIdx = new Date().getDay();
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
      if (existing) {
        existing.items.push(badgeProp);
      } else {
        groups.set(key, { label, sortTs, items: [badgeProp] });
      }
    }
    return Array.from(groups.values()).sort((a, b) => b.sortTs - a.sortTs);
  }, [badges]);

  if (!profile) return <></>;
  const latestBadge = badges[0]?.badge ?? null;
  const displayStreakWeeks = userStats
    ? userStats.streak.current_streak_weeks
    : profile.current_streak_weeks;

  // Single source of truth: both Progress KPI and More Trophy Case read from /v1/users/me/badges.
  const earnedBadges: BadgeProps[] = badges.map((ub) => ({
    name: ub.badge.name,
    tier: resolveBadgeTier(ub.badge.tier ?? ub.badge.rarity),
    emblem: resolveBadgeEmblem(ub.badge.emblem_key ?? ub.badge.icon),
    assetKey: ub.badge.asset_key ?? null,
    state: 'earned',
    progress: 1,
  }));

  const recentEarnedBadges = earnedBadges.slice(0, 3);

  const activeQuest = quests[0];

  return (
    <View style={[styles.root, subTab === 'progress' && styles.rootProgress]}>
      <ScrollView
        contentContainerStyle={[styles.scroll, subTab === 'progress' && styles.scrollProgress]}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Utility Icons (subtle cool-mist fade bar matching Strava proportions) */}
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

        {/* Flat Identity Header (no card box) */}
        <View style={styles.identityBlock}>
          <View style={styles.identityRow}>
            <Avatar name={profile.display_name} size={64} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.displayName}>{profile.display_name}</Text>
              <Text style={styles.activitiesCount}>
                {displayActivityCount} {displayActivityCount === 1 ? 'activity' : 'activities'}
              </Text>
            </View>
          </View>

          {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

          <View style={styles.streakLine}>
            <Flame
              size={15}
              color={displayStreakWeeks > 0 ? theme.colors.purple500 : theme.colors.ink400}
              fill={displayStreakWeeks > 0 ? theme.colors.purple500 : 'transparent'}
              strokeWidth={1.8}
            />
            <Text style={styles.streakText}>
              {displayStreakWeeks} week streak
            </Text>
          </View>

          {followingError ? (
            <ErrorBanner message={followingError} onRetry={() => loadFollowing({ force: true })} />
          ) : (
            <View style={styles.followCountsRow}>
              <Text style={styles.followSummary}>
                <Text style={styles.followCountNum}>{followersCount}</Text> followers
              </Text>
              <Text style={styles.followDot}>·</Text>
              <Text style={styles.followSummary}>
                <Text style={styles.followCountNum}>{followingCount}</Text> following
              </Text>
            </View>
          )}

          <View style={styles.actionRow}>
            <Pressable
              onPress={() => setEditProfileOpen(true)}
              style={({ pressed }) => [styles.outlinePill, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.outlinePillText}>Edit profile</Text>
            </Pressable>
            <Pressable
              onPress={() => setShareOpen(true)}
              style={({ pressed }) => [styles.outlinePill, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.outlinePillText}>Share profile</Text>
            </Pressable>
          </View>
        </View>

        {/* 4-Tab Underline Navigation (Strava Match) */}
        <View style={styles.tabBar}>
          {([
            ['progress', 'Progress', BarChart3],
            ['activities', 'Activities', Activity],
            ['gallery', 'Gallery', Grid3x3],
            ['more', 'More', Menu],
          ] as const).map(([key, label, Icon]) => {
            const active = subTab === key;
            return (
              <Pressable
                key={key}
                onPress={() => setSubTab(key)}
                style={[styles.tabItem, active && styles.tabItemActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Icon
                  size={19}
                  color={active ? theme.colors.ink900 : theme.colors.ink400}
                  strokeWidth={active ? 2.1 : 1.7}
                />
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Tab 1: Progress (Strava-style floating cards with subtle blurred shadows) */}
        {subTab === 'progress' ? (
          <View style={styles.progressCanvas}>
            {/* Card 1: This week snapshot + 12-week trend chart */}
            <View style={styles.floatingCard}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>This week</Text>
                <Text style={styles.cardFilterPill}>Lv. {profile.explorer_level}</Text>
              </View>

              <View style={styles.weekStatsRow}>
                <View style={styles.weekStatCol}>
                  <Text style={styles.weekStatLabel}>Distance</Text>
                  <Text style={styles.weekStatVal}>{totalKms.toFixed(2)} km</Text>
                </View>
                <View style={styles.weekStatCol}>
                  <Text style={styles.weekStatLabel}>Points</Text>
                  <Text style={styles.weekStatVal}>{profile.total_points}</Text>
                </View>
                <View style={styles.weekStatCol}>
                  <Text style={styles.weekStatLabel}>Quests</Text>
                  <Text style={styles.weekStatVal}>{completedQuestsCount}</Text>
                </View>
              </View>

              {statsError ? (
                <ErrorBanner message={statsError} onRetry={loadUserStats} />
              ) : null}

              <TrendChart buckets={userStats?.weekly_buckets ?? []} />
            </View>

            {/* Card 2: Streak card with toggle between Monthly matrix and Weekly snapshot */}
            <View style={styles.floatingCard}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>Streak</Text>
                <Pressable
                  onPress={() => {
                    void triggerLightHaptic();
                    setStreakView((prev) => (prev === 'month' ? 'week' : 'month'));
                  }}
                  style={({ pressed }) => [styles.streakToggleBtn, pressed && { opacity: 0.7 }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Switch streak view. Currently showing ${streakView === 'month' ? 'this month' : 'this week'}.`}
                >
                  <Text style={styles.streakToggleText}>
                    {streakView === 'month' ? 'This month' : 'This week'}
                  </Text>
                  <ChevronRight size={14} color={theme.colors.ink400} strokeWidth={2} />
                </Pressable>
              </View>

              <View style={styles.streakBodyRow}>
                <View style={styles.streakLeftBadge}>
                  <View style={styles.flameCircle}>
                    <Flame
                      size={28}
                      color={displayStreakWeeks > 0 ? theme.colors.purple500 : theme.colors.ink400}
                      fill={displayStreakWeeks > 0 ? theme.colors.purple500 : 'transparent'}
                      strokeWidth={1.8}
                    />
                  </View>
                  <Text style={styles.streakCountNum}>{displayStreakWeeks}</Text>
                  <Text style={styles.streakUnitLabel}>
                    {displayStreakWeeks === 1 ? 'Week' : 'Weeks'}
                  </Text>
                </View>

                <View style={styles.streakRightPanel}>
                  {streakView === 'month' ? (
                    <MonthlyStreakMatrix activeDaysOfMonth={activeDaysOfMonth} />
                  ) : (
                    <View style={styles.weekSnapshotWrap}>
                      <View style={styles.weekStrip}>
                        {WEEK_LABELS.map((day, idx) => {
                          const isToday = idx === todayIdx;
                          const hasActivity = activeWeekdays.has(idx);
                          return (
                            <View key={`${day}_${idx}`} style={styles.dayCol}>
                              <View
                                style={[
                                  styles.dayDotCompact,
                                  hasActivity && !isToday && styles.dayDotLogged,
                                  isToday && styles.dayDotActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.dayLetterCompact,
                                    (hasActivity || isToday) && styles.dayLetterActive,
                                  ]}
                                >
                                  {day}
                                </Text>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                      <Text style={styles.weekSnapshotMeta}>
                        {myPosts.length + completedTrips.length} logged · {badges.length} badges earned
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            </View>
          </View>
        ) : null}

        {/* Tab 2: Activities */}
        {subTab === 'activities' ? (
          myPosts.length === 0 && completedTrips.length === 0 && !tripsError ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyTitle}>No activities yet</Text>
              <Text style={styles.emptySub}>
                Record a quest checkpoint and post it to see your history here.
              </Text>
            </View>
          ) : (
            <View style={styles.flatBody}>
              {tripsError ? (
                <View style={styles.padX}>
                  <ErrorBanner message={tripsError} onRetry={loadCompletedTrips} />
                </View>
              ) : null}
              {completedTrips.map((trip, idx) => (
                <Pressable
                  key={`trip-${trip.id}`}
                  onPress={() => {
                    void triggerLightHaptic();
                    setSelectedTrip(trip);
                  }}
                >
                  <View style={styles.flatActivity}>
                    <View style={styles.padX}>
                      <Text style={styles.activityMeta}>
                        {trip.started_bucket} · {trip.visibility}
                      </Text>
                      <Text style={styles.activityTitle}>{trip.title}</Text>
                      <View style={styles.inlineStats}>
                        <View>
                          <Text style={styles.statEyebrow}>DISTANCE</Text>
                          <Text style={styles.inlineStatVal}>
                            {(trip.distance_m / 1000).toFixed(2)} km
                          </Text>
                        </View>
                        <View>
                          <Text style={styles.statEyebrow}>ELEVATION</Text>
                          <Text style={styles.inlineStatVal}>
                            {Math.round(trip.elevation_gain_m)} m
                          </Text>
                        </View>
                      </View>
                    </View>
                    {trip.feed_polyline || trip.map_snapshot_url ? (
                      <RouteMapPreview
                        encodedPolyline={trip.feed_polyline}
                        mapSnapshotUrl={trip.map_snapshot_url}
                        strokeColor={theme.colors.accent}
                        height={230}
                        showAttribution={false}
                        accessibilityLabel={`Route preview for ${trip.title}`}
                      />
                    ) : null}
                  </View>
                  {idx < completedTrips.length - 1 || myPosts.length > 0 ? (
                    <View style={styles.thickDivider} />
                  ) : null}
                </Pressable>
              ))}
              {myPosts.map((post, idx) => (
                <View key={post.id}>
                  <View style={styles.flatActivity}>
                    <View style={styles.padX}>
                      <Text style={styles.activityMeta}>
                        {post.posted_bucket} · {post.region}
                      </Text>
                      <Text style={styles.activityTitle}>{post.spot_name}</Text>
                      <View style={styles.inlineStats}>
                        <View>
                          <Text style={styles.statEyebrow}>POINTS</Text>
                          <Text style={styles.inlineStatVal}>+{post.points_awarded} pts</Text>
                        </View>
                        <View>
                          <Text style={styles.statEyebrow}>STOPS</Text>
                          <Text style={styles.inlineStatVal}>
                            {post.quest_progress.replace(' cleared', '')}
                          </Text>
                        </View>
                      </View>
                    </View>
                    {post.route_points && post.route_points.length >= 2 ? (
                      <RouteMapPreview
                        points={post.route_points as Array<[number, number]>}
                        strokeColor={theme.colors.accent}
                        height={230}
                        showAttribution={false}
                        accessibilityLabel={`Route preview for ${post.spot_name}`}
                      />
                    ) : null}
                  </View>
                  {idx < myPosts.length - 1 ? <View style={styles.thickDivider} /> : null}
                </View>
              ))}
            </View>
          )
        ) : null}

        {/* Tab 3: Gallery */}
        {subTab === 'gallery' ? (
          galleryItems.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyTitle}>No photos yet</Text>
              <Text style={styles.emptySub}>
                Photos captured during your quests will appear in this grid.
              </Text>
            </View>
          ) : (
            <View style={styles.galleryGrid}>
              {galleryItems.map((item, idx) => (
                <Pressable
                  key={item.id}
                  onPress={() => setLightboxIndex(idx)}
                  style={styles.galleryImg}
                  accessibilityRole="button"
                  accessibilityLabel={`Open gallery photo ${idx + 1}`}
                >
                  <AppImage
                    source={{ uri: item.thumbUri }}
                    style={{ width: '100%', height: '100%' }}
                    resizeMode="cover"
                  />
                </Pressable>
              ))}
            </View>
          )
        ) : null}

        {/* Tab 4: More (Trophy Case + Active Quest + Flat Plain-Text Account Rows) */}
        {subTab === 'more' ? (
          <View style={styles.flatBody}>
            {activeQuest ? (
              <>
                <View style={styles.paddedSection}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sectionHeading}>Quests</Text>
                    <Text style={styles.countMeta}>{quests.length}</Text>
                  </View>
                  <View style={styles.questProgressRow}>
                    <View style={{ flex: 1, gap: 6 }}>
                      <Text style={styles.questName}>{activeQuest.title}</Text>
                      <Text style={styles.activityMeta}>
                        {activeQuest.cleared_spots}/{activeQuest.total_spots} checkpoints · {activeQuest.region}
                      </Text>
                      <ProgressBar
                        value={
                          activeQuest.total_spots > 0
                            ? activeQuest.cleared_spots / activeQuest.total_spots
                            : 0
                        }
                      />
                    </View>
                  </View>
                </View>
                <View style={styles.thickDivider} />
              </>
            ) : null}

            {/* Trophy Case (shows last 3 earned badges; tap header arrow for full monthly view) */}
            <View style={styles.paddedSection}>
              <Pressable
                onPress={() => setTrophyCaseOpen(true)}
                style={({ pressed }) => [styles.rowBetween, pressed && { opacity: 0.7 }]}
                accessibilityRole="button"
                accessibilityLabel="Open full Trophy Case grouped by month"
              >
                <Text style={styles.sectionHeading}>Trophy Case</Text>
                <View style={styles.trophyHeaderRight}>
                  <Text style={styles.countMeta}>{earnedBadges.length}</Text>
                  <ChevronRight size={18} color={theme.colors.ink400} strokeWidth={2} />
                </View>
              </Pressable>
              {recentEarnedBadges.length === 0 ? (
                <Text style={styles.activityMeta}>Complete a quest to earn your first badge.</Text>
              ) : (
                <BadgeGrid badges={recentEarnedBadges} size={96} />
              )}
            </View>

            <View style={styles.thickDivider} />

            {/* Flat Plain-Text Account Options (no cards, no buttons, hairline dividers) */}
            <View style={styles.plainList}>
              <Pressable
                onPress={() => {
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
                      return Share.share({ message: payload, title: 'Waymark data export' }).then(
                        (result) => {
                          if (result.action === Share.sharedAction) {
                            showToast({
                              kind: 'success',
                              title: 'Export ready',
                              description: 'Your data export was shared.',
                            });
                          }
                        },
                      );
                    })
                    .catch((err) => {
                      showToast({
                        kind: 'error',
                        title: 'Could not export data',
                        description: err instanceof Error ? err.message : 'Please try again.',
                      });
                    });
                }}
                style={({ pressed }) => [styles.plainRow, pressed && { opacity: 0.55 }]}
              >
                <Text style={styles.plainRowText}>Export my data</Text>
                <ChevronRight size={17} color={theme.colors.ink400} strokeWidth={1.7} />
              </Pressable>

              <View style={styles.hairline} />

              <Pressable
                onPress={() => void signOut()}
                style={({ pressed }) => [styles.plainRow, pressed && { opacity: 0.55 }]}
              >
                <Text style={styles.plainRowText}>Sign out</Text>
                <ChevronRight size={17} color={theme.colors.ink400} strokeWidth={1.7} />
              </Pressable>

              <View style={styles.hairline} />

              <Pressable
                onPress={() => setConfirmDeleteOpen(true)}
                style={({ pressed }) => [styles.plainRow, pressed && { opacity: 0.55 }]}
              >
                <Text style={styles.plainRowDanger}>Delete account</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </ScrollView>

      {/* Mystery Buddy gated behind v1.2 feature flag until M11. */}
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
                <Text style={styles.emptySub}>
                  Complete a quest to unlock your first badge.
                </Text>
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
              This permanently removes your profile, badges, snaps, and check-ins. This action cannot be undone.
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
                style={styles.confirmDangerBtn}
              />
            </View>
          </View>
        </View>
      </Modal>
      <RecapStoryModal
        visible={recapOpen}
        displayName={profile.display_name}
        macroRegion={profile.macro_region}
        totalPoints={profile.total_points}
        explorerLevel={profile.explorer_level}
        badgesCount={badges.length}
        snapsCount={gallery.length}
        streakWeeks={profile.current_streak_weeks}
        latestBadgeName={latestBadge?.name ?? null}
        latestBadgeIcon={latestBadge?.icon ?? null}
        onClose={() => setRecapOpen(false)}
      />
      <ShareStudioModal
        visible={shareOpen}
        title={latestBadge?.name ?? `Level ${profile.explorer_level} Explorer`}
        subtitle={`${profile.display_name} · ${profile.macro_region}`}
        distanceLabel={`${totalKms.toFixed(1)} km`}
        elevationLabel={`${profile.total_points.toLocaleString()} pts`}
        durationLabel={`${displayStreakWeeks}w streak`}
        badgeLabel={latestBadge?.name ?? null}
        encodedPolyline={completedTrips[0]?.feed_polyline ?? null}
        mapSnapshotUrl={completedTrips[0]?.map_snapshot_url ?? null}
        onClose={() => setShareOpen(false)}
      />
      <PhotoLightboxModal
        visible={lightboxIndex !== null}
        photos={galleryLightboxPhotos}
        initialIndex={lightboxIndex ?? 0}
        onClose={() => setLightboxIndex(null)}
      />
      <TripDetailModal
        visible={selectedTrip !== null}
        tripId={selectedTrip?.id ?? null}
        initialTrip={selectedTrip}
        onVisibilityChanged={(updated) => {
          setCompletedTrips((prev) =>
            prev.map((item) =>
              item.id === updated.id
                ? { ...item, visibility: updated.visibility }
                : item,
            ),
          );
          setSelectedTrip((prev) =>
            prev && prev.id === updated.id
              ? { ...prev, visibility: updated.visibility }
              : prev,
          );
        }}
        onDeleted={(deletedId) => {
          setCompletedTrips((prev) => prev.filter((item) => item.id !== deletedId));
          setSelectedTrip(null);
        }}
        onClose={() => setSelectedTrip(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  rootProgress: { backgroundColor: theme.colors.surfaceSubtle },
  scroll: { paddingBottom: 112 },
  scrollProgress: { flexGrow: 1, paddingBottom: 0, backgroundColor: theme.colors.surfaceSubtle },
  topUtility: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 6,
    backgroundColor: theme.colors.canvas,
  },
  topCenterName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 16,
  },
  headerIcons: { flexDirection: 'row', gap: 8 },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identityBlock: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 16,
    gap: 10,
    backgroundColor: theme.colors.canvas,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  displayName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 22,
    letterSpacing: -0.35,
  },
  activitiesCount: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 13.5,
  },
  bio: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink900,
    fontSize: 14,
    lineHeight: 20,
  },
  streakLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  streakText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 13.5,
  },
  followCountsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  followSummary: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 13.5,
  },
  followCountNum: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontVariant: ['tabular-nums'],
  },
  followDot: {
    color: theme.colors.ink400,
    fontSize: 13.5,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  outlinePill: {
    flex: 1,
    height: 38,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlinePillText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 13,
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    gap: 3,
    borderBottomWidth: 2.5,
    borderBottomColor: 'transparent',
  },
  tabItemActive: {
    borderBottomColor: theme.colors.purple500,
  },
  tabLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink400,
    fontSize: 11.5,
  },
  tabLabelActive: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
  },
  flatBody: { backgroundColor: theme.colors.canvas },
  progressCanvas: {
    flex: 1,
    backgroundColor: theme.colors.surfaceSubtle,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 120,
    gap: 8,
  },
  floatingCard: {
    backgroundColor: theme.colors.canvas,
    borderRadius: theme.radius.lg,
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: 'rgba(229, 231, 235, 0.75)',
    ...theme.shadow.cardHover,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 19,
    letterSpacing: -0.3,
  },
  cardFilterPill: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple600,
    fontSize: 12,
    backgroundColor: theme.colors.purple50,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
  },
  weekStatsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  weekStatCol: {
    gap: 2,
    minWidth: 72,
  },
  weekStatLabel: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
  },
  weekStatVal: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 19,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.35,
  },
  streakToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  streakToggleText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink600,
    fontSize: 13,
  },
  streakBodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  streakLeftBadge: {
    width: 84,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  flameCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  streakCountNum: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 22,
    lineHeight: 24,
    fontVariant: ['tabular-nums'],
  },
  streakUnitLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink600,
    fontSize: 12,
  },
  streakRightPanel: {
    flex: 1,
  },
  monthMatrix: {
    gap: 7,
    alignItems: 'flex-end',
  },
  monthRow: {
    flexDirection: 'row',
    gap: 8,
  },
  monthDotSpacer: {
    width: 11,
    height: 11,
  },
  monthDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: theme.colors.ink100,
  },
  monthDotActive: {
    backgroundColor: theme.colors.purple500,
  },
  monthDotLogged: {
    backgroundColor: theme.colors.success,
  },
  monthDotToday: {
    backgroundColor: theme.colors.purple500,
  },
  weekSnapshotWrap: {
    gap: 10,
  },
  weekSnapshotMeta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  dayDotCompact: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: theme.colors.ink100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayLetterCompact: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink400,
    fontSize: 11,
  },
  paddedSection: { paddingHorizontal: 16, paddingVertical: 18, gap: 12 },
  padX: { paddingHorizontal: 16 },
  sectionHeading: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 19,
    letterSpacing: -0.25,
  },
  weekStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 4,
  },
  dayCol: { alignItems: 'center', flex: 1 },
  dayDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: theme.colors.ink100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayDotActive: {
    backgroundColor: theme.colors.purple500,
  },
  dayDotLogged: {
    backgroundColor: theme.colors.success,
  },
  dayLetter: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink400,
    fontSize: 12,
  },
  dayLetterActive: {
    color: theme.colors.textOnAccent,
  },
  statEyebrow: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink400,
    fontSize: 10.5,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  bigStat: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 28,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
    marginTop: -4,
  },
  chartSection: { gap: 4, marginTop: 4 },
  chartSub: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
  },
  chartAxisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  chartAxisLabel: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 11,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: theme.colors.ink200,
  },
  thickDivider: {
    height: 6,
    backgroundColor: theme.colors.ink100,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  kpiCell: {
    width: '50%',
    paddingHorizontal: 16,
    paddingVertical: 18,
    gap: 4,
  },
  kpiBorderRight: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: theme.colors.ink200,
  },
  kpiBorderBottom: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.ink200,
  },
  kpiVal: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 24,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  emptyWrap: {
    paddingHorizontal: 28,
    paddingVertical: 48,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 16,
  },
  emptySub: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 19,
  },
  flatActivity: { paddingVertical: 12, gap: 10 },
  activityMeta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
  },
  activityTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 18,
    marginTop: 2,
  },
  inlineStats: {
    flexDirection: 'row',
    gap: 28,
    marginTop: 8,
  },
  inlineStatVal: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
  galleryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    paddingTop: 2,
  },
  galleryImg: {
    width: '32.8%',
    aspectRatio: 1,
    backgroundColor: theme.colors.ink100,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  countMeta: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink400,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  questProgressRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  questName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 15,
  },
  plainList: {
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  plainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
  },
  plainRowText: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink900,
    fontSize: 15.5,
  },
  plainRowDanger: {
    fontFamily: theme.font.sans,
    color: theme.colors.danger,
    fontSize: 15.5,
  },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: theme.colors.surfaceOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space.xxl,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.space.xl,
    gap: theme.space.md,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.space.sm,
    marginTop: theme.space.xs,
  },
  confirmDangerBtn: {
    borderRadius: theme.radius.pill,
  },
  trophyHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  trophyModalRoot: {
    flex: 1,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  trophyModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
    backgroundColor: theme.colors.canvas,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  trophyModalTitleWrap: {
    gap: 2,
  },
  trophyModalTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 22,
    letterSpacing: -0.35,
  },
  trophyModalCount: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  trophyModalScroll: {
    padding: 16,
    gap: 14,
  },
  trophyMonthCard: {
    backgroundColor: theme.colors.canvas,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...theme.shadow.cardHover,
  },
  trophyMonthHeading: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 17,
    letterSpacing: -0.25,
  },
});
