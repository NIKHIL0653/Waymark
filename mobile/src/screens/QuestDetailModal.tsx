import React from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Award,
  Bookmark,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Mountain,
  Share as ShareIcon,
  Trophy,
} from 'lucide-react-native';
import {
  Badge,
  resolveBadgeEmblem,
  resolveBadgeTier,
} from '@/components/Badge';
import { AppButton } from '@/components/ui/AppButton';
import { theme } from '@/theme/tokens';
import type { QuestModel } from '@/types/domain';

const HERO_EXPEDITION = require('../../assets/triund-trail.webp');
const HERO_GROUP = require('../../assets/group-trail.webp');

export interface QuestDetailModalProps {
  visible: boolean;
  quest: QuestModel | null;
  onClose: () => void;
  onStartQuest: (quest: QuestModel, spotId?: string) => void;
  onToggleBookmark: (questId: string) => void;
  presentation?: 'modal' | 'screen';
}

export function QuestDetailModal({
  visible,
  quest,
  onClose,
  onStartQuest,
  onToggleBookmark,
  presentation = 'modal',
}: QuestDetailModalProps): React.ReactElement | null {
  const insets = useSafeAreaInsets();
  if (!quest) return null;

  const tier = resolveBadgeTier(quest.badge.tier ?? quest.badge.rarity);
  const emblem = resolveBadgeEmblem(quest.badge.emblem_key ?? quest.badge.icon);
  const required = quest.min_waypoints_required ?? quest.total_spots;
  const completed = required > 0 && quest.cleared_spots >= required;
  const started = quest.cleared_spots > 0 && !completed;
  const sortedSpots = [...quest.spots].sort(
    (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0),
  );
  const heroSource = quest.track === 'expedition' ? HERO_EXPEDITION : HERO_GROUP;

  const handleShare = async () => {
    const message = `Check out the ${quest.title} quest (${quest.region}, ${quest.total_spots} locations) on Waymark — earn the ${quest.badge.name} badge.`;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(message);
        return;
      } catch {
        // Fall through to Share.share
      }
    }
    try {
      await Share.share({ message });
    } catch {
      // Cancelled
    }
  };

  const content = (
    <View style={styles.root}>
        {/* Top hero image */}
        <View style={styles.heroWrap}>
          <Image source={heroSource} style={styles.heroImage} resizeMode="cover" />
          <View style={styles.heroScrim} />

          {/* Floating top navigation buttons */}
          <View style={[styles.heroControls, { top: Math.max(14, insets.top + 8) }]}>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.heroCircleBtn, pressed && styles.pressed]}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Back to Explore"
            >
              <ChevronLeft size={22} color={theme.colors.ink900} strokeWidth={2} />
            </Pressable>

            <View style={styles.heroRightPill}>
              <Pressable
                onPress={() => onToggleBookmark(quest.id)}
                style={({ pressed }) => [styles.heroPillBtn, pressed && styles.pressed]}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={quest.bookmarked ? 'Remove bookmark' : 'Bookmark quest'}
              >
                <Bookmark
                  size={18}
                  color={quest.bookmarked ? theme.colors.purple500 : theme.colors.ink900}
                  fill={quest.bookmarked ? theme.colors.purple500 : 'transparent'}
                  strokeWidth={1.9}
                />
              </Pressable>
              <View style={styles.heroPillDivider} />
              <Pressable
                onPress={() => void handleShare()}
                style={({ pressed }) => [styles.heroPillBtn, pressed && styles.pressed]}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Share quest"
              >
                <ShareIcon size={18} color={theme.colors.ink900} strokeWidth={1.9} />
              </Pressable>
            </View>
          </View>
        </View>

        {/* Strava-style rounded-top sheet overlapping the hero image */}
        <View style={styles.sheet}>
          <View style={styles.grabber} />

          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(28, insets.bottom + 20) },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.badgeWrap}>
              <Badge
                assetKey={quest.badge.asset_key ?? null}
                name={quest.badge.name}
                tier={tier}
                emblem={emblem}
                state="earned"
                size={64}
                showLabel={false}
              />
            </View>

            <Text style={styles.title}>{quest.title}</Text>
            {quest.subtitle ? <Text style={styles.subtitle}>{quest.subtitle}</Text> : null}

            <View style={styles.ctaWrap}>
              <AppButton
                label={completed ? 'Completed' : started ? 'Continue Quest' : 'Start Quest'}
                variant={completed ? 'secondary' : 'primary'}
                fullWidth
                onPress={() => onStartQuest(quest)}
              />
            </View>

            {/* Quest Details section (no organizing club) */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Quest details</Text>

              <View style={styles.detailRow}>
                <MapPin size={18} color={theme.colors.ink600} strokeWidth={1.85} />
                <Text style={styles.detailText}>{quest.region}</Text>
              </View>

              <View style={styles.detailRow}>
                <Clock size={18} color={theme.colors.ink600} strokeWidth={1.85} />
                <Text style={styles.detailText}>
                  {quest.estimated_time} · {quest.difficulty}
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Trophy size={18} color={theme.colors.purple500} strokeWidth={1.85} />
                <Text style={styles.detailText}>
                  Earn <Text style={styles.detailStrong}>{quest.badge.name}</Text> badge
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Award size={18} color={theme.colors.ink600} strokeWidth={1.85} />
                <Text style={styles.detailText}>
                  {quest.cleared_spots}/{quest.total_spots} locations cleared · +{quest.xp_reward} XP
                </Text>
              </View>
            </View>

            <View style={styles.divider} />

            {/* All Locations to Visit */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>
                Locations to visit ({sortedSpots.length})
              </Text>

              <View style={styles.locationsList}>
                {sortedSpots.map((spot, idx) => (
                  <Pressable
                    key={spot.id}
                    onPress={() => onStartQuest(quest, spot.id)}
                    style={({ pressed }) => [styles.spotRow, pressed && styles.spotRowPressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`Start at ${spot.name}`}
                  >
                    <View
                      style={[
                        styles.spotIndex,
                        spot.cleared && styles.spotIndexCleared,
                      ]}
                    >
                      {spot.cleared ? (
                        <Check size={13} color={theme.colors.textOnAccent} strokeWidth={2.6} />
                      ) : (
                        <Text style={styles.spotIndexText}>{idx + 1}</Text>
                      )}
                    </View>

                    <View style={styles.spotBody}>
                      <Text style={styles.spotName}>{spot.name}</Text>
                      <View style={styles.spotMetaRow}>
                        <Mountain size={12} color={theme.colors.ink400} strokeWidth={1.8} />
                        <Text style={styles.spotMeta}>
                          {spot.elevation_meters} m · +{spot.points} pts
                        </Text>
                        {spot.requires_photo ? (
                          <View style={styles.photoTag}>
                            <Camera size={11} color={theme.colors.purple600} strokeWidth={1.9} />
                            <Text style={styles.photoTagText}>Photo</Text>
                          </View>
                        ) : null}
                      </View>
                    </View>

                    <ChevronRight size={17} color={theme.colors.ink400} strokeWidth={1.8} />
                  </Pressable>
                ))}
              </View>
            </View>
          </ScrollView>
        </View>
    </View>
  );

  if (presentation === 'screen') {
    return content;
  }

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.ink900,
  },
  heroWrap: {
    height: '33%',
    minHeight: 230,
    width: '100%',
    position: 'relative',
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  heroScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(17, 24, 39, 0.22)',
  },
  heroControls: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroCircleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.glassFillElevated,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.card,
  },
  heroRightPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.glassFillElevated,
    paddingHorizontal: 6,
    ...theme.shadow.card,
  },
  heroPillBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroPillDivider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
    backgroundColor: theme.colors.border,
  },
  pressed: {
    opacity: 0.72,
  },
  sheet: {
    flex: 1,
    marginTop: -24,
    backgroundColor: theme.colors.canvas,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 10,
    ...theme.shadow.float,
  },
  grabber: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.ink200,
    marginBottom: 8,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    gap: 12,
  },
  badgeWrap: {
    alignItems: 'flex-start',
    marginBottom: 2,
  },
  title: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 23,
    lineHeight: 28,
    letterSpacing: -0.4,
  },
  subtitle: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 15,
    lineHeight: 22,
  },
  ctaWrap: {
    marginTop: 4,
    marginBottom: 6,
  },
  section: {
    gap: 12,
    paddingVertical: 4,
  },
  sectionTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 18,
    letterSpacing: -0.25,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  detailText: {
    flex: 1,
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 15,
    lineHeight: 21,
  },
  detailStrong: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple600,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: theme.colors.border,
    marginVertical: 6,
  },
  locationsList: {
    gap: 8,
  },
  spotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  spotRowPressed: {
    opacity: 0.78,
  },
  spotIndex: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.colors.canvas,
    borderWidth: 1.5,
    borderColor: theme.colors.ink200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotIndexCleared: {
    backgroundColor: theme.colors.purple500,
    borderColor: theme.colors.purple500,
  },
  spotIndexText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink600,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  spotBody: {
    flex: 1,
    gap: 2,
  },
  spotName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 14.5,
  },
  spotMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  spotMeta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  photoTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.purple50,
  },
  photoTagText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.purple600,
    fontSize: 10.5,
  },
});
