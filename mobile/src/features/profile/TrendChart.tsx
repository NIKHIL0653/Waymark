import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { theme } from '@/theme/tokens';
import type { WeeklyStatBucketDto } from '@/types/domain';

export function TrendChart({
  buckets,
}: {
  buckets: readonly WeeklyStatBucketDto[];
}): React.ReactElement {
  const safeBuckets = buckets.slice(-12);
  const maxDistance = Math.max(100, ...safeBuckets.map((b) => b.distance_m));
  const hasData = safeBuckets.some(
    (b) => b.distance_m > 0 || b.trip_count > 0 || b.points_earned > 0,
  );
  const count = safeBuckets.length;
  const coords: [number, number][] =
    count === 0
      ? [
          [8, 76],
          [292, 76],
        ]
      : safeBuckets.map((b, idx) => {
          const x = count === 1 ? 292 : 8 + (idx / (count - 1)) * 284;
          const ratio = Math.min(1, Math.max(0, b.distance_m / maxDistance));
          const y = hasData ? 76 - Math.round(ratio * 58) : 76;
          return [Math.round(x * 10) / 10, y];
        });

  const linePath = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
  const lastX = coords[coords.length - 1]?.[0] ?? 292;
  const firstX = coords[0]?.[0] ?? 8;
  const areaPath = `${linePath} L ${lastX} 84 L ${firstX} 84 Z`;

  return (
    <View style={styles.chartSection}>
      <Text style={styles.chartSub}>Past 12 weeks</Text>
      <Svg width="100%" height={104} viewBox="0 0 300 96" preserveAspectRatio="xMidYMid meet">
        <Defs>
          <LinearGradient id="profileTrendGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop
              offset="0"
              stopColor={theme.colors.purple500}
              stopOpacity={hasData ? '0.2' : '0.02'}
            />
            <Stop offset="1" stopColor={theme.colors.purple500} stopOpacity="0.0" />
          </LinearGradient>
        </Defs>
        <Path d="M8 76 H292" stroke={theme.colors.ink200} strokeWidth={1} />
        <Path d={areaPath} fill="url(#profileTrendGrad)" />
        <Path
          d={linePath}
          fill="none"
          stroke={theme.colors.purple500}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {coords.map(([x, y], idx) => (
          <Circle
            key={safeBuckets[idx]?.week_start ?? String(idx)}
            cx={x}
            cy={y}
            r={idx === coords.length - 1 ? 4 : 3}
            fill={
              (safeBuckets[idx]?.trip_count ?? 0) > 0 || (idx === coords.length - 1 && hasData)
                ? theme.colors.purple500
                : theme.colors.canvas
            }
            stroke={theme.colors.purple500}
            strokeWidth={1.8}
          />
        ))}
      </Svg>
      <View style={styles.chartAxisRow}>
        <Text style={styles.chartAxisLabel}>12w ago</Text>
        <Text style={styles.chartAxisLabel}>6w ago</Text>
        <Text style={styles.chartAxisLabel}>This week</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chartSection: {
    marginTop: 4,
    gap: 4,
  },
  chartSub: {
    fontFamily: theme.font.sansMedium,
    fontSize: 12,
    color: theme.colors.ink400,
  },
  chartAxisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  chartAxisLabel: {
    fontFamily: theme.font.family,
    fontSize: 11,
    color: theme.colors.ink400,
  },
});
