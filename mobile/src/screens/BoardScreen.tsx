import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { ChevronRight, Compass, Flame, Lock, Share2, Sparkles } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { SEED_BADGES } from '@/data/seed';
import { BadgeIcon } from '@/components/BadgeIcon';
import { HolographicBadgeCard } from '@/components/ui/HolographicBadge';
import { Avatar } from '@/components/ui/Avatar';
import { NumberTicker } from '@/components/ui/MagicUI';
import { Button, ProgressBar } from '@/components/ui/Primitives';
import { ShareCardModal } from '@/components/ui/ShareCardModal';
import { RecapStoryModal } from '@/components/ui/StravaMotion';
import { MysteryModal } from '@/screens/MysteryModal';
import { theme } from '@/theme/tokens';

const WEEK_DAYS = [
  { label: 'Sun', active: false },
  { label: 'Mon', active: false },
  { label: 'Tue', active: false },
  { label: 'Wed', active: false },
  { label: 'Thu', active: false },
  { label: 'Fri', active: false },
  { label: 'Sat', active: false },
] as const;

function WeeklyEnergyChart({ points }: { points: number }): React.ReactElement {
  const height = 96;
  const hasActivity = points > 0;
  const linePath = hasActivity
    ? 'M0 84 L50 74 L100 66 L150 58 L200 44 L250 34 L296 20'
    : 'M0 84 L296 84';
  const areaPath = `${linePath} L296 96 L0 96 Z`;

  return (
    <View style={styles.chartCard}>
      <View style={styles.chartHeader}>
        <Text style={styles.chartTitle}>This week</Text>
        <Text style={styles.chartPeak}>
          {hasActivity ? `${points.toLocaleString()} pts` : 'No activity yet'}
        </Text>
      </View>
      <Svg width="100%" height={height} viewBox="0 0 300 96" preserveAspectRatio="xMidYMid meet">
        <Defs>
          <LinearGradient id="voltGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={theme.colors.accent} stopOpacity={hasActivity ? '0.18' : '0.04'} />
            <Stop offset="1" stopColor={theme.colors.accent} stopOpacity="0.0" />
          </LinearGradient>
        </Defs>
        <Path d={areaPath} fill="url(#voltGrad)" />
        <Path
          d={linePath}
          fill="none"
          stroke={hasActivity ? theme.colors.accent : theme.colors.textMuted}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {hasActivity ? (
          <Circle cx={292} cy={22} r={4} fill={theme.colors.canvas} stroke={theme.colors.accent} strokeWidth={2} />
        ) : null}
      </Svg>
    </View>
  );
}

