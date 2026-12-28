import React from 'react';
import { Modal, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Share2, X } from 'lucide-react-native';
import { BadgeIcon } from '@/components/BadgeIcon';
import { Button } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { theme } from '@/theme/tokens';

const CARD_PATH = 'M -20 420 C 90 340, 30 180, 175 150 C 290 125, 250 -10, 340 -40';

/**
 * 9:16 privacy-safe share card (zero exact GPS or timestamps).
 * Uses native Share sheet so users can post directly to Instagram Stories, WhatsApp, or X.
 */
export function ShareCardModal({
  visible,
  displayName,
  handle,
  macroRegion,
  totalPoints,
  explorerLevel,
  streakWeeks,
  badgeName,
  badgeIcon,
  onClose,
}: {
  visible: boolean;
  displayName: string;
  handle: string;
  macroRegion: string;
  totalPoints: number;
  explorerLevel: number;
  streakWeeks: number;
  badgeName: string | null;
  badgeIcon: string | null;
  onClose: () => void;
}): React.ReactElement {
  const { showToast } = useToast();

  const handleShare = async () => {
    const headline = badgeName
      ? `Unlocked ${badgeName} on Waymark`
      : `Level ${explorerLevel} Explorer on Waymark`;
    const message = [
      headline,
      `${displayName} (@${handle}) · ${macroRegion}`,
      `${totalPoints.toLocaleString()} pts · ${streakWeeks}-week streak`,
      'Exact GPS kept private.',
    ].join('\n');
    try {
      await Share.share({ message });
    } catch {
      showToast({ kind: 'error', title: 'Could not open share sheet' });
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.topRow}>
          <Text style={styles.topTitle}>Share Card (9:16)</Text>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close share card"
          >
            <X size={20} color="#FFFFFF" strokeWidth={2.2} />
          </Pressable>
        </View>

        <View style={styles.card}>
          <Svg
            viewBox="0 0 320 568"
            style={StyleSheet.absoluteFill}
            preserveAspectRatio="xMidYMid slice"
            pointerEvents="none"
          >
            <Path
              d={CARD_PATH}
              fill="none"
              stroke={theme.colors.accent}
              strokeWidth={24}
              strokeLinecap="round"
              opacity={0.07}
            />
          </Svg>

          <View style={styles.cardTop}>
            <Text style={styles.brand}>WAYMARK</Text>
            <Text style={styles.regionPill}>{macroRegion}</Text>
          </View>

          <View style={styles.cardCenter}>
            <View style={styles.badgeRing}>
              <BadgeIcon name={badgeIcon ?? 'compass'} size={36} color={theme.colors.accent} />
            </View>
            <Text style={styles.cardHeadline} numberOfLines={2}>
              {badgeName ?? `Level ${explorerLevel} Explorer`}
            </Text>
            <Text style={styles.cardHandle}>
              {displayName} · @{handle}
            </Text>
          </View>

          <View style={styles.cardStats}>
            <View style={styles.statCell}>
              <Text style={styles.statVal}>{totalPoints.toLocaleString()}</Text>
              <Text style={styles.statLbl}>POINTS</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Text style={styles.statVal}>Lv {explorerLevel}</Text>
              <Text style={styles.statLbl}>LEVEL</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Text style={styles.statVal}>{streakWeeks}w</Text>
              <Text style={styles.statLbl}>STREAK</Text>
            </View>
          </View>

          <Text style={styles.privacyFoot}>GPS hidden · Verified on Waymark</Text>
        </View>

        <View style={styles.actions}>
          <Button label="Share Card" variant="accent" onPress={() => void handleShare()} />
          <View style={styles.shareHint}>
            <Share2 size={14} color="rgba(255,255,255,0.75)" />
            <Text style={styles.shareHintText}>Opens iOS / Android share sheet</Text>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(9,9,11,0.96)',
    paddingHorizontal: 20,
    paddingTop: 52,
    paddingBottom: 32,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topRow: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 300,
    aspectRatio: 9 / 16,
    backgroundColor: '#111216',
    borderRadius: 24,
    padding: 20,
    justifyContent: 'space-between',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', letterSpacing: 1.5 },
  regionPill: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  cardCenter: { alignItems: 'center', gap: 10 },
  badgeRing: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: '#111111',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeadline: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  cardHandle: { color: 'rgba(255,255,255,0.78)', fontSize: 13, fontWeight: '600' },
  cardStats: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  statCell: { alignItems: 'center', flex: 1 },
  statVal: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLbl: { color: 'rgba(255,255,255,0.62)', fontSize: 10, fontWeight: '700', letterSpacing: 0.8, marginTop: 2 },
  statDivider: { width: 1, height: 26, backgroundColor: 'rgba(255,255,255,0.16)' },
  privacyFoot: { color: 'rgba(255,255,255,0.55)', fontSize: 11, textAlign: 'center', fontWeight: '500' },
  actions: { width: '100%', maxWidth: 420, gap: 10 },
  shareHint: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  shareHintText: { color: 'rgba(255,255,255,0.7)', fontSize: 12 },
});
