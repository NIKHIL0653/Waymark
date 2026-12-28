import React, { useState } from 'react';
import { ImageBackground, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bookmark, Check, ChevronRight, ShieldCheck } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { RouteSketch } from '@/components/ui/MagicUI';
import { BadgeChip, Button, InputField, ProgressBar } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';
import { QuestTrack } from '@/types/domain';

const FILTERS = [
  ['all', 'All'],
  ['expedition', 'Expeditions'],
  ['city_micro', 'City loops'],
  ['seasonal', 'Seasonal'],
  ['anywhere', 'Anywhere'],
] as const;

export function QuestsScreen({
  onSelectSpot,
  onOpenSquads,
}: {
  onSelectSpot: (questId: string, spotId: string) => void;
  onOpenSquads?: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { quests, profile, token, demoMode, toggleBookmark } = useApp();
  const { showToast } = useToast();
  const [filter, setFilter] = useState<'all' | QuestTrack>('all');
  const [nomOpen, setNomOpen] = useState(false);
  const [nomName, setNomName] = useState('');
  const [nomRationale, setNomRationale] = useState('');

  const filtered = filter === 'all' ? quests : quests.filter((q) => q.track === filter);

  const submitNomination = async () => {
    if (nomName.trim().length < 3) return;
    try {
      if (token && !demoMode) {
        const res = await apiRequest<{ status: string; safety_reason: string }>('/v1/nominations', {
          method: 'POST',
          token,
          body: {
            name: nomName.trim(),
            region: profile?.macro_region ?? 'Global',
            access_type: 'Public Outdoor',
            recommended_hours: 'Daylight Only',
            rationale: nomRationale.trim(),
          },
        });
        showToast({
          kind: res.status === 'rejected_safety' ? 'error' : 'success',
          title: res.status === 'rejected_safety' ? 'Blocked by Safety Gate' : 'Nomination submitted',
          description: res.safety_reason,
        });
      } else {
        const blocked =
          /\b(private|residence|residential|apartment|school|daycare|hospital|military|police|fire station|power plant|railway track|highway median|cliff edge|closed sanctuary)\b/i.test(
            `${nomName} ${nomRationale}`,
          );
        showToast({
          kind: blocked ? 'error' : 'success',
          title: blocked ? 'Blocked by Safety Gate' : 'Nomination queued for review',
          description: blocked ? 'Restricted zone keyword detected.' : 'Passed Layer 1 public safety check.',
        });
      }
      setNomName('');
      setNomRationale('');
      setNomOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not submit nomination', description: msg });
    }
  };

  return (
    <View style={styles.root}>
      <View style={[styles.topBar, { paddingTop: Math.max(16, insets.top + 8) }]}>
        <Text style={styles.topTitle}>Explore</Text>
        <Text style={styles.topSub}>{filtered.length} quests</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {FILTERS.map(([key, label]) => {
            const active = filter === key;
            return (
              <Pressable
                key={key}
                onPress={() => setFilter(key)}
                style={[styles.filterPill, active && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>{label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <ImageBackground
          source={require('../../assets/group-trail.png')}
          style={styles.challengeHero}
          imageStyle={styles.challengeHeroImage}
          resizeMode="cover"
          accessibilityLabel="Friends heading out on a trail together"
        >
          <View style={styles.challengeScrim} pointerEvents="none" />
          <Text style={styles.challengeEyebrow}>MOVE TOGETHER</Text>
          <Text style={styles.challengeTitle}>Group challenges</Text>
          <Text style={styles.challengeCopy}>Set a shared goal and see what your crew can clear.</Text>
          <Pressable onPress={onOpenSquads} style={styles.challengeAction} accessibilityRole="button">
            <Text style={styles.challengeActionText}>Explore squads</Text>
            <ChevronRight size={17} color={theme.colors.surface} />
          </Pressable>
        </ImageBackground>

        <View style={styles.nomCard}>
          <Pressable onPress={() => setNomOpen((v) => !v)} style={styles.nomHeader}>
            <View style={styles.nomIconWrap}>
              <ShieldCheck size={18} color={theme.colors.accent} strokeWidth={2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.nomTitle}>Nominate a Safe Public Spot</Text>
              <Text style={styles.nomSub}>Suggest trails, cafes, or viewpoints</Text>
            </View>
            <ChevronRight size={16} color={theme.colors.textMuted} />
          </Pressable>
          {nomOpen ? (
            <View style={styles.nomForm}>
              <InputField
                label="Spot name"
                placeholder="Marine Drive Sunrise Deck"
                value={nomName}
                onChangeText={setNomName}
              />
              <InputField
                label="Why it is safe and public"
                placeholder="Wide sidewalk, open daylight access"
                value={nomRationale}
                onChangeText={setNomRationale}
              />
              <Button
                label="Submit to Safety Gate"
                variant="accent"
                onPress={() => void submitNomination()}
                disabled={nomName.trim().length < 3}
              />
            </View>
          ) : null}
        </View>

        <View style={styles.questStack}>
          {filtered.map((quest) => {
            const progress = quest.total_spots > 0 ? quest.cleared_spots / quest.total_spots : 0;
            return (
              <View key={quest.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <BadgeChip label={quest.difficulty} color={theme.colors.cyan} />
                    <Text style={styles.questTitle}>{quest.title}</Text>
                    <Text style={styles.questMeta}>
                      {quest.region} · {quest.estimated_time}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => void toggleBookmark(quest.id)}
                    style={styles.bookmarkBtn}
                    hitSlop={8}
                  >
                    <Bookmark
                      size={18}
                      color={quest.bookmarked ? theme.colors.accent : theme.colors.textSecondary}
                      fill={quest.bookmarked ? theme.colors.accent : 'transparent'}
                      strokeWidth={2}
                    />
                  </Pressable>
                </View>

                <View style={styles.mapWrap}>
                  <RouteSketch seed={quest.id} height={140} />
                </View>

                <View style={styles.progressWrap}>
                  <View style={styles.progressRow}>
                    <Text style={styles.progressLabel}>
                      {quest.cleared_spots} / {quest.total_spots} spots cleared
                    </Text>
                    <Text style={styles.rewardText}>{quest.badge.name}</Text>
                  </View>
                  <ProgressBar value={progress} />
                </View>

                <View style={styles.spotsWrap}>
                  {quest.spots.map((spot, idx) => (
                    <Pressable
                      key={spot.id}
                      onPress={() => onSelectSpot(quest.id, spot.id)}
                      style={({ pressed }) => [
                        styles.spotRow,
                        idx > 0 && styles.spotBorder,
                        pressed && { backgroundColor: theme.colors.surfaceMuted },
                      ]}
                    >
                      <View style={[styles.checkCircle, spot.cleared && styles.checkCircleDone]}>
                        {spot.cleared ? (
                          <Check size={12} color={theme.colors.textOnAccent} strokeWidth={3} />
                        ) : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.spotName}>{spot.name}</Text>
                        <Text style={styles.spotMeta}>
                          {spot.recommended_hours} · +{spot.points} pts
                        </Text>
                      </View>
                      <ChevronRight size={16} color={theme.colors.textMuted} />
                    </Pressable>
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  topBar: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  topTitle: { fontFamily: theme.font.display, color: theme.colors.textPrimary, fontSize: 27, fontWeight: '400', letterSpacing: -0.5 },
  topSub: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 13, fontWeight: '400' },
  scroll: { paddingBottom: 92, gap: 0 },
  filterRow: { paddingHorizontal: 14, gap: 0, borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorder },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 0,
    backgroundColor: 'transparent',
    borderBottomWidth: 2,
    borderColor: 'transparent',
  },
  filterPillActive: { borderBottomColor: theme.colors.accent },
  filterText: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 13, fontWeight: '400' },
  filterTextActive: { color: theme.colors.textPrimary, fontWeight: '500' },
  challengeHero: { minHeight: 212, justifyContent: 'flex-end', padding: 18, gap: 8, overflow: 'hidden' },
  challengeHeroImage: { width: '100%', height: '100%' },
  challengeScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(18,22,20,0.5)' },
  challengeEyebrow: { color: theme.colors.surface, fontFamily: theme.font.family, fontSize: 10, fontWeight: '700', letterSpacing: 1.2 },
  challengeTitle: { color: theme.colors.surface, fontFamily: theme.font.family, fontSize: 25, lineHeight: 30, fontWeight: '800' },
  challengeCopy: { maxWidth: 260, color: 'rgba(255,255,255,0.9)', fontFamily: theme.font.family, fontSize: 13, lineHeight: 19 },
  challengeAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.72)', paddingBottom: 7, marginTop: 4, alignSelf: 'flex-start', minWidth: 142 },
  challengeActionText: { color: theme.colors.surface, fontFamily: theme.font.family, fontSize: 13, fontWeight: '700' },
  nomCard: { marginHorizontal: 18, paddingVertical: 13, gap: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorderSubtle },
  nomHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nomIconWrap: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  nomTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 14, fontWeight: '500' },
  nomSub: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 12, fontWeight: '400', marginTop: 1 },
  nomForm: { gap: 10, paddingTop: 4 },
  questStack: { paddingHorizontal: 18 },
  card: { paddingVertical: 18, gap: 13, borderBottomWidth: 1, borderBottomColor: theme.colors.glassBorderSubtle },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 0,
  },
  questTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 17, fontWeight: '500', letterSpacing: -0.25 },
  questMeta: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 12, fontWeight: '400' },
  bookmarkBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  mapWrap: { overflow: 'hidden' },
  progressWrap: { gap: 7 },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressLabel: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 12, fontWeight: '400' },
  rewardText: { fontFamily: theme.font.family, color: theme.colors.accent, fontSize: 12, fontWeight: '500' },
  spotsWrap: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  spotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 0,
    paddingVertical: 13,
  },
  spotBorder: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: theme.colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleDone: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
  spotName: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 14, fontWeight: '400' },
  spotMeta: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 12, fontWeight: '400', marginTop: 1 },
});
