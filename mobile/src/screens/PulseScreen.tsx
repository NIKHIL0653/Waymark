import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Award, Bell, Bookmark, Mail, MessageSquare, Search, ThumbsUp } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { BadgeIcon } from '@/components/BadgeIcon';
import { RouteSketch } from '@/components/ui/MagicUI';
import { theme } from '@/theme/tokens';

export function PulseScreen(): React.ReactElement {
  const { profile, pulse, toggleKudos, toggleBookmark } = useApp();
  const { showToast } = useToast();
  const [scope, setScope] = useState<'global' | 'following' | 'near_you'>('global');

  const visiblePosts =
    scope === 'global' ? pulse : pulse.filter((p) => p.feed_scope === scope);

  return (
    <View style={styles.root}>
      {/* Phone 1 style crisp white top bar */}
      <View style={styles.topBar}>
        <Text style={styles.topTitle}>Home</Text>
        <View style={styles.topActions}>
          <View style={styles.miniAvatar}>
            <Text style={styles.miniAvatarText}>
              {(profile?.display_name ?? 'W').slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <Pressable onPress={() => showToast({ kind: 'info', title: 'No new messages' })} hitSlop={6}>
            <Mail size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
          </Pressable>
          <Pressable onPress={() => showToast({ kind: 'info', title: 'Search coming soon' })} hitSlop={6}>
            <Search size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
          </Pressable>
          <Pressable onPress={() => showToast({ kind: 'info', title: 'All caught up' })} hitSlop={6}>
            <Bell size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
          </Pressable>
        </View>
      </View>

      <View style={styles.tabRow}>
        {([
          ['global', 'Global'],
          ['following', 'Following'],
          ['near_you', 'Near you'],
        ] as const).map(([key, label]) => {
          const active = scope === key;
          return (
            <Pressable
              key={key}
              onPress={() => setScope(key)}
              style={[styles.tab, active && styles.tabActive]}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {visiblePosts.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>
              No posts in {scope === 'following' ? 'Following' : 'Near you'}
            </Text>
            <Text style={styles.emptySub}>
              Complete a quest spot or switch to Global to see recent routes.
            </Text>
          </View>
        ) : null}

        {visiblePosts.map((post) => (
          <View key={post.id} style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.authorAvatar}>
                <BadgeIcon name={post.badge_icon} size={18} color={theme.colors.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.authorName}>{post.author_name}</Text>
                <Text style={styles.authorMeta}>
                  {post.posted_bucket} · {post.region}
                </Text>
              </View>
            </View>

            <View style={styles.titleRow}>
              <Text style={styles.spotTitle}>{post.spot_name}</Text>
              <View style={styles.medals}>
                <Award size={16} color="#EAB308" strokeWidth={2} />
                <Award size={16} color="#94A3B8" strokeWidth={2} />
                <Award size={16} color="#EA580C" strokeWidth={2} />
              </View>
            </View>

            {/* Exact 3-column Strava stats strip */}
            <View style={styles.statsRow}>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>Elevation</Text>
                <Text style={styles.statVal}>{post.elevation_label}</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>Points</Text>
                <Text style={styles.statVal}>+{post.points_awarded}</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>Progress</Text>
                <Text style={styles.statVal}>{post.quest_progress.replace(' cleared', '')}</Text>
              </View>
            </View>

            {/* Full-width light map with vivid orange loop */}
            <View style={styles.mapWrap}>
              {post.image_url ? (
                <Image source={{ uri: post.image_url }} style={styles.mediaImage} resizeMode="cover" />
              ) : (
                <RouteSketch seed={post.id} height={184} />
              )}
            </View>

            {/* Overlapping kudos avatars strip */}
            <View style={styles.kudosStrip}>
              <View style={styles.avatarStack}>
                <View style={[styles.stackDot, { backgroundColor: '#CBD5E1' }]} />
                <View style={[styles.stackDot, { backgroundColor: '#FDBA74', marginLeft: -7 }]} />
                <View style={[styles.stackDot, { backgroundColor: '#93C5FD', marginLeft: -7 }]} />
              </View>
              <Text style={styles.kudosCount}>
                {post.kudos_count} gave kudos
              </Text>
            </View>

            {/* Clean footer icons */}
            <View style={styles.footer}>
              <Pressable onPress={() => void toggleKudos(post.id)} style={styles.footerBtn} hitSlop={8}>
                <ThumbsUp
                  size={18}
                  color={post.liked_by_me ? theme.colors.accent : theme.colors.textSecondary}
                  strokeWidth={1.75}
                />
              </Pressable>
              <Pressable onPress={() => void toggleBookmark(post.quest_id)} style={styles.footerBtn} hitSlop={8}>
                <Bookmark
                  size={18}
                  color={post.bookmarked_by_me ? theme.colors.accent : theme.colors.textSecondary}
                  fill={post.bookmarked_by_me ? theme.colors.accent : 'transparent'}
                  strokeWidth={1.75}
                />
              </Pressable>
              <Pressable
                onPress={() => showToast({ kind: 'info', title: post.caption })}
                style={styles.footerBtn}
                hitSlop={8}
              >
                <MessageSquare size={18} color={theme.colors.textSecondary} strokeWidth={1.75} />
              </Pressable>
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 48,
    paddingBottom: 12,
    backgroundColor: theme.colors.surface,
  },
  topTitle: { color: theme.colors.textPrimary, fontSize: 22, fontWeight: '600' },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  miniAvatar: {
    width: 26,
    height: 26,
    borderRadius: 6,
    backgroundColor: theme.colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniAvatarText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
    paddingHorizontal: 16,
    gap: 24,
  },
  tab: { paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: theme.colors.accent },
  tabText: { color: theme.colors.textMuted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: theme.colors.textPrimary },
  scroll: { paddingBottom: 92, gap: 8 },
  emptyCard: { backgroundColor: theme.colors.surface, padding: 28, alignItems: 'center', gap: 6 },
  emptyTitle: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '700' },
  emptySub: { color: theme.colors.textMuted, fontSize: 13, textAlign: 'center' },
  card: {
    backgroundColor: theme.colors.surface,
    paddingVertical: 16,
    gap: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 },
  authorAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorName: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '700' },
  authorMeta: { color: theme.colors.textMuted, fontSize: 12, marginTop: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  spotTitle: { color: theme.colors.textPrimary, fontSize: 18, fontWeight: '700', flex: 1 },
  medals: { flexDirection: 'row', gap: 2 },
  statsRow: { flexDirection: 'row', gap: 24, paddingHorizontal: 16 },
  statCell: { gap: 2 },
  statLabel: { color: theme.colors.textMuted, fontSize: 11, fontWeight: '500' },
  statVal: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  mapWrap: { overflow: 'hidden', backgroundColor: theme.colors.mapLand },
  mediaImage: { width: '100%', height: 184 },
  kudosStrip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  avatarStack: { flexDirection: 'row', alignItems: 'center' },
  stackDot: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: '#FFFFFF' },
  kudosCount: { color: theme.colors.textMuted, fontSize: 12, fontWeight: '500' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 28,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  footerBtn: { paddingVertical: 4 },
});
