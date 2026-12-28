import React, { useMemo, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import {
  Bell,
  Bookmark,
  Heart,
  MessageSquare,
  Plus,
  Search,
  Share2,
} from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { BadgeIcon } from '@/components/BadgeIcon';
import { Avatar } from '@/components/ui/Avatar';
import { RouteSketch } from '@/components/ui/MagicUI';
import { CommentsSheet } from '@/screens/CommentsSheet';
import { NotificationsScreen } from '@/screens/NotificationsScreen';
import { StoryViewerModal } from '@/screens/StoryViewerModal';
import { UserSearchModal } from '@/screens/UserSearchModal';
import { PulsePostModel } from '@/types/domain';
import { theme } from '@/theme/tokens';

function WaymarkMark({ size = 20 }: { size?: number }): React.ReactElement {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
      <Path d="M14 2L24 23L14 18L4 23L14 2Z" fill={theme.colors.accent} />
      <Path
        d="M14 8.5L18.5 18L14 15.8L9.5 18L14 8.5Z"
        fill={theme.colors.canvas}
        opacity={0.75}
      />
    </Svg>
  );
}

function isRealPhoto(url: string | null): url is string {
  return typeof url === 'string' && url.trim().length > 260;
}

export function PulseScreen({
  onPressCheckIn,
}: {
  onPressCheckIn?: () => void;
  onPressProfile?: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, pulse, stories, token, demoMode, toggleKudos, toggleBookmark, refreshFeed } =
    useApp();
  const { showToast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [storyViewerOpen, setStoryViewerOpen] = useState(false);
  const [storyIndex, setStoryIndex] = useState(0);
  const [followedHandles, setFollowedHandles] = useState<string[]>([]);
  const [commentPost, setCommentPost] = useState<PulsePostModel | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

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
    } catch (err) {
      setFollowedHandles((prev) =>
        alreadyFollowing ? [...prev, handle] : prev.filter((h) => h !== handle),
      );
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not update follow', description: msg });
    }
  };

  // Prefer backend 24h stories list; in demo mode fall back to latest unique post per author
  const statusStories = useMemo(() => {
    if (stories.length > 0) return stories;
    const seen = new Set<string>();
    return pulse.filter((p) => {
      if (seen.has(p.author_handle)) return false;
      seen.add(p.author_handle);
      return true;
    });
  }, [pulse, stories]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshFeed();
    } finally {
      setRefreshing(false);
    }
  };

  const openStory = (idx: number) => {
    setStoryIndex(idx);
    setStoryViewerOpen(true);
  };

  return (
    <View style={styles.root}>
      {/* Minimal Header — no top-right profile avatar button */}
      <View style={[styles.topBar, { paddingTop: Math.max(12, insets.top + 6) }]}>
        <View style={styles.brandGroup}>
          <View style={styles.markWrap}>
            <WaymarkMark size={17} />
          </View>
          <Text style={styles.brandTitle}>Waymark</Text>
        </View>

        <View style={styles.headerIcons}>
          <Pressable
            onPress={() => setSearchOpen(true)}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
            accessibilityLabel="Search explorers"
          >
            <Search size={16} color={theme.colors.textPrimary} strokeWidth={1.7} />
          </Pressable>
          <Pressable
            onPress={() => setNotificationsOpen(true)}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
            accessibilityLabel="Notifications"
          >
            <Bell size={17} color={theme.colors.textPrimary} strokeWidth={1.7} />
          </Pressable>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={theme.colors.accent}
          />
        }
      >
        <View style={styles.feedTitleBlock}>
          <Text style={styles.feedEyebrow}>WAYMARK · FIELD NOTES</Text>
          <Text style={styles.feedTitle}>Good days outside.</Text>
          <Text style={styles.feedSubtitle}>Small quests, shared with your crew.</Text>
        </View>

        <View style={styles.statusHeading}>
          <Text style={styles.statusTitle}>Today&apos;s stories</Text>
          <Text style={styles.statusMeta}>24 hours</Text>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.storiesRow}
        >
          <Pressable
            onPress={onPressCheckIn}
            style={({ pressed }) => [styles.storyItem, pressed && { opacity: 0.8 }]}
          >
            <View style={styles.addTile}>
              <Plus size={18} color={theme.colors.accent} strokeWidth={2} />
            </View>
            <Text style={styles.storyLabel} numberOfLines={1}>
              Your status
            </Text>
          </Pressable>

          {statusStories.map((item, idx) => (
            <Pressable
              key={item.id}
              onPress={() => openStory(idx)}
              style={({ pressed }) => [styles.storyItem, pressed && { opacity: 0.8 }]}
            >
              <Avatar name={item.author_name} size={44} ring ringColor={theme.colors.accent} />
              <Text style={styles.storyLabel} numberOfLines={1}>
                {item.author_handle === profile?.handle ? 'You' : item.author_name.split(' ')[0]}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {/* Empty State */}
        {pulse.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWrap}>
              <WaymarkMark size={22} />
            </View>
            <Text style={styles.emptyTitle}>No check-ins yet</Text>
            <Text style={styles.emptySub}>
              Drop your first check-in to appear on the feed and 24h status bar.
            </Text>
          </View>
        ) : null}

        {/* Unified Global Feed (All users, newest first — no filter pills) */}
        <View style={styles.feedStack}>
          {pulse.map((post) => {
            const photoUrl = isRealPhoto(post.image_url) ? post.image_url : null;
            const photoSource = photoUrl
              ? { uri: photoUrl }
              : post.id === 'pp_maya_triund'
                ? require('../../assets/triund-trail.png')
                : null;
            return (
              <View key={post.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Avatar name={post.author_name} size={34} />
                  <View style={{ flex: 1 }}>
                    <View style={styles.authorLine}>
                      <Text style={styles.authorName}>{post.author_name}</Text>
                      {post.author_handle !== profile?.handle ? (
                        <>
                          <Text style={styles.dotSep}>·</Text>
                          <Pressable onPress={() => toggleFollow(post.author_handle)} hitSlop={6}>
                            <Text
                              style={[
                                styles.followLink,
                                followedHandles.includes(post.author_handle) && {
                                  color: theme.colors.textMuted,
                                },
                              ]}
                            >
                              {followedHandles.includes(post.author_handle) ? 'Following' : 'Follow'}
                            </Text>
                          </Pressable>
                        </>
                      ) : null}
                    </View>
                    <Text style={styles.authorMeta}>
                      {post.posted_bucket} · {post.region}
                    </Text>
                  </View>

                  <View style={styles.badgePill}>
                    <BadgeIcon name={post.badge_icon} size={11} color={theme.colors.accent} />
                    <Text style={styles.badgePillText} numberOfLines={1}>
                      {post.badge_name}
                    </Text>
                  </View>
                </View>

                <View style={styles.bodyCopy}>
                  <Text style={styles.spotTitle}>{post.spot_name}</Text>
                  {post.caption ? (
                    <Text style={styles.caption} numberOfLines={2}>
                      {post.caption}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.statsStrip}>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>ELEVATION</Text>
                    <Text style={styles.statVal}>{post.elevation_label}</Text>
                  </View>
                  <View style={styles.statDivider} />
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>POINTS</Text>
                    <Text style={[styles.statVal, { color: theme.colors.accent }]}>
                      +{post.points_awarded}
                    </Text>
                  </View>
                  <View style={styles.statDivider} />
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>PROGRESS</Text>
                    <Text style={styles.statVal}>
                      {post.quest_progress.replace(' cleared', '')}
                    </Text>
                  </View>
                </View>

                <View style={styles.mediaWrap}>
                  {photoSource ? (
                    <Image
                      source={photoSource}
                      style={styles.mediaImage}
                      resizeMode="cover"
                      accessibilityLabel={`Quest photo from ${post.spot_name}`}
                    />
                  ) : (
                    <RouteSketch seed={post.id} height={140} />
                  )}
                  <View style={styles.mediaTag}>
                    <Text style={styles.mediaTagText}>{post.quest_title}</Text>
                  </View>
                </View>

                <View style={styles.footer}>
                  <View style={styles.actionGroup}>
                    <Pressable
                      onPress={() => void toggleKudos(post.id)}
                      style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.7 }]}
                      hitSlop={8}
                    >
                      <Heart
                        size={17}
                        color={post.liked_by_me ? theme.colors.accent : theme.colors.textSecondary}
                        fill={post.liked_by_me ? theme.colors.accent : 'transparent'}
                        strokeWidth={1.7}
                      />
                      <Text
                        style={[
                          styles.actionCount,
                          post.liked_by_me && { color: theme.colors.accent },
                        ]}
                      >
                        {post.kudos_count}
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => setCommentPost(post)}
                      style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.7 }]}
                      hitSlop={8}
                    >
                      <MessageSquare size={16} color={theme.colors.textSecondary} strokeWidth={1.7} />
                    </Pressable>

                    <Pressable
                      onPress={() => void toggleBookmark(post.quest_id)}
                      style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.7 }]}
                      hitSlop={8}
                    >
                      <Bookmark
                        size={16}
                        color={
                          post.bookmarked_by_me ? theme.colors.accent : theme.colors.textSecondary
                        }
                        fill={post.bookmarked_by_me ? theme.colors.accent : 'transparent'}
                        strokeWidth={1.7}
                      />
                    </Pressable>

                    <Pressable
                      onPress={() =>
                        showToast({
                          kind: 'info',
                          title: 'Route link ready',
                          description: 'Exact GPS stays stripped on shared links.',
                        })
                      }
                      style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.7 }]}
                      hitSlop={8}
                    >
                      <Share2 size={15} color={theme.colors.textSecondary} strokeWidth={1.7} />
                    </Pressable>
                  </View>

                  <Text style={styles.actionCount}>
                    {post.kudos_count === 0 ? 'Be first to cheer' : `${post.kudos_count} kudos`}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>

      <StoryViewerModal
        visible={storyViewerOpen}
        stories={statusStories}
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
        onClose={() => setNotificationsOpen(false)}
      />

      <UserSearchModal
        visible={searchOpen}
        followedHandles={followedHandles}
        onToggleFollow={toggleFollow}
        onClose={() => setSearchOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 9,
    backgroundColor: theme.colors.canvas,
  },
  brandGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  markWrap: {
    width: 29,
    height: 29,
    borderRadius: 9,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontFamily: theme.font.display,
    color: theme.colors.textPrimary,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.35,
  },
  headerIcons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { paddingBottom: 100, gap: 11 },
  feedTitleBlock: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 2, gap: 4 },
  feedEyebrow: { fontFamily: theme.font.family, color: theme.colors.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.1 },
  feedTitle: { fontFamily: theme.font.display, color: theme.colors.textPrimary, fontSize: 29, lineHeight: 36, letterSpacing: -0.6 },
  feedSubtitle: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 14, lineHeight: 21 },
  statusHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8 },
  statusTitle: { fontFamily: theme.font.display, color: theme.colors.textPrimary, fontSize: 17 },
  statusMeta: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 11 },
  storiesRow: { paddingHorizontal: 14, paddingVertical: 4, gap: 11 },
  storyItem: { width: 54, alignItems: 'center', gap: 4 },
  addTile: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyLabel: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 10,
    fontWeight: '400',
  },
  emptyCard: {
    marginHorizontal: 14,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 26,
    alignItems: 'center',
    gap: 6,
  },
  emptyIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 14,
    fontWeight: '500',
  },
  emptySub: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  feedStack: { paddingHorizontal: 13, gap: 11 },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 13,
    gap: 11,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  authorLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  authorName: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 13,
    fontWeight: '500',
  },
  dotSep: { color: theme.colors.textMuted, fontSize: 12 },
  followLink: {
    fontFamily: theme.font.family,
    color: theme.colors.accent,
    fontSize: 11,
    fontWeight: '500',
  },
  authorMeta: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 11,
    fontWeight: '400',
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    maxWidth: 112,
  },
  badgePillText: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 10,
    fontWeight: '400',
  },
  bodyCopy: { gap: 3 },
  spotTitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 15,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 20,
  },
  caption: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 13,
    fontWeight: '400',
    lineHeight: 19,
  },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  statCell: { flex: 1, alignItems: 'center', gap: 1 },
  statDivider: { width: 1, height: 20, backgroundColor: theme.colors.glassBorderSubtle },
  statLabel: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 9,
    fontWeight: '400',
    letterSpacing: 0.4,
  },
  statVal: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  mediaWrap: {
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.mapLand,
  },
  mediaImage: { width: '100%', height: 198 },
  mediaTag: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  mediaTagText: {
    fontFamily: theme.font.family,
    color: theme.colors.surface,
    fontSize: 10,
    fontWeight: '400',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 1,
  },
  actionGroup: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 3 },
  actionCount: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
  },
});
