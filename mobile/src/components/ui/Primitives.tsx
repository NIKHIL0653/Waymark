import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import {
  EASING_STANDARD,
  MOTION_DURATION,
  PressScaleButton,
  useReduceMotion,
} from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'accent' | 'outlineAccent' | 'secondary' | 'ghost' | 'danger' | 'social';
  loading?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  style?: ViewStyle;
}): React.ReactElement {
  const isPrimary = variant === 'primary' || variant === 'accent';

  const bg = disabled
    ? theme.colors.ink100
    : isPrimary
      ? theme.colors.purple500
      : variant === 'danger'
        ? theme.colors.dangerSoft
        : variant === 'secondary' || variant === 'social'
          ? theme.colors.surface
          : 'transparent';

  const color = disabled
    ? theme.colors.ink400
    : isPrimary
      ? theme.colors.textOnAccent
      : variant === 'outlineAccent'
        ? theme.colors.purple700
        : variant === 'danger'
          ? theme.colors.danger
          : theme.colors.ink900;

  const borderColor = disabled
    ? theme.colors.ink200
    : isPrimary
      ? 'transparent'
      : variant === 'outlineAccent'
        ? theme.colors.purple500
        : variant === 'danger'
          ? 'rgba(198, 54, 61, 0.28)'
          : variant === 'ghost'
            ? 'transparent'
            : theme.colors.ink200;

  return (
    <PressScaleButton
      onPress={onPress}
      disabled={disabled || loading}
      style={[
        styles.button,
        isPrimary && !disabled && theme.shadow.glowAccent,
        { backgroundColor: bg, borderColor },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} size="small" />
      ) : (
        <View style={styles.innerRow}>
          {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
          <Text style={[styles.buttonText, { color }]}>{label}</Text>
        </View>
      )}
    </PressScaleButton>
  );
}

export function BadgeChip({
  label,
  tone = 'neutral',
}: {
  label: string;
  color?: string;
  tone?: 'neutral' | 'purple';
}): React.ReactElement {
  const isPurple = tone === 'purple';
  return (
    <View
      style={[
        styles.chip,
        isPurple
          ? { borderColor: theme.colors.purple200, backgroundColor: theme.colors.purple50 }
          : { borderColor: theme.colors.ink200, backgroundColor: theme.colors.ink100 },
      ]}
    >
      <Text
        style={[
          styles.chipText,
          { color: isPurple ? theme.colors.purple700 : theme.colors.ink600 },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

export function InputField({
  label,
  hint,
  hintTone = 'muted',
  style,
  onFocus,
  onBlur,
  ...props
}: TextInputProps & {
  label: string;
  hint?: string;
  hintTone?: 'muted' | 'positive' | 'danger';
}): React.ReactElement {
  const [focused, setFocused] = useState(false);

  const hintColor =
    hintTone === 'positive'
      ? theme.colors.purple700
      : hintTone === 'danger'
        ? theme.colors.danger
        : theme.colors.ink400;

  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        placeholderTextColor={theme.colors.ink400}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[styles.input, focused && styles.inputFocused, style]}
        {...props}
      />
      {hint ? <Text style={[styles.hint, { color: hintColor }]}>{hint}</Text> : null}
    </View>
  );
}

export function ProgressBar({
  value,
  color = theme.colors.purple500,
}: {
  value: number;
  color?: string;
}): React.ReactElement {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${clamped * 100}%`, backgroundColor: color }]} />
    </View>
  );
}

/**
 * 3-segment checkpoint bar for Explore quest cards.
 */
export function SegmentedProgressBar({
  completed,
  total = 3,
  segments = 3,
}: {
  completed: number;
  total?: number;
  segments?: number;
}): React.ReactElement {
  const ratio = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  const filledCount = Math.round(ratio * segments);
  return (
    <View style={styles.segBarRow}>
      {Array.from({ length: segments }).map((_, idx) => (
        <View
          key={idx}
          style={[
            styles.segBarItem,
            {
              backgroundColor: idx < filledCount ? theme.colors.purple500 : theme.colors.ink200,
            },
          ]}
        />
      ))}
    </View>
  );
}

/**
 * SegmentedControl with sliding white pill (240ms standard easing).
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (next: T) => void;
}): React.ReactElement {
  const reduced = useReduceMotion();
  const [trackWidth, setTrackWidth] = useState(0);
  const activeIndex = Math.max(
    0,
    options.findIndex(([key]) => key === value),
  );
  const translateX = useRef(new Animated.Value(0)).current;
  const innerWidth = Math.max(0, trackWidth - 8);
  const pillWidth = options.length > 0 ? innerWidth / options.length : 0;

  useEffect(() => {
    const targetX = activeIndex * pillWidth;
    if (reduced) {
      translateX.setValue(targetX);
      return;
    }
    Animated.timing(translateX, {
      toValue: targetX,
      duration: MOTION_DURATION.tab,
      easing: EASING_STANDARD,
      useNativeDriver: true,
    }).start();
  }, [activeIndex, pillWidth, reduced, translateX]);

  const handleLayout = (e: LayoutChangeEvent) => {
    setTrackWidth(e.nativeEvent.layout.width);
  };

  return (
    <View style={styles.segTrack} onLayout={handleLayout}>
      {pillWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.segPill,
            { width: pillWidth, transform: [{ translateX }] },
          ]}
        />
      ) : null}
      {options.map(([key, label]) => {
        const active = key === value;
        return (
          <Pressable
            key={key}
            onPress={() => onChange(key)}
            style={styles.segOption}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text
              style={[
                styles.segOptionText,
                active && styles.segOptionTextActive,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 46,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 14,
    letterSpacing: -0.1,
  },
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  chipText: {
    fontFamily: theme.font.sansMedium,
    fontSize: 11,
    letterSpacing: 0.1,
  },
  fieldWrap: { gap: 6 },
  fieldLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink600,
    fontSize: 12.5,
  },
  input: {
    fontFamily: theme.font.sans,
    height: 44,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    backgroundColor: theme.colors.surface,
    color: theme.colors.ink900,
    paddingHorizontal: 14,
    fontSize: 14.5,
  },
  inputFocused: {
    borderColor: theme.colors.purple500,
    backgroundColor: theme.colors.surface,
  },
  hint: { fontFamily: theme.font.sans, fontSize: 12 },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.ink100,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  segBarRow: {
    flexDirection: 'row',
    gap: 4,
  },
  segBarItem: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  segTrack: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.ink100,
    borderRadius: theme.radius.md,
    padding: 4,
    height: 42,
  },
  segPill: {
    position: 'absolute',
    left: 4,
    top: 4,
    bottom: 4,
    borderRadius: 9,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    ...theme.shadow.card,
  },
  segOption: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segOptionText: {
    fontFamily: theme.font.sansMedium,
    fontSize: 13,
    color: theme.colors.ink400,
  },
  segOptionTextActive: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
  },
});
