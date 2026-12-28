import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { ChevronRight, Compass, Download, Flame, Lock, Share2, Sparkles, Trash2 } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { SEED_BADGES } from '@/data/seed';
import { BadgeIcon } from '@/components/BadgeIcon';
import { HolographicBadgeCard } from '@/components/ui/HolographicBadge';
import { Avatar } from '@/components/ui/Avatar';
import { NumberTicker } from '@/components/ui/MagicUI';
import { ProgressBar } from '@/components/ui/Primitives';
import { ShareCardModal } from '@/components/ui/ShareCardModal';
import { RecapStoryModal } from '@/components/ui/StravaMotion';
import { MysteryModal } from '@/screens/MysteryModal';
import { theme } from '@/theme/tokens';

type ProfileTab = 'activity' | 'badges' | 'gallery' | 'more';

const WEEK_DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

function WeeklyEnergyChart({ points }: { points: number }): React.ReactElement {
  const linePath = points > 0
    ? 'M4 74 L48 66 L92 72 L136 48 L180 54 L224 30 L268 36 L296 18'
    : 'M4 74 L296 74';
  const areaPath = `${linePath} L296 94 L4 94 Z`;

  return (
    <View style={styles.chartSection}>
      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>Points this week</Text>
        <Text style={styles.sectionMeta}>{points.toLocaleString()} pts</Text>
      </View>
      <Svg width="100%" height={98} viewBox="0 0 300 98" preserveAspectRatio="none">
        <Path d="M4 26 H296 M4 50 H296 M4 74 H296" stroke={theme.colors.glassBorderSubtle} strokeWidth={1} />
        {points > 0 ? <Path d={areaPath} fill={theme.colors.accent} opacity={0.08} /> : null}
        <Path d={linePath} fill="none" stroke={points > 0 ? theme.colors.accent : theme.colors.textMuted} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
        {points > 0 ? <Circle cx={296} cy={18} r={4} fill={theme.colors.accent} /> : null}
      </Svg>
    </View>
  );
}

