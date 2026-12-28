import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Home, Map, User, Users } from 'lucide-react-native';
import { GlassSurface } from '@/components/ui/GlassSurface';
import { theme } from '@/theme/tokens';
import { TabKey } from '@/types/domain';

const ITEMS: ReadonlyArray<{
  key: TabKey;
  label: string;
  Icon: typeof Home;
}> = [
  { key: 'pulse', label: 'Home', Icon: Home },
  { key: 'quests', label: 'Explore', Icon: Map },
  { key: 'parties', label: 'Squads', Icon: Users },
  { key: 'board', label: 'You', Icon: User },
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
  const bottomOffset = Math.max(12, insets.bottom + 6);
  const fabScale = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!isRecording) {
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.18, duration: 750, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 750, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [isRecording, pulseAnim]);

  const animateFab = (toValue: number) => {
    Animated.spring(fabScale, {
      toValue,
      friction: 6,
      tension: 180,
      useNativeDriver: true,
    }).start();
  };

  return (
    <View style={[styles.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <GlassSurface variant="pill" intensity={48} style={styles.pill}>
        {ITEMS.map(({ key, label, Icon }) => {
          const active = activeTab === key;
          return (
            <Pressable
              key={key}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                onSelectTab(key);
              }}
              style={({ pressed }) => [
                styles.navItem,
                active && styles.navItemActive,
                pressed && styles.navItemPressed,
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
            >
              <Icon
                size={18}
                color={active ? theme.colors.accent : theme.colors.textSecondary}
                strokeWidth={active ? 1.9 : 1.5}
              />
              <Text
                style={[
                  styles.navLabel,
                  { color: active ? theme.colors.accent : theme.colors.textMuted },
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </GlassSurface>

      {/* Concentric Strava-meets-Vercel Record / Capture Button */}
      <View style={styles.recordWrap}>
        {isRecording ? (
          <Animated.View
            style={[styles.recordPulseRing, { transform: [{ scale: pulseAnim }] }]}
            pointerEvents="none"
          />
        ) : null}
        <Animated.View style={{ transform: [{ scale: fabScale }] }}>
          <Pressable
            onPressIn={() => animateFab(0.92)}
            onPressOut={() => animateFab(1)}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              onPressCheckIn();
            }}
            style={styles.recordOuter}
            accessibilityRole="button"
            accessibilityLabel={isRecording ? 'Open active quest recording' : 'Record quest path'}
          >
            <View style={[styles.recordInner, isRecording && styles.recordInnerActive]} />
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 40,
  },
  pill: {
    flex: 1,
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 5,
  },
  navItem: {
    flex: 1,
    height: 42,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  navItemActive: {
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
  },
  navItemPressed: {
    transform: [{ scale: 0.96 }],
    opacity: 0.85,
  },
  navLabel: {
    fontFamily: theme.font.family,
    fontSize: 10,
    fontWeight: '500',
    letterSpacing: 0,
  },
  recordWrap: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordPulseRing: {
    position: 'absolute',
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    borderColor: theme.colors.accent,
    opacity: 0.7,
  },
  recordOuter: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: theme.colors.accent,
    borderWidth: 2,
    borderColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.float,
  },
  recordInner: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
  },
  recordInnerActive: {
    width: 16,
    height: 16,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
});
