import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { EASING_EMPHASIS, EASING_STANDARD, useReduceMotion } from '@/components/ui/MotionPrimitives';
import { BadgeIcon } from '@/components/BadgeIcon';
import { theme } from '@/theme/tokens';

export type BadgeTier = 'bronze' | 'silver' | 'gold' | 'obsidian' | 'starter' | 'explorer' | 'summit' | 'monster';
export type BadgeEmblem =
  | 'summit'
  | 'switchbacks'
  | 'trailhead'
  | 'sunrise'
  | 'footprint'
  | 'squad'
  | 'streak';
export type BadgeState = 'earned' | 'locked' | 'unlocking';
export type BadgeSize = 64 | 96 | 120;

export const TIER_COLORS: Record<BadgeTier, string> = {
  bronze: theme.colors.badge.bronze,
  silver: theme.colors.badge.silver,
  gold: theme.colors.badge.gold,
  obsidian: theme.colors.badge.obsidian,
  starter: theme.colors.badge.bronze,
  explorer: theme.colors.badge.silver,
  summit: theme.colors.badge.gold,
  monster: theme.colors.badge.obsidian,
};

const BADGE_ARTWORK: Record<BadgeTier, number> = {
  bronze: require('../../assets/badges/badge-rookie.webp'),
  starter: require('../../assets/badges/badge-rookie.webp'),
  silver: require('../../assets/badges/badge-explorer.webp'),
  explorer: require('../../assets/badges/badge-explorer.webp'),
  gold: require('../../assets/badges/badge-master.webp'),
  summit: require('../../assets/badges/badge-master.webp'),
  obsidian: require('../../assets/badges/badge-monster.webp'),
  monster: require('../../assets/badges/badge-monster.webp'),
};

/** Single source of truth mapping backend badge emblem_key/icon to visual SVG emblem. */
export function resolveBadgeEmblem(icon: string): BadgeEmblem {
  const n = icon.toLowerCase();
  if (n.includes('mountain') || n.includes('summit') || n.includes('peak')) return 'summit';
  if (n.includes('route') || n.includes('path') || n.includes('switch')) return 'switchbacks';
  if (n.includes('flag') || n.includes('gate') || n.includes('trail') || n.includes('pin')) return 'trailhead';
  if (n.includes('sun') || n.includes('dawn') || n.includes('morning')) return 'sunrise';
  if (n.includes('user') || n.includes('squad') || n.includes('group')) return 'squad';
  if (n.includes('flame') || n.includes('streak') || n.includes('fire')) return 'streak';
  return 'footprint';
}

export function resolveBadgeTier(tierOrRarity: string): BadgeTier {
  const key = tierOrRarity.toLowerCase();
  if (key === 'bronze' || key === 'silver' || key === 'gold' || key === 'obsidian') {
    return key;
  }
  if (key === 'summit' || key === 'monster') return 'obsidian';
  if (key === 'rare') return 'gold';
  if (key === 'seasonal' || key === 'explorer') return 'silver';
  return 'bronze';
}

export interface BadgeProps {
  name: string;
  tier: BadgeTier;
  emblem: BadgeEmblem;
  assetKey?: string | null;
  state: BadgeState;
  progress?: number;
  progressLabel?: string;
  size?: BadgeSize;
  showLabel?: boolean;
  style?: ViewStyle;
}

