import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Compass, Flame, Lock } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { AVATAR_PRESETS, SEED_BADGES } from '@/data/seed';
import { BadgeIcon } from '@/components/BadgeIcon';
import { NumberTicker } from '@/components/ui/MagicUI';
import { Button } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

export function BoardScreen(): React.ReactElement {
  const { profile, badges, gallery, activity, exportMyData, signOut, deleteAccount } = useApp();
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'board' | 'gallery' | 'activity'>('board');

  if (!profile) return <></>;
  const preset = AVATAR_PRESETS.find((a) => a.id === profile.avatar_preset_id) ?? AVATAR_PRESETS[0];
  const allCatalog = Object.values(SEED_BADGES);

  return (
    <View style={styles.root}>
      <View style={styles.topBar}>
        <Text style={styles.topTitle}>You</Text>
        <View style={styles.gpsTag}>
          <Lock size={12} color={theme.colors.textMuted} strokeWidth={2} />
          <Text style={styles.gpsTagText}>GPS hidden</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Phone 2 style Athlete Header + Streak Banner + 2-col Metrics Grid */}
        <View style={styles.panel}>
          <View style={styles.profileRow}>
            <View style={styles.avatar}>
              <BadgeIcon name={preset.icon} size={24} color={theme.colors.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{profile.display_name}</Text>
              <Text style={styles.meta}>
                @{profile.handle ?? 'explorer'} · {profile.macro_region}
              </Text>
            </View>
          </View>

          {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

          {/* Exact Phone 2 Streak Card */}
          <View style={styles.streakCard}>
            <Flame size={22} color={theme.colors.accent} fill="#FED7AA" strokeWidth={1.75} />
            <Text style={styles.streakText}>
              You reached a {profile.current_streak_weeks} week streak
            </Text>
            <Pressable
              onPress={() => showToast({ kind: 'success', title: 'Streak active', description: 'Keep exploring this week.' })}
              style={styles.streakBtn}
            >
              <Text style={styles.streakBtnText}>View</Text>
            </Pressable>
          </View>

          {/* Exact Phone 2 centered 2-column metric grid */}
          <View style={styles.metricsGrid}>
            <View style={styles.metricCell}>
              <Text style={styles.metricLabel}>Total Points</Text>
              <NumberTicker value={profile.total_points} style={styles.metricVal} />
            </View>
            <View style={styles.metricCell}>
              <Text style={styles.metricLabel}>Explorer Level</Text>
              <NumberTicker value={profile.explorer_level} style={styles.metricVal} />
            </View>
            <View style={styles.metricCell}>
              <Text style={styles.metricLabel}>Badges Earned</Text>
              <NumberTicker value={badges.length} style={styles.metricVal} />
            </View>
            <View style={styles.metricCell}>
              <Text style={styles.metricLabel}>Saved Snaps</Text>
              <NumberTicker value={gallery.length} style={styles.metricVal} />
            </View>
          </View>

          {/* Exact Phone 2 Intelligence Summary Card */}
          <View style={styles.insightCard}>
            <View style={styles.insightHeader}>
              <Compass size={14} color={theme.colors.accent} strokeWidth={1.75} />
              <Text style={styles.insightTitle}>Explorer Intelligence</Text>
            </View>
            <Text style={styles.insightBody}>
              You have {badges.length} verified pins and {profile.total_points} pts across {profile.macro_region}. Exact GPS remains private on every post.
            </Text>
          </View>
        </View>

        <View style={styles.tabs}>
          {(['board', 'gallery', 'activity'] as const).map((tab) => {
            const active = subTab === tab;
            return (
              <Pressable
                key={tab}
                onPress={() => setSubTab(tab)}
                style={[styles.tab, active && styles.tabActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                  {tab === 'board' ? 'Board' : tab === 'gallery' ? 'Gallery' : 'Activity'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {subTab === 'board' ? (
          <View style={styles.pinGrid}>
            {allCatalog.map((catalogBadge) => {
              const unlocked = badges.some((b) => b.badge.id === catalogBadge.id);
              return (
                <View key={catalogBadge.id} style={[styles.pinTile, !unlocked && { opacity: 0.45 }]}>
                  <View style={[styles.pinIconWrap, unlocked && styles.pinIconEarned]}>
                    <BadgeIcon
                      name={catalogBadge.icon}
                      size={22}
                      color={unlocked ? theme.colors.accent : theme.colors.textMuted}
                    />
                  </View>
                  <Text style={styles.pinName}>{catalogBadge.name}</Text>
                  <Text style={styles.pinSub}>{unlocked ? 'Unlocked' : 'Locked'}</Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {subTab === 'gallery' ? (
          gallery.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No saved snaps yet</Text>
              <Text style={styles.emptySub}>
                Tap the center record button to save a snap with its corner quest badge.
              </Text>
            </View>
          ) : (
            <View style={styles.galleryGrid}>
              {gallery.map((snap) => (
                <View key={snap.id} style={styles.snapTile}>
                  <Image source={{ uri: snap.image_data_url }} style={styles.snapImage} />
                  <View style={styles.cornerBadge}>
                    <BadgeIcon name={snap.badge_icon} size={13} color={theme.colors.accent} />
                  </View>
                  <View style={styles.snapFooter}>
                    <Text style={styles.snapTitle} numberOfLines={1}>{snap.spot_name}</Text>
                    <Text style={styles.snapMeta}>EXIF stripped · {snap.captured_at_bucket}</Text>
                  </View>
                </View>
              ))}
            </View>
          )
        ) : null}

        {subTab === 'activity' ? (
          <View style={styles.panel}>
            {activity.length === 0 ? (
              <Text style={styles.emptySub}>No activity logged yet.</Text>
            ) : (
              activity.map((item, idx) => (
                <View key={item.id} style={[styles.activityRow, idx > 0 && styles.activityBorder]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.actTitle}>{item.title}</Text>
                    <Text style={styles.actSub}>
                      {item.subtitle} · {item.time_bucket}
                    </Text>
                  </View>
                  {item.points_delta > 0 ? (
                    <Text style={styles.ptsText}>+{item.points_delta}</Text>
                  ) : null}
                </View>
              ))
            )}
          </View>
        ) : null}

        <View style={styles.panel}>
          <Text style={styles.settingsTitle}>Account & Privacy</Text>
          <Button
            label="Export my data (JSON)"
            variant="secondary"
            onPress={() => {
              const payload = exportMyData();
              showToast({
                kind: 'info',
                title: 'Export ready',
                description: `${payload.length} bytes prepared without exact GPS.`,
              });
            }}
          />
          <Button label="Log out" variant="secondary" onPress={() => void signOut()} />
          <Button label="Delete account" variant="danger" onPress={() => void deleteAccount()} />
        </View>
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
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
  },
  topTitle: { color: theme.colors.textPrimary, fontSize: 22, fontWeight: '600' },
  gpsTag: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  gpsTagText: { color: theme.colors.textMuted, fontSize: 12, fontWeight: '600' },
  scroll: { paddingBottom: 96, gap: 8 },
  panel: {
    backgroundColor: theme.colors.surface,
    padding: 16,
    gap: 14,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: theme.colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: theme.colors.textPrimary, fontSize: 19, fontWeight: '700' },
  meta: { color: theme.colors.textMuted, fontSize: 13, marginTop: 2 },
  bio: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 20 },
  streakCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  streakText: { flex: 1, color: theme.colors.textPrimary, fontSize: 14, fontWeight: '700' },
  streakBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  streakBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  metricsGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14, paddingVertical: 4 },
  metricCell: { width: '50%', alignItems: 'center', gap: 2 },
  metricLabel: { color: theme.colors.textMuted, fontSize: 12 },
  metricVal: { color: theme.colors.textPrimary, fontSize: 20, fontWeight: '700' },
  insightCard: {
    padding: 16,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    gap: 6,
  },
  insightHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  insightTitle: { color: theme.colors.textPrimary, fontSize: 13, fontWeight: '700' },
  insightBody: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 19 },
  tabs: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
    paddingHorizontal: 16,
    gap: 24,
  },
  tab: { paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: theme.colors.accent },
  tabText: { color: theme.colors.textMuted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: theme.colors.textPrimary },
  pinGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    padding: 16,
    backgroundColor: theme.colors.surface,
  },
  pinTile: {
    width: '48%',
    padding: 16,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    alignItems: 'center',
    gap: 6,
  },
  pinIconWrap: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinIconEarned: { backgroundColor: theme.colors.accentSoft },
  pinName: { color: theme.colors.textPrimary, fontSize: 13, fontWeight: '700' },
  pinSub: { color: theme.colors.textMuted, fontSize: 12 },
  galleryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 16, backgroundColor: theme.colors.surface },
  snapTile: {
    width: '48%',
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surface,
  },
  snapImage: { width: '100%', height: 118, backgroundColor: theme.colors.mapWater },
  cornerBadge: {
    position: 'absolute',
    right: 8,
    bottom: 50,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  snapFooter: { padding: 8 },
  snapTitle: { color: theme.colors.textPrimary, fontSize: 12, fontWeight: '700' },
  snapMeta: { color: theme.colors.textMuted, fontSize: 11 },
  emptyCard: { backgroundColor: theme.colors.surface, padding: 28, alignItems: 'center', gap: 6 },
  emptyTitle: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '700' },
  emptySub: { color: theme.colors.textMuted, fontSize: 13, textAlign: 'center' },
  activityRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  activityBorder: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  actTitle: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '600' },
  actSub: { color: theme.colors.textMuted, fontSize: 12 },
  ptsText: { color: theme.colors.accent, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  settingsTitle: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: '700' },
});
