import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppState,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bell,
  MessageSquare,
  Plus,
  Search,
  Share as ShareIcon,
  ThumbsUp,
} from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { requestAndRegisterPushTokenSoftly } from '@/services/pushNotifications';
import { AppButton } from '@/components/ui/AppButton';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { BadgeIcon } from '@/components/BadgeIcon';
import { PhotoLightboxModal, type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { TripMediaCarousel } from '@/components/feed/TripMediaCarousel';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { SkeletonShimmer } from '@/components/ui/MotionPrimitives';
import { CommentsSheet } from '@/screens/CommentsSheet';
import { ExplorerProfileModal } from '@/screens/ExplorerProfileModal';
import { NotificationsScreen } from '@/screens/NotificationsScreen';
import { StoryViewerModal } from '@/screens/StoryViewerModal';
import { TripDetailModal } from '@/screens/TripDetailModal';
import { UserSearchModal } from '@/screens/UserSearchModal';
import { PulsePostModel, TripFeedItemDto } from '@/types/domain';
import { theme } from '@/theme/tokens';

function isRealPhoto(url: string | null): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return true;
  if (trimmed.startsWith('data:image/')) return trimmed.length > 60;
  return false;
}

export function PulseScreen({
  onPressCheckIn,
}: {
  onPressCheckIn?: () => void;
  onPressProfile?: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const {
    profile,
    pulse,
    stories,
    tripFeed,
    quests,
    token,
    demoMode,
    hydrating,
    toggleKudos,
    refreshFeed,
  } = useApp();
  const { showToast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [storyViewerOpen, setStoryViewerOpen] = useState(false);
  const [storyIndex, setStoryIndex] = useState(0);
  const [followedHandles, setFollowedHandles] = useState<string[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const loadUnreadNotifications = useCallback(() => {
    if (hydrating || !token || demoMode) {
      setUnreadNotifications(0);
      return;
    }
    apiRequest<Array<{ read?: boolean; read_at?: string | null }>>('/v1/notifications', { token })
      .then((rows) => {
        const count = Array.isArray(rows)
          ? rows.filter((n) => !n.read && !n.read_at).length
          : 0;
        setUnreadNotifications(count);
      })
      .catch(() => {
        // Non-blocking badge count fetch.
      });
  }, [demoMode, hydrating, token]);

  useEffect(() => {
    loadUnreadNotifications();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') loadUnreadNotifications();
    });
    return () => sub.remove();
  }, [loadUnreadNotifications]);

  useEffect(() => {
    if (hydrating || !token || demoMode) return;
    apiRequest<string[]>('/v1/users/me/following', { token })
      .then((handles) => setFollowedHandles(handles))
      .catch((err) => {
        showToast({
          kind: 'warning',
          title: 'Could not load following list',
          description: err instanceof Error ? err.message : 'Pull down to retry.',
        });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, hydrating, showToast, token]);
  const [commentPost, setCommentPost] = useState<PulsePostModel | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedAuthorHandle, setSelectedAuthorHandle] = useState<string | null>(null);
  const [selectedTrip, setSelectedTrip] = useState<TripFeedItemDto | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    photos: LightboxPhoto[];
    initialIndex: number;
  } | null>(null);

  const topBarHeight = Math.max(12, insets.top + 6) + 52;

  const toggleFollow = async (handle: string) => {
    const alreadyFollowing = followedHandles.includes(handle);
    setFollowedHandles((prev) =>
      alreadyFollowing ? prev.filter((h) => h !== handle) : [...prev, handle],
    );
    if (!token || demoMode) return;
    try {
      await apiRequest<{ following: boolean }>(`/v1/users/${handle}/follow`, {
        method: alreadyFollowing ? 'DELETE' : 'POST',
        token,
      });
      if (!alreadyFollowing) {
        void requestAndRegisterPushTokenSoftly(token);
      }
    } catch (err) {
      setFollowedHandles((prev) =>
        alreadyFollowing ? [...prev, handle] : prev.filter((h) => h !== handle),
      );
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not update follow', description: msg });
    }
  };

  // Full flat list of 24h status stories (real live statuses only)
  const allRecentStories = useMemo(() => stories, [stories]);

  // One ring per user on the status bar
  const storyUsers = useMemo(() => {
    const seen = new Map<string, { first: PulsePostModel; count: number }>();
    for (const item of allRecentStories) {
      const existing = seen.get(item.author_handle);
      if (existing) {
        existing.count += 1;
      } else {
        seen.set(item.author_handle, { first: item, count: 1 });
      }
    }
    return Array.from(seen.values());
  }, [allRecentStories]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshFeed();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSharePost = async (post: PulsePostModel) => {
    const shareText = `${post.author_name} completed ${post.spot_name} (${post.elevation_label}, +${post.points_awarded} pts) on Waymark.`;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(shareText);
        showToast({ kind: 'success', title: 'Copied share text', description: 'Ready to paste anywhere.' });
        return;
      } catch {
        // Fall through to Share.share
      }
    }
    try {
      await Share.share({ message: shareText });
    } catch {
      // cancelled
    }
  };

  return (
    <View style={styles.root}>
      {/* Scrollable Flat Feed (scrolls behind blurred floating top bar) */}
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingTop: topBarHeight + 6 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={theme.colors.purple500}
            progressViewOffset={topBarHeight}
          />
        }
      >
        {/* 24h Status / Stories Strip (always shows compact "Your status" invite + opted-in stories) */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.storiesRow}
        >
          <Pressable
            onPress={onPressCheckIn}
            style={({ pressed }) => [styles.storyItem, pressed && { opacity: 0.72 }]}
            accessibilityRole="button"
            accessibilityLabel="Share your last completed quest to Status"
          >
            <View style={styles.addTile}>
              <Plus size={20} color={theme.colors.accent} strokeWidth={2} />
            </View>
            <Text style={styles.storyLabel} numberOfLines={1}>
              Your status
            </Text>
          </Pressable>

          {storyUsers.map(({ first: item, count }, idx) => (
            <Pressable
              key={item.author_handle}
              onPress={() => {
                setStoryIndex(idx);
                setStoryViewerOpen(true);
              }}
              style={({ pressed }) => [styles.storyItem, pressed && { opacity: 0.72 }]}
              accessibilityRole="button"
              accessibilityLabel={`View ${item.author_name}'s status`}
            >
              <View style={{ position: 'relative' }}>
                <Avatar name={item.author_name} size={48} ring ringColor={theme.colors.accent} />
                {count > 1 ? (
                  <View style={styles.storyCountBadge}>
                    <Text style={styles.storyCountText}>{count}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.storyLabel} numberOfLines={1}>
                {item.author_handle === profile?.handle ? 'You' : item.author_name.split(' ')[0]}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.sectionDivider} />

        {/* Loading skeleton */}
        {refreshing && tripFeed.length === 0 && pulse.length === 0 ? (
          <View style={styles.flatPost}>
            <View style={styles.padX}>
              <SkeletonShimmer height={18} width="55%" />
              <SkeletonShimmer height={28} width="80%" style={{ marginTop: 10 }} />
            </View>
            <SkeletonShimmer height={220} borderRadius={0} />
          </View>
        ) : null}

        {/* Empty State — Day-1 starter quest or Free Walk CTA */}
        {!refreshing && tripFeed.length === 0 && pulse.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyTitle}>Start your first walk</Text>
            <Text style={styles.emptySub}>
              {quests[0]
                ? `Try starter quest "${quests[0].title}" or record a free walk anywhere.`
                : 'Record a free walk anywhere — no quest required.'}
            </Text>
            {onPressCheckIn ? (
              <AppButton
                label="Record your first walk"
                variant="primary"
                onPress={onPressCheckIn}
              />
            ) : null}
          </View>
        ) : null}

        {/* Canonical Recorded Trips (accurate feed_polyline + static street map + attached media) */}
        {tripFeed.map((trip, idx) => {
          const authorHandle = trip.author_handle ?? '';
          const isMine = trip.author_id === profile?.id || (authorHandle !== '' && authorHandle === profile?.handle);
          const isFollowing = authorHandle !== '' && followedHandles.includes(authorHandle);
          const firstBadge = trip.earned_badges && trip.earned_badges.length > 0 ? trip.earned_badges[0] : null;
          const hasMedia = Boolean(trip.feed_polyline) || (trip.media_assets && trip.media_assets.length > 0);
          return (
            <View key={`trip-${trip.id}`}>
              <View style={styles.flatPost}>
                <View style={[styles.postHeader, styles.padX]}>
                  <Pressable
                    onPress={() => {
                      const target = authorHandle || trip.author_id;
                      if (target) setSelectedAuthorHandle(target);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`View ${trip.author_name}'s profile`}
                  >
                    <Avatar name={trip.author_name} size={42} />
                  </Pressable>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.authorLine}>
                      <Pressable
                        onPress={() => {
                          const target = authorHandle || trip.author_id;
                          if (target) setSelectedAuthorHandle(target);
                        }}
                      >
                        <Text style={styles.authorName}>{trip.author_name}</Text>
                      </Pressable>
                      {!isMine && authorHandle ? (
                        <Pressable onPress={() => void toggleFollow(authorHandle)} hitSlop={6}>
                          <Text
                            style={[
                              styles.followText,
                              isFollowing && { color: theme.colors.ink400 },
                            ]}
                          >
                            {isFollowing ? 'Following' : 'Follow'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={styles.metaLine}>
                      <Text style={styles.authorMeta} numberOfLines={1}>
                        {trip.started_bucket}
                      </Text>
                    </View>
                  </View>
                  {!isMine ? (
                    <ReportBlockMenu
                      targetKind="post"
                      targetId={trip.id}
                      targetUserIdentifier={trip.author_id}
                      targetLabel={trip.title}
                      iconSize={20}
                      iconColor={theme.colors.ink400}
                      onBlocked={() => {
                        void refreshFeed();
                      }}
                    />
                  ) : null}
                </View>

                <Pressable
                  onPress={() => setSelectedTrip(trip)}
                  style={({ pressed }) => [styles.titleRow, styles.padX, pressed && { opacity: 0.78 }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Open trip details for ${trip.title}`}
                >
                  <View style={styles.titleBlock}>
                    <Text style={[styles.postTitle, firstBadge && styles.postTitleHighlight]} numberOfLines={2}>
                      {trip.title}
                    </Text>
                    {trip.description ? (
                      <Text style={styles.caption} numberOfLines={3}>
                        {trip.description}
                      </Text>
                    ) : null}
                  </View>
                  {firstBadge ? (
                    <View style={styles.earnedBadgeWrap}>
                      <Badge
                        name={String(firstBadge.name ?? 'Badge')}
                        tier={resolveBadgeTier(String(firstBadge.tier ?? 'bronze'))}
                        emblem={resolveBadgeEmblem(String(firstBadge.emblem_key ?? firstBadge.icon ?? 'footprint'))}
                        assetKey={typeof firstBadge.asset_key === 'string' ? firstBadge.asset_key : null}
                        state="earned"
                        size={64}
                        showLabel={false}
                      />
                    </View>
                  ) : null}
                </Pressable>

                <View style={[styles.statsRow, styles.padX]}>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Distance</Text>
                    <Text style={styles.statVal}>
                      {((Number.isFinite(trip.distance_m) ? trip.distance_m : 0) / 1000).toFixed(2)} km
                    </Text>
                  </View>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Elevation</Text>
                    <Text style={styles.statVal}>
                      {Math.round(Number.isFinite(trip.elevation_gain_m) ? trip.elevation_gain_m : 0)} m
                    </Text>
                  </View>
                  {firstBadge ? (
                    <View style={[styles.statCol, styles.achievementCol]}>
                      <Text style={styles.statLabel}>Badge</Text>
                      <Text style={styles.achievementVal} numberOfLines={1}>
                        Earned
                      </Text>
                    </View>
                  ) : null}
                </View>

                {hasMedia ? (
                  <TripMediaCarousel
                    encodedPolyline={trip.feed_polyline}
                    mapSnapshotUrl={trip.map_snapshot_url}
                    mediaAssets={trip.media_assets}
                    height={250}
                    accessibilityLabel={`Route preview for ${trip.title}`}
                    onPressPhoto={(photos, initialIndex) =>
                      setLightboxState({ photos, initialIndex })
                    }
                  />
                ) : null}

                <View style={[styles.kudosRow, styles.padX]}>
                  <View style={styles.kudosDots}>
                    <View style={[styles.kudosDot, { backgroundColor: '#DDD6FE' }]} />
                    <View style={[styles.kudosDot, { backgroundColor: '#E4E2EA', marginLeft: -6 }]} />
                    <View style={[styles.kudosDot, { backgroundColor: '#C4B5FD', marginLeft: -6 }]} />
                  </View>
                  <Text style={styles.kudosText}>
                    {trip.like_count === 0 ? 'Be first to give kudos' : `${trip.like_count} gave kudos`}
                  </Text>
                </View>
              </View>
              {idx < tripFeed.length - 1 || pulse.length > 0 ? <View style={styles.sectionDivider} /> : null}
            </View>
          );
        })}

        {/* Flat, Card-Free Posts (Strava Style — legacy Pulse posts not duplicated by canonical Trips) */}
        {pulse
          .filter((post) => !tripFeed.some((t) => t.id === post.id))
          .map((post, idx) => {
          const photoUrl = isRealPhoto(post.image_url) ? post.image_url : null;
          const cleanProgress = post.quest_progress.replace(' cleared', '');
          const [clearedNum, totalNum] = cleanProgress.split('/').map((n) => Number(n.trim()));
          const isCompleted =
            Boolean(post.quest_completed) ||
            (Number.isFinite(clearedNum) && Number.isFinite(totalNum) && totalNum > 0 && clearedNum >= totalNum);
          const visitedList =
            post.visited_spots && post.visited_spots.length > 0
              ? post.visited_spots.join(' · ')
              : post.spot_name;
          const questMatch = quests.find((q) => q.id === post.quest_id);
          const displayBadgeName = isCompleted && questMatch ? questMatch.badge.name : post.badge_name;
          const isMine = post.author_handle === profile?.handle;
          const isFollowing = followedHandles.includes(post.author_handle);

          return (
            <View key={post.id}>
              <View style={styles.flatPost}>
                {/* Header (clean — no tag pill next to author name) */}
                <View style={[styles.postHeader, styles.padX]}>
                  <Pressable
                    onPress={() => setSelectedAuthorHandle(post.author_handle)}
                    accessibilityRole="button"
                    accessibilityLabel={`View ${post.author_name}'s profile`}
                  >
                    <Avatar name={post.author_name} size={42} />
                  </Pressable>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.authorLine}>
                      <Pressable onPress={() => setSelectedAuthorHandle(post.author_handle)}>
                        <Text style={styles.authorName}>{post.author_name}</Text>
                      </Pressable>
                      {!isMine ? (
                        <Pressable onPress={() => void toggleFollow(post.author_handle)} hitSlop={6}>
                          <Text
                            style={[
                              styles.followText,
                              isFollowing && { color: theme.colors.ink400 },
                            ]}
                          >
                            {isFollowing ? 'Following' : 'Follow'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={styles.metaLine}>
                      <BadgeIcon name={post.badge_icon} size={12} color={theme.colors.ink400} />
                      <Text style={styles.authorMeta} numberOfLines={1}>
                        {post.posted_bucket} · {post.region}
                      </Text>
                    </View>
                  </View>

                  {!isMine ? (
                    <ReportBlockMenu
                      targetKind="post"
                      targetId={post.id}
                      targetUserIdentifier={post.author_handle}
                      targetLabel={post.spot_name}
                      iconSize={20}
                      iconColor={theme.colors.ink400}
                      onBlocked={() => {
                        void refreshFeed();
                      }}
                    />
                  ) : null}
                </View>

                {/* Title, Visited Locations & Completion Badge (Strava-style row, zero overlap) */}
                <View style={[styles.titleRow, styles.padX]}>
                  <View style={styles.titleBlock}>
                    <Text
                      style={[styles.postTitle, isCompleted && styles.postTitleHighlight]}
                      numberOfLines={2}
                    >
                      {post.quest_title || post.spot_name}
                    </Text>
                    <Text style={styles.visitedSpots} numberOfLines={3}>
                      {visitedList}
                    </Text>
                    {post.caption &&
                    !post.caption.startsWith('Verified check-in at ') &&
                    !post.caption.startsWith('Completed ') ? (
                      <Text style={styles.caption} numberOfLines={3}>
                        {post.caption}
                      </Text>
                    ) : null}
                  </View>
                  {isCompleted ? (
                    <View style={styles.earnedBadgeWrap}>
                      <Badge
                        name={displayBadgeName}
                        tier={
                          questMatch
                            ? resolveBadgeTier(questMatch.badge.tier ?? questMatch.badge.rarity)
                            : 'bronze'
                        }
                        emblem={resolveBadgeEmblem(
                          questMatch ? questMatch.badge.icon : post.badge_icon,
                        )}
                        state="earned"
                        size={64}
                        showLabel={false}
                      />
                    </View>
                  ) : null}
                </View>

                {/* Flat Left-Aligned Stats Row + Achievement on Right (Strava layout) */}
                <View style={[styles.statsRow, styles.padX]}>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Points</Text>
                    <Text style={styles.statVal}>+{post.points_awarded} pts</Text>
                  </View>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Elevation</Text>
                    <Text style={styles.statVal}>{post.elevation_label}</Text>
                  </View>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Stops</Text>
                    <Text style={styles.statVal}>{cleanProgress}</Text>
                  </View>
                  {isCompleted ? (
                    <View style={[styles.statCol, styles.achievementCol]}>
                      <Text style={styles.statLabel}>Badge</Text>
                      <Text style={styles.achievementVal} numberOfLines={1}>
                        Earned
                      </Text>
                    </View>
                  ) : null}
                </View>

                {/* Full-Bleed Edge-to-Edge Media Carousel (slide 0 = route, then attached photos) */}
                {photoUrl || (post.route_points && post.route_points.length >= 2) ? (
                  <TripMediaCarousel
                    points={post.route_points as Array<[number, number]> | undefined}
                    fallbackPhotoUrl={photoUrl}
                    height={250}
                    accessibilityLabel={`Route preview for ${post.spot_name}`}
                    onPressPhoto={(photos, initialIndex) =>
                      setLightboxState({ photos, initialIndex })
                    }
                  />
                ) : null}

                {/* Kudos Social Proof Row */}
                <View style={[styles.kudosRow, styles.padX]}>
                  <View style={styles.kudosDots}>
                    <View style={[styles.kudosDot, { backgroundColor: '#DDD6FE' }]} />
                    <View style={[styles.kudosDot, { backgroundColor: '#E4E2EA', marginLeft: -6 }]} />
                    <View style={[styles.kudosDot, { backgroundColor: '#C4B5FD', marginLeft: -6 }]} />
                  </View>
                  <Text style={styles.kudosText}>
                    {post.kudos_count === 0
                      ? 'Be first to give kudos'
                      : `${post.kudos_count} gave kudos`}
                  </Text>
                </View>

                {/* 3 Equal-Width Flat Action Icons */}
                <View style={styles.actionsBar}>
                  <Pressable
                    onPress={() => {
                      void toggleKudos(post.id).catch((err) => {
                        showToast({
                          kind: 'error',
                          title: 'Could not update like',
                          description: err instanceof Error ? err.message : 'Please try again.',
                        });
                      });
                    }}
                    style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
                    accessibilityLabel="Give kudos"
                  >
                    <ThumbsUp
                      size={21}
                      color={post.liked_by_me ? theme.colors.purple500 : theme.colors.ink900}
                      fill={post.liked_by_me ? theme.colors.purple500 : 'transparent'}
                      strokeWidth={1.75}
                    />
                  </Pressable>

                  <Pressable
                    onPress={() => setCommentPost(post)}
                    style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
                    accessibilityLabel="Comments"
                  >
                    <MessageSquare size={21} color={theme.colors.ink900} strokeWidth={1.75} />
                  </Pressable>

                  <Pressable
                    onPress={() => void handleSharePost(post)}
                    style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
                    accessibilityLabel="Share"
                  >
                    <ShareIcon size={20} color={theme.colors.ink900} strokeWidth={1.75} />
                  </Pressable>
                </View>
              </View>

              {idx < pulse.length - 1 ? <View style={styles.sectionDivider} /> : null}
            </View>
          );
        })}
      </ScrollView>

      {/* Solid Top Bar (no blur effect) */}
      <View
        style={[
          styles.topBarOverlay,
          { paddingTop: Math.max(12, insets.top + 6) },
        ]}
        pointerEvents="box-none"
      >
        <View style={styles.topBarInner}>
          <View style={styles.iconGroup}>
            <Pressable
              onPress={onPressCheckIn}
              style={({ pressed }) => [styles.circleBtn, pressed && { opacity: 0.7 }]}
              accessibilityLabel="Record activity"
            >
              <Plus size={20} color={theme.colors.ink900} strokeWidth={1.9} />
            </Pressable>
            <Pressable
              onPress={() => setSearchOpen(true)}
              style={({ pressed }) => [styles.circleBtn, pressed && { opacity: 0.7 }]}
              accessibilityLabel="Search explorers"
            >
              <Search size={18} color={theme.colors.ink900} strokeWidth={1.9} />
            </Pressable>
          </View>

          <View style={styles.iconGroup}>
            <Pressable
              onPress={() => setNotificationsOpen(true)}
              style={({ pressed }) => [styles.circleBtn, pressed && { opacity: 0.7 }]}
              accessibilityLabel="Notifications"
            >
              <Bell size={18} color={theme.colors.ink900} strokeWidth={1.85} />
              {unreadNotifications > 0 ? <View style={styles.unreadDot} /> : null}
            </Pressable>
          </View>
        </View>
      </View>

      <StoryViewerModal
        visible={storyViewerOpen}
        stories={allRecentStories}
        initialIndex={storyIndex}
        onClose={() => setStoryViewerOpen(false)}
      />
      <CommentsSheet
        visible={commentPost !== null}
        post={commentPost}
        onClose={() => setCommentPost(null)}
      />
      <NotificationsScreen
        visible={notificationsOpen}
        onClose={() => {
          setNotificationsOpen(false);
          loadUnreadNotifications();
        }}
      />
      <UserSearchModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
      />
      <ExplorerProfileModal
        visible={selectedAuthorHandle !== null}
        identifier={selectedAuthorHandle}
        onClose={() => setSelectedAuthorHandle(null)}
        onBlocked={() => {
          void refreshFeed();
        }}
      />
      <PhotoLightboxModal
        visible={lightboxState !== null}
        photos={lightboxState?.photos ?? []}
        initialIndex={lightboxState?.initialIndex ?? 0}
        onClose={() => setLightboxState(null)}
      />
      <TripDetailModal
        visible={selectedTrip !== null}
        tripId={selectedTrip?.id ?? null}
        initialTrip={selectedTrip}
        onClose={() => setSelectedTrip(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  tripsSection: {
    paddingTop: theme.spacing[3],
    paddingBottom: theme.spacing[4],
    gap: theme.spacing[2],
  },
  tripsHeaderRow: {
    paddingHorizontal: theme.spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tripsEyebrow: {
    fontFamily: theme.font.sansMedium,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
    fontSize: 11,
  },
  tripsRow: {
    paddingHorizontal: theme.spacing[4],
    gap: theme.spacing[3],
  },
  tripCard: {
    width: 196,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.canvas,
    overflow: 'hidden',
    ...theme.shadow.card,
  },
  tripCardPressed: {
    transform: [{ scale: 0.97 }],
    opacity: 0.9,
  },
  tripCardBody: {
    padding: theme.spacing[3],
    gap: 2,
  },
  tripCardTitle: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 14,
    color: theme.colors.textPrimary,
  },
  tripCardMeta: {
    fontVariant: ['tabular-nums'],
  },
  topBarOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
    paddingBottom: 12,
    backgroundColor: theme.colors.canvas,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  topBlurWeb: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: theme.colors.topBarFade,
    // @ts-expect-error web backdrop filter
    backdropFilter: 'blur(22px) saturate(165%)',
    WebkitBackdropFilter: 'blur(22px) saturate(165%)',
  },
  topBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  iconGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  circleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.glassFillElevated,
    borderWidth: 1,
    borderColor: 'rgba(17, 24, 39, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.card,
  },
  scroll: {
    paddingBottom: 112,
  },
  storiesRow: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 14,
    gap: 14,
  },
  storyItem: {
    width: 68,
    alignItems: 'center',
    gap: 5,
  },
  addTile: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#FBFAF8',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: theme.colors.purple300,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink600,
    fontSize: 11,
  },
  storyCountBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: theme.colors.purple500,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyCountText: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
  },
  sectionDivider: {
    height: 6,
    backgroundColor: theme.colors.ink100,
  },
  padX: {
    paddingHorizontal: 16,
  },
  flatPost: {
    backgroundColor: '#FFFFFF',
    paddingTop: 14,
    paddingBottom: 6,
    gap: 10,
  },
  postHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  authorLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  authorName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 14.5,
  },
  badgeTag: {
    backgroundColor: theme.colors.ink900,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 3,
  },
  badgeTagText: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 9,
    letterSpacing: 0.4,
  },
  followText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple500,
    fontSize: 12.5,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  authorMeta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  earnedBadgeWrap: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  postTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 21,
    lineHeight: 26,
    letterSpacing: -0.35,
  },
  postTitleHighlight: {
    color: theme.colors.purple600,
  },
  visitedSpots: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink600,
    fontSize: 13.5,
    lineHeight: 19,
  },
  caption: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 2,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
    marginTop: 4,
  },
  statCol: {
    gap: 2,
  },
  achievementCol: {
    marginLeft: 'auto',
    alignItems: 'flex-end',
  },
  achievementVal: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple600,
    fontSize: 16,
  },
  statLabel: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
  },
  statVal: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 18,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.3,
  },
  mediaFull: {
    width: '100%',
    backgroundColor: theme.colors.mapLand,
    overflow: 'hidden',
  },
  mediaImg: {
    width: '100%',
    height: 260,
  },
  kudosRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 2,
  },
  kudosDots: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  kudosDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  kudosText: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  actionsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.ink200,
    marginTop: 2,
  },
  actionSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  emptyWrap: {
    paddingHorizontal: 28,
    paddingVertical: 56,
    alignItems: 'center',
    gap: 12,
  },
  unreadDot: {
    position: 'absolute',
    top: 8,
    right: 9,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.accent,
    borderWidth: 1.5,
    borderColor: theme.colors.surface,
  },
  emptyTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 22,
    fontWeight: '500',
  },
  emptySub: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
});
