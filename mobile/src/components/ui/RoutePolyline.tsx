import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import Svg, { Circle, Polyline, Rect } from 'react-native-svg';
import { EASING_STANDARD, useReduceMotion } from '@/components/ui/MotionPrimitives';
import type { MercatorView } from '@/config/mapConfig';
import { theme } from '@/theme/tokens';

const AnimatedPolyline = Animated.createAnimatedComponent(Polyline);

export interface RoutePolylineProps {
  /** Google Encoded Polyline string (precision 5). */
  encodedPolyline?: string | null;
  /** Raw [lat, lng] coordinate pairs (exact recorded coordinates; no trim assumptions). */
  points?: ReadonlyArray<readonly [number, number]> | null;
  /** Optional waypoint [lat, lng] coordinates to render as markers. */
  waypoints?: ReadonlyArray<readonly [number, number]> | null;
  /** Optional current user [lat, lng] coordinate projected into the route SVG space. */
  userLocation?: readonly [number, number] | null;
  height?: number;
  strokeColor?: string;
  strokeWidth?: number;
  showEndpoints?: boolean;
  /** Animate stroke draw-on-mount (disabled automatically when reduced motion is enabled). */
  animated?: boolean;
  /** Background fill color; pass 'transparent' for transparent PNG stickers. */
  backgroundColor?: string;
  /** Show top/bottom hairline borders (disable inside share cards / stickers). */
  showBorder?: boolean;
  /** SVG viewBox dimensions for custom aspect ratios (e.g., 1:1 or 9:16). */
  viewWidth?: number;
  viewHeight?: number;
  padding?: number;
  /** Optional Web Mercator view (512 px base) to align SVG route onto a static map raster. */
  mercatorView?: MercatorView | null;
  accessibilityLabel?: string;
}

/** Decode a Google Encoded Polyline (precision 5) into [lat, lng] pairs. */
export function decodePolyline(encoded: string, precision = 5): Array<[number, number]> {
  const factor = Math.pow(10, precision);
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coords.push([lat / factor, lng / factor]);
  }
  return coords;
}

const DEFAULT_VIEW_W = 320;
const DEFAULT_VIEW_H = 180;
const DEFAULT_PAD = 22;

