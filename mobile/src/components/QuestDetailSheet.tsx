import React from 'react';
import {
  ImageBackground,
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

function resolveQuestHeroImage(quest: QuestModel): number {
  if (quest.track === 'expedition') {
    return require('../../assets/triund-trail.png') as number;
  }
  return require('../../assets/group-trail.png') as number;
}

export interface QuestDetailSheetProps {
  quest: QuestModel | null;
  onClose: () => void;
  onStartQuest: (quest: QuestModel) => void;
  onSelectSpot: (questId: string, spotId: string) => void;
  onToggleBookmark: (questId: string) => void;
}

/**
 * Strava-style bottom-to-top partial quest detail sheet with hero image on top,
 * quest badge, title, Start CTA, and full list of waypoints to visit.
 */
export function QuestDetailSheet({
  quest,
  onClose,
  onStartQuest,
  onSelectSpot,
  onToggleBookmark,
}: QuestDetailSheetProps): React.ReactElement {
  const insets = useSafeAreaInsets();
  const required = quest ? (quest.min_waypoints_required ?? quest.total_spots) : 0;
  const completed = quest ? required > 0 && quest.cleared_spots >= required : false;
  const started = quest ? quest.cleared_spots > 0 && !completed : false;

  return (
    <Modal
      visible={quest !== null}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable style={styles.scrim} onPress={onClose} />

        {quest ? (
          <View style={styles.sheetContainer}>
            {/* Hero Image Header */}
            <ImageBackground
              source={resolveQuestHeroImage(quest)}
              style={styles.heroImage}
              resizeMode="cover"
            >
              <View style={styles.heroScrim} />
              <View
                style={[
                  styles.heroControls,
                  { paddingTop: Math.max(12, insets.top > 0 ? 12 : 14) },
                ]}
              >
                <Pressable
                  onPress={onClose}
                  style={styles.heroCircleBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Close quest details"
                >
                  <ChevronLeft size={20} color={theme.colors.ink900} strokeWidth={2.1} />
                </Pressable>

                <Pressable
                  onPress={() => onToggleBookmark(quest.id)}
                  style={styles.heroCircleBtn}
                  accessibilityRole="button"
                  accessibilityLabel={quest.bookmarked ? 'Remove bookmark' : 'Bookmark quest'}
                >
                  <Bookmark
                    size={18}
                    color={quest.bookmarked ? theme.colors.accent : theme.colors.ink900}
                    fill={quest.bookmarked ? theme.colors.accent : 'transparent'}
                    strokeWidth={1.9}
                  />
                </Pressable>
              </View>
            </ImageBackground>

            {/* White Rounded Sheet Overlapping Hero Image */}
            <View style={[styles.bodySheet, { paddingBottom: Math.max(24, insets.bottom + 14) }]}>
              <View style={styles.grabber} />

              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}
              >
                <View style={styles.badgeWrap}>
                  <Badge
                    assetKey={quest.badge.asset_key ?? null}
                    name={quest.badge.name}
                    tier={resolveBadgeTier(quest.badge.tier ?? quest.badge.rarity, quest.difficulty)}
                    emblem={resolveBadgeEmblem(quest.badge.emblem_key ?? quest.badge.icon)}
                    state="earned"
                    size={64}
                    showLabel={false}
                  />
                </View>

                <Text style={styles.title}>{quest.title}</Text>

                {quest.subtitle || quest.description ? (
                  <Text style={styles.subtitle}>{quest.subtitle || quest.description}</Text>
                ) : null}

                <Pressable
                  onPress={() => {
                    onClose();
                    onStartQuest(quest);
                  }}
                  style={({ pressed }) => [
                    styles.primaryCta,
                    completed && styles.primaryCtaDone,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={completed ? 'Completed quest' : started ? 'Continue quest' : 'Start quest'}
                >
                  <Text style={[styles.primaryCtaText, completed && styles.primaryCtaTextDone]}>
                    {completed ? 'Completed' : started ? 'Continue Quest' : 'Start Quest'}
                  </Text>
                </Pressable>

                {/* Quest Details Section (no organizing club) */}
                <View style={styles.detailsSection}>
                  <Text style={styles.sectionTitle}>Quest details</Text>

                  <View style={styles.metaRow}>
                    <Trophy size={16} color={theme.colors.accent} strokeWidth={1.9} />
                    <Text style={styles.metaText}>
                      Earn the <Text style={styles.metaBold}>{quest.badge.name}</Text> badge
                    </Text>
                  </View>

                  <View style={styles.metaRow}>
                    <MapPin size={16} color={theme.colors.ink600} strokeWidth={1.9} />
                    <Text style={styles.metaText}>
                      {quest.region} · {quest.cleared_spots}/{quest.total_spots} checkpoints cleared
                    </Text>
                  </View>

                  <View style={styles.metaRow}>
                    <Clock size={16} color={theme.colors.ink600} strokeWidth={1.9} />
                    <Text style={styles.metaText}>
                      {quest.difficulty} · {quest.estimated_time}
                    </Text>
                  </View>
                </View>

                {/* All Locations / Waypoints to Visit */}
                <View style={styles.locationsSection}>
                  <Text style={styles.sectionTitle}>Locations to visit</Text>
                  <View style={styles.spotsList}>
                    {quest.spots.map((spot, idx) => (
                      <Pressable
                        key={spot.id}
                        onPress={() => {
                          onClose();
                          onSelectSpot(quest.id, spot.id);
                        }}
                        style={({ pressed }) => [styles.spotRow, pressed && styles.spotRowPressed]}
                        accessibilityRole="button"
                        accessibilityLabel={`Open waypoint ${spot.name}`}
                      >
                        <View
                          style={[
                            styles.spotMarker,
                            spot.cleared && styles.spotMarkerCleared,
                          ]}
                        >
                          {spot.cleared ? (
                            <Check size={12} color={theme.colors.textOnAccent} strokeWidth={2.5} />
                          ) : (
                            <Text style={styles.spotIndex}>{idx + 1}</Text>
                          )}
                        </View>
                        <View style={styles.spotCopy}>
                          <Text style={styles.spotName}>{spot.name}</Text>
                          <View style={styles.spotMetaLine}>
                            <Mountain size={12} color={theme.colors.ink400} strokeWidth={1.8} />
                            <Text style={styles.spotMeta}>
                              {spot.elevation_meters} m · +{spot.points} pts · {spot.radius_meters} m radius
                            </Text>
                          </View>
                        </View>
                        <ChevronRight size={16} color={theme.colors.ink400} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              </ScrollView>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: theme.colors.surfaceOverlay,
  },
  sheetContainer: {
    height: '86%',
    backgroundColor: theme.colors.canvas,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    overflow: 'hidden',
    ...theme.shadow.float,
  },
  heroImage: {
    height: 200,
    width: '100%',
  },
  heroScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(38, 38, 36, 0.28)',
  },
  heroControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  heroCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.glassFillElevated,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.card,
  },
  bodySheet: {
    flex: 1,
    marginTop: -24,
    backgroundColor: theme.colors.canvas,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  grabber: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.ink200,
    marginBottom: 14,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 20,
  },
  badgeWrap: {
    alignSelf: 'flex-start',
  },
  title: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 24,
    lineHeight: 28,
    letterSpacing: -0.4,
  },
  subtitle: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 14.5,
    lineHeight: 21,
  },
  primaryCta: {
    height: 48,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryCtaDone: {
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  primaryCtaText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textOnAccent,
    fontSize: 15,
  },
  primaryCtaTextDone: {
    color: theme.colors.ink600,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
  detailsSection: {
    gap: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.divider,
  },
  sectionTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 16.5,
    letterSpacing: -0.2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  metaText: {
    flex: 1,
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 13.5,
    lineHeight: 19,
  },
  metaBold: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
  },
  locationsSection: {
    gap: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.divider,
  },
  spotsList: {
    gap: 8,
  },
  spotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  spotRowPressed: {
    opacity: 0.85,
  },
  spotMarker: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: theme.colors.canvas,
    borderWidth: 1.5,
    borderColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotMarkerCleared: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent,
  },
  spotIndex: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.accent,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  spotCopy: {
    flex: 1,
    gap: 2,
  },
  spotName: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 14,
  },
  spotMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  spotMeta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
});