export const Badge = React.memo(function Badge({
  name,
  tier,
  emblem,
  assetKey,
  state,
  progress = 0,
  progressLabel,
  size = 96,
  showLabel = true,
  style,
}: BadgeProps): React.ReactElement {
  const reduced = useReduceMotion();
  const tierColor = TIER_COLORS[tier];
  const clampedProgress = Math.max(0, Math.min(1, progress));
  const isLocked = state === 'locked';
  const isUnlocking = state === 'unlocking';

  const scaleAnim = useRef(new Animated.Value(isUnlocking && !reduced ? 0.6 : 1)).current;
  const opacityAnim = useRef(new Animated.Value(isUnlocking ? 0 : 1)).current;
  const glowOpacityAnim = useRef(new Animated.Value(isUnlocking && !reduced ? 0.35 : 0)).current;

  useEffect(() => {
    if (!isUnlocking) {
      scaleAnim.setValue(1);
      opacityAnim.setValue(1);
      glowOpacityAnim.setValue(0);
      return;
    }

    if (reduced) {
      scaleAnim.setValue(1);
      glowOpacityAnim.setValue(0);
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 120,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }).start();
      return;
    }

    scaleAnim.setValue(0.6);
    opacityAnim.setValue(0);
    glowOpacityAnim.setValue(0.35);

    Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 240,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
      Animated.timing(scaleAnim, {
        toValue: 1,
        duration: 400,
        easing: EASING_EMPHASIS,
        useNativeDriver: true,
      }),
      Animated.timing(glowOpacityAnim, {
        toValue: 0,
        duration: 1200,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
    ]).start();
  }, [glowOpacityAnim, isUnlocking, opacityAnim, reduced, scaleAnim]);

  const plateRaw = isLocked
    ? progressLabel || (progress > 0 ? `${Math.round(clampedProgress * 100)}%` : 'LOCKED')
    : name.split(' ').slice(0, 2).join(' ');
  const plateText = plateRaw.toUpperCase().slice(0, 12);

  const progressText =
    progress !== undefined ? `, ${Math.round(clampedProgress * 100)}% progress` : '';
  const a11yLabel = `${name}, ${tier} tier badge, ${state}${isLocked ? progressText : ''}`;

  const rootStyle: ViewStyle = {
    width: size,
    alignItems: 'center',
    ...(Platform.OS === 'web' ? ({ '--tier': tierColor } as unknown as ViewStyle) : {}),
  };

  const customImageSource = assetKey ? { uri: assetKey } : BADGE_ARTWORK[tier];
  const hasCustomImage = Boolean(customImageSource);

  return (
    <View
      style={[rootStyle, style]}
      accessibilityRole="image"
      accessibilityLabel={a11yLabel}
      {...(Platform.OS === 'web' ? { role: 'img', 'aria-label': a11yLabel } : {})}
    >
      <Animated.View
        style={{
          width: size,
          height: size,
          opacity: opacityAnim,
          transform: [{ scale: scaleAnim }],
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {isUnlocking ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.glowLayer,
              {
                backgroundColor: tierColor,
                opacity: glowOpacityAnim,
                borderRadius: size / 2,
              },
            ]}
          />
        ) : null}

        <Image
          source={customImageSource}
          style={{
            width: Math.round(size * 1.18),
            height: Math.round(size * 1.18),
            opacity: isLocked ? 0.35 : 1,
          }}
          resizeMode="contain"
        />

        {!hasCustomImage ? (
          <View
            pointerEvents="none"
            style={[
              styles.emblemOverlay,
              {
                opacity: isLocked ? 0.45 : 1,
              },
            ]}
          >
            <BadgeIcon
              name={emblem}
              size={Math.round(size * 0.3)}
              color={tier === 'obsidian' ? theme.colors.canvas : tierColor}
            />
          </View>
        ) : null}

        {isLocked ? (
          <View style={styles.lockedPill}>
            <Text style={styles.lockedPillText}>{plateText}</Text>
          </View>
        ) : null}
      </Animated.View>

      {showLabel ? (
        <Text style={styles.captionName} numberOfLines={2}>
          {name}
        </Text>
      ) : null}
    </View>
  );
});

/**
 * BadgeGrid: 3 columns on mobile with 16px gaps.
 */
export function BadgeGrid({
  badges,
  size = 96,
}: {
  badges: ReadonlyArray<BadgeProps>;
  size?: BadgeSize;
}): React.ReactElement {
  return (
    <View style={styles.grid}>
      {badges.map((badge) => (
        <View key={`${badge.name}_${badge.tier}_${badge.state}`} style={styles.gridCell}>
          <Badge {...badge} size={size} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  glowLayer: {
    position: 'absolute',
    width: '92%',
    height: '86%',
    ...(Platform.OS === 'web' ? ({ filter: 'blur(14px)' } as unknown as ViewStyle) : {}),
  },
  emblemOverlay: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captionName: {
    marginTop: 6,
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink900,
    fontSize: 11.5,
    lineHeight: 15,
    textAlign: 'center',
  },
  lockedPill: {
    position: 'absolute',
    bottom: 2,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  lockedPillText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink600,
    fontSize: 9,
    letterSpacing: 0.5,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -8,
    rowGap: 16,
  },
  gridCell: {
    width: '33.3333%',
    paddingHorizontal: 8,
    alignItems: 'center',
  },
});
