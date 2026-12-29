import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Polyline, Rect } from 'react-native-svg';
import { theme } from '@/theme/tokens';

export interface RoutePolylineProps {
  /** Google Encoded Polyline string (precision 5). */
  encodedPolyline?: string | null;
  /** Raw [lat, lng] coordinate pairs (already privacy-buffered by backend). */
  points?: ReadonlyArray<readonly [number, number]> | null;
  height?: number;
  strokeColor?: string;
  strokeWidth?: number;
  showEndpoints?: boolean;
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

const VIEW_W = 320;
const VIEW_H = 180;
const PAD = 22;

export function RoutePolyline({
  encodedPolyline,
  points,
  height = 190,
  strokeColor = theme.colors.accent,
  strokeWidth = 3.5,
  showEndpoints = true,
  accessibilityLabel = 'Route preview',
}: RoutePolylineProps): React.ReactElement | null {
  const projected = useMemo(() => {
    const raw: Array<[number, number]> =
      encodedPolyline && encodedPolyline.length > 0
        ? decodePolyline(encodedPolyline)
        : points
          ? points.map(([lat, lng]) => [lat, lng])
          : [];

    if (raw.length < 2) return null;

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

    const latSpan = Math.max(maxLat - minLat, 0.0001);
    const lngSpan = Math.max(maxLng - minLng, 0.0001);
    const availW = VIEW_W - PAD * 2;
    const availH = VIEW_H - PAD * 2;
    const scale = Math.min(availW / lngSpan, availH / latSpan);
    const offsetX = (VIEW_W - lngSpan * scale) / 2;
    const offsetY = (VIEW_H - latSpan * scale) / 2;

    const xy = raw.map(([lat, lng]): [number, number] => [
      offsetX + (lng - minLng) * scale,
      VIEW_H - (offsetY + (lat - minLat) * scale),
    ]);

    return {
      svgPoints: xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
      start: xy[0],
      end: xy[xy.length - 1],
    };
  }, [encodedPolyline, points]);

  if (!projected) return null;

  return (
    <View
      style={[styles.container, { height }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}>
        <Rect x={0} y={0} width={VIEW_W} height={VIEW_H} fill={theme.colors.surfaceSubtle} />
        <Polyline
          points={projected.svgPoints}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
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
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: theme.colors.surfaceSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
});
