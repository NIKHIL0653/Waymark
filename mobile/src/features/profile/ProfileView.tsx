import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  Activity,
  BarChart3,
  ChevronRight,
  Flame,
  Grid3x3,
  Menu,
} from 'lucide-react-native';
import { BadgeGrid, type BadgeProps } from '@/components/Badge';
import { AppButton } from '@/components/ui/AppButton';
import { AppImage } from '@/components/ui/AppImage';
import { Avatar } from '@/components/ui/Avatar';
import { ProgressBar } from '@/components/ui/Primitives';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { ErrorBanner } from '@/components/ui/StateViews';
import { triggerLightHaptic } from '@/services/shareStudio';
import { theme } from '@/theme/tokens';
import type {
  PulsePostModel,
  TripFeedItemDto,
  WeeklyStatBucketDto,
} from '@/types/domain';
import { MonthlyStreakMatrix, WeeklyStreakStrip } from './StreakMatrix';
import { TrendChart } from './TrendChart';

export type ProfileTabKey = 'progress' | 'activities' | 'gallery' | 'more';

export interface ProfileGalleryItem {
  id: string;
  thumbUri: string;
  fullUri: string;
}

export interface ProfileActiveQuest {
  title: string;
  cleared_spots: number;
  total_spots: number;
  region: string;
}

export interface ProfileViewProps {
  isSelf: boolean;
  displayName: string;
  handle?: string | null;
  bio?: string | null;
  region?: string | null;
  explorerLevel: number;
  totalPoints: number;
  activityCount: number;
  totalDistanceKm: number;
  completedQuestsCount: number;
  followersCount: number;
  followingCount: number;
  streakWeeks: number;
  weeklyBuckets: readonly WeeklyStatBucketDto[];
  activeDaysOfMonth: Set<number>;
  activeWeekdays: Set<number>;
  trips: readonly TripFeedItemDto[];
  pulsePosts?: readonly PulsePostModel[];
  galleryItems: readonly ProfileGalleryItem[];
  earnedBadges: readonly BadgeProps[];
  activeQuest?: ProfileActiveQuest | null;
  questsCount?: number;
  followingError?: string | null;
  statsError?: string | null;
  tripsError?: string | null;
  onRetryFollowing?: () => void;
  onRetryStats?: () => void;
  onRetryTrips?: () => void;
  // Self actions
  onPressEditProfile?: () => void;
  onPressShareProfile?: () => void;
  onPressExportData?: () => void;
  onPressSignOut?: () => void;
  onPressDeleteAccount?: () => void;
  // Other-user actions
  isFollowing?: boolean;
  followBusy?: boolean;
  isBlocked?: boolean;
  onToggleFollow?: () => void;
  // Shared interactions
  onPressTrip: (trip: TripFeedItemDto) => void;
  onPressGalleryPhoto?: (index: number) => void;
  onPressOpenTrophyCase?: () => void;
  topSlot?: React.ReactNode;
  contentBottomPadding?: number;
}