export const RoutePolyline = React.memo(function RoutePolyline({
  encodedPolyline,
  points,
  waypoints,
  userLocation = null,
  height = 190,
  strokeColor = theme.colors.accent,
  strokeWidth = 3.5,
  showEndpoints = true,
  animated = false,
  backgroundColor = theme.colors.surfaceSubtle,
  showBorder = true,
  viewWidth = DEFAULT_VIEW_W,
  viewHeight = DEFAULT_VIEW_H,
  padding = DEFAULT_PAD,
  mercatorView = null,
  accessibilityLabel = 'Route preview',
}: RoutePolylineProps): React.ReactElement | null {
  const reduced = useReduceMotion();
  const dashAnim = useRef(new Animated.Value(0)).current;

  const projected = useMemo(() => {
    const raw: Array<[number, number]> =
      encodedPolyline && encodedPolyline.length > 0
        ? decodePolyline(encodedPolyline)
        : points
          ? points.map(([lat, lng]) => [lat, lng])
          : [];

    if (raw.length < 2) return null;

    const validWaypoints = (waypoints ?? []).filter(
      ([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng),
    );
    const validUser: readonly [number, number] | null =
      userLocation &&
      Number.isFinite(userLocation[0]) &&
      Number.isFinite(userLocation[1]) &&
      !(userLocation[0] === 0 && userLocation[1] === 0)
        ? userLocation
        : null;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const [lat, lng] of raw) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    for (const [lat, lng] of validWaypoints) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    if (validUser) {
      if (validUser[0] < minLat) minLat = validUser[0];
      if (validUser[0] > maxLat) maxLat = validUser[0];
      if (validUser[1] < minLng) minLng = validUser[1];
      if (validUser[1] > maxLng) maxLng = validUser[1];
    }

    let project: (pt: readonly [number, number]) => [number, number];
    if (mercatorView) {
      const worldSize = 512 * Math.pow(2, mercatorView.zoom);
      const toX = (lng: number) => ((lng + 180) / 360) * worldSize;
      const toY = (lat: number) => {
        const sin = Math.sin((lat * Math.PI) / 180);
        const clamped = Math.max(-0.9999, Math.min(0.9999, sin));
        return (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * worldSize;
      };
      const cx = toX(mercatorView.centerLng);
      const cy = toY(mercatorView.centerLat);
      project = ([lat, lng]: readonly [number, number]): [number, number] => [
        viewWidth / 2 + (toX(lng) - cx),
        viewHeight / 2 + (toY(lat) - cy),
      ];
    } else {
      const latSpan = Math.max(maxLat - minLat, 0.0001);
      const lngSpan = Math.max(maxLng - minLng, 0.0001);
      const availW = Math.max(viewWidth - padding * 2, 10);
      const availH = Math.max(viewHeight - padding * 2, 10);
      const scale = Math.min(availW / lngSpan, availH / latSpan);
      const offsetX = (viewWidth - lngSpan * scale) / 2;
      const offsetY = (viewHeight - latSpan * scale) / 2;
      project = ([lat, lng]: readonly [number, number]): [number, number] => [
        offsetX + (lng - minLng) * scale,
        viewHeight - (offsetY + (lat - minLat) * scale),
      ];
    }

    const xy = raw.map(project);
    let totalLength = 0;
    for (let i = 1; i < xy.length; i += 1) {
      const dx = xy[i][0] - xy[i - 1][0];
      const dy = xy[i][1] - xy[i - 1][1];
      totalLength += Math.hypot(dx, dy);
    }

    return {
      svgPoints: xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
      start: xy[0],
      end: xy[xy.length - 1],
      waypointXY: validWaypoints.map(project),
      userXY: validUser ? project(validUser) : null,
      totalLength: Math.max(totalLength, 1),
    };
  }, [encodedPolyline, mercatorView, padding, points, userLocation, viewHeight, viewWidth, waypoints]);

  useEffect(() => {
    if (!projected || !animated || reduced) {
      dashAnim.setValue(0);
      return;
    }
    dashAnim.setValue(projected.totalLength);
    Animated.timing(dashAnim, {
      toValue: 0,
      duration: 650,
      easing: EASING_STANDARD,
      useNativeDriver: false,
    }).start();
  }, [animated, dashAnim, projected, reduced]);

  if (!projected) return null;

  const isTransparent = backgroundColor === 'transparent';

  return (
    <View
      style={[
        styles.container,
        { height, backgroundColor },
        !showBorder && styles.noBorder,
      ]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${viewWidth} ${viewHeight}`}>
        {!isTransparent ? (
          <Rect x={0} y={0} width={viewWidth} height={viewHeight} fill={backgroundColor} />
        ) : null}
        {animated && !reduced ? (
          <AnimatedPolyline
            points={projected.svgPoints}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={`${projected.totalLength},${projected.totalLength}`}
            strokeDashoffset={dashAnim}
          />
        ) : (
          <Polyline
            points={projected.svgPoints}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {projected.waypointXY.map(([wx, wy], idx) => (
          <Circle
            key={`wp-${idx}`}
            cx={wx}
            cy={wy}
            r={3.5}
            fill={theme.colors.canvas}
            stroke={theme.colors.accentDark}
            strokeWidth={1.75}
          />
        ))}
        {showEndpoints ? (
          <>
            <Circle
              cx={projected.start[0]}
              cy={projected.start[1]}
              r={4.5}
              fill={theme.colors.canvas}
              stroke={strokeColor}
              strokeWidth={2.5}
            />
            <Circle
              cx={projected.end[0]}
              cy={projected.end[1]}
              r={5.5}
              fill={strokeColor}
              stroke={theme.colors.canvas}
              strokeWidth={2}
            />
          </>
        ) : null}
        {projected.userXY ? (
          <>
            <Circle
              cx={projected.userXY[0]}
              cy={projected.userXY[1]}
              r={12}
              fill={theme.colors.accentSoft}
              stroke={theme.colors.accent}
              strokeWidth={1.25}
              opacity={0.45}
            />
            <Rect
              x={projected.userXY[0] - 5}
              y={projected.userXY[1] - 5}
              width={10}
              height={10}
              rx={1.5}
              fill={theme.colors.accent}
              stroke={theme.colors.canvas}
              strokeWidth={2}
              transform={`rotate(45 ${projected.userXY[0]} ${projected.userXY[1]})`}
            />
          </>
        ) : null}
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  noBorder: {
    borderTopWidth: 0,
    borderBottomWidth: 0,
  },
});
