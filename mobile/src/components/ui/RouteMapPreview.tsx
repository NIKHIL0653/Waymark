import React, { useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { LiveMapView } from '@/components/ui/LiveMapView';
import { decodePolyline, RoutePolyline } from '@/components/ui/RoutePolyline';
import { clampMapZoom, resolveMapStyleUrl } from '@/config/mapConfig';
import { theme } from '@/theme/tokens';

export interface RouteMapPreviewProps {
  /** Google Encoded Polyline string (precision 5). */
  encodedPolyline?: string | null;
  /** Raw [lat, lng] coordinate pairs (exact recorded coordinates; no trimming). */
  points?: ReadonlyArray<readonly [number, number]> | null;
  height?: number;
  strokeColor?: string;
  strokeWidth?: number;
  maxZoom?: number;
  padding?: number;
  showAttribution?: boolean;
  showBorder?: boolean;
  animated?: boolean;
  accessibilityLabel?: string;
}

/**
 * Static, non-interactive route map preview powered by the shared MapLibre + MapTiler
 * adapter (zero duplicate map SDK, zero pan/zoom tile churn). Falls back cleanly to
 * lightweight SVG RoutePolyline on native, when coordinates are empty, when the map
 * style/key is unconfigured, or if WebGL/style loading fails.
 */
export function RouteMapPreview({
  encodedPolyline,
  points,
  height = 190,
  strokeColor = theme.colors.accent,
  strokeWidth = 3.5,
  maxZoom = 17,
  padding = 28,
  showAttribution = true,
  showBorder = true,
  animated = false,
  accessibilityLabel = 'Route map preview',
}: RouteMapPreviewProps): React.ReactElement | null {
  const coords = useMemo<Array<[number, number]>>(() => {
    const raw: Array<[number, number]> =
      encodedPolyline && encodedPolyline.length > 0
        ? decodePolyline(encodedPolyline)
        : points
          ? points.map(([lat, lng]) => [lat, lng])
          : [];
    return raw.filter(
      ([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0),
    );
  }, [encodedPolyline, points]);

  const mapPoints = useMemo(() => coords.map(([lat, lng]) => ({ lat, lng })), [coords]);
  const styleUrl = useMemo(() => resolveMapStyleUrl(), []);

  if (coords.length < 2) {
    return null;
  }

  if (Platform.OS !== 'web' || !styleUrl) {
    return (
      <RoutePolyline
        encodedPolyline={encodedPolyline}
        points={points}
        height={height}
        strokeColor={strokeColor}
        strokeWidth={strokeWidth}
        showBorder={showBorder}
        animated={animated}
        accessibilityLabel={accessibilityLabel}
      />
    );
  }

  return (
    <View
      style={[styles.container, { height }, !showBorder && styles.noBorder]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <LiveMapView
        points={mapPoints}
        strokeColor={strokeColor}
        interactive={false}
        showFinishPin
        maxZoom={clampMapZoom(maxZoom)}
        padding={padding}
        showAttribution={showAttribution}
        height={height}
        accessibilityLabel={accessibilityLabel}
      />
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
  noBorder: {
    borderTopWidth: 0,
    borderBottomWidth: 0,
  },
});
