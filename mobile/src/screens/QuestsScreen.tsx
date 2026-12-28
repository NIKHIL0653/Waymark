import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bookmark, Footprints, Search } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { RouteSketch } from '@/components/ui/MagicUI';
import { ProgressBar } from '@/components/ui/Primitives';
import { QuestDetailsSheet } from '@/screens/QuestDetailsSheet';
import { theme } from '@/theme/tokens';
import { QuestModel } from '@/types/domain';

type SortMode = 'none' | 'length-asc' | 'length-desc' | 'elevation-asc' | 'elevation-desc';
type DifficultyFilter = 'all' | QuestModel['difficulty'];

function estimatedMinutes(value: string): number {
  const first = Number(value.match(/\d+/)?.[0] ?? 0);
  return /h|hour/i.test(value) ? first * 60 : first;
}

function maxElevation(quest: QuestModel): number {
  return quest.spots.reduce((highest, spot) => Math.max(highest, spot.elevation_meters), 0);
}

function difficultyColor(difficulty: QuestModel['difficulty']): string {
  if (difficulty === 'Easy') return theme.colors.questEasy;
  if (difficulty === 'Moderate') return theme.colors.questDifficult;
  return theme.colors.questMonster;
}

export function QuestsScreen({
  onSelectSpot,
  onOpenSquads,
}: {
  onSelectSpot: (questId: string, spotId: string) => void;
  onOpenSquads?: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { quests, toggleBookmark } = useApp();
  const [search, setSearch] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('none');
  const [difficulty, setDifficulty] = useState<DifficultyFilter>('all');
  const [selectedQuestId, setSelectedQuestId] = useState<string | null>(null);
  const selectedQuest = quests.find((quest) => quest.id === selectedQuestId) ?? null;

  const visibleQuests = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const filtered = quests.filter((quest) => {
      const matchesDifficulty = difficulty === 'all' || quest.difficulty === difficulty;
      const searchable = [quest.title, quest.subtitle, quest.region, ...quest.spots.map((spot) => spot.name)]
        .join(' ')
        .toLocaleLowerCase();
      return matchesDifficulty && (!query || searchable.includes(query));
    });

    return filtered.sort((first, second) => {
      if (sortMode.startsWith('length')) {
        const delta = estimatedMinutes(first.estimated_time) - estimatedMinutes(second.estimated_time);
        return sortMode === 'length-asc' ? delta : -delta;
      }
      if (sortMode.startsWith('elevation')) {
        const delta = maxElevation(first) - maxElevation(second);
        return sortMode === 'elevation-asc' ? delta : -delta;
      }
      return 0;
    });
  }, [difficulty, quests, search, sortMode]);

  const toggleSort = (kind: 'length' | 'elevation') => {
    setSortMode((current) => {
      if (!current.startsWith(kind)) return `${kind}-asc` as SortMode;
      return current.endsWith('asc') ? `${kind}-desc` as SortMode : `${kind}-asc` as SortMode;
    });
  };

  const cycleDifficulty = () => {
    setDifficulty((current) => current === 'all' ? 'Easy' : current === 'Easy' ? 'Moderate' : current === 'Moderate' ? 'Challenging' : 'all');
  };

  const resetFilters = () => {
    setSearch('');
    setSortMode('none');
    setDifficulty('all');
  };

  return (
    <View style={styles.root}>
      <View style={[styles.topBar, { paddingTop: Math.max(12, insets.top + 6) }]}>
        <Text style={styles.topTitle}>Explore</Text>
        <Text style={styles.count}>{visibleQuests.length} quests</Text>
      </View>

      <View style={styles.searchBar}>
        <Search size={17} color={theme.colors.textMuted} strokeWidth={1.8} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search by keyword"
          placeholderTextColor={theme.colors.textMuted}
          style={styles.searchInput}
          autoCapitalize="none"
          accessibilityLabel="Search quests by keyword"
          returnKeyType="search"
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroller}
        contentContainerStyle={styles.filterRow}
        keyboardShouldPersistTaps="handled"
      >
        <FilterChip label="All" active={difficulty === 'all' && sortMode === 'none'} onPress={resetFilters} />
        <FilterChip label={sortMode.startsWith('length') ? `Length ${sortMode.endsWith('asc') ? '↑' : '↓'}` : 'Length'} active={sortMode.startsWith('length')} onPress={() => toggleSort('length')} />
        <FilterChip label={sortMode.startsWith('elevation') ? `Elevation ${sortMode.endsWith('asc') ? '↑' : '↓'}` : 'Elevation'} active={sortMode.startsWith('elevation')} onPress={() => toggleSort('elevation')} />
        <FilterChip label={difficulty === 'all' ? 'Difficulty' : difficulty} active={difficulty !== 'all'} onPress={cycleDifficulty} />
        <FilterChip label="Create" active={false} onPress={() => onOpenSquads?.()} />
      </ScrollView>

      <ScrollView contentContainerStyle={styles.questList} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.listHeading}>
          <Text style={styles.listTitle}>Quests near your map</Text>
          <Text style={styles.count}>{visibleQuests.length} results</Text>
        </View>
        {visibleQuests.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No matching quests</Text>
            <Text style={styles.emptyCopy}>Try another keyword or clear your filters.</Text>
            <Pressable onPress={resetFilters}><Text style={styles.resetAction}>Clear filters</Text></Pressable>
          </View>
        ) : (
          visibleQuests.map((quest, index) => {
            const progress = quest.total_spots > 0 ? quest.cleared_spots / quest.total_spots : 0;
            return (
              <View key={quest.id} style={[styles.questRow, index > 0 && styles.rowDivider]}>
                <Pressable
                  onPress={() => setSelectedQuestId(quest.id)}
                  style={({ pressed }) => [styles.questOpen, pressed && styles.questPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${quest.title} details`}
                >
                  <View style={styles.mapThumb}>
                    <RouteSketch seed={quest.id} height={96} appearance="light" />
                  </View>
                  <View style={styles.questCopy}>
                    <Text style={styles.questTitle} numberOfLines={2}>{quest.title}</Text>
                    <View style={styles.questFacts}>
                      <Text style={[styles.difficultyTag, { color: difficultyColor(quest.difficulty) }]}>{quest.difficulty}</Text>
                      <Footprints size={13} color={theme.colors.textSecondary} strokeWidth={1.7} />
                      <Text style={styles.questFact}>{quest.estimated_time}</Text>
                    </View>
                    <Text style={styles.questRegion} numberOfLines={1}>{quest.region}</Text>
                    <View style={styles.questProgress}>
                      <ProgressBar value={progress} />
                      <Text style={styles.spotCount}>{quest.cleared_spots}/{quest.total_spots} checkpoints</Text>
                    </View>
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => void toggleBookmark(quest.id)}
                  style={styles.bookmarkButton}
                  accessibilityRole="button"
                  accessibilityLabel={quest.bookmarked ? `Remove ${quest.title} bookmark` : `Bookmark ${quest.title}`}
                >
                  <Bookmark size={17} color={quest.bookmarked ? theme.colors.accent : theme.colors.textMuted} fill={quest.bookmarked ? theme.colors.accent : 'transparent'} strokeWidth={1.8} />
                </Pressable>
              </View>
            );
          })
        )}
      </ScrollView>

      <QuestDetailsSheet
        visible={selectedQuest !== null}
        quest={selectedQuest}
        onClose={() => setSelectedQuestId(null)}
        onSelectSpot={onSelectSpot}
      />
    </View>
  );
}

function FilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }): React.ReactElement {
  return (
    <Pressable onPress={onPress} style={[styles.filterChip, active && styles.filterChipActive]} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <Text style={[styles.filterLabel, active && styles.filterLabelActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.surface },
  topBar: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 10 },
  topTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 20, fontWeight: '800' },
  count: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 11 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 18, height: 40, paddingHorizontal: 10, backgroundColor: theme.colors.surfaceMuted, borderWidth: 1, borderColor: theme.colors.glassBorderSubtle },
  searchInput: { flex: 1, minWidth: 0, color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, paddingVertical: 0 },
  filterScroller: { height: 48, flexGrow: 0 },
  filterRow: { height: 48, paddingHorizontal: 14, gap: 7, alignItems: 'center' },
  filterChip: { height: 30, minHeight: 30, alignSelf: 'center', flexGrow: 0, alignItems: 'center', paddingHorizontal: 11, justifyContent: 'center', borderWidth: 1, borderColor: theme.colors.glassBorder, backgroundColor: theme.colors.surface },
  filterChipActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
  filterLabel: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 11, fontWeight: '600' },
  filterLabelActive: { color: theme.colors.accent },
  questList: { paddingHorizontal: 14, paddingBottom: 92 },
  listHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 7, paddingBottom: 8 },
  listTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 15, fontWeight: '700' },
  questRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  rowDivider: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  questOpen: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  questPressed: { opacity: 0.68 },
  mapThumb: { width: 76, height: 88, overflow: 'hidden', backgroundColor: theme.colors.surfaceMuted },
  questCopy: { flex: 1, minWidth: 0, gap: 4 },
  questTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 13, lineHeight: 17, fontWeight: '700' },
  questFacts: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  difficultyTag: { color: theme.colors.accent, fontFamily: theme.font.family, fontSize: 10, fontWeight: '700' },
  questFact: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 10 },
  questRegion: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 11 },
  questProgress: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingTop: 2 },
  spotCount: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 9, minWidth: 58 },
  bookmarkButton: { width: 24, height: 36, alignItems: 'center', justifyContent: 'center' },
  emptyState: { gap: 8, paddingVertical: 28 },
  emptyTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 16, fontWeight: '700' },
  emptyCopy: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 13 },
  resetAction: { color: theme.colors.accent, fontFamily: theme.font.family, fontSize: 13, fontWeight: '700', paddingTop: 5 },
});
