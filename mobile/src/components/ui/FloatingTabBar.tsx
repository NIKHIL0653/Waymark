import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Compass, Home, Lock, User, Users } from 'lucide-react-native';
import { EASING_STANDARD, MOTION_DURATION, useReduceMotion } from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';
import { TabKey } from '@/types/domain';

const LEFT_ITEMS: ReadonlyArray<{
  key: TabKey;
  label: string;
  Icon: typeof Home;
}> = [
  { key: 'pulse', label: 'Feed', Icon: Home },
  { key: 'quests', label: 'Explore', Icon: Compass },
];

const RIGHT_ITEMS: ReadonlyArray<{
  key: TabKey;
  label: string;
  Icon: typeof Home;
  locked?: boolean;
}> = [
  { key: 'parties', label: 'Squads', Icon: Users, locked: true },
  { key: 'board', label: 'Profile', Icon: User },
];

export function FloatingTabBar({
  activeTab,
  isRecording = false,
  onSelectTab,
  onPressCheckIn,
}: {
  activeTab: TabKey;
  isRecording?: boolean;
  onSelectTab: (tab: TabKey) => void;
  onPressCheckIn: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const reduced = useReduceMotion();
  const bottomOffset = Math.max(14, insets.bottom + 8);
  const fabScale = useRef(new Animated.Value(1)).current;
  const pulseScale = useRef(new Animated.Value(1)).current;
  const pulseOpacity = useRef(new Animated.Value(0)).current;
  const prevRecordingRef = useRef(false);

  // Single purple pulse on recording start (respects reduced motion)
  useEffect(() => {
    if (isRecording && !prevRecordingRef.current && !reduced) {
      pulseScale.setValue(1);
      pulseOpacity.setValue(0.45);
      Animated.parallel([
        Animated.timing(pulseScale, {
          toValue: 1.55,
          duration: 520,
          easing: EASING_STANDARD,
          useNativeDriver: true,
        }),
        Animated.timing(pulseOpacity, {
          toValue: 0,
          duration: 520,
          easing: EASING_STANDARD,
          useNativeDriver: true,
        }),
      ]).start();
    }
    prevRecordingRef.current = isRecording;
  }, [isRecording, pulseOpacity, pulseScale, reduced]);

  const animateFab = (toValue: number) => {
    if (reduced) return;
    Animated.timing(fabScale, {
      toValue,
      duration: MOTION_DURATION.tap,
      easing: EASING_STANDARD,
      useNativeDriver: true,
    }).start();
  };

  const renderItem = ({
    key,
    label,
    Icon,
    locked = false,
  }: {
    key: TabKey;
    label: string;
    Icon: typeof Home;
    locked?: boolean;
  }) => {
    const active = !locked && activeTab === key;
    return (
      <Pressable
        key={key}
        disabled={locked}
        onPress={() => {
          if (locked) return;
          void Haptics.selectionAsync().catch(() => {});
          onSelectTab(key);
        }}
        style={({ pressed }) => [
          styles.navItem,
          locked && styles.navItemLocked,
          !locked && pressed && styles.navItemPressed,
        ]}
        accessibilityRole="tab"
        accessibilityState={{ selected: active, disabled: locked }}
        accessibilityLabel={locked ? `${label} (locked, coming soon)` : label}
      >
        <View style={styles.iconWrap}>
          <Icon
            size={19}
            color={active ? theme.colors.purple500 : theme.colors.ink400}
            strokeWidth={active ? 2.1 : 1.75}
          />
          {locked ? (
            <View style={styles.lockBadge}>
              <Lock size={8} color={theme.colors.ink600} strokeWidth={2.4} />
            </View>
          ) : null}
        </View>
        <Text
          style={[
            styles.navLabel,
            {
              color: active ? theme.colors.purple500 : theme.colors.ink400,
              fontFamily: active ? theme.font.sansSemibold : theme.font.sansMedium,
            },
          ]}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View style={[styles.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <View style={styles.pill}>
        <View style={styles.sideGroup}>{LEFT_ITEMS.map(renderItem)}</View>

        <View style={styles.centerSpacer} />

        <View style={styles.sideGroup}>{RIGHT_ITEMS.map(renderItem)}</View>
      </View>

      {/* Center 56px purple Record button raised above the floating pill */}
      <View style={styles.recordAnchor} pointerEvents="box-none">
        <Animated.View
          pointerEvents="none"
          style={[
            styles.recordPulseRing,
            { opacity: pulseOpacity, transform: [{ scale: pulseScale }] },
          ]}
        />
        <Animated.View style={{ transform: [{ scale: fabScale }] }}>
          <Pressable
            onPressIn={() => animateFab(0.97)}
            onPressOut={() => animateFab(1)}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              onPressCheckIn();
            }}
            style={styles.recordButton}
            accessibilityRole="button"
            accessibilityLabel={isRecording ? 'Open active recording' : 'Start recording'}
          >
            <View style={[styles.recordGlyph, isRecording && styles.recordGlyphStop]} />
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 40,
  },
  pill: {
    width: '100%',
    height: 62,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.glassFillElevated,
    borderWidth: 1,
    borderColor: 'rgba(229, 231, 235, 0.9)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    ...theme.shadow.float,
  },
  sideGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  centerSpacer: {
    width: 68,
  },
  navItem: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: theme.radius.pill,
    minWidth: 54,
  },
  navItemPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.97 }],
  },
  navItemLocked: {
    opacity: 0.48,
  },
  iconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockBadge: {
    position: 'absolute',
    top: -3,
    right: -6,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: theme.colors.ink100,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navLabel: {
    fontSize: 10.5,
    letterSpacing: 0.1,
  },
  recordAnchor: {
    position: 'absolute',
    top: -16,
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordPulseRing: {
    position: 'absolute',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.colors.purple500,
  },
  recordButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.colors.purple500,
    borderWidth: 3,
    borderColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.glowAccent,
  },
  recordGlyph: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: theme.colors.surface,
  },
  recordGlyphStop: {
    width: 16,
    height: 16,
    borderRadius: 4,
    backgroundColor: theme.colors.surface,
  },
});
