import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { BadgeIcon } from '@/components/BadgeIcon';
import { theme } from '@/theme/tokens';
import { BadgeModel } from '@/types/domain';

type BadgeRarity = BadgeModel['rarity'];

const BADGE_TIERS: Record<BadgeRarity, { label: string; color: string; softColor: string; holographic: boolean }> = {
  common: { label: 'EASY', color: theme.colors.questEasy, softColor: theme.colors.questEasySoft, holographic: false },
  rare: { label: 'DIFFICULT', color: theme.colors.questDifficult, softColor: theme.colors.questDifficultSoft, holographic: false },
  summit: { label: 'MONSTER', color: theme.colors.questMonster, softColor: theme.colors.questMonsterSoft, holographic: true },
  seasonal: { label: 'SEASONAL', color: theme.colors.questMonster, softColor: theme.colors.questMonsterSoft, holographic: true },
};

export function HolographicBadgeCard({
  badge,
  unlocked,
}: {
  badge: BadgeModel;
  unlocked: boolean;
}): React.ReactElement {
  const shine = useRef(new Animated.Value(0)).current;
  const tier = BADGE_TIERS[badge.rarity];
  const edgeColor = shine.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [tier.color, '#FFFFFF', tier.color],
  });

  useEffect(() => {
    if (!tier.holographic) return;
    const sweep = Animated.loop(
      Animated.sequence([
        Animated.timing(shine, { toValue: 1, duration: 1150, easing: Easing.inOut(Easing.ease), useNativeDriver: false }),
        Animated.timing(shine, { toValue: 0, duration: 1150, easing: Easing.inOut(Easing.ease), useNativeDriver: false }),
      ]),
    );
    sweep.start();
    return () => sweep.stop();
  }, [shine, tier.holographic]);

  return (
    <View style={[styles.tile, !unlocked && styles.lockedTile]} accessibilityLabel={`${badge.name}, ${tier.label.toLowerCase()} badge${unlocked ? ', earned' : ', locked'}`}>
      <View style={[styles.stamp, { backgroundColor: tier.softColor, borderColor: tier.color }]}>
        <BadgeIcon name={badge.icon} size={30} color={tier.color} />
        {tier.holographic ? <Animated.View pointerEvents="none" style={[styles.holoEdge, { borderColor: edgeColor }]} /> : null}
      </View>
      <Text style={[styles.name, !unlocked && styles.lockedText]} numberOfLines={2}>{badge.name}</Text>
      <Text style={styles.subtitle} numberOfLines={2}>{badge.subtitle}</Text>
      <Text style={[styles.tier, { color: tier.color }]}>{unlocked ? tier.label : `LOCKED · ${tier.label}`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { width: '48%', alignItems: 'flex-start', gap: 5, paddingBottom: 15 },
  lockedTile: { opacity: 0.62 },
  stamp: { position: 'relative', width: 68, height: 68, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, marginBottom: 4 },
  holoEdge: { ...StyleSheet.absoluteFillObject, borderWidth: 2.5 },
  name: { color: theme.colors.textPrimary, fontFamily: theme.font.family, fontSize: 14, lineHeight: 18, fontWeight: '700' },
  subtitle: { color: theme.colors.textSecondary, fontFamily: theme.font.family, fontSize: 12, lineHeight: 17 },
  tier: { fontFamily: theme.font.family, fontSize: 9, fontWeight: '800', letterSpacing: 0.8, marginTop: 2 },
  lockedText: { color: theme.colors.textMuted },
});
