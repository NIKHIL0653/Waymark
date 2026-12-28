import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BadgeIcon } from '@/components/BadgeIcon';
import { theme } from '@/theme/tokens';
import { BadgeModel } from '@/types/domain';

const RARITY_LABELS: Record<BadgeModel['rarity'], string> = {
  common: 'STANDARD',
  rare: 'RARE',
  summit: 'SUMMIT',
  seasonal: 'SEASONAL',
};

export function HolographicBadgeCard({
  badge,
  unlocked,
}: {
  badge: BadgeModel;
  unlocked: boolean;
}): React.ReactElement {
  return (
    <View style={styles.tile} accessibilityLabel={`${badge.name}, ${unlocked ? 'earned' : 'locked'}`}>
      <View style={[styles.stamp, unlocked ? styles.stampEarned : styles.stampLocked]}>
        <BadgeIcon name={badge.icon} size={28} color={unlocked ? theme.colors.accent : theme.colors.textMuted} />
      </View>
      <Text style={[styles.name, !unlocked && styles.lockedText]} numberOfLines={2}>{badge.name}</Text>
      <Text style={styles.subtitle} numberOfLines={2}>{badge.subtitle}</Text>
      <Text style={[styles.rarity, unlocked && styles.rarityEarned]}>{unlocked ? RARITY_LABELS[badge.rarity] : 'LOCKED'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { width: '48%', alignItems: 'flex-start', gap: 5, paddingBottom: 16 },
  stamp: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  stampEarned: { backgroundColor: theme.colors.accentSoft, borderWidth: 1, borderColor: theme.colors.accentBorder },
  stampLocked: { backgroundColor: theme.colors.surfaceMuted, borderWidth: 1, borderColor: theme.colors.glassBorderSubtle },
  name: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, lineHeight: 18, fontWeight: '700' },
  subtitle: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 12, lineHeight: 17 },
  rarity: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 9, fontWeight: '700', letterSpacing: 0.8, marginTop: 2 },
  rarityEarned: { color: theme.colors.accent },
  lockedText: { color: theme.colors.textMuted },
});
