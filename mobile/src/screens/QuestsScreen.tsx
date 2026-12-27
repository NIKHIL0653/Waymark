import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Bookmark, Check, ChevronRight } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { RouteSketch } from '@/components/ui/MagicUI';
import { ProgressBar } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';
import { QuestTrack } from '@/types/domain';

export function QuestsScreen({
  onSelectSpot,
}: {
  onSelectSpot: (questId: string, spotId: string) => void;
}): React.ReactElement {
  const { quests, toggleBookmark } = useApp();
  const [filter, setFilter] = useState<'all' | QuestTrack>('all');

  const filtered = filter === 'all' ? quests : quests.filter((q) => q.track === filter);

  return (
    <View style={styles.root}>
      <View style={styles.topBar}>
        <Text style={styles.topTitle}>Maps & Quests</Text>
      </View>

      <View style={styles.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {([
            ['all', 'All'],
            ['expedition', 'Expeditions'],
            ['city_micro', 'City walks'],
            ['seasonal', 'Seasonal'],
            ['anywhere', 'Anywhere'],
          ] as const).map(([key, label]) => {
            const active = filter === key;
            return (
              <Pressable
                key={key}
                onPress={() => setFilter(key)}
                style={[styles.tab, active && styles.tabActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {filtered.map((quest) => {
          const progress = quest.total_spots > 0 ? quest.cleared_spots / quest.total_spots : 0;
          return (
            <View key={quest.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.questTitle}>{quest.title}</Text>
                  <Text style={styles.questMeta}>
                    {quest.region} · {quest.difficulty} · {quest.estimated_time}
                  </Text>
                </View>
                <Pressable onPress={() => void toggleBookmark(quest.id)} hitSlop={8}>
                  <Bookmark
                    size={20}
                    color={quest.bookmarked ? theme.colors.accent : theme.colors.textMuted}
                    fill={quest.bookmarked ? theme.colors.accent : 'transparent'}
                    strokeWidth={1.75}
                  />
                </Pressable>
              </View>

              <RouteSketch seed={quest.id} height={132} />

              <View style={styles.progressWrap}>
                <View style={styles.progressRow}>
                  <Text style={styles.progressLabel}>
                    {quest.cleared_spots} / {quest.total_spots} spots cleared
                  </Text>
                  <Text style={styles.rewardText}>Badge: {quest.badge.name}</Text>
                </View>
                <ProgressBar value={progress} />
              </View>

              <View style={styles.spotsWrap}>
                {quest.spots.map((spot, idx) => (
                  <Pressable
                    key={spot.id}
                    onPress={() => onSelectSpot(quest.id, spot.id)}
                    style={[styles.spotRow, idx > 0 && styles.spotBorder]}
                  >
                    <View style={[styles.checkCircle, spot.cleared && styles.checkCircleDone]}>
                      {spot.cleared ? <Check size={12} color="#FFFFFF" strokeWidth={2.5} /> : null}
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
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  topBar: {
    paddingHorizontal: 16,
    paddingTop: 48,
    paddingBottom: 12,
    backgroundColor: theme.colors.surface,
  },
  topTitle: { color: theme.colors.textPrimary, fontSize: 22, fontWeight: '700' },
  filterBar: {
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
  },
  tabs: { paddingHorizontal: 16, gap: 22 },
  tab: { paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: theme.colors.accent },
  tabText: { color: theme.colors.textMuted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: theme.colors.textPrimary },
  scroll: { paddingBottom: 92, gap: 8 },
  card: {
    backgroundColor: theme.colors.surface,
    paddingTop: 14,
    paddingBottom: 6,
    gap: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
  questTitle: { color: theme.colors.textPrimary, fontSize: 17, fontWeight: '700' },
  questMeta: { color: theme.colors.textMuted, fontSize: 12, marginTop: 2 },
  progressWrap: { paddingHorizontal: 16, gap: 6 },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressLabel: { color: theme.colors.textPrimary, fontSize: 12, fontWeight: '700' },
  rewardText: { color: theme.colors.accent, fontSize: 12, fontWeight: '600' },
  spotsWrap: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  spotRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  spotBorder: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  checkCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#D4D4D8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleDone: { backgroundColor: theme.colors.positive, borderColor: theme.colors.positive },
  spotName: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '600' },
  spotMeta: { color: theme.colors.textMuted, fontSize: 12, marginTop: 1 },
});
