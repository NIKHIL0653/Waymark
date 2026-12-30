import React, { useEffect, useMemo, useRef, useState } from 'react';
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
 * adapter (zero duplicate map SDK, zero pan/zoom tile churn). On web, mounts the WebGL
 * map only while near/inside the viewport (IntersectionObserver) to stay well under
 * iPhone Safari's concurrent WebGL context limit and reduce MapTiler tile requests.
 * Falls back cleanly to lightweight SVG RoutePolyline off-screen, on native, when
 * coordinates are empty, when unconfigured, or if WebGL/style loading fails.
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
  const hostRef = useRef<View | null>(null);
  const [inViewport, setInViewport] = useState<boolean>(
    Platform.OS === 'web' && typeof IntersectionObserver === 'undefined',
  );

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

  useEffect(() => {
    if (Platform.OS !== 'web' || !styleUrl || coords.length < 2) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInViewport(true);
      return;
    }
    const node = hostRef.current as unknown as Element | null;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInViewport(entry.isIntersecting);
        }
      },
      { rootMargin: '200px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [coords.length, styleUrl]);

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
      ref={hostRef}
      style={[styles.container, { height }, !showBorder && styles.noBorder]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {inViewport ? (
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
      ) : (
        <RoutePolyline
          encodedPolyline={encodedPolyline}
          points={points}
          height={height}
          strokeColor={strokeColor}
          strokeWidth={strokeWidth}
          showBorder={false}
          animated={false}
          accessibilityLabel={accessibilityLabel}
        />
      )}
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
