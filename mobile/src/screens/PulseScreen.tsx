import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bell,
  MessageSquare,
  Plus,
  Search,
  Share as ShareIcon,
  ThumbsUp,
} from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import {
  usePulseFeedQuery,
  useQuestsQuery,
  useRefreshFeed,
  useStoriesQuery,
  useToggleKudosMutation,
  useTripFeedQuery,
  useUnreadNotificationsCountQuery,
} from '@/hooks/queries';
import { AppText } from '@/components/ui/AppText';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { requestAndRegisterPushTokenSoftly } from '@/services/pushNotifications';
import { triggerLightHaptic } from '@/services/shareStudio';
import { AppButton } from '@/components/ui/AppButton';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { BadgeIcon } from '@/components/BadgeIcon';
import { PhotoLightboxModal, type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { TripMediaCarousel } from '@/components/feed/TripMediaCarousel';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { SkeletonShimmer } from '@/components/ui/MotionPrimitives';
import { CommentsSheet } from '@/screens/CommentsSheet';
import { NotificationsScreen } from '@/screens/NotificationsScreen';
import { StoryViewerModal } from '@/screens/StoryViewerModal';
import { UserSearchModal } from '@/screens/UserSearchModal';
import type { RootStackParamList } from '@/navigation/types';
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

type FeedListEntry =
  | { kind: 'trip'; key: string; trip: TripFeedItemDto }
  | { kind: 'pulse'; key: string; post: PulsePostModel };

const TripFeedCard = React.memo(function TripFeedCard({
  trip,
  isMine,
  isFollowing,
  showDivider,
  onPressAuthor,
  onToggleFollow,
  onPressTrip,
  onPressPhoto,
  onBlocked,
}: {
  trip: TripFeedItemDto;
  isMine: boolean;
  isFollowing: boolean;
  showDivider: boolean;
  onPressAuthor: (identifier: string) => void;
  onToggleFollow: (handle: string) => void;
  onPressTrip: (trip: TripFeedItemDto) => void;
  onPressPhoto: (photos: LightboxPhoto[], initialIndex: number) => void;
  onBlocked: () => void;
}): React.ReactElement {
  const authorHandle = trip.author_handle ?? '';
  const firstBadge = trip.earned_badges && trip.earned_badges.length > 0 ? trip.earned_badges[0] : null;
  const hasMedia =
    Boolean(trip.feed_polyline) ||
    Boolean(trip.map_snapshot_url) ||
    (trip.media_assets && trip.media_assets.length > 0);
  const authorTarget = authorHandle || trip.author_id;

  return (
    <View>
      <View style={styles.flatPost}>
        <View style={[styles.postHeader, styles.padX]}>
          <Pressable
            onPress={() => {
              if (authorTarget) onPressAuthor(authorTarget);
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
                  if (authorTarget) onPressAuthor(authorTarget);
                }}
              >
                <AppText style={styles.authorName}>{trip.author_name}</AppText>
              </Pressable>
              {!isMine && authorHandle ? (
                <Pressable onPress={() => onToggleFollow(authorHandle)} hitSlop={6}>
                  <AppText
                    style={[
                      styles.followText,
                      isFollowing && { color: theme.colors.ink400 },
                    ]}
                  >
                    {isFollowing ? 'Following' : 'Follow'}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.metaLine}>
              <AppText style={styles.authorMeta} numberOfLines={1}>
                {trip.started_bucket}
              </AppText>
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
              onBlocked={onBlocked}
            />
          ) : null}
        </View>

        <Pressable
          onPress={() => onPressTrip(trip)}
          style={({ pressed }) => [styles.titleRow, styles.padX, pressed && { opacity: 0.78 }]}
          accessibilityRole="button"
          accessibilityLabel={`Open trip details for ${trip.title}`}
        >
          <View style={styles.titleBlock}>
            <AppText style={[styles.postTitle, firstBadge && styles.postTitleHighlight]} numberOfLines={2}>
              {trip.title}
            </AppText>
            {trip.description ? (
              <AppText style={styles.caption} numberOfLines={3}>
                {trip.description}
              </AppText>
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
            <AppText style={styles.statLabel}>Distance</AppText>
            <AppText style={styles.statVal}>
              {((Number.isFinite(trip.distance_m) ? trip.distance_m : 0) / 1000).toFixed(2)} km
            </AppText>
          </View>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Elevation</AppText>
            <AppText style={styles.statVal}>
              {Math.round(Number.isFinite(trip.elevation_gain_m) ? trip.elevation_gain_m : 0)} m
            </AppText>
          </View>
          {firstBadge ? (
            <View style={[styles.statCol, styles.achievementCol]}>
              <AppText style={styles.statLabel}>Badge</AppText>
              <AppText style={styles.achievementVal} numberOfLines={1}>
                Earned
              </AppText>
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
            onPressPhoto={onPressPhoto}
          />
        ) : null}

        <View style={[styles.kudosRow, styles.padX]}>
          <View style={styles.kudosDots}>
            <View style={[styles.kudosDot, { backgroundColor: theme.colors.purple200 }]} />
            <View style={[styles.kudosDot, { backgroundColor: theme.colors.border, marginLeft: -6 }]} />
            <View style={[styles.kudosDot, { backgroundColor: theme.colors.purple300, marginLeft: -6 }]} />
          </View>
          <AppText style={styles.kudosText}>
            {trip.like_count === 0 ? 'Be first to give kudos' : `${trip.like_count} gave kudos`}
          </AppText>
        </View>
      </View>
      {showDivider ? <View style={styles.sectionDivider} /> : null}
    </View>
  );
});

const PulseFeedCard = React.memo(function PulseFeedCard({
  post,
  isMine,
  isFollowing,
  showDivider,
  questMatchTier,
  questMatchIcon,
  displayBadgeName,
  isCompleted,
  cleanProgress,
  visitedList,
  onPressAuthor,
  onToggleFollow,
  onPressKudos,
  onPressComment,
  onPressShare,
  onPressPhoto,
  onBlocked,
}: {
  post: PulsePostModel;
  isMine: boolean;
  isFollowing: boolean;
  showDivider: boolean;
  questMatchTier: string;
  questMatchIcon: string;
  displayBadgeName: string;
  isCompleted: boolean;
  cleanProgress: string;
  visitedList: string;
  onPressAuthor: (handle: string) => void;
  onToggleFollow: (handle: string) => void;
  onPressKudos: (postId: string) => void;
  onPressComment: (post: PulsePostModel) => void;
  onPressShare: (post: PulsePostModel) => void;
  onPressPhoto: (photos: LightboxPhoto[], initialIndex: number) => void;
  onBlocked: () => void;
}): React.ReactElement {
  const photoUrl = isRealPhoto(post.image_url) ? post.image_url : null;

  return (
    <View>
      <View style={styles.flatPost}>
        <View style={[styles.postHeader, styles.padX]}>
          <Pressable
            onPress={() => onPressAuthor(post.author_handle)}
            accessibilityRole="button"
            accessibilityLabel={`View ${post.author_name}'s profile`}
          >
            <Avatar name={post.author_name} size={42} />
          </Pressable>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.authorLine}>
              <Pressable onPress={() => onPressAuthor(post.author_handle)}>
                <AppText style={styles.authorName}>{post.author_name}</AppText>
              </Pressable>
              {!isMine ? (
                <Pressable onPress={() => onToggleFollow(post.author_handle)} hitSlop={6}>
                  <AppText
                    style={[
                      styles.followText,
                      isFollowing && { color: theme.colors.ink400 },
                    ]}
                  >
                    {isFollowing ? 'Following' : 'Follow'}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.metaLine}>
              <BadgeIcon name={post.badge_icon} size={12} color={theme.colors.ink400} />
              <AppText style={styles.authorMeta} numberOfLines={1}>
                {post.posted_bucket} · {post.region}
              </AppText>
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
              onBlocked={onBlocked}
            />
          ) : null}
        </View>

        <View style={[styles.titleRow, styles.padX]}>
          <View style={styles.titleBlock}>
            <AppText
              style={[styles.postTitle, isCompleted && styles.postTitleHighlight]}
              numberOfLines={2}
            >
              {post.quest_title || post.spot_name}
            </AppText>
            <AppText style={styles.visitedSpots} numberOfLines={3}>
              {visitedList}
            </AppText>
            {post.caption &&
            !post.caption.startsWith('Verified check-in at ') &&
            !post.caption.startsWith('Completed ') ? (
              <AppText style={styles.caption} numberOfLines={3}>
                {post.caption}
              </AppText>
            ) : null}
          </View>
          {isCompleted ? (
            <View style={styles.earnedBadgeWrap}>
              <Badge
                name={displayBadgeName}
                tier={resolveBadgeTier(questMatchTier)}
                emblem={resolveBadgeEmblem(questMatchIcon)}
                state="earned"
                size={64}
                showLabel={false}
              />
            </View>
          ) : null}
        </View>

        <View style={[styles.statsRow, styles.padX]}>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Points</AppText>
            <AppText style={styles.statVal}>+{post.points_awarded} pts</AppText>
          </View>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Elevation</AppText>
            <AppText style={styles.statVal}>{post.elevation_label}</AppText>
          </View>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Stops</AppText>
            <AppText style={styles.statVal}>{cleanProgress}</AppText>
          </View>
          {isCompleted ? (
            <View style={[styles.statCol, styles.achievementCol]}>
              <AppText style={styles.statLabel}>Badge</AppText>
              <AppText style={styles.achievementVal} numberOfLines={1}>
                Earned
              </AppText>
            </View>
          ) : null}
        </View>

        {photoUrl || (post.route_points && post.route_points.length >= 2) ? (
          <TripMediaCarousel
            points={post.route_points as Array<[number, number]> | undefined}
            fallbackPhotoUrl={photoUrl}
            height={250}
            accessibilityLabel={`Route preview for ${post.spot_name}`}
            onPressPhoto={onPressPhoto}
          />
        ) : null}

        <View style={[styles.kudosRow, styles.padX]}>
          <View style={styles.kudosDots}>
            <View style={[styles.kudosDot, { backgroundColor: theme.colors.purple200 }]} />
            <View style={[styles.kudosDot, { backgroundColor: theme.colors.border, marginLeft: -6 }]} />
            <View style={[styles.kudosDot, { backgroundColor: theme.colors.purple300, marginLeft: -6 }]} />
          </View>
          <AppText style={styles.kudosText}>
            {post.kudos_count === 0
              ? 'Be first to give kudos'
              : `${post.kudos_count} gave kudos`}
          </AppText>
        </View>

        <View style={styles.actionsBar}>
          <Pressable
            onPress={() => onPressKudos(post.id)}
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
            onPress={() => onPressComment(post)}
            style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
            accessibilityLabel="Comments"
          >
            <MessageSquare size={21} color={theme.colors.ink900} strokeWidth={1.75} />
          </Pressable>

          <Pressable
            onPress={() => onPressShare(post)}
            style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
            accessibilityLabel="Share"
          >
            <ShareIcon size={20} color={theme.colors.ink900} strokeWidth={1.75} />
          </Pressable>
        </View>
      </View>

      {showDivider ? <View style={styles.sectionDivider} /> : null}
    </View>
  );
});

