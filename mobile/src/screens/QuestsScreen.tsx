import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bookmark,
  Check,
  ChevronRight,
  Compass,
  Footprints,
  MapPin,
  Mountain,
  Plus,
  Search,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { Badge, BadgeEmblem, BadgeTier } from '@/components/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';
import { QuestModel, QuestTrack } from '@/types/domain';

type ExploreTab = 'quests' | 'saved' | 'seasonal';

const FILTER_PILLS: ReadonlyArray<{
  key: 'all' | QuestTrack;
  label: string;
  Icon: typeof Compass;
}> = [
  { key: 'all', label: 'All', Icon: Compass },
  { key: 'expedition', label: 'Expeditions', Icon: Mountain },
  { key: 'city_micro', label: 'City loops', Icon: Footprints },
  { key: 'seasonal', label: 'Seasonal', Icon: Sparkles },
  { key: 'anywhere', label: 'Anywhere', Icon: MapPin },
];

function mapRarityToTier(rarity: QuestModel['badge']['rarity'], difficulty: QuestModel['difficulty']): BadgeTier {
  if (rarity === 'summit' || difficulty === 'Challenging') return 'monster';
  if (rarity === 'rare' || difficulty === 'Moderate') return 'summit';
  if (rarity === 'seasonal') return 'explorer';
  return 'starter';
}

function mapBadgeIconToEmblem(icon: string): BadgeEmblem {
  const normalized = icon.toLowerCase();
  if (normalized.includes('mountain') || normalized.includes('summit') || normalized.includes('peak')) return 'summit';
  if (normalized.includes('route') || normalized.includes('path') || normalized.includes('switch')) return 'switchbacks';
  if (normalized.includes('flag') || normalized.includes('gate') || normalized.includes('trail')) return 'trailhead';
  if (normalized.includes('sun') || normalized.includes('dawn') || normalized.includes('morning')) return 'sunrise';
  if (normalized.includes('users') || normalized.includes('squad') || normalized.includes('group')) return 'squad';
  if (normalized.includes('flame') || normalized.includes('streak') || normalized.includes('fire')) return 'streak';
  return 'footprint';
}

