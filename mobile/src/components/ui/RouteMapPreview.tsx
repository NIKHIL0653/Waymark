import React, { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { decodePolyline, RoutePolyline } from '@/components/ui/RoutePolyline';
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
 * Lightweight non-interactive route map preview reusing the OpenStreetMap + Leaflet
 * stack from LiveMapView (no duplicate map SDK). Falls back cleanly to RoutePolyline
 * when running on native, when coordinates are empty, or when tiles fail to load.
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
  const [tileFailed, setTileFailed] = useState(false);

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

  const coordsKey = useMemo(() => {
    if (coords.length === 0) return '';
    const first = coords[0];
    const last = coords[coords.length - 1];
    return `${coords.length}:${first[0].toFixed(5)},${first[1].toFixed(5)}:${last[0].toFixed(5)},${last[1].toFixed(5)}`;
  }, [coords]);

  useEffect(() => {
    setTileFailed(false);
  }, [coordsKey]);

  const channelId = useMemo(() => `wm_map_${Math.random().toString(36).slice(2, 10)}`, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'waymark:tileerror' && event.data?.channel === channelId) {
        setTileFailed(true);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [channelId]);

  const srcDoc = useMemo(() => {
    if (coords.length < 2) return '';
    const serialized = JSON.stringify(coords);
    const attrCtrl = showAttribution ? 'true' : 'false';
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>
  html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: ${theme.colors.surfaceSubtle}; }
  .leaflet-control-attribution { font-size: 8px; opacity: 0.72; background: rgba(255,255,255,0.78); padding: 1px 4px; }
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
  try {
    const pts = ${serialized};
    const map = L.map('map', {
      zoomControl: false,
      preferCanvas: true,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      touchZoom: false,
      boxZoom: false,
      keyboard: false,
      attributionControl: ${attrCtrl}
    });
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      crossOrigin: true,
      attribution: '&copy; OpenStreetMap'
    });
    let errorCount = 0;
    let loadedCount = 0;
    tiles.on('tileload', () => { loadedCount += 1; });
    tiles.on('tileerror', () => {
      errorCount += 1;
      if (loadedCount === 0 && errorCount >= 2 && window.parent) {
        window.parent.postMessage({ type: 'waymark:tileerror', channel: '${channelId}' }, '*');
      }
    });
    tiles.addTo(map);
    L.polyline(pts, {
      color: '${strokeColor}',
      weight: ${strokeWidth},
      opacity: 0.96,
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(map);
    L.circleMarker(pts[0], {
      radius: 5,
      color: '${strokeColor}',
      weight: 2.5,
      fillColor: '#FFFFFF',
      fillOpacity: 1
    }).addTo(map);
    L.circleMarker(pts[pts.length - 1], {
      radius: 5.5,
      color: '#FFFFFF',
      weight: 2,
      fillColor: '${strokeColor}',
      fillOpacity: 1
    }).addTo(map);
    map.fitBounds(L.latLngBounds(pts), {
      padding: [${padding}, ${padding}],
      maxZoom: ${maxZoom},
      animate: false
    });
  } catch (_err) {
    if (window.parent) {
      window.parent.postMessage({ type: 'waymark:tileerror', channel: '${channelId}' }, '*');
    }
  }
</script>
</body>
</html>`;
  }, [channelId, coords, maxZoom, padding, showAttribution, strokeColor, strokeWidth]);

  if (coords.length < 2) {
    return null;
  }

  if (Platform.OS !== 'web' || tileFailed || !srcDoc) {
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
      {React.createElement('iframe', {
        title: accessibilityLabel,
        srcDoc,
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          pointerEvents: 'none',
        },
        sandbox: 'allow-scripts allow-same-origin',
      })}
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
