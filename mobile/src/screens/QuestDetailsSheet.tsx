import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowUpRight, Clock3, MapPin, X } from 'lucide-react-native';
import { BadgeIcon } from '@/components/BadgeIcon';
import { RouteSketch } from '@/components/ui/MagicUI';
import { Button, ProgressBar } from '@/components/ui/Primitives';
import { QuestModel, SpotModel } from '@/types/domain';
import { theme } from '@/theme/tokens';

function difficultyColor(difficulty: QuestModel['difficulty']): string {
  if (difficulty === 'Easy') return theme.colors.questEasy;
  if (difficulty === 'Moderate') return theme.colors.questDifficult;
  return theme.colors.questMonster;
}

export function QuestDetailsSheet({
  visible,
  quest,
  onClose,
  onSelectSpot,
}: {
  visible: boolean;
  quest: QuestModel | null;
  onClose: () => void;
  onSelectSpot: (questId: string, spotId: string) => void;
}): React.ReactElement | null {
  const insets = useSafeAreaInsets();
  if (!visible || !quest) return null;

  const nextSpot = quest.spots.find((spot) => !spot.cleared);
  const progress = quest.total_spots > 0 ? quest.cleared_spots / quest.total_spots : 0;

  const selectSpot = (spot: SpotModel) => {
    onSelectSpot(quest.id, spot.id);
    onClose();
  };

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss quest details" />
        <View style={[styles.sheet, { paddingBottom: Math.max(12, insets.bottom + 8) }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetEyebrow}>QUEST DETAILS</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close quest details">
              <X size={20} color={theme.colors.textPrimary} strokeWidth={1.8} />
            </Pressable>
          </View>

          <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <RouteSketch seed={quest.id} height={116} appearance="light" />
            <View style={styles.titleBlock}>
              <Text style={styles.title}>{quest.title}</Text>
              <Text style={styles.subtitle}>{quest.subtitle}</Text>
            </View>

            <View style={styles.locationLine}>
              <MapPin size={16} color={theme.colors.accent} strokeWidth={1.8} />
              <Text style={styles.locationText}>{quest.region}</Text>
            </View>
            <View style={styles.factsLine}>
              <Text style={[styles.fact, { color: difficultyColor(quest.difficulty), fontWeight: '700' }]}>{quest.difficulty}</Text>
              <Text style={styles.factDivider}>·</Text>
              <Clock3 size={14} color={theme.colors.textSecondary} strokeWidth={1.8} />
              <Text style={styles.fact}>{quest.estimated_time}</Text>
              <Text style={styles.factDivider}>·</Text>
              <Text style={styles.fact}>{quest.total_spots} checkpoints</Text>
            </View>

            <View style={styles.progressSection}>
              <View style={styles.progressHeader}>
                <Text style={styles.sectionTitle}>Quest progress</Text>
                <Text style={styles.fact}>{quest.cleared_spots} / {quest.total_spots}</Text>
              </View>
              <ProgressBar value={progress} />
            </View>

            <Text style={styles.sectionTitle}>Checkpoints</Text>
            <View style={styles.spotList}>
              {quest.spots.map((spot, index) => (
                <Pressable
                  key={spot.id}
                  onPress={() => selectSpot(spot)}
                  style={[styles.spotRow, index > 0 && styles.spotDivider]}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${spot.name}, worth ${spot.points} points`}
                >
                  <View style={[styles.spotMark, spot.cleared && styles.spotMarkDone]}>
                    <BadgeIcon name={spot.badge.icon} size={16} color={spot.cleared ? theme.colors.textOnAccent : theme.colors.accent} />
                  </View>
                  <View style={styles.spotCopy}>
                    <Text style={styles.spotName}>{spot.name}</Text>
                    <Text style={styles.spotMeta}>{spot.recommended_hours} · +{spot.points} pts</Text>
                    <Text style={styles.safetyNote}>{spot.safety_note}</Text>
                  </View>
                  <ArrowUpRight size={17} color={theme.colors.textMuted} strokeWidth={1.8} />
                </Pressable>
              ))}
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <Button
              label={nextSpot ? `Start checkpoint · +${nextSpot.points} pts` : 'Quest complete'}
              variant="accent"
              disabled={!nextSpot}
              onPress={() => nextSpot && selectSpot(nextSpot)}
              style={styles.startButton}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(23,26,24,0.38)' },
  sheet: {
    height: '82%',
    maxHeight: '88%',
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorder,
    paddingTop: 9,
  },
  sheetHandle: { width: 38, height: 4, backgroundColor: theme.colors.textMuted, opacity: 0.45, alignSelf: 'center', marginBottom: 8 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, minHeight: 38 },
  sheetEyebrow: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 10, letterSpacing: 1.1, fontWeight: '700' },
  sheetScroll: { flex: 1 },
  content: { paddingHorizontal: 18, paddingBottom: 20, gap: 15 },
  titleBlock: { gap: 6, paddingTop: 2 },
  title: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 24, lineHeight: 29, fontWeight: '800' },
  subtitle: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 14, lineHeight: 20 },
  locationLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  locationText: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, fontWeight: '600' },
  factsLine: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingBottom: 2 },
  fact: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 12 },
  factDivider: { color: theme.colors.textMuted, fontSize: 12 },
  progressSection: { gap: 8, paddingVertical: 11, borderTopWidth: 1, borderBottomWidth: 1, borderColor: theme.colors.glassBorderSubtle },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 15, fontWeight: '700' },
  spotList: { gap: 0 },
  spotRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  spotDivider: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  spotMark: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.accentSoft },
  spotMarkDone: { backgroundColor: theme.colors.accent },
  spotCopy: { flex: 1, gap: 2 },
  spotName: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, fontWeight: '600' },
  spotMeta: { color: theme.colors.accent, fontFamily: theme.font.family, fontSize: 11, fontWeight: '600' },
  safetyNote: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 11, lineHeight: 16 },
  footer: { paddingHorizontal: 18, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  startButton: { height: 50 },
});
