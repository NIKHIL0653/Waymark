import React, { useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { RouteSketch } from '@/components/ui/MagicUI';
import { theme } from '@/theme/tokens';

export interface MapPoint {
  lat: number;
  lng: number;
}

export interface MapCheckpoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  cleared?: boolean;
  active?: boolean;
}

/**
 * Real interactive OpenStreetMap view via Leaflet (no API key required, $0 cost).
 * Centers on the USER's real live GPS position and renders quest checkpoint geofence rings.
 */
export function LiveMapView({
  points,
  userLocation,
  checkpoints = [],
  center = { lat: 22.527571, lng: 88.388681 },
  strokeColor = theme.colors.purple500,
  interactive = true,
  showFinishPin = false,
  height = '100%',
  seed = 'waymark',
}: {
  points: MapPoint[];
  userLocation?: MapPoint | null;
  checkpoints?: MapCheckpoint[];
  center?: MapPoint;
  strokeColor?: string;
  interactive?: boolean;
  showFinishPin?: boolean;
  height?: number | '100%';
  seed?: string;
}): React.ReactElement {
  const safePoints = useMemo(() => {
    return points.filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0),
    );
  }, [points]);

  const mapCenter =
    userLocation ??
    safePoints[safePoints.length - 1] ??
    (checkpoints[0] ? { lat: checkpoints[0].lat, lng: checkpoints[0].lng } : center);

  const srcDoc = useMemo(() => {
    const ptsJson = JSON.stringify(safePoints.map((p) => [p.lat, p.lng]));
    const centerJson = JSON.stringify([mapCenter.lat, mapCenter.lng]);
    const userJson = JSON.stringify(userLocation ? [userLocation.lat, userLocation.lng] : null);
    const cpJson = JSON.stringify(checkpoints);

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>
  html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #F2F1F5; }
  .leaflet-control-attribution { font-size: 9px; opacity: 0.7; }
  .cp-label {
    background: #FFFFFF;
    color: #14121A;
    border: 1px solid #E4E2EA;
    border-radius: 6px;
    padding: 2px 6px;
    font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif;
    font-size: 11px;
    font-weight: 600;
    box-shadow: 0 2px 6px rgba(20,18,26,0.12);
    white-space: nowrap;
  }
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
  const pts = ${ptsJson};
  const center = ${centerJson};
  const userLoc = ${userJson};
  const checkpoints = ${cpJson};

  const map = L.map('map', {
    center: center,
    zoom: 17,
    zoomControl: false,
    dragging: ${interactive ? 'true' : 'false'},
    scrollWheelZoom: ${interactive ? 'true' : 'false'},
    doubleClickZoom: ${interactive ? 'true' : 'false'},
    touchZoom: ${interactive ? 'true' : 'false'},
    attributionControl: true
  });

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  const boundsPts = [];

  // Render quest checkpoint geofence circles + labelled pins
  checkpoints.forEach((cp) => {
    const pos = [cp.lat, cp.lng];
    boundsPts.push(pos);
    const ringColor = cp.cleared ? '#16A34A' : (cp.active ? '#5B4BD5' : '#8A8696');
    L.circle(pos, {
      radius: cp.radiusMeters || 100,
      color: ringColor,
      weight: cp.active ? 2 : 1.5,
      dashArray: cp.cleared ? undefined : '5,5',
      fillColor: ringColor,
      fillOpacity: cp.active ? 0.14 : 0.06
    }).addTo(map);

    L.circleMarker(pos, {
      radius: cp.active ? 7 : 5,
      color: '#FFFFFF',
      weight: 2,
      fillColor: ringColor,
      fillOpacity: 1
    }).addTo(map).bindTooltip(cp.name, {
      permanent: Boolean(cp.active),
      direction: 'top',
      offset: [0, -10],
      className: 'cp-label'
    });
  });

  // Render recorded route polyline
  if (pts.length >= 2) {
    L.polyline(pts, {
      color: '${strokeColor}',
      weight: 5,
      opacity: 0.95,
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(map);
    L.circleMarker(pts[0], {
      radius: 7,
      color: '#14121A',
      weight: 2.5,
      fillColor: '#4ADE80',
      fillOpacity: 1
    }).addTo(map);
    if (${showFinishPin ? 'true' : 'false'}) {
      const finishIcon = L.divIcon({
        className: 'finish-pin',
        html: '<div style="width:18px;height:18px;border-radius:9px;background:#14121A;border:2.5px solid #FFFFFF;box-shadow:0 2px 6px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-size:10px;font-weight:700;">✓</div>',
        iconSize: [18, 18],
        iconAnchor: [9, 9]
      });
      L.marker(pts[pts.length - 1], { icon: finishIcon }).addTo(map);
    }
    pts.forEach((p) => boundsPts.push(p));
  }

  // Render live USER position dot (distinct blue-purple GPS beacon)
  if (userLoc) {
    boundsPts.push(userLoc);
    L.circleMarker(userLoc, {
      radius: 14,
      color: '#2563EB',
      weight: 0,
      fillColor: '#2563EB',
      fillOpacity: 0.22
    }).addTo(map);
    L.circleMarker(userLoc, {
      radius: 7,
      color: '#FFFFFF',
      weight: 3,
      fillColor: '#2563EB',
      fillOpacity: 1
    }).addTo(map);
  }

  if (boundsPts.length >= 2) {
    map.fitBounds(L.latLngBounds(boundsPts), {
      paddingTopLeft: [36, ${interactive ? 100 : 28}],
      paddingBottomRight: [36, ${interactive ? 270 : 28}],
      maxZoom: 17
    });
  } else {
    map.panBy([0, ${interactive ? 120 : 0}], { animate: false });
  }
</script>
</body>
</html>`;
  }, [checkpoints, interactive, mapCenter.lat, mapCenter.lng, safePoints, showFinishPin, strokeColor, userLocation]);

  if (Platform.OS !== 'web') {
    return (
      <View style={[styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }]}>
        <RouteSketch seed={seed} height={typeof height === 'number' ? height : 360} />
      </View>
    );
  }

  return (
    <View style={[styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }]}>
      {React.createElement('iframe', {
        title: 'Waymark Live Map',
        srcDoc,
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          pointerEvents: interactive ? 'auto' : 'none',
        },
        loading: 'lazy',
        sandbox: 'allow-scripts allow-same-origin',
      })}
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
