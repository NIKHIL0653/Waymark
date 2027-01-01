import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ArrowLeft, ArrowRight, Flame, X } from 'lucide-react-native';
import { BadgeIcon } from '@/components/BadgeIcon';
import { theme } from '@/theme/tokens';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const SWEEP_PATH = 'M -180 740 Q 200 -640 580 740';
const SWEEP_LENGTH = 1700;

function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduced(enabled);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return reduced;
}

/**
 * Adapts open-ui Strava 1732845544 (Save Activity Morph Path Animation).
 * Sweeps a trail-orange GPS ribbon across a dark celebration surface after a verified save.
 */
export function CheckInCelebrationOverlay({
  visible,
  spotName,
  badgeName,
  badgeIcon,
  pointsEarned,
  onDone,
}: {
  visible: boolean;
  spotName: string;
  badgeName: string;
  badgeIcon: string;
  pointsEarned: number;
  onDone: () => void;
}): React.ReactElement | null {
  const reducedMotion = useReduceMotion();
  const fade = useRef(new Animated.Value(0)).current;
  const pathOffset = useRef(new Animated.Value(SWEEP_LENGTH)).current;
  const contentScale = useRef(new Animated.Value(0.92)).current;
  useEffect(() => {
    if (!visible) return;
    if (reducedMotion) {
      fade.setValue(1);
      pathOffset.setValue(0);
      contentScale.setValue(1);
      return;
    }

    fade.setValue(0);
    pathOffset.setValue(SWEEP_LENGTH);
    contentScale.setValue(0.94);
    const animation = Animated.parallel([
      Animated.timing(fade, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(pathOffset, {
        toValue: 0,
        duration: 1050,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.spring(contentScale, {
        toValue: 1,
        tension: 65,
        friction: 9,
        useNativeDriver: true,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [contentScale, fade, pathOffset, reducedMotion, visible]);

  if (!visible) return null;

  return (
    <Animated.View style={[styles.celebRoot, { opacity: fade }]}>
      <Svg
        viewBox="0 0 400 700"
        style={StyleSheet.absoluteFill}
        preserveAspectRatio="xMidYMid slice"
        pointerEvents="none"
      >
        <AnimatedPath
          d={SWEEP_PATH}
          fill="none"
          stroke={theme.colors.accent}
          strokeWidth={42}
          strokeLinecap="round"
          strokeOpacity={0.95}
          strokeDasharray={SWEEP_LENGTH}
          strokeDashoffset={pathOffset}
        />
      </Svg>

      <Pressable
        style={styles.celebPress}
        onPress={onDone}
        accessibilityRole="button"
        accessibilityLabel={`Spot cleared: ${spotName}. Earned ${pointsEarned} points. Tap to close.`}
      >
        <Animated.View
          style={[styles.celebCenter, { transform: [{ scale: contentScale }] }]}
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.celebEyebrow}>QUEST COMPLETE</Text>
          <Text style={styles.celebHeadline}>Nice work!</Text>
          <Text style={styles.celebSub} numberOfLines={2}>{spotName}</Text>
          <View style={styles.celebPointsRow}>
            <Text style={styles.celebPoints}>+{pointsEarned}</Text>
            <Text style={styles.celebPointsLabel}>POINTS</Text>
          </View>
          <View style={styles.celebBadgeLine}>
            <View style={styles.celebBadgeMark}>
              <BadgeIcon name={badgeIcon} size={18} color={theme.colors.surface} />
            </View>
            <Text style={styles.celebBadgeName}>{badgeName}</Text>
          </View>
          <Text style={styles.celebContinue}>CONTINUE</Text>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Adapts open-ui Strava 1516094944 (Year in Sports Review Story Interaction Sequence).
 * Vertical tap-driven story modal with segmented progress bars and a full-bleed streak flame card.
 */
export function RecapStoryModal({
  visible,
  displayName,
  macroRegion,
  totalPoints,
  explorerLevel,
  streakWeeks,
  badgesCount,
  snapsCount,
  latestBadgeName,
  latestBadgeIcon,
  onClose,
}: {
  visible: boolean;
  displayName: string;
  macroRegion: string;
  totalPoints: number;
  explorerLevel: number;
  streakWeeks: number;
  badgesCount: number;
  snapsCount: number;
  latestBadgeName: string | null;
  latestBadgeIcon: string | null;
  onClose: () => void;
}): React.ReactElement {
  const reducedMotion = useReduceMotion();
  const [index, setIndex] = useState(0);
  const totalSlides = 4;
  const slideAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (visible) setIndex(0);
  }, [visible]);

  useEffect(() => {
    if (!visible || reducedMotion) {
      slideAnim.setValue(1);
      return;
    }
    slideAnim.setValue(0);
    Animated.timing(slideAnim, {
      toValue: 1,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [index, reducedMotion, slideAnim, visible]);

  const goPrev = () => setIndex((i) => Math.max(0, i - 1));
  const goNext = () => {
    if (index >= totalSlides - 1) {
      onClose();
      return;
    }
    setIndex((i) => i + 1);
  };

  const isFlameSlide = index === 2;

  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={[styles.storyRoot, isFlameSlide && { backgroundColor: theme.colors.accent }]}>
        {/* Decorative sweeping route ribbon on non-flame slides */}
        {!isFlameSlide ? (
          <Svg
            viewBox="0 0 400 700"
            style={StyleSheet.absoluteFill}
            preserveAspectRatio="xMidYMid slice"
            pointerEvents="none"
          >
            <Path
              d={SWEEP_PATH}
              fill="none"
              stroke={theme.colors.accent}
              strokeOpacity={0.07}
              strokeWidth={22}
              strokeLinecap="round"
            />
          </Svg>
        ) : null}

        {/* Segmented story progress + close */}
        <View style={styles.storyHeader}>
          <View
            style={styles.segRow}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 1, max: totalSlides, now: index + 1 }}
          >
            {Array.from({ length: totalSlides }).map((_, idx) => (
              <View
                key={idx}
                style={[
                  styles.segTrack,
                  isFlameSlide && { backgroundColor: 'rgba(0,0,0,0.16)' },
                ]}
              >
                <View
                  style={[
                    styles.segFill,
                    {
                      width: idx <= index ? '100%' : '0%',
                      backgroundColor: isFlameSlide ? theme.colors.ink900 : theme.colors.accent,
                    },
                  ]}
                />
              </View>
            ))}
          </View>
          <View style={styles.storyBar}>
            <Text style={[styles.storyBrand, isFlameSlide && { color: theme.colors.ink900 }]}>
              WAYMARK RECAP
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              style={[styles.closeBtn, isFlameSlide && { backgroundColor: 'rgba(0,0,0,0.10)' }]}
              accessibilityRole="button"
              accessibilityLabel="Close recap story"
            >
              <X size={20} color={isFlameSlide ? theme.colors.ink900 : theme.colors.textOnAccent} strokeWidth={2} />
            </Pressable>
          </View>
        </View>

        {/* Tap zones */}
        <View style={styles.tapOverlay}>
          <Pressable
            style={styles.tapHalf}
            onPress={goPrev}
            accessibilityRole="button"
            accessibilityLabel="Previous story card"
          />
          <Pressable
            style={styles.tapHalf}
            onPress={goNext}
            accessibilityRole="button"
            accessibilityLabel={index === totalSlides - 1 ? 'Finish recap story' : 'Next story card'}
          />
        </View>

        {/* Slide content */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.storyBody,
            {
              opacity: slideAnim,
              transform: reducedMotion
                ? []
                : [{ translateY: slideAnim.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
            },
          ]}
        >
          {index === 0 ? (
            <>
              <Text style={styles.eyebrow}>{macroRegion}</Text>
              <Text style={styles.storyTitle}>{displayName}, your trail log is moving.</Text>
              <Text style={styles.storySub}>Tap the right side to step through your streak recap.</Text>
            </>
          ) : null}

          {index === 1 ? (
            <View style={styles.statsCard}>
              <Text style={styles.statsHeading}>EXPLORER SNAPSHOT</Text>
              <View style={styles.statLine}>
                <Text style={styles.statVal}>{totalPoints.toLocaleString()}</Text>
                <Text style={styles.statLabel}>Total Points</Text>
              </View>
              <View style={styles.statLine}>
                <Text style={styles.statVal}>Level {explorerLevel}</Text>
                <Text style={styles.statLabel}>{badgesCount} badges · {snapsCount} snaps</Text>
              </View>
            </View>
          ) : null}

          {index === 2 ? (
            <View style={styles.flameCenter}>
              <Flame size={84} color={theme.colors.textOnAccent} strokeWidth={1.6} />
              <Text style={[styles.flameNum, { color: theme.colors.textOnAccent }]}>{streakWeeks}</Text>
              <Text style={[styles.flameLabel, { color: theme.colors.textOnAccent }]}>
                week{streakWeeks === 1 ? '' : 's'} active streak
              </Text>
              <Text style={[styles.flameSub, { color: 'rgba(0,0,0,0.68)' }]}>
                Consistency builds the passport.
              </Text>
            </View>
          ) : null}

          {index === 3 ? (
            <>
              <View style={styles.celebBadgeMark}>
                <BadgeIcon name={latestBadgeIcon ?? 'compass'} size={34} color={theme.colors.textOnAccent} />
              </View>
              <Text style={styles.storyTitle}>
                {latestBadgeName ? latestBadgeName : 'First pin awaits'}
              </Text>
              <Text style={styles.storySub}>
                {latestBadgeName
                  ? 'Most recent verified pin in your passport.'
                  : 'Tap the center Record button to capture your first verified spot.'}
              </Text>
            </>
          ) : null}
        </Animated.View>

        {/* Accessible bottom navigation controls */}
        <View style={styles.storyFooter}>
          <Pressable
            onPress={goPrev}
            disabled={index === 0}
            style={[
              styles.navPill,
              isFlameSlide && { backgroundColor: 'rgba(0,0,0,0.10)' },
              index === 0 && { opacity: 0.35 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Previous"
          >
            <ArrowLeft size={16} color={isFlameSlide ? theme.colors.ink900 : theme.colors.textOnAccent} strokeWidth={2} />
            <Text style={[styles.navPillText, isFlameSlide && { color: theme.colors.ink900 }]}>Back</Text>
          </Pressable>
          <Pressable
            onPress={goNext}
            style={[styles.navPill, isFlameSlide ? styles.navPillDark : styles.navPillAccent]}
            accessibilityRole="button"
            accessibilityLabel={index === totalSlides - 1 ? 'Done' : 'Next'}
          >
            <Text style={[styles.navPillText, !isFlameSlide && { color: theme.colors.textOnAccent }]}>
              {index === totalSlides - 1 ? 'Done' : 'Next'}
            </Text>
            {index < totalSlides - 1 ? (
              <ArrowRight
                size={16}
                color={theme.colors.textOnAccent}
                strokeWidth={2}
              />
            ) : null}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  celebRoot: { ...StyleSheet.absoluteFillObject, backgroundColor: theme.colors.deep, zIndex: 50 },
  celebPress: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 26 },
  celebCenter: { alignItems: 'center', gap: 13, width: '100%', maxWidth: 330, paddingHorizontal: 18 },
  celebEyebrow: { color: theme.colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.6 },
  celebHeadline: { color: theme.colors.surface, fontSize: 42, lineHeight: 48, fontWeight: '800', letterSpacing: -1.2, textAlign: 'center' },
  celebSub: { color: 'rgba(255,255,255,0.9)', fontSize: 17, fontWeight: '500', textAlign: 'center', lineHeight: 24 },
  celebPointsRow: { flexDirection: 'row', alignItems: 'baseline', gap: 9, marginTop: 7 },
  celebPoints: { color: theme.colors.accent, fontSize: 35, fontWeight: '800', fontVariant: ['tabular-nums'] },
  celebPointsLabel: { color: theme.colors.surface, fontSize: 11, fontWeight: '700', letterSpacing: 1.1 },
  celebBadgeLine: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 4 },
  celebBadgeMark: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.accent },
  celebBadgeName: { color: theme.colors.surface, fontSize: 14, fontWeight: '600' },
  celebContinue: { color: theme.colors.surface, fontSize: 11, fontWeight: '800', letterSpacing: 1.4, marginTop: 28, borderBottomWidth: 1, borderBottomColor: theme.colors.accent, paddingBottom: 6 },

  storyRoot: {
    flex: 1,
    backgroundColor: theme.colors.ink900,
    justifyContent: 'space-between',
    paddingTop: 52,
    paddingBottom: 34,
  },
  storyHeader: { paddingHorizontal: 16, gap: 12, zIndex: 5 },
  segRow: { flexDirection: 'row', gap: 6 },
  segTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.26)',
    overflow: 'hidden',
  },
  segFill: { height: '100%' },
  storyBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  storyBrand: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '800', letterSpacing: 1.4 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tapOverlay: { ...StyleSheet.absoluteFillObject, flexDirection: 'row', zIndex: 2 },
  tapHalf: { flex: 1 },
  storyBody: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
    gap: 12,
    zIndex: 4,
  },
  eyebrow: { color: theme.colors.textOnAccent, fontSize: 12, fontWeight: '700', letterSpacing: 1, opacity: 0.8 },
  storyTitle: {
    color: theme.colors.textOnAccent,
    fontSize: 28,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  storySub: { color: 'rgba(255,255,255,0.78)', fontSize: 15, textAlign: 'center', lineHeight: 22 },
  statsCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: theme.colors.badge.obsidian,
    borderRadius: 20,
    padding: 24,
    gap: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  statsHeading: { color: theme.colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  statLine: { gap: 2 },
  statVal: { color: theme.colors.textOnAccent, fontSize: 30, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { color: 'rgba(255,255,255,0.68)', fontSize: 14 },
  flameCenter: { alignItems: 'center', gap: 8 },
  flameNum: {
    color: theme.colors.textOnAccent,
    fontSize: 64,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 4,
  },
  flameLabel: { color: theme.colors.textOnAccent, fontSize: 20, fontWeight: '700' },
  flameSub: { color: 'rgba(255,255,255,0.88)', fontSize: 14, marginTop: 4 },
  storyFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    zIndex: 5,
  },
  navPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  navPillAccent: { backgroundColor: theme.colors.accent },
  navPillDark: { backgroundColor: theme.colors.ink900 },
  navPillText: { color: theme.colors.textOnAccent, fontSize: 14, fontWeight: '500' },
});