export function BoardScreen(): React.ReactElement {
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
  const [subTab, setSubTab] = useState<'board' | 'gallery' | 'activity'>('board');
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
      .then((res) =>
        setMysterySummary({
          stage: res.stage,
          macro_region: res.macro_region,
          note_tokens: res.note_tokens,
        }),
      )
      .catch(() => {
        showToast({
          kind: 'warning',
          title: 'Mystery Buddy offline',
          description: 'Showing last known stage.',
        });
      });
  }, [demoMode, showToast, token]);

  if (!profile) return <></>;
  const allCatalog = Object.values(SEED_BADGES);

  return (
    <View style={styles.root}>
      <View style={[styles.topBar, { paddingTop: Math.max(16, insets.top + 8) }]}>
        <Text style={styles.topTitle}>You</Text>
        <View style={styles.gpsTag}>
          <Lock size={12} color={theme.colors.cyan} strokeWidth={2.2} />
          <Text style={styles.gpsTagText}>GPS hidden</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.heroCard}>
          <View style={styles.profileRow}>
            <Avatar
              name={profile.display_name}
              imageUrl={profile.avatar_data_url}
              size={60}
              ring
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{profile.display_name}</Text>
              <Text style={styles.meta}>
                @{profile.handle ?? 'explorer'} · {profile.macro_region}
              </Text>
            </View>
            <Pressable
              onPress={() => setShareOpen(true)}
              style={styles.shareBtn}
              accessibilityRole="button"
              accessibilityLabel="Share profile card"
            >
              <Share2 size={15} color={theme.colors.accent} strokeWidth={2.2} />
              <Text style={styles.shareBtnText}>Share</Text>
            </Pressable>
          </View>

          {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

          {/* Level XP Progress Bar */}
          {(() => {
            const xpPerLevel = 250;
            const xpInLevel = profile.total_points % xpPerLevel;
            const toNext = xpPerLevel - xpInLevel;
            return (
              <View style={styles.levelBox}>
                <View style={styles.levelHeader}>
                  <Text style={styles.levelTitle}>Level {profile.explorer_level}</Text>
                  <Text style={styles.levelMeta}>
                    {xpInLevel} / {xpPerLevel} XP · {toNext} pts to Lv {profile.explorer_level + 1}
                  </Text>
                </View>
                <ProgressBar value={xpInLevel / xpPerLevel} />
              </View>
            );
          })()}

          {pendingOfflineCount > 0 ? (
            <View style={styles.offlineBanner}>
              <Text style={styles.offlineText}>
                {pendingOfflineCount} check-in{pendingOfflineCount === 1 ? '' : 's'} queued offline
              </Text>
            </View>
          ) : null}

          <View style={styles.weekRow}>
            {WEEK_DAYS.map((day, idx) => {
              const hasRealCheckIn = activity.some((a) => a.kind === 'check_in');
              const isActive = hasRealCheckIn && idx === new Date().getDay();
              return (
                <View
                  key={day.label}
                  style={[styles.dayPill, isActive && styles.dayPillActive]}
                >
                  <Text style={[styles.dayLabel, isActive && styles.dayLabelActive]}>
                    {day.label}
                  </Text>
                  <View style={[styles.dayDot, isActive && styles.dayDotActive]} />
                </View>
              );
            })}
          </View>

          <View style={styles.streakCard}>
            <View style={styles.streakIcon}>
              <Flame size={19} color={theme.colors.textPrimary} strokeWidth={1.6} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.streakText}>{profile.current_streak_weeks} week streak</Text>
              <Text style={styles.streakSub}>Keep exploring to level up</Text>
            </View>
            <Pressable onPress={() => setRecapOpen(true)} style={styles.recapBtn}>
              <Text style={styles.recapBtnText}>Recap</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.bentoSection}>
          <Text style={styles.sectionHeading}>Your Progress</Text>
          <View style={styles.bentoGrid}>
            <View style={[styles.bentoTile, styles.bentoHighlight]}>
              <Text style={styles.bentoLabel}>Total Points</Text>
              <NumberTicker value={profile.total_points} style={styles.bentoValAccent} />
              <Text style={styles.bentoDelta}>All-time verified</Text>
            </View>
            <View style={styles.bentoTile}>
              <Text style={styles.bentoLabel}>Explorer Level</Text>
              <NumberTicker value={profile.explorer_level} style={styles.bentoVal} />
              <Text style={styles.bentoDelta}>Rank climbing</Text>
            </View>
            <View style={styles.bentoTile}>
              <Text style={styles.bentoLabel}>Badges Earned</Text>
              <NumberTicker value={badges.length} style={styles.bentoVal} />
              <Text style={styles.bentoDelta}>of {allCatalog.length} unlocked</Text>
            </View>
            <View style={styles.bentoTile}>
              <Text style={styles.bentoLabel}>Saved Snaps</Text>
              <NumberTicker value={gallery.length} style={styles.bentoVal} />
              <Text style={styles.bentoDelta}>EXIF stripped</Text>
            </View>
          </View>

          <WeeklyEnergyChart points={profile.total_points} />

          <Pressable onPress={() => setMysteryOpen(true)} style={styles.mysteryCard}>
            <View style={styles.mysteryIcon}>
              <Sparkles size={18} color={theme.colors.cyan} strokeWidth={2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.mysteryTitle}>Mystery Buddy · Stage {mysterySummary.stage}</Text>
              <Text style={styles.meta}>
                {mysterySummary.macro_region} · {mysterySummary.note_tokens} token{mysterySummary.note_tokens === 1 ? '' : 's'} left
              </Text>
            </View>
            <ChevronRight size={18} color={theme.colors.textMuted} />
          </Pressable>
        </View>

        <View style={styles.filterRow}>
          {([
            ['board', 'Badges'],
            ['gallery', 'Gallery'],
            ['activity', 'Activity'],
          ] as const).map(([key, label]) => {
            const active = subTab === key;
            return (
              <Pressable
                key={key}
                onPress={() => setSubTab(key)}
                style={[styles.filterPill, active && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        {subTab === 'board' ? (
          <View style={styles.pinGrid}>
            {allCatalog.map((catalogBadge) => {
              const unlocked = badges.some((b) => b.badge.id === catalogBadge.id);
              return (
                <HolographicBadgeCard
                  key={catalogBadge.id}
                  badge={catalogBadge}
                  unlocked={unlocked}
                />
              );
            })}
          </View>
        ) : null}

        {subTab === 'gallery' ? (
          gallery.length === 0 ? (
            <View style={styles.emptyCard}>
              <Compass size={26} color={theme.colors.accent} strokeWidth={1.8} />
              <Text style={styles.emptyTitle}>No saved snaps yet</Text>
              <Text style={styles.emptySub}>
                Tap the + button to capture a check-in snap with its quest badge.
              </Text>
            </View>
          ) : (
            <View style={styles.galleryGrid}>
              {gallery.map((snap) => (
                <View key={snap.id} style={styles.snapTile}>
                  {snap.image_data_url.length > 260 ? (
                    <Image source={{ uri: snap.image_data_url }} style={styles.snapImage} />
                  ) : (
                    <View style={[styles.snapImage, { alignItems: 'center', justifyContent: 'center' }]}>
                      <BadgeIcon name={snap.badge_icon} size={26} color={theme.colors.accent} />
                    </View>
                  )}
                  <View style={styles.snapFooter}>
                    <Text style={styles.snapTitle} numberOfLines={1}>
                      {snap.spot_name}
                    </Text>
                    <Text style={styles.snapMeta}>EXIF stripped · {snap.captured_at_bucket}</Text>
                  </View>
                </View>
              ))}
            </View>
          )
        ) : null}

        {subTab === 'activity' ? (
          <View style={styles.listCard}>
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

        <View style={styles.listCard}>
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

      <MysteryModal
        visible={mysteryOpen}
        onClose={() => setMysteryOpen(false)}
        onSummaryChange={setMysterySummary}
      />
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  topTitle: { fontFamily: theme.font.display, color: theme.colors.textPrimary, fontSize: 27, fontWeight: '400', letterSpacing: -0.5 },
  gpsTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cyanSoft,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  gpsTagText: { color: theme.colors.cyan, fontSize: 11, fontWeight: '700' },
  scroll: { paddingHorizontal: 13, paddingBottom: 100, gap: 11 },
  heroCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 13,
    gap: 11,
    ...theme.shadow.card,
  },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: theme.font.display, color: theme.colors.textPrimary, fontSize: 22, fontWeight: '400', letterSpacing: -0.3 },
  meta: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 12, fontWeight: '400', marginTop: 2 },
  bio: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 13.5, fontWeight: '400', lineHeight: 20 },
  levelBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 10,
    gap: 6,
  },
  levelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  levelTitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 12,
    fontWeight: '500',
  },
  levelMeta: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
  },
  shareBtnText: { color: theme.colors.accent, fontSize: 12, fontWeight: '700' },
  offlineBanner: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.warningSoft,
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.35)',
  },
  offlineText: { color: theme.colors.warning, fontSize: 12, fontWeight: '700' },
  weekRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  dayPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceMuted,
    gap: 5,
  },
  dayPillActive: {
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
  },
  dayLabel: { color: theme.colors.textMuted, fontSize: 11, fontWeight: '700' },
  dayLabelActive: { color: theme.colors.accent },
  dayDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.surfaceRaised },
  dayDotActive: { backgroundColor: theme.colors.accent },
  streakCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  streakIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: theme.colors.goldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  streakText: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 14, fontWeight: '500' },
  streakSub: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 12, fontWeight: '400' },
  recapBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  recapBtnText: { fontFamily: theme.font.family, color: theme.colors.textOnAccent, fontSize: 12, fontWeight: '500' },
  bentoSection: { gap: 12 },
  sectionHeading: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 16, fontWeight: '500', paddingHorizontal: 2 },
  bentoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  bentoTile: {
    width: '48.4%',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 16,
    gap: 4,
  },
  bentoHighlight: {
    borderColor: theme.colors.glassHighlight,
    backgroundColor: theme.colors.surfaceMuted,
  },
  bentoLabel: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 12, fontWeight: '400' },
  bentoVal: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 24, fontWeight: '500', letterSpacing: -0.5 },
  bentoValAccent: { fontFamily: theme.font.family, color: theme.colors.accent, fontSize: 24, fontWeight: '500', letterSpacing: -0.5 },
  bentoDelta: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 11, fontWeight: '400' },
  chartCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 16,
    gap: 10,
  },
  chartHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chartTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 14, fontWeight: '500' },
  chartPeak: { fontFamily: theme.font.family, color: theme.colors.accent, fontSize: 12, fontWeight: '400' },
  mysteryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 14,
  },
  mysteryIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: theme.colors.cyanSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mysteryTitle: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '700' },
  filterRow: { flexDirection: 'row', gap: 8 },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  filterPillActive: {
    backgroundColor: theme.colors.surfaceRaised,
    borderColor: theme.colors.glassHighlight,
  },
  filterText: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 13, fontWeight: '400' },
  filterTextActive: { color: theme.colors.textPrimary, fontWeight: '500' },
  pinGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  pinTile: {
    width: '48.4%',
    padding: 16,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    gap: 6,
  },
  pinIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinIconEarned: {
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
  },
  pinName: { color: theme.colors.textPrimary, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  pinSub: { color: theme.colors.textMuted, fontSize: 11, fontWeight: '600' },
  galleryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  snapTile: {
    width: '48.4%',
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    backgroundColor: theme.colors.surface,
  },
  snapImage: { width: '100%', height: 120, backgroundColor: theme.colors.surfaceMuted },
  snapFooter: { padding: 10 },
  snapTitle: { color: theme.colors.textPrimary, fontSize: 12, fontWeight: '700' },
  snapMeta: { color: theme.colors.textMuted, fontSize: 11, marginTop: 1 },
  emptyCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '700' },
  emptySub: { color: theme.colors.textMuted, fontSize: 13, textAlign: 'center' },
  listCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 16,
    gap: 12,
  },
  activityRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  activityBorder: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  actTitle: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '700' },
  actSub: { color: theme.colors.textMuted, fontSize: 12 },
  ptsText: { color: theme.colors.accent, fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  settingsTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 15, fontWeight: '500' },
});
