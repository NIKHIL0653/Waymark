import React, { useEffect, useId, useRef } from 'react';
import {
  Animated,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import Svg, {
  ClipPath,
  Defs,
  G,
  Line,
  Path,
  Pattern,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { EASING_EMPHASIS, EASING_STANDARD, useReduceMotion } from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';

const AnimatedPath = Animated.createAnimatedComponent(Path);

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
  bronze: '#B4693D',
  silver: '#6B7280',
  gold: '#D97706',
  obsidian: '#111827',
  starter: '#8B7BEA',
  explorer: '#5848CC',
  summit: '#E08A1E',
  monster: '#D6453D',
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

export function resolveBadgeTier(rarityOrTier: string, difficulty?: string): BadgeTier {
  const key = rarityOrTier.toLowerCase();
  if (key === 'bronze' || key === 'silver' || key === 'gold' || key === 'obsidian') {
    return key;
  }
  const diff = (difficulty ?? '').toLowerCase();
  if (key === 'summit' || diff === 'extreme' || diff === 'challenging') return 'obsidian';
  if (key === 'rare' || diff === 'hard') return 'gold';
  if (key === 'seasonal' || diff === 'moderate') return 'silver';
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

/**
 * Geometry for viewBox="0 0 120 136":
 * - Rounded hexagon (14px corner feel via quadratic curves) for starter/explorer/summit.
 * - Shield with double ring for monster tier.
 */
const HEX_SHELL_PATH =
  'M 60 6 L 98 28 Q 108 34 108 46 L 108 78 Q 108 90 98 96 L 68 113 Q 60 118 52 113 L 22 96 Q 12 90 12 78 L 12 46 Q 12 34 22 28 Z';

const HEX_INSET_PATH =
  'M 60 13 L 93 32 Q 101 37 101 47 L 101 77 Q 101 87 93 92 L 66 107 Q 60 111 54 107 L 27 92 Q 19 87 19 77 L 19 47 Q 19 37 27 32 Z';

const HEX_OUTER_RING_PATH =
  'M 60 2 L 101 25.5 Q 112 32 112 45.5 L 112 78.5 Q 112 92 101 98.5 L 68 117 Q 60 122 52 117 L 19 98.5 Q 8 92 8 78.5 L 8 45.5 Q 8 32 19 25.5 Z';

const SHIELD_SHELL_PATH =
  'M 60 7 L 104 20 Q 110 22 110 29 L 110 62 Q 110 92 60 118 Q 10 92 10 62 L 10 29 Q 10 22 16 20 Z';

const SHIELD_INSET_PATH =
  'M 60 15 L 97 26 Q 102 28 102 34 L 102 61 Q 102 86 60 109 Q 18 86 18 61 L 18 34 Q 18 28 23 26 Z';

const SHIELD_DOUBLE_RING_PATH =
  'M 60 20 L 92 29.5 Q 96 31 96 36 L 96 60 Q 96 81 60 102 Q 24 81 24 60 L 24 36 Q 24 31 28 29.5 Z';

const SHIELD_OUTER_RING_PATH =
  'M 60 2.5 L 108 16.5 Q 115 19 115 27 L 115 62.5 Q 115 96 60 123 Q 5 96 5 62.5 L 5 27 Q 5 19 12 16.5 Z';

const SHELL_PERIMETER = 340;

function renderEmblem(emblem: BadgeEmblem, strokeColor: string): React.ReactElement {
  const strokeProps = {
    fill: 'none',
    stroke: strokeColor,
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  switch (emblem) {
    case 'summit':
      return (
        <>
          <Path d="M3 19 L9.5 7 L14 14 L16.5 10 L21 19 Z" {...strokeProps} />
          <Path d="M7.8 10.5 L9.5 11.8 L11.2 10.2" {...strokeProps} />
        </>
      );
    case 'switchbacks':
      return (
        <>
          <Path d="M5 19 H15 C18 19 18 14 15 14 H9 C6 14 6 9 9 9 H18" {...strokeProps} />
          <Path d="M15.5 6.5 L18.5 9 L15.5 11.5" {...strokeProps} />
        </>
      );
    case 'trailhead':
      return (
        <>
          <Path d="M12 3 V21" {...strokeProps} />
          <Path d="M12 5 H19 L17.5 8 L19 11 H12" {...strokeProps} />
          <Path d="M7 21 H17" {...strokeProps} />
        </>
      );
    case 'sunrise':
      return (
        <>
          <Path d="M4 17 H20" {...strokeProps} />
          <Path d="M8 17 A4 4 0 0 1 16 17" {...strokeProps} />
          <Path d="M12 7 V9.5 M6.5 10.5 L8.2 12.2 M17.5 10.5 L15.8 12.2" {...strokeProps} />
        </>
      );
    case 'footprint':
      return (
        <>
          <Path d="M9 13 C6.5 13 6 9.5 7.5 6.8 C8.8 4.4 12 4.6 12.2 7.5 C12.4 10.5 11 13 9 13 Z" {...strokeProps} />
          <Path d="M15.2 19.5 C13.5 19.5 13 17 14 15.2 C15 13.5 17.5 13.8 17.6 15.8 C17.7 17.8 16.8 19.5 15.2 19.5 Z" {...strokeProps} />
        </>
      );
    case 'squad':
      return (
        <>
          <Path d="M9 11 A3 3 0 1 0 9 5 A3 3 0 0 0 9 11 Z" {...strokeProps} />
          <Path d="M3.5 19 C3.8 15.8 6 14 9 14 C12 14 14.2 15.8 14.5 19" {...strokeProps} />
          <Path d="M16 11 A2.4 2.4 0 1 0 16 6.2" {...strokeProps} />
          <Path d="M17.2 14.2 C19.2 14.7 20.4 16.4 20.6 19" {...strokeProps} />
        </>
      );
    case 'streak':
      return (
        <Path
          d="M12 3 C13.5 7 18 9.2 18 14 A6 6 0 0 1 6 14 C6 11.4 7.4 9.3 8.8 8 C8.8 9.8 10 10.8 10.8 10.5 C10.6 7.8 11 5.2 12 3 Z"
          {...strokeProps}
        />
      );
  }
}

export function Badge({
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
  const uid = useId().replace(/:/g, '');
  const reduced = useReduceMotion();
  const tierColor = TIER_COLORS[tier];
  const clampedProgress = Math.max(0, Math.min(1, progress));
  const isMonster = tier === 'monster' || tier === 'obsidian';
  const isLocked = state === 'locked';
  const isUnlocking = state === 'unlocking';

  const shellPath = isMonster ? SHIELD_SHELL_PATH : HEX_SHELL_PATH;
  const insetPath = isMonster ? SHIELD_INSET_PATH : HEX_INSET_PATH;
  const outerRingPath = isMonster ? SHIELD_OUTER_RING_PATH : HEX_OUTER_RING_PATH;

  // Animation values
  const scaleAnim = useRef(new Animated.Value(isUnlocking && !reduced ? 0.6 : 1)).current;
  const opacityAnim = useRef(new Animated.Value(isUnlocking ? 0 : 1)).current;
  const ringOffsetAnim = useRef(new Animated.Value(isUnlocking && !reduced ? SHELL_PERIMETER : 0)).current;
  const glowOpacityAnim = useRef(new Animated.Value(isUnlocking && !reduced ? 0.35 : 0)).current;

  useEffect(() => {
    if (!isUnlocking) {
      scaleAnim.setValue(1);
      opacityAnim.setValue(1);
      ringOffsetAnim.setValue(0);
      glowOpacityAnim.setValue(0);
      return;
    }

    if (reduced) {
      scaleAnim.setValue(1);
      ringOffsetAnim.setValue(0);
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
    ringOffsetAnim.setValue(SHELL_PERIMETER);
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
      Animated.timing(ringOffsetAnim, {
        toValue: 0,
        duration: 600,
        delay: 200,
        easing: EASING_STANDARD,
        useNativeDriver: false,
      }),
      Animated.timing(glowOpacityAnim, {
        toValue: 0,
        duration: 1200,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
    ]).start();
  }, [glowOpacityAnim, isUnlocking, opacityAnim, reduced, ringOffsetAnim, scaleAnim]);

  const plateRaw = isLocked
    ? progressLabel || (progress > 0 ? `${Math.round(clampedProgress * 100)}%` : 'LOCKED')
    : name.split(' ').slice(0, 2).join(' ');
  const plateText = plateRaw.toUpperCase().slice(0, 12);

  const svgHeight = Math.round((size / 120) * 136);
  const emblemStroke = isLocked ? theme.colors.ink400 : tierColor;
  const lockedArcDash = `${Math.round(SHELL_PERIMETER * clampedProgress)} ${SHELL_PERIMETER}`;

  const progressText =
    progress !== undefined ? `, ${Math.round(clampedProgress * 100)}% progress` : '';
  const a11yLabel = `${name}, ${tier} tier badge, ${state}${isLocked ? progressText : ''}`;

  const rootStyle: ViewStyle = {
    width: size,
    alignItems: 'center',
    ...(Platform.OS === 'web' ? ({ '--tier': tierColor } as unknown as ViewStyle) : {}),
  };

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
          height: svgHeight,
          opacity: opacityAnim,
          transform: [{ scale: scaleAnim }],
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {/* Blurred tier glow for unlocking state */}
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

        <Svg width={size} height={svgHeight} viewBox="0 0 120 136">
          <Defs>
            <ClipPath id={`clip_${uid}`}>
              <Path d={shellPath} />
            </ClipPath>
            <Pattern
              id={`stripes_${uid}`}
              width="8"
              height="8"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <Line
                x1="0"
                y1="0"
                x2="0"
                y2="8"
                stroke={tierColor}
                strokeWidth="2.5"
                strokeOpacity="0.16"
              />
            </Pattern>
          </Defs>

          {/* Outer earned ring (1px purple-400) */}
          {state === 'earned' ? (
            <Path
              d={outerRingPath}
              fill="none"
              stroke={theme.colors.purple400}
              strokeWidth={1.25}
            />
          ) : null}

          {/* Locked progress arc around shell */}
          {isLocked ? (
            <>
              <Path
                d={outerRingPath}
                fill="none"
                stroke={theme.colors.ink200}
                strokeWidth={2}
              />
              {clampedProgress > 0 ? (
                <Path
                  d={outerRingPath}
                  fill="none"
                  stroke={tierColor}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeDasharray={lockedArcDash}
                />
              ) : null}
            </>
          ) : null}

          {/* Layer 1: Shell */}
          <Path
            d={shellPath}
            fill={isLocked ? theme.colors.ink100 : '#FFFFFF'}
            stroke={isLocked ? theme.colors.ink200 : tierColor}
            strokeWidth={isLocked ? 1 : 1.5}
          />

          {/* Layer 2: Field (tier color 10% + 45° stripes, clipped to shell; omitted when locked) */}
          {!isLocked ? (
            <G clipPath={`url(#clip_${uid})`}>
              <Rect x={0} y={0} width={120} height={136} fill={tierColor} fillOpacity={0.1} />
              <Rect x={0} y={0} width={120} height={136} fill={`url(#stripes_${uid})`} />
            </G>
          ) : null}

          {/* Layer 3: 2px inset ring (draws smoothly in unlocking state) */}
          {isUnlocking ? (
            <AnimatedPath
              d={insetPath}
              fill="none"
              stroke={tierColor}
              strokeWidth={2}
              strokeDasharray={`${SHELL_PERIMETER} ${SHELL_PERIMETER}`}
              strokeDashoffset={ringOffsetAnim}
            />
          ) : (
            <Path
              d={insetPath}
              fill="none"
              stroke={isLocked ? theme.colors.ink200 : tierColor}
              strokeWidth={2}
            />
          )}

          {/* Extra inner shield ring for monster tier */}
          {isMonster ? (
            <Path
              d={SHIELD_DOUBLE_RING_PATH}
              fill="none"
              stroke={isLocked ? theme.colors.ink200 : tierColor}
              strokeWidth={1.25}
              strokeOpacity={isLocked ? 0.6 : 0.45}
            />
          ) : null}

          {/* Layer 4: optional asset_key override or reusable 24-unit emblem scaled 2x */}
          {!assetKey ? (
            <G transform="translate(36, 36) scale(2)">{renderEmblem(emblem, emblemStroke)}</G>
          ) : null}

          {/* Top-right 14px lock glyph when locked */}
          {isLocked ? (
            <G transform="translate(91, 8)">
              <Rect
                x={0}
                y={0}
                width={20}
                height={20}
                rx={10}
                fill="#FFFFFF"
                stroke={theme.colors.ink200}
                strokeWidth={1}
              />
              <G transform="translate(3, 3)">
                <Path
                  d="M4.5 6.5 V4.8 A2.5 2.5 0 0 1 9.5 4.8 V6.5"
                  fill="none"
                  stroke={theme.colors.ink600}
                  strokeWidth={1.4}
                  strokeLinecap="round"
                />
                <Rect
                  x={3}
                  y={6.5}
                  width={8}
                  height={5.5}
                  rx={1.5}
                  fill={theme.colors.ink600}
                />
              </G>
            </G>
          ) : null}

          {/* Layer 5: Bottom plate only for locked progress (avoids clipped text on earned badges) */}
          {isLocked ? (
            <>
              <Rect
                x={14}
                y={104}
                width={92}
                height={22}
                rx={6}
                fill="#FFFFFF"
                stroke={theme.colors.ink200}
                strokeWidth={1}
              />
              <SvgText
                x={60}
                y={118}
                textAnchor="middle"
                fontSize={9}
                fontWeight="600"
                letterSpacing={0.6}
                fill={theme.colors.ink600}
              >
                {plateText}
              </SvgText>
            </>
          ) : null}
        </Svg>
        {assetKey ? (
          <Image
            source={{ uri: assetKey }}
            style={{
              position: 'absolute',
              width: Math.round(size * 0.44),
              height: Math.round(size * 0.44),
              borderRadius: Math.round(size * 0.08),
              opacity: isLocked ? 0.35 : 1,
            }}
            resizeMode="contain"
          />
        ) : null}
      </Animated.View>

      {showLabel ? (
        <Text style={styles.captionName} numberOfLines={2}>
          {name}
        </Text>
      ) : null}
    </View>
  );
}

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
  captionName: {
    marginTop: 6,
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink900,
    fontSize: 11.5,
    lineHeight: 15,
    textAlign: 'center',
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