export function PulseScreen({
  onPressCheckIn,
}: {
  onPressCheckIn?: () => void;
  onPressProfile?: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, token, demoMode, hydrating } = useAuth();
  const [feedPollingActive, setFeedPollingActive] = useState(true);
  const { data: pulse = [] } = usePulseFeedQuery({ pollingActive: feedPollingActive });
  const { data: stories = [] } = useStoriesQuery({ pollingActive: feedPollingActive });
  const { data: tripFeed = [] } = useTripFeedQuery({
    scope: 'discover',
    pollingActive: feedPollingActive,
  });
  const { data: quests = [] } = useQuestsQuery();
  const { mutateAsync: toggleKudosMutation } = useToggleKudosMutation();
  const toggleKudos = useCallback(
    async (postId: string) => {
      await toggleKudosMutation(postId);
    },
    [toggleKudosMutation],
  );
  const refreshFeed = useRefreshFeed();
  const {
    data: unreadNotifications = 0,
    refetch: loadUnreadNotifications,
  } = useUnreadNotificationsCountQuery();
  const { showToast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [storyViewerOpen, setStoryViewerOpen] = useState(false);
  const [storyIndex, setStoryIndex] = useState(0);
  const [followedHandles, setFollowedHandles] = useState<string[]>([]);
  const followedHandlesRef = useRef<string[]>(followedHandles);
  followedHandlesRef.current = followedHandles;
  const followInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void loadUnreadNotifications();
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
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [commentPost, setCommentPost] = useState<PulsePostModel | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const handleOpenAuthor = useCallback(
    (handle: string) => {
      navigation.navigate('ExplorerProfile', { handle });
    },
    [navigation],
  );
  const handleOpenTrip = useCallback(
    (trip: TripFeedItemDto) => {
      navigation.navigate('TripDetail', { tripId: trip.id, initialTrip: trip });
    },
    [navigation],
  );
  useFocusEffect(
    useCallback(() => {
      setFeedPollingActive(true);
      return () => {
        setFeedPollingActive(false);
      };
    }, [setFeedPollingActive]),
  );
  const [lightboxState, setLightboxState] = useState<{
    photos: LightboxPhoto[];
    initialIndex: number;
  } | null>(null);

  const topBarHeight = Math.max(12, insets.top + 6) + 52;

  const toggleFollow = useCallback(
    async (handle: string) => {
      if (followInFlightRef.current.has(handle)) return;
      followInFlightRef.current.add(handle);
      void triggerLightHaptic();
      const alreadyFollowing = followedHandlesRef.current.includes(handle);
      setFollowedHandles((prev) => {
        const next = alreadyFollowing ? prev.filter((h) => h !== handle) : [...prev, handle];
        followedHandlesRef.current = next;
        return next;
      });
      if (!token || demoMode) {
        followInFlightRef.current.delete(handle);
        return;
      }
      try {
        await apiRequest<{ following: boolean }>(`/v1/users/${handle}/follow`, {
          method: alreadyFollowing ? 'DELETE' : 'POST',
          token,
        });
        if (!alreadyFollowing) {
          void requestAndRegisterPushTokenSoftly(token);
        }
      } catch (err) {
        setFollowedHandles((prev) => {
          const next = alreadyFollowing
            ? prev.includes(handle)
              ? prev
              : [...prev, handle]
            : prev.filter((h) => h !== handle);
          followedHandlesRef.current = next;
          return next;
        });
        const msg = err instanceof Error ? err.message : 'Please try again.';
        showToast({ kind: 'error', title: 'Could not update follow', description: msg });
      } finally {
        followInFlightRef.current.delete(handle);
      }
    },
    [demoMode, showToast, token],
  );

  const handleToggleFollow = useCallback(
    (handle: string) => {
      void toggleFollow(handle);
    },
    [toggleFollow],
  );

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

  const handleSharePost = useCallback(
    async (post: PulsePostModel) => {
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
    },
    [showToast],
  );

  const handlePressShare = useCallback(
    (post: PulsePostModel) => {
      void handleSharePost(post);
    },
    [handleSharePost],
  );

  const handlePressKudos = useCallback(
    (postId: string) => {
      void toggleKudos(postId).catch((err) => {
        showToast({
          kind: 'error',
          title: 'Could not update like',
          description: err instanceof Error ? err.message : 'Please try again.',
        });
      });
    },
    [showToast, toggleKudos],
  );

  const handlePressPhoto = useCallback((photos: LightboxPhoto[], initialIndex: number) => {
    setLightboxState({ photos, initialIndex });
  }, []);

  const handleBlockedRefresh = useCallback(() => {
    void refreshFeed();
  }, [refreshFeed]);

  const feedItems = useMemo<FeedListEntry[]>(() => {
    const tripIds = new Set(tripFeed.map((t) => t.id));
    const entries: FeedListEntry[] = tripFeed.map((trip) => ({
      kind: 'trip',
      key: `trip-${trip.id}`,
      trip,
    }));
    for (const post of pulse) {
      if (!tripIds.has(post.id)) {
        entries.push({ kind: 'pulse', key: `pulse-${post.id}`, post });
      }
    }
    return entries;
  }, [pulse, tripFeed]);

  return (
    <View style={styles.root}>
      {/* Virtualized Flat Feed (scrolls behind top bar) */}
      <FlatList
        data={feedItems}
        keyExtractor={(entry) => entry.key}
        contentContainerStyle={[styles.scroll, { paddingTop: topBarHeight + 6 }]}
        showsVerticalScrollIndicator={false}
        initialNumToRender={5}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== 'web'}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={theme.colors.purple500}
            progressViewOffset={topBarHeight}
          />
        }
        ListHeaderComponent={
          <>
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
                <AppText style={styles.storyLabel} numberOfLines={1}>
                  Your status
                </AppText>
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
                        <AppText style={styles.storyCountText}>{count}</AppText>
                      </View>
                    ) : null}
                  </View>
                  <AppText style={styles.storyLabel} numberOfLines={1}>
                    {item.author_handle === profile?.handle ? 'You' : item.author_name.split(' ')[0]}
                  </AppText>
                </Pressable>
              ))}
            </ScrollView>

            <View style={styles.sectionDivider} />

            {/* Loading skeleton */}
            {refreshing && feedItems.length === 0 ? (
              <View style={styles.flatPost}>
                <View style={styles.padX}>
                  <SkeletonShimmer height={18} width="55%" />
                  <SkeletonShimmer height={28} width="80%" style={{ marginTop: 10 }} />
                </View>
                <SkeletonShimmer height={220} borderRadius={0} />
              </View>
            ) : null}
          </>
        }
        ListEmptyComponent={
          refreshing ? null : (
            <View style={styles.emptyWrap}>
              <AppText style={styles.emptyTitle}>Start your first walk</AppText>
              <AppText style={styles.emptySub}>
                {quests[0]
                  ? `Try starter quest "${quests[0].title}" or record a free walk anywhere.`
                  : 'Record a free walk anywhere — no quest required.'}
              </AppText>
              {onPressCheckIn ? (
                <AppButton
                  label="Record your first walk"
                  variant="primary"
                  onPress={onPressCheckIn}
                />
              ) : null}
            </View>
          )
        }
        renderItem={({ item: entry, index }) => {
          const showDivider = index < feedItems.length - 1;
          if (entry.kind === 'trip') {
            const authorHandle = entry.trip.author_handle ?? '';
            const isMine =
              entry.trip.author_id === profile?.id ||
              (authorHandle !== '' && authorHandle === profile?.handle);
            const isFollowing = authorHandle !== '' && followedHandles.includes(authorHandle);
            return (
              <TripFeedCard
                trip={entry.trip}
                isMine={isMine}
                isFollowing={isFollowing}
                showDivider={showDivider}
                onPressAuthor={handleOpenAuthor}
                onToggleFollow={handleToggleFollow}
                onPressTrip={handleOpenTrip}
                onPressPhoto={handlePressPhoto}
                onBlocked={handleBlockedRefresh}
              />
            );
          }

          const { post } = entry;
          const cleanProgress = post.quest_progress.replace(' cleared', '');
          const [clearedNum, totalNum] = cleanProgress.split('/').map((n) => Number(n.trim()));
          const isCompleted =
            Boolean(post.quest_completed) ||
            (Number.isFinite(clearedNum) &&
              Number.isFinite(totalNum) &&
              totalNum > 0 &&
              clearedNum >= totalNum);
          const visitedList =
            post.visited_spots && post.visited_spots.length > 0
              ? post.visited_spots.join(' · ')
              : post.spot_name;
          const questMatch = quests.find((q) => q.id === post.quest_id);
          const displayBadgeName = isCompleted && questMatch ? questMatch.badge.name : post.badge_name;
          const isMine = post.author_handle === profile?.handle;
          const isFollowing = followedHandles.includes(post.author_handle);

          return (
            <PulseFeedCard
              post={post}
              isMine={isMine}
              isFollowing={isFollowing}
              showDivider={showDivider}
              questMatchTier={
                questMatch
                  ? resolveBadgeTier(questMatch.badge.tier ?? questMatch.badge.rarity)
                  : 'bronze'
              }
              questMatchIcon={questMatch ? questMatch.badge.icon : post.badge_icon}
              displayBadgeName={displayBadgeName}
              isCompleted={isCompleted}
              cleanProgress={cleanProgress}
              visitedList={visitedList}
              onPressAuthor={handleOpenAuthor}
              onToggleFollow={handleToggleFollow}
              onPressKudos={handlePressKudos}
              onPressComment={setCommentPost}
              onPressShare={handlePressShare}
              onPressPhoto={handlePressPhoto}
              onBlocked={handleBlockedRefresh}
            />
          );
        }}
      />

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
      <PhotoLightboxModal
        visible={lightboxState !== null}
        photos={lightboxState?.photos ?? []}
        initialIndex={lightboxState?.initialIndex ?? 0}
        onClose={() => setLightboxState(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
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
    backgroundColor: theme.colors.surfaceSubtle,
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
    borderColor: theme.colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyCountText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textOnAccent,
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
    backgroundColor: theme.colors.canvas,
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
    color: theme.colors.textOnAccent,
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
    borderColor: theme.colors.canvas,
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