export function BoardScreen({ onPressRecord }: { onPressRecord?: () => void }): React.ReactElement {
  const insets = useSafeAreaInsets();
  const {
    profile,
    token,
    demoMode,
    pendingOfflineCount,
    badges,
    gallery,
    activity,
    exportMyData,
    signOut,
    deleteAccount,
  } = useApp();
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<ProfileTab>('badges');
  const [mysteryOpen, setMysteryOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [mysterySummary, setMysterySummary] = useState({
    stage: 0,
    macro_region: profile?.macro_region ?? 'Unmatched',
    note_tokens: 0,
  });

  useEffect(() => {
    if (!token || demoMode) return;
    apiRequest<{ stage: number; macro_region: string; note_tokens: number }>('/v1/mystery', { token })
      .then((res) => setMysterySummary({ stage: res.stage, macro_region: res.macro_region, note_tokens: res.note_tokens }))
      .catch(() => showToast({ kind: 'warning', title: 'Mystery Buddy offline', description: 'Showing last known stage.' }));
  }, [demoMode, showToast, token]);

  if (!profile) return <></>;

  const allCatalog = Object.values(SEED_BADGES);
  const xpPerLevel = 250;
  const xpInLevel = profile.total_points % xpPerLevel;
  const hasCheckIn = activity.some((item) => item.kind === 'check_in');
  const tabs: ReadonlyArray<[ProfileTab, string]> = [
    ['activity', 'Activity'],
    ['badges', 'Badges'],
    ['gallery', 'Gallery'],
    ['more', 'More'],
  ];

  const exportData = () => {
    const payload = exportMyData();
    showToast({ kind: 'info', title: 'Export ready', description: `${payload.length} bytes prepared without exact GPS.` });
  };

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: Math.max(12, insets.top + 4) }]} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <Text style={styles.topTitle}>You</Text>
          <Pressable onPress={() => setShareOpen(true)} style={styles.topAction} accessibilityRole="button" accessibilityLabel="Share profile">
            <Share2 size={18} color={theme.colors.textPrimary} strokeWidth={1.8} />
          </Pressable>
        </View>

        <View style={styles.profileHeader}>
          <Avatar name={profile.display_name} imageUrl={profile.avatar_data_url} size={70} />
          <View style={styles.profileCopy}>
            <Text style={styles.name}>{profile.display_name}</Text>
            <Text style={styles.handle}>@{profile.handle ?? 'explorer'}</Text>
            <Text style={styles.region}>{profile.macro_region}</Text>
          </View>
        </View>

        {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
        <View style={styles.profileMeta}>
          <Text style={styles.profileMetaText}>{activity.length} activities</Text>
          <Text style={styles.metaDot}>·</Text>
          <Lock size={13} color={theme.colors.textMuted} strokeWidth={1.8} />
          <Text style={styles.profileMetaText}>Exact GPS hidden</Text>
        </View>

        {pendingOfflineCount > 0 ? (
          <Text style={styles.offlineText}>{pendingOfflineCount} check-in{pendingOfflineCount === 1 ? '' : 's'} queued offline</Text>
        ) : null}

        <View style={styles.tabRow} accessibilityRole="tablist">
          {tabs.map(([key, label]) => {
            const selected = subTab === key;
            return (
              <Pressable
                key={key}
                onPress={() => setSubTab(key)}
                style={styles.tabItem}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={label}
              >
                <Text style={[styles.tabLabel, selected && styles.tabLabelActive]}>{label}</Text>
                <View style={[styles.tabUnderline, selected && styles.tabUnderlineActive]} />
              </Pressable>
            );
          })}
        </View>

        <View style={styles.tabContent}>
          {subTab === 'activity' ? (
            <View>
              <View style={styles.sectionRow}>
                <Text style={styles.sectionTitle}>Daily activity</Text>
                <Text style={styles.sectionMeta}>This week</Text>
              </View>
              <View style={styles.weekRow}>
                {WEEK_DAYS.map((day, index) => {
                  const activeDay = hasCheckIn && index === (new Date().getDay() + 6) % 7;
                  return (
                    <View key={`${day}-${index}`} style={styles.dayColumn}>
                      <Text style={[styles.dayLabel, activeDay && styles.dayLabelActive]}>{day}</Text>
                      <View style={[styles.dayMark, activeDay && styles.dayMarkActive]} />
                    </View>
                  );
                })}
              </View>

              <View style={styles.streakRow}>
                <Flame size={20} color={theme.colors.accent} strokeWidth={1.8} />
                <Text style={styles.streakCount}>{profile.current_streak_weeks}</Text>
                <View style={styles.streakCopy}>
                  <Text style={styles.streakTitle}>week streak</Text>
                  <Text style={styles.sectionMeta}>Keep your momentum going</Text>
                </View>
                <Pressable onPress={() => setRecapOpen(true)} accessibilityRole="button">
                  <Text style={styles.textAction}>Recap</Text>
                </Pressable>
              </View>

              <View style={styles.metricRow}>
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>TOTAL POINTS</Text>
                  <NumberTicker value={profile.total_points} style={styles.metricValue} />
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>LEVEL</Text>
                  <NumberTicker value={profile.explorer_level} style={styles.metricValue} />
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>BADGES</Text>
                  <NumberTicker value={badges.length} style={styles.metricValue} />
                </View>
              </View>

              <View style={styles.levelProgress}>
                <View style={styles.sectionRow}>
                  <Text style={styles.sectionTitle}>Level {profile.explorer_level}</Text>
                  <Text style={styles.sectionMeta}>{xpInLevel} / {xpPerLevel} XP</Text>
                </View>
                <ProgressBar value={xpInLevel / xpPerLevel} />
              </View>

              <WeeklyEnergyChart points={profile.total_points} />

              <View style={styles.activityFeed}>
                <View style={styles.sectionRow}>
                  <Text style={styles.sectionTitle}>Recent activity</Text>
                  {onPressRecord ? (
                    <Pressable onPress={onPressRecord} accessibilityRole="button">
                      <Text style={styles.textAction}>Record a quest</Text>
                    </Pressable>
                  ) : null}
                </View>
                {activity.length === 0 ? (
                  <Text style={styles.emptyText}>Your completed quests will appear here.</Text>
                ) : (
                  activity.map((item, index) => (
                    <View key={item.id} style={[styles.activityRow, index > 0 && styles.rowDivider]}>
                      <View style={styles.activityMarker} />
                      <View style={styles.activityCopy}>
                        <Text style={styles.activityTitle}>{item.title}</Text>
                        <Text style={styles.activityMeta}>{item.subtitle} · {item.time_bucket}</Text>
                      </View>
                      {item.points_delta > 0 ? <Text style={styles.pointsText}>+{item.points_delta}</Text> : null}
                    </View>
                  ))
                )}
              </View>
            </View>
          ) : null}

          {subTab === 'badges' ? (
            <View>
              <View style={styles.sectionRow}>
                <Text style={styles.sectionTitle}>Badge collection</Text>
                <Text style={styles.sectionMeta}>{badges.length} / {allCatalog.length}</Text>
              </View>
              <View style={styles.badgeGrid}>
                {allCatalog.map((badge) => (
                  <HolographicBadgeCard key={badge.id} badge={badge} unlocked={badges.some((earned) => earned.badge.id === badge.id)} />
                ))}
              </View>
            </View>
          ) : null}

          {subTab === 'gallery' ? (
            gallery.length === 0 ? (
              <View style={styles.emptyState}>
                <Compass size={24} color={theme.colors.accent} strokeWidth={1.8} />
                <Text style={styles.sectionTitle}>No saved photos yet</Text>
                <Text style={styles.emptyText}>Quest photos you save will collect here.</Text>
                {onPressRecord ? <Pressable onPress={onPressRecord}><Text style={styles.textAction}>Record a quest</Text></Pressable> : null}
              </View>
            ) : (
              <View style={styles.galleryGrid}>
                {gallery.map((snap) => (
                  <View key={snap.id} style={styles.galleryItem}>
                    {snap.image_data_url.length > 260 ? (
                      <Image source={{ uri: snap.image_data_url }} style={styles.snapImage} accessibilityLabel={`Quest photo from ${snap.spot_name}`} />
                    ) : (
                      <View style={[styles.snapImage, styles.snapFallback]}><BadgeIcon name={snap.badge_icon} size={26} color={theme.colors.accent} /></View>
                    )}
                    <Text style={styles.snapTitle} numberOfLines={1}>{snap.spot_name}</Text>
                    <Text style={styles.snapMeta}>EXIF removed · {snap.captured_at_bucket}</Text>
                  </View>
                ))}
              </View>
            )
          ) : null}

          {subTab === 'more' ? (
            <View>
              <Text style={styles.sectionTitle}>More</Text>
              <Pressable onPress={() => setMysteryOpen(true)} style={styles.moreRow}>
                <Sparkles size={18} color={theme.colors.accent} strokeWidth={1.8} />
                <View style={styles.moreCopy}>
                  <Text style={styles.moreTitle}>Mystery Buddy · Stage {mysterySummary.stage}</Text>
                  <Text style={styles.sectionMeta}>{mysterySummary.macro_region} · {mysterySummary.note_tokens} tokens left</Text>
                </View>
                <ChevronRight size={18} color={theme.colors.textMuted} />
              </Pressable>
              <View style={styles.moreDivider} />
              <Pressable onPress={exportData} style={styles.moreRow}>
                <Download size={18} color={theme.colors.textSecondary} strokeWidth={1.8} />
                <Text style={styles.moreTitle}>Export my data</Text>
                <ChevronRight size={18} color={theme.colors.textMuted} />
              </Pressable>
              <View style={styles.moreDivider} />
              <Pressable onPress={() => void signOut()} style={styles.moreRow}>
                <Lock size={18} color={theme.colors.textSecondary} strokeWidth={1.8} />
                <Text style={styles.moreTitle}>Log out</Text>
                <ChevronRight size={18} color={theme.colors.textMuted} />
              </Pressable>
              <View style={styles.moreDivider} />
              <Pressable onPress={() => void deleteAccount()} style={styles.moreRow}>
                <Trash2 size={18} color={theme.colors.accent} strokeWidth={1.8} />
                <Text style={[styles.moreTitle, { color: theme.colors.accent }]}>Delete account</Text>
                <ChevronRight size={18} color={theme.colors.textMuted} />
              </Pressable>
            </View>
          ) : null}
        </View>
      </ScrollView>

      <MysteryModal visible={mysteryOpen} onClose={() => setMysteryOpen(false)} onSummaryChange={setMysterySummary} />
      <RecapStoryModal
        visible={recapOpen}
        displayName={profile.display_name}
        macroRegion={profile.macro_region}
        totalPoints={profile.total_points}
        explorerLevel={profile.explorer_level}
        streakWeeks={profile.current_streak_weeks}
        badgesCount={badges.length}
        snapsCount={gallery.length}
        latestBadgeName={badges[0]?.badge.name ?? null}
        latestBadgeIcon={badges[0]?.badge.icon ?? null}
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
        badgeName={badges[0]?.badge.name ?? null}
        badgeIcon={badges[0]?.badge.icon ?? null}
        onClose={() => setShareOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  scroll: { paddingHorizontal: 18, paddingBottom: 96, gap: 14 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 16, fontWeight: '700' },
  topAction: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  profileHeader: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 4 },
  profileCopy: { flex: 1, gap: 2 },
  name: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 24, lineHeight: 28, fontWeight: '800' },
  handle: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 14, lineHeight: 19 },
  region: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 12 },
  bio: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 15, lineHeight: 22, paddingBottom: 2 },
  profileMeta: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingBottom: 4 },
  profileMetaText: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 12 },
  metaDot: { color: theme.colors.textMuted },
  offlineText: { color: theme.colors.accent, fontFamily: theme.font.family, fontSize: 13, paddingVertical: 6 },
  tabRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorder, marginTop: 4 },
  tabItem: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', minHeight: 46 },
  tabLabel: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 12, fontWeight: '600' },
  tabLabelActive: { color: theme.colors.textPrimary },
  tabUnderline: { position: 'absolute', left: 6, right: 6, bottom: -1, height: 3, backgroundColor: 'transparent' },
  tabUnderlineActive: { backgroundColor: theme.colors.accent },
  tabContent: { paddingTop: 6 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 16, fontWeight: '700' },
  sectionMeta: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 12 },
  weekRow: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 18, paddingBottom: 18 },
  dayColumn: { flex: 1, alignItems: 'center', gap: 8 },
  dayLabel: { color: theme.colors.textMuted, fontSize: 12, fontWeight: '600' },
  dayLabelActive: { color: theme.colors.accent },
  dayMark: { width: 6, height: 6, backgroundColor: theme.colors.glassBorder },
  dayMarkActive: { backgroundColor: theme.colors.accent },
  streakRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle, borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorderSubtle },
  streakCount: { color: theme.colors.textPrimary, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  streakCopy: { flex: 1, gap: 2 },
  streakTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, fontWeight: '700' },
  textAction: { color: theme.colors.accent, fontFamily: theme.font.family, fontSize: 13, fontWeight: '700' },
  metricRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 20, borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorderSubtle },
  metricCell: { flex: 1, gap: 5 },
  metricDivider: { width: 1, height: 38, backgroundColor: theme.colors.glassBorderSubtle, marginHorizontal: 10 },
  metricLabel: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 9, fontWeight: '700', letterSpacing: 0.5 },
  metricValue: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 22, fontWeight: '700' },
  levelProgress: { gap: 10, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorderSubtle },
  chartSection: { gap: 10, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorderSubtle },
  activityFeed: { gap: 6, paddingTop: 18 },
  activityRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
  rowDivider: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  activityMarker: { width: 8, height: 8, backgroundColor: theme.colors.accent },
  activityCopy: { flex: 1, gap: 3 },
  activityTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, fontWeight: '600' },
  activityMeta: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 12, lineHeight: 17 },
  pointsText: { color: theme.colors.accent, fontVariant: ['tabular-nums'], fontSize: 13, fontWeight: '700' },
  emptyText: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 13, lineHeight: 20, paddingVertical: 12 },
  chartHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  badgeGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 18, paddingTop: 20 },
  emptyState: { alignItems: 'flex-start', gap: 10, paddingVertical: 28 },
  galleryGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 18, paddingTop: 16 },
  galleryItem: { width: '48%', gap: 5, paddingBottom: 8 },
  snapImage: { width: '100%', aspectRatio: 1, backgroundColor: theme.colors.surfaceMuted },
  snapFallback: { alignItems: 'center', justifyContent: 'center' },
  snapTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 13, fontWeight: '700' },
  snapMeta: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 11 },
  moreRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62 },
  moreCopy: { flex: 1, gap: 3 },
  moreTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, fontWeight: '600', flex: 1 },
  moreDivider: { height: 1, backgroundColor: theme.colors.glassBorderSubtle },
});