export function ProfileView({
  isSelf,
  displayName,
  handle,
  bio,
  region,
  explorerLevel,
  totalPoints,
  activityCount,
  totalDistanceKm,
  completedQuestsCount,
  followersCount,
  followingCount,
  streakWeeks,
  weeklyBuckets,
  activeDaysOfMonth,
  activeWeekdays,
  trips,
  pulsePosts = [],
  galleryItems,
  earnedBadges,
  activeQuest = null,
  questsCount = 0,
  followingError = null,
  statsError = null,
  tripsError = null,
  onRetryFollowing,
  onRetryStats,
  onRetryTrips,
  onPressEditProfile,
  onPressShareProfile,
  onPressExportData,
  onPressSignOut,
  onPressDeleteAccount,
  isFollowing = false,
  followBusy = false,
  isBlocked = false,
  onToggleFollow,
  onPressTrip,
  onPressGalleryPhoto,
  onPressOpenTrophyCase,
  topSlot,
  contentBottomPadding = 110,
}: ProfileViewProps): React.ReactElement {
  const [subTab, setSubTab] = useState<ProfileTabKey>('progress');
  const [streakView, setStreakView] = useState<'month' | 'week'>('month');
  const recentEarnedBadges = earnedBadges.slice(0, 3);
  const safeStreak = activityCount === 0 ? 0 : streakWeeks;

  return (
    <ScrollView
      contentContainerStyle={[
        styles.scroll,
        subTab === 'progress' && styles.scrollProgress,
        { paddingBottom: contentBottomPadding },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {topSlot}

      {/* Flat Identity Header */}
      <View style={styles.identityBlock}>
        <View style={styles.identityRow}>
          <Avatar name={displayName} size={64} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.displayName}>{displayName}</Text>
            <Text style={styles.activitiesCount}>
              {activityCount} {activityCount === 1 ? 'activity' : 'activities'}
              {!isSelf && region ? ` · ${region}` : ''}
            </Text>
            {!isSelf && handle ? (
              <Text style={styles.handleSub}>@{handle}</Text>
            ) : null}
          </View>
        </View>

        {bio ? <Text style={styles.bio}>{bio}</Text> : null}

        <View style={styles.streakLine}>
          <Flame
            size={15}
            color={safeStreak > 0 ? theme.colors.purple500 : theme.colors.ink400}
            fill={safeStreak > 0 ? theme.colors.purple500 : 'transparent'}
            strokeWidth={1.8}
          />
          <Text style={styles.streakText}>{safeStreak} week streak</Text>
        </View>

        {followingError ? (
          <ErrorBanner message={followingError} onRetry={onRetryFollowing} />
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

        {isSelf ? (
          <View style={styles.actionRow}>
            <Pressable
              onPress={onPressEditProfile}
              style={({ pressed }) => [styles.outlinePill, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.outlinePillText}>Edit profile</Text>
            </Pressable>
            <Pressable
              onPress={onPressShareProfile}
              style={({ pressed }) => [styles.outlinePill, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.outlinePillText}>Share profile</Text>
            </Pressable>
          </View>
        ) : !isBlocked && onToggleFollow ? (
          <AppButton
            label={isFollowing ? 'Following' : 'Follow'}
            variant={isFollowing ? 'secondary' : 'primary'}
            fullWidth
            loading={followBusy}
            onPress={onToggleFollow}
          />
        ) : null}
      </View>

      {isBlocked ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyTitle}>Profile unavailable</Text>
          <Text style={styles.emptySub}>
            You have blocked this explorer. Their trips and badges are hidden.
          </Text>
        </View>
      ) : (
        <>
          {/* 4-Tab Underline Navigation */}
          <View style={styles.tabBar}>
            {(
              [
                ['progress', 'Progress', BarChart3],
                ['activities', 'Activities', Activity],
                ['gallery', 'Gallery', Grid3x3],
                ['more', 'More', Menu],
              ] as const
            ).map(([key, label, Icon]) => {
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
            <View style={styles.progressCanvas}>
              <View style={styles.floatingCard}>
                <View style={styles.cardHeaderRow}>
                  <Text style={styles.cardTitle}>This week</Text>
                  <Text style={styles.cardFilterPill}>Lv. {explorerLevel}</Text>
                </View>

                <View style={styles.weekStatsRow}>
                  <View style={styles.weekStatCol}>
                    <Text style={styles.weekStatLabel}>Distance</Text>
                    <Text style={styles.weekStatVal}>{totalDistanceKm.toFixed(2)} km</Text>
                  </View>
                  <View style={styles.weekStatCol}>
                    <Text style={styles.weekStatLabel}>Points</Text>
                    <Text style={styles.weekStatVal}>{totalPoints}</Text>
                  </View>
                  <View style={styles.weekStatCol}>
                    <Text style={styles.weekStatLabel}>Quests</Text>
                    <Text style={styles.weekStatVal}>{completedQuestsCount}</Text>
                  </View>
                </View>

                {statsError ? (
                  <ErrorBanner message={statsError} onRetry={onRetryStats} />
                ) : null}

                <TrendChart buckets={weeklyBuckets} />
              </View>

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
                        color={safeStreak > 0 ? theme.colors.purple500 : theme.colors.ink400}
                        fill={safeStreak > 0 ? theme.colors.purple500 : 'transparent'}
                        strokeWidth={1.8}
                      />
                    </View>
                    <Text style={styles.streakCountNum}>{safeStreak}</Text>
                    <Text style={styles.streakUnitLabel}>
                      {safeStreak === 1 ? 'Week' : 'Weeks'}
                    </Text>
                  </View>

                  <View style={styles.streakRightPanel}>
                    {streakView === 'month' ? (
                      <MonthlyStreakMatrix activeDaysOfMonth={activeDaysOfMonth} />
                    ) : (
                      <WeeklyStreakStrip
                        activeWeekdays={activeWeekdays}
                        loggedCount={trips.length + pulsePosts.length}
                        badgeCount={earnedBadges.length}
                      />
                    )}
                  </View>
                </View>
              </View>
            </View>
          ) : null}

          {/* Tab 2: Activities */}
          {subTab === 'activities' ? (
            trips.length === 0 && pulsePosts.length === 0 && !tripsError ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyTitle}>No activities yet</Text>
                <Text style={styles.emptySub}>
                  {isSelf
                    ? 'Record a quest checkpoint and post it to see your history here.'
                    : 'This explorer has not shared any activities yet.'}
                </Text>
              </View>
            ) : (
              <View style={styles.flatBody}>
                {tripsError ? (
                  <View style={styles.padX}>
                    <ErrorBanner message={tripsError} onRetry={onRetryTrips} />
                  </View>
                ) : null}
                {trips.map((trip, idx) => (
                  <Pressable
                    key={`trip-${trip.id}`}
                    onPress={() => {
                      void triggerLightHaptic();
                      onPressTrip(trip);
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
                    {idx < trips.length - 1 || pulsePosts.length > 0 ? (
                      <View style={styles.thickDivider} />
                    ) : null}
                  </Pressable>
                ))}
                {pulsePosts.map((post, idx) => (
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
                    {idx < pulsePosts.length - 1 ? <View style={styles.thickDivider} /> : null}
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
                  {isSelf
                    ? 'Photos captured during your quests will appear in this grid.'
                    : 'No shared photos yet.'}
                </Text>
              </View>
            ) : (
              <View style={styles.galleryGrid}>
                {galleryItems.map((item, idx) => (
                  <Pressable
                    key={item.id}
                    onPress={() => onPressGalleryPhoto?.(idx)}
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

          {/* Tab 4: More (Ongoing Quest Progress + Trophy Case + Self-only Account Controls) */}
          {subTab === 'more' ? (
            <View style={styles.flatBody}>
              {activeQuest ? (
                <>
                  <View style={styles.paddedSection}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.sectionHeading}>Quests</Text>
                      <Text style={styles.countMeta}>{questsCount}</Text>
                    </View>
                    <View style={styles.questProgressRow}>
                      <View style={{ flex: 1, gap: 6 }}>
                        <Text style={styles.questName}>{activeQuest.title}</Text>
                        <Text style={styles.activityMeta}>
                          {activeQuest.cleared_spots}/{activeQuest.total_spots} checkpoints ·{' '}
                          {activeQuest.region}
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

              <View style={styles.paddedSection}>
                <Pressable
                  onPress={onPressOpenTrophyCase}
                  disabled={!onPressOpenTrophyCase}
                  style={({ pressed }) => [styles.rowBetween, pressed && { opacity: 0.7 }]}
                  accessibilityRole={onPressOpenTrophyCase ? 'button' : 'header'}
                  accessibilityLabel="Trophy Case"
                >
                  <Text style={styles.sectionHeading}>Trophy Case</Text>
                  <View style={styles.trophyHeaderRight}>
                    <Text style={styles.countMeta}>{earnedBadges.length}</Text>
                    {onPressOpenTrophyCase ? (
                      <ChevronRight size={18} color={theme.colors.ink400} strokeWidth={2} />
                    ) : null}
                  </View>
                </Pressable>
                {(isSelf ? recentEarnedBadges : earnedBadges).length === 0 ? (
                  <Text style={styles.activityMeta}>
                    {isSelf
                      ? 'Complete a quest to earn your first badge.'
                      : 'No badges earned yet.'}
                  </Text>
                ) : (
                  <BadgeGrid
                    badges={[...(isSelf ? recentEarnedBadges : earnedBadges)]}
                    size={96}
                  />
                )}
              </View>

              {isSelf ? (
                <>
                  <View style={styles.thickDivider} />
                  <View style={styles.plainList}>
                    <Pressable
                      onPress={onPressExportData}
                      style={({ pressed }) => [styles.plainRow, pressed && { opacity: 0.55 }]}
                    >
                      <Text style={styles.plainRowText}>Export my data</Text>
                      <ChevronRight size={17} color={theme.colors.ink400} strokeWidth={1.7} />
                    </Pressable>

                    <View style={styles.hairline} />

                    <Pressable
                      onPress={onPressSignOut}
                      style={({ pressed }) => [styles.plainRow, pressed && { opacity: 0.55 }]}
                    >
                      <Text style={styles.plainRowText}>Sign out</Text>
                      <ChevronRight size={17} color={theme.colors.ink400} strokeWidth={1.7} />
                    </Pressable>

                    <View style={styles.hairline} />

                    <Pressable
                      onPress={onPressDeleteAccount}
                      style={({ pressed }) => [styles.plainRow, pressed && { opacity: 0.55 }]}
                    >
                      <Text style={styles.plainRowDanger}>Delete account</Text>
                    </Pressable>
                  </View>
                </>
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    backgroundColor: theme.colors.canvas,
  },
  scrollProgress: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  identityBlock: {
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.md,
    paddingBottom: theme.space.lg,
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
    fontSize: 22,
    color: theme.colors.ink900,
    letterSpacing: -0.4,
  },
  activitiesCount: {
    fontFamily: theme.font.family,
    fontSize: 13.5,
    color: theme.colors.ink400,
  },
  handleSub: {
    fontFamily: theme.font.family,
    fontSize: 12.5,
    color: theme.colors.ink400,
  },
  bio: {
    fontFamily: theme.font.family,
    fontSize: 14,
    lineHeight: 20,
    color: theme.colors.ink600,
  },
  streakLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  streakText: {
    fontFamily: theme.font.sansMedium,
    fontSize: 13.5,
    color: theme.colors.ink900,
  },
  followCountsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  followSummary: {
    fontFamily: theme.font.family,
    fontSize: 14,
    color: theme.colors.ink600,
  },
  followCountNum: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontVariant: ['tabular-nums'],
  },
  followDot: {
    color: theme.colors.ink400,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  outlinePill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.canvas,
  },
  outlinePillText: {
    fontFamily: theme.font.sansMedium,
    fontSize: 13.5,
    color: theme.colors.ink900,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: theme.colors.canvas,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    gap: 4,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabItemActive: {
    borderBottomColor: theme.colors.purple500,
  },
  tabLabel: {
    fontFamily: theme.font.sansMedium,
    fontSize: 11.5,
    color: theme.colors.ink400,
  },
  tabLabelActive: {
    color: theme.colors.ink900,
    fontFamily: theme.font.sansSemibold,
  },
  progressCanvas: {
    padding: theme.space.md,
    gap: theme.space.md,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  floatingCard: {
    backgroundColor: theme.colors.canvas,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.space.md,
    gap: 12,
    ...theme.shadow.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 16,
    color: theme.colors.ink900,
  },
  cardFilterPill: {
    fontFamily: theme.font.sansMedium,
    fontSize: 12,
    color: theme.colors.purple700,
    backgroundColor: theme.colors.purple100,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
  },
  weekStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  weekStatCol: {
    flex: 1,
    gap: 2,
  },
  weekStatLabel: {
    fontFamily: theme.font.family,
    fontSize: 12,
    color: theme.colors.ink400,
  },
  weekStatVal: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 17,
    color: theme.colors.ink900,
    fontVariant: ['tabular-nums'],
  },
  streakToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  streakToggleText: {
    fontFamily: theme.font.sansMedium,
    fontSize: 12.5,
    color: theme.colors.ink600,
  },
  streakBodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  streakLeftBadge: {
    alignItems: 'center',
    minWidth: 70,
    gap: 2,
  },
  flameCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.colors.purple50,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  streakCountNum: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 22,
    color: theme.colors.ink900,
    fontVariant: ['tabular-nums'],
  },
  streakUnitLabel: {
    fontFamily: theme.font.family,
    fontSize: 12,
    color: theme.colors.ink400,
  },
  streakRightPanel: {
    flex: 1,
  },
  flatBody: {
    backgroundColor: theme.colors.canvas,
  },
  padX: {
    paddingHorizontal: theme.space.lg,
  },
  flatActivity: {
    paddingVertical: theme.space.md,
    gap: 10,
  },
  activityMeta: {
    fontFamily: theme.font.family,
    fontSize: 12.5,
    color: theme.colors.ink400,
  },
  activityTitle: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 17,
    color: theme.colors.ink900,
    marginTop: 2,
  },
  inlineStats: {
    flexDirection: 'row',
    gap: 24,
    marginTop: 8,
  },
  statEyebrow: {
    fontFamily: theme.font.sansMedium,
    fontSize: 10,
    letterSpacing: 0.5,
    color: theme.colors.ink400,
  },
  inlineStatVal: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 15,
    color: theme.colors.ink900,
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  thickDivider: {
    height: 6,
    backgroundColor: theme.colors.ink100,
  },
  emptyWrap: {
    paddingHorizontal: theme.space.xl,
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
    textAlign: 'center',
    lineHeight: 20,
  },
  galleryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    paddingTop: 2,
  },
  galleryImg: {
    width: '32.9%',
    aspectRatio: 1,
    backgroundColor: theme.colors.ink100,
  },
  paddedSection: {
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    gap: 12,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionHeading: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 17,
    color: theme.colors.ink900,
  },
  countMeta: {
    fontFamily: theme.font.sansMedium,
    fontSize: 14,
    color: theme.colors.ink400,
    fontVariant: ['tabular-nums'],
  },
  trophyHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  questProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  questName: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 15,
    color: theme.colors.ink900,
  },
  plainList: {
    paddingHorizontal: theme.space.lg,
  },
  plainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
  },
  plainRowText: {
    fontFamily: theme.font.sansMedium,
    fontSize: 15,
    color: theme.colors.ink900,
  },
  plainRowDanger: {
    fontFamily: theme.font.sansMedium,
    fontSize: 15,
    color: theme.colors.danger,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: theme.colors.border,
  },
});
