import React from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Mountain,
  Trophy,
} from 'lucide-react-native';
import {
  Badge,
  resolveBadgeEmblem,
  resolveBadgeTier,
} from '@/components/Badge';
import { theme } from '@/theme/tokens';
import type { QuestModel } from '@/types/domain';

const HERO_EXPEDITION = require('../../assets/triund-trail.png');
const HERO_CITY = require('../../assets/group-trail.png');

export interface QuestDetailModalProps {
  quest: QuestModel | null;
  onClose: () => void;
  onStartQuest: (quest: QuestModel) => void;
  onSelectSpot: (questId: string, spotId: string) => void;
  onToggleBookmark: (questId: string) => void;
}

export function QuestDetailModal({
  quest,
  onClose,
  onStartQuest,
  onSelectSpot,
  onToggleBookmark,
}: QuestDetailModalProps): React.ReactElement | null {
  const insets = useSafeAreaInsets();
  if (!quest) return null;

  const tier = resolveBadgeTier(quest.badge.tier ?? quest.badge.rarity, quest.difficulty);
  const emblem = resolveBadgeEmblem(quest.badge.emblem_key ?? quest.badge.icon);
  const required = quest.min_waypoints_required ?? quest.total_spots;
  const completed = required > 0 && quest.cleared_spots >= required;
  const started = quest.cleared_spots > 0 && !completed;
  const heroSource = quest.track === 'expedition' ? HERO_EXPEDITION : HERO_CITY;

  return (
    <Modal
      visible={quest !== null}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        {/* Top Hero Image */}
        <View style={styles.heroWrap}>
          <Image source={heroSource} style={styles.heroImg} resizeMode="cover" />
          <View style={styles.heroScrim} />

          {/* Floating Back & Bookmark Buttons */}
          <View style={[styles.heroControls, { top: Math.max(14, insets.top + 8) }]}>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.heroCircleBtn, pressed && { opacity: 0.78 }]}
              accessibilityRole="button"
              accessibilityLabel="Back to Explore"
            >
              <ChevronLeft size={22} color={theme.colors.ink900} strokeWidth={2} />
            </Pressable>

            <Pressable
              onPress={() => onToggleBookmark(quest.id)}
              style={({ pressed }) => [styles.heroCircleBtn, pressed && { opacity: 0.78 }]}
              accessibilityRole="button"
              accessibilityLabel={quest.bookmarked ? 'Remove bookmark' : 'Bookmark quest'}
            >
              <Bookmark
                size={19}
                color={quest.bookmarked ? theme.colors.purple500 : theme.colors.ink900}
                fill={quest.bookmarked ? theme.colors.purple500 : 'transparent'}
                strokeWidth={1.9}
              />
            </Pressable>
          </View>
        </View>

        {/* Overlapping Rounded White Sheet (Strava challenge-detail structure, no Organizing club) */}
        <View style={styles.sheet}>
          <View style={styles.grabber} />

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.sheetContent,
              { paddingBottom: Math.max(28, insets.bottom + 16) },
            ]}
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

            <Text style={styles.subtitle}>
              {quest.subtitle || `Complete all checkpoints to earn the ${quest.badge.name} badge.`}
            </Text>

            <Pressable
              onPress={() => onStartQuest(quest)}
              style={({ pressed }) => [
                styles.primaryCta,
                completed && styles.primaryCtaDone,
                pressed && { opacity: 0.9, transform: [{ scale: 0.985 }] },
              ]}
              accessibilityRole="button"
            >
              <Text style={[styles.primaryCtaText, completed && styles.primaryCtaTextDone]}>
                {completed ? 'Completed' : started ? 'Continue quest' : 'Start quest'}
              </Text>
            </Pressable>

            {/* Quest Details Section */}
            <View style={styles.section}>
              <Text style={styles.sectionHeading}>Quest details</Text>

              <View style={styles.detailRow}>
                <Trophy size={18} color={theme.colors.purple500} strokeWidth={1.85} />
                <Text style={styles.detailText}>
                  Reward: <Text style={styles.detailStrong}>{quest.badge.name}</Text> badge
                  {(quest.xp_reward ?? 0) > 0 ? ` · +${quest.xp_reward} XP` : ''}
                </Text>
              </View>

              <View style={styles.detailRow}>
                <MapPin size={18} color={theme.colors.ink600} strokeWidth={1.85} />
                <Text style={styles.detailText}>
                  {quest.region} · {quest.cleared_spots}/{quest.total_spots} checkpoints cleared
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Clock size={18} color={theme.colors.ink600} strokeWidth={1.85} />
                <Text style={styles.detailText}>
                  {quest.estimated_time}
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Mountain size={18} color={theme.colors.ink600} strokeWidth={1.85} />
                <Text style={styles.detailText}>
                  Difficulty: <Text style={styles.detailStrong}>{quest.difficulty}</Text>
                </Text>
              </View>
            </View>

            {/* Locations to Visit */}
            <View style={styles.section}>
              <Text style={styles.sectionHeading}>
                Locations to visit ({quest.spots.length})
              </Text>

              <View style={styles.spotsList}>
                {quest.spots.map((spot, idx) => (
                  <Pressable
                    key={spot.id}
                    onPress={() => onSelectSpot(quest.id, spot.id)}
                    style={({ pressed }) => [styles.spotRow, pressed && { opacity: 0.78 }]}
                  >
                    <View
                      style={[
                        styles.spotIndex,
                        spot.cleared && styles.spotIndexCleared,
                      ]}
                    >
                      {spot.cleared ? (
                        <Check size={13} color={theme.colors.textOnAccent} strokeWidth={2.5} />
                      ) : (
                        <Text style={styles.spotIndexText}>{idx + 1}</Text>
                      )}
                    </View>
                    <View style={styles.spotMetaWrap}>
                      <Text style={styles.spotName}>{spot.name}</Text>
                      <Text style={styles.spotSub}>
                        {spot.access_type} · {spot.elevation_meters} m · +{spot.points} pts
                      </Text>
                    </View>
                    <ChevronRight size={16} color={theme.colors.ink400} />
                  </Pressable>
                ))}
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.ink900,
  },
  heroWrap: {
    height: 250,
    width: '100%',
    position: 'relative',
  },
  heroImg: {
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
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: theme.colors.glassFillElevated,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.card,
  },
  sheet: {
    flex: 1,
    marginTop: -24,
    backgroundColor: theme.colors.canvas,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    overflow: 'hidden',
  },
  grabber: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.ink200,
    marginTop: 10,
    marginBottom: 4,
  },
  sheetContent: {
    paddingHorizontal: 20,
    paddingTop: 14,
    gap: 14,
  },
  badgeWrap: {
    alignItems: 'flex-start',
  },
  title: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 24,
    lineHeight: 29,
    letterSpacing: -0.45,
  },
  subtitle: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 15,
    lineHeight: 21,
  },
  primaryCta: {
    height: 48,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.purple500,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    ...theme.shadow.glowAccent,
  },
  primaryCtaDone: {
    backgroundColor: theme.colors.ink100,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    shadowOpacity: 0,
    elevation: 0,
  },
  primaryCtaText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textOnAccent,
    fontSize: 15.5,
  },
  primaryCtaTextDone: {
    color: theme.colors.ink600,
  },
  section: {
    marginTop: 10,
    gap: 12,
  },
  sectionHeading: {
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
    fontSize: 14.5,
    lineHeight: 20,
  },
  detailStrong: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
  },
  spotsList: {
    gap: 10,
  },
  spotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  spotIndex: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.colors.canvas,
    borderWidth: 1.5,
    borderColor: theme.colors.purple300,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotIndexCleared: {
    backgroundColor: theme.colors.purple500,
    borderColor: theme.colors.purple500,
  },
  spotIndexText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple700,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  spotMetaWrap: {
    flex: 1,
    gap: 2,
  },
  spotName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 14.5,
  },
  spotSub: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
});
