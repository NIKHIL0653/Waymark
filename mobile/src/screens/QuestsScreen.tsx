import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bookmark,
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
import { DEMO_MODE_ENABLED, useAuth } from '@/context/AuthContext';
import { useQuestsQuery, useToggleBookmarkMutation } from '@/hooks/queries';
import { AppText } from '@/components/ui/AppText';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { Badge, resolveBadgeEmblem as mapBadgeIconToEmblem, resolveBadgeTier as mapRarityToTier } from '@/components/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Button, InputField } from '@/components/ui/Primitives';
import type { RootStackParamList } from '@/navigation/types';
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

const QuestGridCard = React.memo(function QuestGridCard({
  quest,
  onSelect,
  onToggleBookmark,
  onStart,
}: {
  quest: QuestModel;
  onSelect: (quest: QuestModel) => void;
  onToggleBookmark: (questId: string) => void;
  onStart: (quest: QuestModel) => void;
}): React.ReactElement {
  const tier = mapRarityToTier(quest.badge.tier ?? quest.badge.rarity);
  const emblem = mapBadgeIconToEmblem(quest.badge.emblem_key ?? quest.badge.icon);
  const required = quest.min_waypoints_required ?? quest.total_spots;
  const completed = required > 0 && quest.cleared_spots >= required;
  const started = quest.cleared_spots > 0 && !completed;
  const progressRatio = quest.total_spots > 0 ? quest.cleared_spots / quest.total_spots : 0;

  return (
    <Pressable
      onPress={() => onSelect(quest)}
      style={({ pressed }) => [styles.questCard, pressed && { opacity: 0.92 }]}
    >
      <View style={styles.cardTop}>
        <View style={styles.badgeTopRow}>
          <Badge
            assetKey={quest.badge.asset_key ?? null}
            name={quest.badge.name}
            tier={tier}
            emblem={emblem}
            state="earned"
            progress={progressRatio}
            size={64}
            showLabel={false}
          />
          <Pressable
            onPress={() => onToggleBookmark(quest.id)}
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

        <AppText style={styles.cardTitle} numberOfLines={2}>
          {quest.title}
        </AppText>

        <View style={styles.iconMetaRow}>
          <Trophy size={13} color={theme.colors.purple500} strokeWidth={1.9} />
          <AppText style={styles.rewardLabel} numberOfLines={1}>
            {quest.badge.name}
          </AppText>
        </View>
      </View>

      <Pressable
        onPress={() => onStart(quest)}
        style={({ pressed }) => [
          styles.joinBtn,
          completed && styles.joinBtnDone,
          pressed && { transform: [{ scale: 0.97 }] },
        ]}
      >
        <AppText style={[styles.joinBtnText, completed && styles.joinBtnTextDone]}>
          {completed ? 'Completed' : started ? 'Continue' : 'Start quest'}
        </AppText>
      </Pressable>
    </Pressable>
  );
});

export function QuestsScreen({
  onSelectSpot,
}: {
  onSelectSpot: (questId: string, spotId: string) => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, token, demoMode } = useAuth();
  const { data: quests = [] } = useQuestsQuery();
  const { mutateAsync: toggleBookmark } = useToggleBookmarkMutation();
  const { showToast } = useToast();

  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [activeTab, setActiveTab] = useState<ExploreTab>('quests');
  const [filter, setFilter] = useState<'all' | QuestTrack>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const handleSelectQuest = useCallback(
    (quest: QuestModel) => {
      navigation.navigate('QuestDetail', {
        slug: quest.slug ?? quest.id,
        questId: quest.id,
      });
    },
    [navigation],
  );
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

  const startQuest = useCallback(
    (quest: QuestModel) => {
      const nextSpot = quest.spots.find((s) => !s.cleared) ?? quest.spots[0];
      if (nextSpot) {
        onSelectSpot(quest.id, nextSpot.id);
      }
    },
    [onSelectSpot],
  );

  const handleToggleBookmark = useCallback(
    (questId: string) => {
      void toggleBookmark(questId);
    },
    [toggleBookmark],
  );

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
      } else if (DEMO_MODE_ENABLED && demoMode) {
        showToast({ kind: 'info', title: 'Demo mode', description: 'Nomination is not sent to server in demo mode.' });
      } else {
        showToast({ kind: 'error', title: 'Sign in required', description: 'Please sign in to submit a nomination.' });
        return;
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

        <AppText style={styles.headerTitle}>Explore</AppText>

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
              <AppText style={[styles.tabText, active && styles.tabTextActive]}>{label}</AppText>
            </Pressable>
          );
        })}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        numColumns={2}
        contentContainerStyle={styles.scroll}
        columnWrapperStyle={styles.gridRow}
        showsVerticalScrollIndicator={false}
        initialNumToRender={5}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== 'web'}
        ListHeaderComponent={
          <>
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
                        color={active ? theme.colors.textOnAccent : theme.colors.ink600}
                        strokeWidth={1.85}
                      />
                      <AppText style={[styles.pillText, active && styles.pillTextActive]}>
                        {label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Recommended For You Section Header */}
            <View style={styles.recHeader}>
              <Avatar name={profile?.display_name ?? 'Explorer'} size={36} />
              <View>
                <AppText style={styles.recTitle}>Recommended For You</AppText>
                <AppText style={styles.recSub}>Quests & badges based on your activity</AppText>
              </View>
            </View>
          </>
        }
        ListEmptyComponent={
          <View style={styles.emptyCard}>
            <AppText style={styles.emptyTitle}>No quests found</AppText>
            <AppText style={styles.emptySub}>
              {activeTab === 'saved'
                ? 'Bookmark a quest to save it here for later.'
                : 'Try clearing your search or switching filters.'}
            </AppText>
          </View>
        }
        renderItem={({ item: quest }) => (
          <QuestGridCard
            quest={quest}
            onSelect={handleSelectQuest}
            onToggleBookmark={handleToggleBookmark}
            onStart={startQuest}
          />
        )}
      />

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
              <AppText style={styles.sheetTitle}>Nominate a public spot</AppText>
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
    backgroundColor: theme.colors.canvas,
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
    backgroundColor: theme.colors.canvas,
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
    backgroundColor: theme.colors.canvas,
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
    backgroundColor: theme.colors.canvas,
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
    backgroundColor: theme.colors.canvas,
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
    backgroundColor: theme.colors.canvas,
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
    color: theme.colors.textOnAccent,
  },
  recHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 10,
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
    backgroundColor: theme.colors.canvas,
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
    paddingHorizontal: 6,
  },
  gridRow: {
    paddingHorizontal: 6,
  },
  questCard: {
    flex: 1,
    maxWidth: '48.5%',
    marginHorizontal: '0.75%',
    marginBottom: 8,
    minHeight: 262,
    backgroundColor: theme.colors.canvas,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    justifyContent: 'space-between',
    ...theme.shadow.cardHover,
  },
  cardTop: {
    gap: 6,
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
    height: 36,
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
    color: theme.colors.textOnAccent,
    fontSize: 13.5,
  },
  joinBtnTextDone: {
    color: theme.colors.ink600,
  },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end' },
  sheetScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(20,18,26,0.48)' },
  sheet: {
    backgroundColor: theme.colors.canvas,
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
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 13.5,
  },
});
