import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { RoutePolyline } from '@/components/ui/RoutePolyline';
import { theme } from '@/theme/tokens';
import type { LiveMapViewProps } from './LiveMapView.types';

export type { LiveMapViewProps, MapCheckpoint, MapPoint } from './LiveMapView.types';

/**
 * Native LiveMapView adapter.
 *
 * Uses the lightweight SVG RoutePolyline fallback so Expo Go works with zero
 * custom native dependencies or rebuilds. When cutting a custom native dev build
 * with `@maplibre/maplibre-react-native`, swap this implementation per docs/MAP_SETUP.md.
 * Projects userLocation directly into the RoutePolyline SVG coordinate space so
 * the 2D diamond user-location marker reflects actual lat/lng relative to the route bounds.
 */
export function LiveMapView({
  points,
  userLocation = null,
  checkpoints = [],
  strokeColor = theme.colors.accent,
  height = '100%',
  accessibilityLabel = 'Live route map preview',
}: LiveMapViewProps): React.ReactElement {
  const rawPts = useMemo<ReadonlyArray<readonly [number, number]>>(
    () =>
      points
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0))
        .map((p) => [p.lat, p.lng]),
    [points],
  );

  const cpPts = useMemo<ReadonlyArray<readonly [number, number]>>(
    () =>
      checkpoints
        .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng))
        .map((c) => [c.lat, c.lng]),
    [checkpoints],
  );

  const userPt = useMemo<readonly [number, number] | null>(
    () =>
      userLocation &&
      Number.isFinite(userLocation.lat) &&
      Number.isFinite(userLocation.lng) &&
      !(userLocation.lat === 0 && userLocation.lng === 0)
        ? [userLocation.lat, userLocation.lng]
        : null,
    [userLocation],
  );

  return (
    <View style={[styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }]}>
      <RoutePolyline
        points={rawPts}
        waypoints={cpPts}
        userLocation={userPt}
        strokeColor={strokeColor}
        height={typeof height === 'number' ? height : 360}
        showBorder={false}
        animated={false}
        accessibilityLabel={accessibilityLabel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    backgroundColor: theme.colors.ink100,
    overflow: 'hidden',
  },
});
