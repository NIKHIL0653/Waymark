import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Lock } from 'lucide-react-native';
import { BadgeIcon } from '@/components/BadgeIcon';
import { BadgeUnlockGlow } from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';
import { BadgeModel } from '@/types/domain';

const RING_SIZE = 64;
const STROKE = 3;
const RADIUS = (RING_SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * Earned: full color badge with purple ring (+ single unlock scale 0.6->1 & glow).
 * Locked: desaturated with progress ring and lock glyph.
 */
export function HolographicBadgeCard({
  badge,
  unlocked,
  progress = 0,
}: {
  badge: BadgeModel;
  unlocked: boolean;
  progress?: number;
}): React.ReactElement {
  const clamped = Math.max(0, Math.min(1, progress));
  const strokeDashoffset = CIRCUMFERENCE * (1 - clamped);
  const badgeColor = badge.accent_color || theme.colors.purple500;

  return (
    <BadgeUnlockGlow active={unlocked} style={styles.flexItem}>
      <View style={[styles.tile, unlocked ? styles.tileEarned : styles.tileLocked]}>
        <View style={styles.ringWrap}>
          <Svg width={RING_SIZE} height={RING_SIZE} style={styles.ringSvg}>
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              stroke={unlocked ? theme.colors.purple500 : theme.colors.ink200}
              strokeWidth={STROKE}
              fill="none"
            />
            {!unlocked && clamped > 0 ? (
              <Circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RADIUS}
                stroke={theme.colors.purple500}
                strokeWidth={STROKE}
                fill="none"
                strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                rotation="-90"
                origin={`${RING_SIZE / 2}, ${RING_SIZE / 2}`}
              />
            ) : null}
          </Svg>

          <View
            style={[
              styles.iconDisc,
              unlocked
                ? { backgroundColor: theme.colors.purple50 }
                : { backgroundColor: theme.colors.ink100 },
            ]}
          >
            <BadgeIcon
              name={badge.icon}
              size={24}
              color={unlocked ? badgeColor : theme.colors.ink400}
            />
          </View>

          {!unlocked ? (
            <View style={styles.lockPill}>
              <Lock size={10} color={theme.colors.ink600} strokeWidth={2.2} />
            </View>
          ) : null}
        </View>

        <Text
          style={[styles.name, !unlocked && styles.nameLocked]}
          numberOfLines={1}
        >
          {badge.name}
        </Text>
        <Text style={styles.meta} numberOfLines={2}>
          {unlocked ? badge.subtitle : `${Math.round(clamped * 100)}% complete`}
        </Text>
      </View>
    </BadgeUnlockGlow>
  );
}

const styles = StyleSheet.create({
  flexItem: {
    width: '48%',
  },
  tile: {
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    padding: 14,
    alignItems: 'center',
    gap: 8,
    minHeight: 148,
    justifyContent: 'center',
  },
  tileEarned: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.purple200,
    ...theme.shadow.card,
  },
  tileLocked: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.ink200,
    opacity: 0.78,
  },
  ringWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringSvg: {
    position: 'absolute',
  },
  iconDisc: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockPill: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 13,
    textAlign: 'center',
  },
  nameLocked: {
    color: theme.colors.ink600,
  },
  meta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 11.5,
    textAlign: 'center',
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
  },
});