export function QuestsScreen({
  onSelectSpot,
}: {
  onSelectSpot: (questId: string, spotId: string) => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { quests, profile, token, demoMode, toggleBookmark } = useApp();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<ExploreTab>('quests');
  const [filter, setFilter] = useState<'all' | QuestTrack>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedQuest, setSelectedQuest] = useState<QuestModel | null>(null);
  const [nomOpen, setNomOpen] = useState(false);
  const [nomName, setNomName] = useState('');
  const [nomRationale, setNomRationale] = useState('');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return quests.filter((quest) => {
      if (activeTab === 'saved' && !quest.bookmarked) return false;
      if (activeTab === 'seasonal' && quest.track !== 'seasonal') return false;
      if (filter !== 'all' && quest.track !== filter) return false;
      if (!q) return true;
      return (
        quest.title.toLowerCase().includes(q) ||
        quest.region.toLowerCase().includes(q) ||
        quest.badge.name.toLowerCase().includes(q) ||
        quest.spots.some((s) => s.name.toLowerCase().includes(q))
      );
    });
  }, [activeTab, filter, quests, searchQuery]);

  const startQuest = (quest: QuestModel) => {
    const nextSpot = quest.spots.find((s) => !s.cleared) ?? quest.spots[0];
    if (nextSpot) {
      onSelectSpot(quest.id, nextSpot.id);
    }
  };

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
          title: res.status === 'rejected_safety' ? 'Blocked by safety check' : 'Nomination submitted',
          description: res.safety_reason,
        });
      } else {
        showToast({ kind: 'success', title: 'Nomination queued', description: 'Passed public safety check.' });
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
      {/* Top Header (matching Strava screenshot) */}
      <View style={[styles.topBar, { paddingTop: Math.max(12, insets.top + 6) }]}>
        <Pressable
          onPress={() => setSearchOpen((v) => !v)}
          style={styles.circleBtn}
          accessibilityLabel="Search quests"
        >
          <Search size={19} color={theme.colors.ink900} strokeWidth={1.9} />
        </Pressable>

        <Text style={styles.headerTitle}>Explore</Text>

        <Pressable
          onPress={() => setNomOpen(true)}
          style={styles.circleBtn}
          accessibilityLabel="Nominate a public spot"
        >
          <Plus size={20} color={theme.colors.ink900} strokeWidth={1.9} />
        </Pressable>
      </View>

      {/* Optional inline search input */}
      {searchOpen ? (
        <View style={styles.searchWrap}>
          <View style={styles.searchBar}>
            <Search size={15} color={theme.colors.ink400} strokeWidth={1.85} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search quests, badges, or regions"
              placeholderTextColor={theme.colors.ink400}
              style={styles.searchInput}
              autoFocus
              autoCapitalize="none"
            />
            {searchQuery.length > 0 ? (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={6}>
                <X size={15} color={theme.colors.ink400} />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Underline Tab Bar (Quests / Saved / Seasonal) */}
      <View style={styles.tabRow}>
        {([
          ['quests', 'Quests'],
          ['saved', 'Saved'],
          ['seasonal', 'Seasonal'],
        ] as const).map(([key, label]) => {
          const active = activeTab === key;
          return (
            <Pressable
              key={key}
              onPress={() => setActiveTab(key)}
              style={[styles.tabItem, active && styles.tabItemActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {/* Horizontal Filter Pills */}
        <View style={styles.pillsContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pillsRow}
          >
            {FILTER_PILLS.map(({ key, label, Icon }) => {
              const active = filter === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setFilter(key)}
                  style={[styles.pill, active && styles.pillActive]}
                >
                  <Icon
                    size={14}
                    color={active ? '#FFFFFF' : theme.colors.ink600}
                    strokeWidth={1.85}
                  />
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Recommended For You Section Header */}
        <View style={styles.recHeader}>
          <Avatar name={profile?.display_name ?? 'Explorer'} size={36} />
          <View>
            <Text style={styles.recTitle}>Recommended For You</Text>
            <Text style={styles.recSub}>Quests & badges based on your activity</Text>
          </View>
        </View>

        {/* Empty State */}
        {filtered.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No quests found</Text>
            <Text style={styles.emptySub}>
              {activeTab === 'saved'
                ? 'Bookmark a quest to save it here for later.'
                : 'Try clearing your search or switching filters.'}
            </Text>
          </View>
        ) : null}

        {/* 2-Column Quest + Reward Badge Grid (exact Strava screenshot layout) */}
        <View style={styles.grid}>
          {filtered.map((quest) => {
            const tier = mapRarityToTier(quest.badge.rarity, quest.difficulty);
            const emblem = mapBadgeIconToEmblem(quest.badge.icon);
            const completed = quest.total_spots > 0 && quest.cleared_spots >= quest.total_spots;
            const started = quest.cleared_spots > 0 && !completed;
            const progressRatio = quest.total_spots > 0 ? quest.cleared_spots / quest.total_spots : 0;

            return (
              <Pressable
                key={quest.id}
                onPress={() => setSelectedQuest(quest)}
                style={({ pressed }) => [styles.questCard, pressed && { opacity: 0.92 }]}
              >
                {/* Reward Badge Preview (what user receives upon completion) */}
                <View style={styles.badgeTopRow}>
                  <Badge
                    name={quest.badge.name}
                    tier={tier}
                    emblem={emblem}
                    state={completed ? 'earned' : 'earned'}
                    progress={progressRatio}
                    size={64}
                  />
                  <Pressable
                    onPress={() => void toggleBookmark(quest.id)}
                    hitSlop={8}
                    style={styles.bookmarkBtn}
                    accessibilityLabel="Bookmark quest"
                  >
                    <Bookmark
                      size={16}
                      color={quest.bookmarked ? theme.colors.purple500 : theme.colors.ink400}
                      fill={quest.bookmarked ? theme.colors.purple500 : 'transparent'}
                      strokeWidth={1.8}
                    />
                  </Pressable>
                </View>

                <Text style={styles.cardTitle} numberOfLines={2}>
                  {quest.title}
                </Text>

                {/* Tiny quest + trophy reward icon row */}
                <View style={styles.iconMetaRow}>
                  <Mountain size={14} color={theme.colors.ink600} strokeWidth={1.8} />
                  <Trophy size={14} color={theme.colors.purple500} strokeWidth={1.8} />
                  <Text style={styles.rewardLabel} numberOfLines={1}>
                    {quest.badge.name}
                  </Text>
                </View>

                <Text style={styles.cardDesc} numberOfLines={2}>
                  {quest.cleared_spots}/{quest.total_spots} checkpoints · {quest.region}
                </Text>
                <Text style={styles.cardDate}>
                  {quest.difficulty} · {quest.estimated_time}
                </Text>

                {/* Full-width pill action button */}
                <Pressable
                  onPress={() => startQuest(quest)}
                  style={({ pressed }) => [
                    styles.joinBtn,
                    completed && styles.joinBtnDone,
                    pressed && { transform: [{ scale: 0.97 }] },
                  ]}
                >
                  <Text style={[styles.joinBtnText, completed && styles.joinBtnTextDone]}>
                    {completed ? 'Completed' : started ? 'Continue' : 'Start quest'}
                  </Text>
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      {/* Quest Checkpoints Sheet */}
      <Modal
        visible={selectedQuest !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedQuest(null)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={styles.sheetScrim} onPress={() => setSelectedQuest(null)} />
          {selectedQuest ? (
            <View style={styles.sheet}>
              <View style={styles.grabber} />
              <View style={styles.sheetHeader}>
                <Badge
                  name={selectedQuest.badge.name}
                  tier={mapRarityToTier(selectedQuest.badge.rarity, selectedQuest.difficulty)}
                  emblem={mapBadgeIconToEmblem(selectedQuest.badge.icon)}
                  state="earned"
                  size={64}
                />
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={styles.sheetTitle}>{selectedQuest.title}</Text>
                  <Text style={styles.cardDesc}>
                    Earn the <Text style={{ color: theme.colors.purple700, fontFamily: theme.font.sansSemibold }}>{selectedQuest.badge.name}</Text> badge on completion
                  </Text>
                </View>
                <Pressable onPress={() => setSelectedQuest(null)} style={styles.closeSmall}>
                  <X size={16} color={theme.colors.ink900} />
                </Pressable>
              </View>

              <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 10 }}>
                {selectedQuest.spots.map((spot) => (
                  <Pressable
                    key={spot.id}
                    onPress={() => {
                      const qId = selectedQuest.id;
                      setSelectedQuest(null);
                      onSelectSpot(qId, spot.id);
                    }}
                    style={styles.spotRow}
                  >
                    <View
                      style={[
                        styles.spotCheck,
                        spot.cleared && {
                          backgroundColor: theme.colors.purple500,
                          borderColor: theme.colors.purple500,
                        },
                      ]}
                    >
                      {spot.cleared ? <Check size={12} color="#FFFFFF" strokeWidth={2.5} /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.spotName}>{spot.name}</Text>
                      <Text style={styles.cardDate}>
                        {spot.elevation_meters} m · +{spot.points} pts
                      </Text>
                    </View>
                    <ChevronRight size={16} color={theme.colors.ink400} />
                  </Pressable>
                ))}
              </ScrollView>

              <Button
                label="Start quest"
                onPress={() => {
                  const q = selectedQuest;
                  setSelectedQuest(null);
                  startQuest(q);
                }}
              />
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Nominate Safe Spot Sheet */}
      <Modal
        visible={nomOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setNomOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={styles.sheetScrim} onPress={() => setNomOpen(false)} />
          <View style={styles.sheet}>
            <View style={styles.grabber} />
            <View style={styles.sheetHeaderRow}>
              <Text style={styles.sheetTitle}>Nominate a public spot</Text>
              <Pressable onPress={() => setNomOpen(false)} style={styles.closeSmall}>
                <X size={16} color={theme.colors.ink900} />
              </Pressable>
            </View>
            <InputField
              label="Spot name"
              placeholder="Sunrise ridge deck"
              value={nomName}
              onChangeText={setNomName}
            />
            <InputField
              label="Why it belongs on Waymark"
              placeholder="Public overlook with daylight trail access"
              value={nomRationale}
              onChangeText={setNomRationale}
            />
            <Button
              label="Submit nomination"
              onPress={() => void submitNomination()}
              disabled={nomName.trim().length < 3}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.ink100,
  },
  topBar: {
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 18,
    letterSpacing: -0.2,
  },
  searchWrap: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.ink100,
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    fontFamily: theme.font.sans,
    fontSize: 14,
    color: theme.colors.ink900,
  },
  tabRow: {
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.ink200,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 2.5,
    borderBottomColor: 'transparent',
  },
  tabItemActive: {
    borderBottomColor: theme.colors.purple500,
  },
  tabText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink400,
    fontSize: 14.5,
  },
  tabTextActive: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
  },
  scroll: {
    paddingBottom: 112,
  },
  pillsContainer: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.ink200,
  },
  pillsRow: {
    paddingHorizontal: 16,
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: theme.colors.ink200,
  },
  pillActive: {
    backgroundColor: theme.colors.purple500,
    borderColor: theme.colors.purple500,
  },
  pillText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink900,
    fontSize: 13,
  },
  pillTextActive: {
    color: '#FFFFFF',
  },
  recHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 14,
  },
  recTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 16,
  },
  recSub: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12.5,
  },
  emptyCard: {
    marginHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 16,
  },
  emptySub: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 13,
    textAlign: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
  },
  questCard: {
    width: '47%',
    marginHorizontal: '1.5%',
    marginBottom: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    justifyContent: 'space-between',
    ...theme.shadow.card,
  },
  badgeTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  bookmarkBtn: {
    padding: 2,
  },
  cardTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 15,
    lineHeight: 19,
  },
  iconMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  rewardLabel: {
    flex: 1,
    fontFamily: theme.font.sansMedium,
    color: theme.colors.purple700,
    fontSize: 11,
  },
  cardDesc: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 12,
    lineHeight: 16,
  },
  cardDate: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  joinBtn: {
    marginTop: 6,
    height: 38,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.purple500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinBtnDone: {
    backgroundColor: theme.colors.ink100,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
  },
  joinBtnText: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 13.5,
  },
  joinBtnTextDone: {
    color: theme.colors.ink600,
  },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end' },
  sheetScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(20,18,26,0.48)' },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 32,
    gap: 14,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.ink200,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sheetTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 20,
    fontWeight: '500',
  },
  closeSmall: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: theme.colors.ink100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: theme.colors.canvas,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
  },
  spotCheck: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: theme.colors.ink200,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 13.5,
  },
});
