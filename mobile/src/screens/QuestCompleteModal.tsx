import React, { useState } from 'react';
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
import { Check, X } from 'lucide-react-native';
import { LiveMapView, MapCheckpoint, MapPoint } from '@/components/ui/LiveMapView';
import { Badge, BadgeEmblem, BadgeTier } from '@/components/Badge';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

export function QuestCompleteModal({
  visible,
  questTitle,
  badgeName,
  badgeTier = 'explorer',
  badgeEmblem = 'trailhead',
  distanceKm,
  durationText,
  checkpointsCount,
  totalPoints,
  routePoints,
  checkpoints,
  snaps,
  publishing = false,
  onPublish,
  onClose,
}: {
  visible: boolean;
  questTitle: string;
  badgeName: string;
  badgeTier?: BadgeTier;
  badgeEmblem?: BadgeEmblem;
  distanceKm: number;
  durationText: string;
  checkpointsCount: number;
  totalPoints: number;
  routePoints: MapPoint[];
  checkpoints: MapCheckpoint[];
  snaps: string[];
  publishing?: boolean;
  onPublish: (caption: string) => void | Promise<void>;
  onClose: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const [caption, setCaption] = useState('');

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          styles.root,
          {
            paddingTop: Math.max(16, insets.top + 8),
            paddingBottom: Math.max(20, insets.bottom + 12),
          },
        ]}
      >
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.checkCircle}>
              <Check size={15} color={theme.colors.textOnAccent} strokeWidth={2.6} />
            </View>
            <Text style={styles.headerTitle}>Quest complete</Text>
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <X size={18} color={theme.colors.ink900} strokeWidth={2} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <View style={styles.mapCard}>
            <LiveMapView
              points={routePoints}
              checkpoints={checkpoints}
              interactive={false}
              showFinishPin
              strokeColor={theme.colors.purple500}
              height={260}
            />
          </View>

          <View style={styles.heroRow}>
            <Badge
              name={badgeName}
              tier={badgeTier}
              emblem={badgeEmblem}
              state="unlocking"
              size={64}
            />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.eyebrow}>ALL CHECKPOINTS VERIFIED</Text>
              <Text style={styles.questTitle}>{questTitle}</Text>
              <Text style={styles.meta}>Unlocked {badgeName} · +{totalPoints} pts</Text>
            </View>
          </View>

          <View style={styles.statStrip}>
            <View style={styles.statCell}>
              <Text style={styles.eyebrow}>DISTANCE</Text>
              <Text style={styles.statVal}>{distanceKm.toFixed(2)} km</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Text style={styles.eyebrow}>DURATION</Text>
              <Text style={styles.statVal}>{durationText}</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Text style={styles.eyebrow}>STOPS</Text>
              <Text style={styles.statVal}>
                {checkpointsCount}/{checkpointsCount}
              </Text>
            </View>
          </View>

          {snaps.length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text style={styles.eyebrow}>CAPTURED PHOTOS</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.snapsRow}>
                {snaps.map((uri, idx) => (
                  <Image key={idx} source={{ uri }} style={styles.snapImg} resizeMode="cover" />
                ))}
              </ScrollView>
            </View>
          ) : null}

          <InputField
            label="Add a caption"
            placeholder="Completed the full loop across Picnic Garden..."
            value={caption}
            onChangeText={setCaption}
            multiline
            style={{ height: 84, textAlignVertical: 'top', paddingTop: 12 }}
          />

          <Button
            label={publishing ? 'Posting...' : 'Post to feed'}
            loading={publishing}
            onPress={() => void onPublish(caption.trim())}
          />
          <Button
            label="Done without posting"
            variant="ghost"
            onPress={onClose}
          />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.colors.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 22,
    fontWeight: '500',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { paddingHorizontal: 20, paddingBottom: 32, gap: 18 },
  mapCard: {
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    backgroundColor: theme.colors.ink100,
  },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  eyebrow: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink400,
    fontSize: 11,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
  },
  questTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 22,
    fontWeight: '500',
  },
  meta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 13,
  },
  statStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.ink200,
  },
  statCell: { flex: 1, gap: 2 },
  statDivider: { width: 1, height: 34, backgroundColor: theme.colors.ink200, marginHorizontal: 8 },
  statVal: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 18,
    fontVariant: ['tabular-nums'],
  },
  snapsRow: { gap: 10 },
  snapImg: {
    width: 116,
    height: 116,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
  },
});
