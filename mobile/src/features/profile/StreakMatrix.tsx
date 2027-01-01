import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '@/theme/tokens';

export const WEEK_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

export function MonthlyStreakMatrix({
  activeDaysOfMonth,
}: {
  activeDaysOfMonth: Set<number>;
}): React.ReactElement {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const weeks: Array<Array<number | null>> = [];
  for (let i = 0; i < cells.length; i += 7) {
    const slice = cells.slice(i, i + 7);
    while (slice.length < 7) slice.push(null);
    weeks.push(slice);
  }
  const todayDate = now.getDate();

  return (
    <View style={styles.monthMatrix}>
      {weeks.map((row, rIdx) => (
        <View key={`wk-${rIdx}`} style={styles.monthRow}>
          {row.map((dayNum, cIdx) => {
            if (dayNum === null) {
              return <View key={`empty-${rIdx}-${cIdx}`} style={styles.monthDotSpacer} />;
            }
            const isToday = dayNum === todayDate;
            const hasActivity = activeDaysOfMonth.has(dayNum);
            return (
              <View
                key={`day-${dayNum}`}
                style={[
                  styles.monthDot,
                  hasActivity && !isToday && styles.monthDotLogged,
                  isToday && styles.monthDotToday,
                ]}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function WeeklyStreakStrip({
  activeWeekdays,
  loggedCount,
  badgeCount,
}: {
  activeWeekdays: Set<number>;
  loggedCount: number;
  badgeCount: number;
}): React.ReactElement {
  const todayIdx = new Date().getDay();
  return (
    <View style={styles.weekSnapshotWrap}>
      <View style={styles.weekStrip}>
        {WEEK_LABELS.map((day, idx) => {
          const isToday = idx === todayIdx;
          const hasActivity = activeWeekdays.has(idx);
          return (
            <View key={`${day}_${idx}`} style={styles.dayCol}>
              <View
                style={[
                  styles.dayDotCompact,
                  hasActivity && !isToday && styles.dayDotLogged,
                  isToday && styles.dayDotActive,
                ]}
              >
                <Text
                  style={[
                    styles.dayLetterCompact,
                    (hasActivity || isToday) && styles.dayLetterActive,
                  ]}
                >
                  {day}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
      <Text style={styles.weekSnapshotMeta}>
        {loggedCount} logged · {badgeCount} badges earned
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  monthMatrix: {
    gap: 8,
    paddingVertical: 2,
  },
  monthRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  monthDotSpacer: {
    width: 12,
    height: 12,
  },
  monthDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: theme.colors.ink100,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
  },
  monthDotLogged: {
    backgroundColor: theme.colors.purple200,
    borderColor: theme.colors.purple500,
  },
  monthDotToday: {
    backgroundColor: theme.colors.purple500,
    borderColor: theme.colors.purple700,
  },
  weekSnapshotWrap: {
    gap: 10,
    justifyContent: 'center',
  },
  weekStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dayCol: {
    alignItems: 'center',
  },
  dayDotCompact: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: theme.colors.ink100,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayDotLogged: {
    backgroundColor: theme.colors.purple100,
    borderColor: theme.colors.purple500,
  },
  dayDotActive: {
    backgroundColor: theme.colors.purple500,
    borderColor: theme.colors.purple700,
  },
  dayLetterCompact: {
    fontFamily: theme.font.sansMedium,
    fontSize: 11,
    color: theme.colors.ink400,
  },
  dayLetterActive: {
    color: theme.colors.textOnAccent,
    fontFamily: theme.font.sansSemibold,
  },
  weekSnapshotMeta: {
    fontFamily: theme.font.family,
    fontSize: 12,
    color: theme.colors.ink400,
  },
});
