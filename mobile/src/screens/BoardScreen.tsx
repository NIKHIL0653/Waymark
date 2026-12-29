import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiRequest } from '@/services/api';
import { Image, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import {
  Activity,
  BarChart3,
  ChevronRight,
  Flame,
  Grid3x3,
  Menu,
  Settings,
  Share2,
  Sparkles,
} from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { BadgeGrid, BadgeProps, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { ErrorBanner } from '@/components/ui/StateViews';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { ProgressBar } from '@/components/ui/Primitives';
import { ShareCardModal } from '@/components/ui/ShareCardModal';
import { RecapStoryModal } from '@/components/ui/StravaMotion';
import { EditProfileModal } from '@/screens/EditProfileModal';
import { MysteryModal } from '@/screens/MysteryModal';
import { SettingsModal } from '@/screens/SettingsModal';
import { TripDetailModal } from '@/screens/TripDetailModal';
import { haversineKm } from '@/screens/CheckInModal';
import { triggerLightHaptic } from '@/services/shareStudio';
import { theme } from '@/theme/tokens';
import type { TripFeedItemDto, TripFeedResponseDto, UserProfileDetailDto } from '@/types/domain';

type ProfileTab = 'progress' | 'activities' | 'gallery' | 'more';

const WEEK_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

function TrendChart({ points, postsCount }: { points: number; postsCount: number }): React.ReactElement {
  const hasData = points > 0 || postsCount > 0;
  // Honest trend: flat baseline for past weeks until server-side weekly buckets exist,
  // with the current week reflecting real logged points/activity.
  const currentY = hasData ? Math.max(18, 76 - Math.min(58, Math.round(points / 4))) : 76;
  const coords: [number, number][] = [
    [8, 76],
    [44, 76],
    [80, 76],
    [116, 76],
    [152, 76],
    [188, 76],
    [224, 76],
    [260, 76],
    [292, currentY],
  ];

  const linePath = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
  const areaPath = `${linePath} L 292 84 L 8 84 Z`;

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
            key={idx}
            cx={x}
            cy={y}
            r={idx === coords.length - 1 ? 4 : 3}
            fill={idx === coords.length - 1 && hasData ? theme.colors.purple500 : theme.colors.canvas}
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
    quests,
    pulse,
    badges,
    gallery,
    activity,
    exportMyData,
    signOut,
    deleteAccount,
  } = useApp();
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<ProfileTab>('progress');
  const [mysteryOpen, setMysteryOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [followersCount, setFollowersCount] = useState<number>(0);
  const [followingCount, setFollowingCount] = useState<number>(0);
  const [followingError, setFollowingError] = useState<string | null>(null);
  const [completedTrips, setCompletedTrips] = useState<TripFeedItemDto[]>([]);
  const [tripsError, setTripsError] = useState<string | null>(null);
  const [selectedTrip, setSelectedTrip] = useState<TripFeedItemDto | null>(null);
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

  useEffect(() => {
    if (hydrating || !token || demoMode) return;
    if (profile404IdRef.current && profile404IdRef.current !== profile?.id) {
      profile404IdRef.current = null;
    }
    loadFollowing();
    loadCompletedTrips();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, hydrating, profile?.id, token]);

  const myPosts = useMemo(
    () => pulse.filter((p) => p.author_handle === profile?.handle),
    [profile?.handle, pulse],
  );

  // Derive real KPIs (zero dummy numbers)
  const totalKms = useMemo(() => {
    let km = 0;
    for (const post of myPosts) {
      if (post.route_points && post.route_points.length >= 2) {
        for (let i = 1; i < post.route_points.length; i += 1) {
          km += haversineKm(
            { lat: post.route_points[i - 1][0], lng: post.route_points[i - 1][1] },
            { lat: post.route_points[i][0], lng: post.route_points[i][1] },
          );
        }
      }
    }
    return km;
  }, [myPosts]);

  const completedQuestsCount = useMemo(
    () => quests.filter((q) => q.total_spots > 0 && q.cleared_spots >= q.total_spots).length,
    [quests],
  );

  const todayIdx = new Date().getDay();
  const activeDayIndex = myPosts.length > 0 || activity.length > 0 ? todayIdx : -1;

  if (!profile) return <></>;
  const latestBadge = badges[0]?.badge ?? null;

  // Single source of truth: both Progress KPI and More Trophy Case read from /v1/users/me/badges.
  const earnedBadges: BadgeProps[] = badges.map((ub) => ({
    name: ub.badge.name,
    tier: resolveBadgeTier(ub.badge.tier ?? ub.badge.rarity),
    emblem: resolveBadgeEmblem(ub.badge.emblem_key ?? ub.badge.icon),
    assetKey: ub.badge.asset_key ?? null,
    state: 'earned',
    progress: 1,
  }));

  const activeQuest = quests[0];

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Top Utility Icons */}
        <View style={[styles.topUtility, { paddingTop: Math.max(12, insets.top + 6) }]}>
          <View style={{ width: 38 }} />
          <View style={styles.headerIcons}>
            <Pressable
              onPress={() => setRecapOpen(true)}
              style={styles.circleBtn}
              accessibilityLabel="Recap"
            >
              <Sparkles size={17} color={theme.colors.ink900} strokeWidth={1.85} />
            </Pressable>
            <Pressable
              onPress={() => setShareOpen(true)}
              style={styles.circleBtn}
              accessibilityLabel="Share profile"
            >
              <Share2 size={17} color={theme.colors.ink900} strokeWidth={1.85} />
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
                {myPosts.length} {myPosts.length === 1 ? 'activity' : 'activities'}
              </Text>
            </View>
          </View>

          {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

          <View style={styles.streakLine}>
            <Flame size={15} color={theme.colors.purple500} fill={theme.colors.purple500} strokeWidth={1.8} />
            <Text style={styles.streakText}>
              {profile.current_streak_weeks} week streak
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

        {/* Tab 1: Progress */}
        {subTab === 'progress' ? (
          <View style={styles.flatBody}>
            {/* Weekly Activity Streak Tracker */}
            <View style={styles.paddedSection}>
              <Text style={styles.sectionHeading}>This week</Text>
              <View style={styles.weekStrip}>
                {WEEK_LABELS.map((day, idx) => {
                  const active = idx === activeDayIndex;
                  return (
                    <View key={`${day}_${idx}`} style={styles.dayCol}>
                      <View style={[styles.dayDot, active && styles.dayDotActive]}>
                        <Text style={[styles.dayLetter, active && styles.dayLetterActive]}>
                          {day}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>

            <View style={styles.hairline} />

            {/* Trend Chart */}
            <View style={styles.paddedSection}>
              <Text style={styles.statEyebrow}>POINTS</Text>
              <Text style={styles.bigStat}>{profile.total_points} pts</Text>
              <TrendChart points={profile.total_points} postsCount={myPosts.length} />
            </View>

            <View style={styles.thickDivider} />

            {/* Flat 2x2 KPI Grid (no cards, hairline crosshairs) */}
            <View style={styles.kpiGrid}>
              <View style={[styles.kpiCell, styles.kpiBorderRight, styles.kpiBorderBottom]}>
                <Text style={styles.statEyebrow}>EXPLORER LEVEL</Text>
                <Text style={styles.kpiVal}>Lv. {profile.explorer_level}</Text>
              </View>
              <View style={[styles.kpiCell, styles.kpiBorderBottom]}>
                <Text style={styles.statEyebrow}>KMS TRAVELLED</Text>
                <Text style={styles.kpiVal}>{totalKms.toFixed(2)} km</Text>
              </View>
              <View style={[styles.kpiCell, styles.kpiBorderRight]}>
                <Text style={styles.statEyebrow}>QUESTS COMPLETED</Text>
                <Text style={styles.kpiVal}>{completedQuestsCount}</Text>
              </View>
              <View style={styles.kpiCell}>
                <Text style={styles.statEyebrow}>BADGES EARNED</Text>
                <Text style={styles.kpiVal}>{badges.length}</Text>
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
                    {trip.feed_polyline ? (
                      <RouteMapPreview
                        encodedPolyline={trip.feed_polyline}
                        strokeColor={theme.colors.accent}
                        height={180}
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
                        height={180}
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
          gallery.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyTitle}>No photos yet</Text>
              <Text style={styles.emptySub}>
                Photos captured during your quests will appear in this grid.
              </Text>
            </View>
          ) : (
            <View style={styles.galleryGrid}>
              {gallery.map((snap) => (
                <Image
                  key={snap.id}
                  source={{ uri: snap.image_data_url }}
                  style={styles.galleryImg}
                  resizeMode="cover"
                />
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

            {/* Trophy Case (backed by /v1/users/me/badges — matches Progress tab count) */}
            <View style={styles.paddedSection}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionHeading}>Trophy Case</Text>
                <Text style={styles.countMeta}>{earnedBadges.length}</Text>
              </View>
              {earnedBadges.length === 0 ? (
                <Text style={styles.activityMeta}>Complete a quest to earn your first badge.</Text>
              ) : (
                <BadgeGrid badges={earnedBadges} size={96} />
              )}
            </View>

            <View style={styles.thickDivider} />

            {/* Flat Plain-Text Account Options (no cards, no buttons, hairline dividers) */}
            <View style={styles.plainList}>
              <Pressable
                onPress={() => {
                  const payload = exportMyData();
                  if (
                    Platform.OS === 'web' &&
                    typeof navigator !== 'undefined' &&
                    typeof navigator.share !== 'function' &&
                    typeof document !== 'undefined'
                  ) {
                    try {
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
                    } catch (err) {
                      showToast({
                        kind: 'error',
                        title: 'Could not export data',
                        description: err instanceof Error ? err.message : 'Please try again.',
                      });
                    }
                    return;
                  }
                  void Share.share({ message: payload, title: 'Waymark data export' })
                    .then((result) => {
                      if (result.action === Share.sharedAction) {
                        showToast({
                          kind: 'success',
                          title: 'Export ready',
                          description: 'Your data export was shared.',
                        });
                      }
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

      <MysteryModal visible={mysteryOpen} onClose={() => setMysteryOpen(false)} />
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
      <ShareCardModal
        visible={shareOpen}
        displayName={profile.display_name}
        handle={profile.handle ?? 'explorer'}
        macroRegion={profile.macro_region}
        totalPoints={profile.total_points}
        explorerLevel={profile.explorer_level}
        streakWeeks={profile.current_streak_weeks}
        badgeName={latestBadge?.name ?? null}
        badgeIcon={latestBadge?.icon ?? null}
        onClose={() => setShareOpen(false)}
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
        onClose={() => setSelectedTrip(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  scroll: { paddingBottom: 112 },
  topUtility: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 6,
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
    height: 8,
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
  flatActivity: { paddingVertical: 16, gap: 12 },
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
});
