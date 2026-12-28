import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { BadgeIcon } from '@/components/BadgeIcon';
import { theme } from '@/theme/tokens';
import { BadgeModel } from '@/types/domain';

type Rarity = BadgeModel['rarity'];

const RARITY_STYLES: Record<
  Rarity,
  {
    label: string;
    border: string;
    bg: string;
    iconColor: string;
    shimmer: boolean;
    stops: readonly [string, string, string];
  }
> = {
  common: {
    label: 'Standard',
    border: theme.colors.glassBorder,
    bg: theme.colors.surface,
    iconColor: theme.colors.textSecondary,
    shimmer: false,
    stops: [theme.colors.accent, theme.colors.surface, theme.colors.accent],
  },
  rare: {
    label: 'Rare',
    border: theme.colors.accentBorder,
    bg: theme.colors.surface,
    iconColor: theme.colors.accent,
    shimmer: true,
    stops: [theme.colors.accent, theme.colors.surface, theme.colors.accent],
  },
  summit: {
    label: 'Summit',
    border: theme.colors.accentBorder,
    bg: theme.colors.surface,
    iconColor: theme.colors.accent,
    shimmer: true,
    stops: [theme.colors.accent, theme.colors.surface, theme.colors.accent],
  },
  seasonal: {
    label: 'Seasonal',
    border: theme.colors.accentBorder,
    bg: theme.colors.surface,
    iconColor: theme.colors.accent,
    shimmer: true,
    stops: [theme.colors.accent, theme.colors.surface, theme.colors.accent],
  },
};

export function HolographicBadgeCard({
  badge,
  unlocked,
}: {
  badge: BadgeModel;
  unlocked: boolean;
}): React.ReactElement {
  const shimmerX = useRef(new Animated.Value(-1)).current;
  const spec = RARITY_STYLES[badge.rarity];

  useEffect(() => {
    if (!unlocked || !spec.shimmer) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerX, {
          toValue: 1,
          duration: badge.rarity === 'summit' ? 2200 : 3000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.delay(1400),
        Animated.timing(shimmerX, {
          toValue: -1,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [badge.rarity, shimmerX, spec.shimmer, unlocked]);

  const translateX = shimmerX.interpolate({
    inputRange: [-1, 1],
    outputRange: [-150, 150],
  });

  return (
    <View
      style={[
        styles.tile,
        unlocked
          ? { backgroundColor: spec.bg, borderColor: spec.border }
          : styles.tileLocked,
      ]}
    >
      {unlocked && spec.shimmer ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={`foil_${badge.id}`} x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor={spec.stops[0]} stopOpacity="0.16" />
                <Stop offset="0.5" stopColor={spec.stops[1]} stopOpacity="0.22" />
                <Stop offset="1" stopColor={spec.stops[2]} stopOpacity="0.16" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#foil_${badge.id})`} />
          </Svg>
          <Animated.View
            style={[
              styles.sheenBeam,
              { transform: [{ translateX }, { rotate: '22deg' }] },
            ]}
          />
        </View>
      ) : null}

      <View
        style={[
          styles.iconRing,
          unlocked
            ? { borderColor: spec.border, backgroundColor: theme.colors.accentSoft }
            : styles.iconRingLocked,
        ]}
      >
        <BadgeIcon
          name={badge.icon}
          size={20}
          color={unlocked ? spec.iconColor : theme.colors.textMuted}
        />
      </View>

      <Text style={[styles.name, !unlocked && { color: theme.colors.textMuted }]} numberOfLines={1}>
        {badge.name}
      </Text>

      <View
        style={[
          styles.rarityPill,
          unlocked && spec.shimmer && { borderColor: spec.border, backgroundColor: theme.colors.accentSoft },
        ]}
      >
        <Text
          style={[
            styles.rarityText,
            unlocked && spec.shimmer && { color: theme.colors.accent },
          ]}
        >
          {unlocked ? spec.label : 'Locked'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  tileLocked: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.glassBorderSubtle,
    opacity: 0.62,
  },
  sheenBeam: {
    position: 'absolute',
    top: -40,
    bottom: -40,
    left: '38%',
    width: 34,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  iconRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconRingLocked: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.glassBorderSubtle,
  },
  name: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
  },
  rarityPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  rarityText: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 9.5,
    fontWeight: '500',
    letterSpacing: 0.2,
  },
});
