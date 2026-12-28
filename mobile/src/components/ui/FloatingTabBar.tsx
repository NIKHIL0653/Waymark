import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Home, Map, User, Users } from 'lucide-react-native';
import { theme } from '@/theme/tokens';
import { TabKey } from '@/types/domain';

const ITEMS: ReadonlyArray<{ key: TabKey; label: string; Icon: typeof Home }> = [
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
  const recordScale = useRef(new Animated.Value(1)).current;
  const pulseScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!isRecording) {
      pulseScale.setValue(1);
      return;
    }
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseScale, { toValue: 1.12, duration: 760, useNativeDriver: true }),
        Animated.timing(pulseScale, { toValue: 1, duration: 760, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, [isRecording, pulseScale]);

  const selectTab = (key: TabKey) => {
    void Haptics.selectionAsync().catch(() => {});
    onSelectTab(key);
  };

  return (
    <View style={[styles.dock, { bottom: Math.max(12, insets.bottom + 10) }]}>
      <View style={styles.row}>
        {ITEMS.slice(0, 2).map(({ key, label, Icon }) => (
          <TabButton key={key} active={activeTab === key} label={label} Icon={Icon} onPress={() => selectTab(key)} />
        ))}
        <View style={styles.recordSlot}>
          {isRecording ? (
            <Animated.View style={[styles.recordPulse, { transform: [{ scale: pulseScale }] }]} pointerEvents="none" />
          ) : null}
          <View style={styles.recordContent}>
            <Animated.View style={{ transform: [{ scale: recordScale }] }}>
              <Pressable
                onPressIn={() => Animated.spring(recordScale, { toValue: 0.92, useNativeDriver: true, speed: 24, bounciness: 4 }).start()}
                onPressOut={() => Animated.spring(recordScale, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 5 }).start()}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                  onPressCheckIn();
                }}
                style={styles.recordButton}
                accessibilityRole="button"
                accessibilityLabel={isRecording ? 'Open active quest recording' : 'Record quest path'}
              >
                <View style={styles.recordIconRing}>
                  <View style={[styles.recordIconDot, isRecording && styles.recordIconStop]} />
                </View>
              </Pressable>
            </Animated.View>
            <Text style={styles.navLabel}>Record</Text>
          </View>
        </View>
        {ITEMS.slice(2).map(({ key, label, Icon }) => (
          <TabButton key={key} active={activeTab === key} label={label} Icon={Icon} onPress={() => selectTab(key)} />
        ))}
      </View>
    </View>
  );
}

function TabButton({
  active,
  label,
  Icon,
  onPress,
}: {
  active: boolean;
  label: string;
  Icon: typeof Home;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.navItem, pressed && styles.navItemPressed]}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
    >
      <Icon size={19} color={active ? theme.colors.accent : theme.colors.textSecondary} strokeWidth={active ? 2 : 1.7} />
      <Text style={[styles.navLabel, { color: active ? theme.colors.accent : theme.colors.textMuted }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 40,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderRadius: 999,
    ...theme.shadow.float,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    paddingHorizontal: 4,
  },
  navItem: {
    flex: 1,
    minWidth: 0,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  navItemPressed: { opacity: 0.65 },
  navLabel: { fontFamily: theme.font.family, fontSize: 10, fontWeight: '600' },
  recordSlot: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  recordContent: { alignItems: 'center', gap: 2 },
  recordButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.accent,
  },
  recordIconRing: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: theme.colors.textOnAccent, alignItems: 'center', justifyContent: 'center' },
  recordIconDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.textOnAccent },
  recordIconStop: { width: 8, height: 8, borderRadius: 1 },
  recordPulse: {
    position: 'absolute',
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    borderColor: theme.colors.accent,
  },
});
