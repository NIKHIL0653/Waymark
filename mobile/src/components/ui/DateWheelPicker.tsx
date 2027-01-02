import React, { useEffect, useMemo, useRef } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { theme } from '@/theme/tokens';

const ITEM_HEIGHT = 44;
const VISIBLE_ROWS = 5;
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ROWS;
const PAD_HEIGHT = ITEM_HEIGHT * 2;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const MIN_YEAR = 1940;
const MAX_YEAR = 2013;

function getDaysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

interface WheelColumnProps {
  items: ReadonlyArray<{ label: string; value: number }>;
  selectedValue: number;
  onSelect: (value: number) => void;
  flex?: number;
  accessibilityLabel: string;
}

function WheelColumn({
  items,
  selectedValue,
  onSelect,
  flex = 1,
  accessibilityLabel,
}: WheelColumnProps): React.ReactElement {
  const scrollRef = useRef<ScrollView | null>(null);
  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => item.value === selectedValue),
  );

  useEffect(() => {
    scrollRef.current?.scrollTo({
      y: selectedIndex * ITEM_HEIGHT,
      animated: false,
    });
  }, [selectedIndex]);

  const commitOffset = (offsetY: number) => {
    const idx = Math.max(0, Math.min(items.length - 1, Math.round(offsetY / ITEM_HEIGHT)));
    const next = items[idx];
    if (next && next.value !== selectedValue) {
      onSelect(next.value);
    }
  };

  const handleScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    commitOffset(e.nativeEvent.contentOffset.y);
  };

  return (
    <View style={[styles.column, { flex }]} accessibilityLabel={accessibilityLabel}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_HEIGHT}
        decelerationRate="fast"
        bounces={false}
        nestedScrollEnabled
        contentContainerStyle={{ paddingVertical: PAD_HEIGHT }}
        onMomentumScrollEnd={handleScrollEnd}
        onScrollEndDrag={handleScrollEnd}
      >
        {items.map((item, idx) => {
          const isSelected = item.value === selectedValue;
          const distance = Math.abs(idx - selectedIndex);
          return (
            <Pressable
              key={item.value}
              onPress={() => {
                onSelect(item.value);
                scrollRef.current?.scrollTo({ y: idx * ITEM_HEIGHT, animated: true });
              }}
              style={styles.item}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
            >
              <Text
                style={[
                  styles.itemText,
                  isSelected && styles.itemTextSelected,
                  !isSelected && distance >= 2 && styles.itemTextFar,
                ]}
                numberOfLines={1}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export interface DateWheelPickerProps {
  day: number;
  month: number; // 0-indexed (0 = January)
  year: number;
  onChangeDay: (day: number) => void;
  onChangeMonth: (month: number) => void;
  onChangeYear: (year: number) => void;
}

export function DateWheelPicker({
  day,
  month,
  year,
  onChangeDay,
  onChangeMonth,
  onChangeYear,
}: DateWheelPickerProps): React.ReactElement {
  const monthItems = useMemo(
    () => MONTHS.map((label, value) => ({ label, value })),
    [],
  );

  const maxDay = getDaysInMonth(year, month);
  const dayItems = useMemo(
    () =>
      Array.from({ length: maxDay }, (_, i) => ({
        label: String(i + 1),
        value: i + 1,
      })),
    [maxDay],
  );

  const yearItems = useMemo(
    () =>
      Array.from({ length: MAX_YEAR - MIN_YEAR + 1 }, (_, i) => {
        const y = MAX_YEAR - i;
        return { label: String(y), value: y };
      }),
    [],
  );

  useEffect(() => {
    if (day > maxDay) {
      onChangeDay(maxDay);
    }
  }, [day, maxDay, onChangeDay]);

  return (
    <View style={styles.container}>
      <View style={styles.selectionBand} pointerEvents="none" />
      <View style={styles.columns}>
        <WheelColumn
          items={monthItems}
          selectedValue={month}
          onSelect={onChangeMonth}
          flex={1.45}
          accessibilityLabel="Birth month"
        />
        <WheelColumn
          items={dayItems}
          selectedValue={Math.min(day, maxDay)}
          onSelect={onChangeDay}
          flex={0.75}
          accessibilityLabel="Birth day"
        />
        <WheelColumn
          items={yearItems}
          selectedValue={year}
          onSelect={onChangeYear}
          flex={1}
          accessibilityLabel="Birth year"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: WHEEL_HEIGHT,
    width: '100%',
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    overflow: 'hidden',
    position: 'relative',
  },
  selectionBand: {
    position: 'absolute',
    left: 12,
    right: 12,
    top: PAD_HEIGHT,
    height: ITEM_HEIGHT,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accent,
    zIndex: 0,
  },
  columns: {
    flex: 1,
    flexDirection: 'row',
    paddingHorizontal: 10,
    zIndex: 1,
  },
  column: {
    height: WHEEL_HEIGHT,
    minWidth: 0,
  },
  item: {
    height: ITEM_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  itemText: {
    fontFamily: theme.font.family,
    fontSize: 16,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  itemTextSelected: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.textPrimary,
  },
  itemTextFar: {
    fontSize: 14,
    opacity: 0.42,
  },
});
