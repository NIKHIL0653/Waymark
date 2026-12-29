import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { RoutePolyline } from '@/components/ui/RoutePolyline';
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
 * Mounts the iframe once and pushes live GPS/trail/checkpoint updates via postMessage
 * so tiles never reload, flash blank, or shake during active recording.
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
  seed: _seed = 'waymark',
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
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);

  const safePoints = useMemo(() => {
    return points.filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0),
    );
  }, [points]);

  const initialCenter = useRef<MapPoint>(
    userLocation ??
      safePoints[safePoints.length - 1] ??
      (checkpoints[0] ? { lat: checkpoints[0].lat, lng: checkpoints[0].lng } : center),
  );

  const latestPayloadRef = useRef({
    points: safePoints.map((p) => [p.lat, p.lng]),
    userLocation: userLocation ? [userLocation.lat, userLocation.lng] : null,
    checkpoints,
    strokeColor,
    showFinishPin,
    interactive,
  });

  latestPayloadRef.current = {
    points: safePoints.map((p) => [p.lat, p.lng]),
    userLocation: userLocation ? [userLocation.lat, userLocation.lng] : null,
    checkpoints,
    strokeColor,
    showFinishPin,
    interactive,
  };

  // Build iframe HTML once on mount (never depends on live GPS updates).
  const srcDoc = useMemo(() => {
    const startCenter = JSON.stringify([initialCenter.current.lat, initialCenter.current.lng]);
    const isInteractive = interactive ? 'true' : 'false';
    const topPad = interactive ? 100 : 28;
    const botPad = interactive ? 270 : 28;
    const panOffset = interactive ? 120 : 0;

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
  const map = L.map('map', {
    center: ${startCenter},
    zoom: 17,
    zoomControl: false,
    preferCanvas: true,
    zoomAnimation: false,
    fadeAnimation: false,
    markerZoomAnimation: false,
    dragging: ${isInteractive},
    scrollWheelZoom: ${isInteractive},
    doubleClickZoom: ${isInteractive},
    touchZoom: ${isInteractive},
    attributionControl: true
  });

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    crossOrigin: true,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  const checkpointLayer = L.layerGroup().addTo(map);
  let routePolyline = null;
  let startDot = null;
  let finishMarker = null;
  let userHalo = null;
  let userDot = null;
  let hasFitted = false;
  let lastCheckpointKey = '';

  function render(data) {
    if (!data) return;
    const pts = Array.isArray(data.points) ? data.points : [];
    const userLoc = Array.isArray(data.userLocation) ? data.userLocation : null;
    const cps = Array.isArray(data.checkpoints) ? data.checkpoints : [];
    const stroke = data.strokeColor || '#5B4BD5';
    const boundsPts = [];

    const cpKey = cps.map((c) => c.id + ':' + (c.cleared ? 1 : 0) + ':' + (c.active ? 1 : 0)).join('|');
    if (cpKey !== lastCheckpointKey) {
      checkpointLayer.clearLayers();
      cps.forEach((cp) => {
        const pos = [cp.lat, cp.lng];
        const ringColor = cp.cleared ? '#16A34A' : (cp.active ? '#5B4BD5' : '#8A8696');
        L.circle(pos, {
          radius: cp.radiusMeters || 100,
          color: ringColor,
          weight: cp.active ? 2 : 1.5,
          dashArray: cp.cleared ? undefined : '5,5',
          fillColor: ringColor,
          fillOpacity: cp.active ? 0.14 : 0.06
        }).addTo(checkpointLayer);

        L.circleMarker(pos, {
          radius: cp.active ? 7 : 5,
          color: '#FFFFFF',
          weight: 2,
          fillColor: ringColor,
          fillOpacity: 1
        }).addTo(checkpointLayer).bindTooltip(cp.name, {
          permanent: Boolean(cp.active),
          direction: 'top',
          offset: [0, -10],
          className: 'cp-label'
        });
      });
      lastCheckpointKey = cpKey;
    }
    cps.forEach((cp) => boundsPts.push([cp.lat, cp.lng]));

    if (pts.length >= 2) {
      if (!routePolyline) {
        routePolyline = L.polyline(pts, {
          color: stroke,
          weight: 5,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(map);
      } else {
        routePolyline.setLatLngs(pts);
        routePolyline.setStyle({ color: stroke });
      }
      if (!startDot) {
        startDot = L.circleMarker(pts[0], {
          radius: 7,
          color: '#14121A',
          weight: 2.5,
          fillColor: '#4ADE80',
          fillOpacity: 1
        }).addTo(map);
      } else {
        startDot.setLatLng(pts[0]);
      }
      if (data.showFinishPin) {
        const lastPt = pts[pts.length - 1];
        if (!finishMarker) {
          const finishIcon = L.divIcon({
            className: 'finish-pin',
            html: '<div style="width:18px;height:18px;border-radius:9px;background:#14121A;border:2.5px solid #FFFFFF;box-shadow:0 2px 6px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-size:10px;font-weight:700;">✓</div>',
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          });
          finishMarker = L.marker(lastPt, { icon: finishIcon }).addTo(map);
        } else {
          finishMarker.setLatLng(lastPt);
        }
      }
      pts.forEach((p) => boundsPts.push(p));
    }

    if (userLoc) {
      boundsPts.push(userLoc);
      if (!userHalo) {
        userHalo = L.circleMarker(userLoc, {
          radius: 14, color: '#2563EB', weight: 0, fillColor: '#2563EB', fillOpacity: 0.22
        }).addTo(map);
        userDot = L.circleMarker(userLoc, {
          radius: 7, color: '#FFFFFF', weight: 3, fillColor: '#2563EB', fillOpacity: 1
        }).addTo(map);
      } else {
        userHalo.setLatLng(userLoc);
        userDot.setLatLng(userLoc);
      }
    }

    if (!hasFitted && boundsPts.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsPts), {
        paddingTopLeft: [36, ${topPad}],
        paddingBottomRight: [36, ${botPad}],
        maxZoom: 17,
        animate: false
      });
      hasFitted = true;
    } else if (!hasFitted && boundsPts.length === 1) {
      map.setView(boundsPts[0], 17, { animate: false });
      map.panBy([0, ${panOffset}], { animate: false });
      hasFitted = true;
    }
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg && msg.type === 'waymark:update') {
      render(msg.payload);
    }
  });

  if (window.parent) {
    window.parent.postMessage({ type: 'waymark:ready' }, '*');
  }
</script>
</body>
</html>`;
  }, [interactive]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'waymark:ready') {
        readyRef.current = true;
        iframeRef.current?.contentWindow?.postMessage(
          { type: 'waymark:update', payload: latestPayloadRef.current },
          '*',
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || !readyRef.current) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'waymark:update', payload: latestPayloadRef.current },
      '*',
    );
  }, [checkpoints, interactive, safePoints, showFinishPin, strokeColor, userLocation]);

  if (Platform.OS !== 'web') {
    const rawPts: ReadonlyArray<readonly [number, number]> = safePoints.map((p) => [p.lat, p.lng]);
    const cpPts: ReadonlyArray<readonly [number, number]> = checkpoints.map((c) => [c.lat, c.lng]);
    return (
      <View style={[styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }]}>
        <RoutePolyline
          points={rawPts}
          waypoints={cpPts}
          strokeColor={strokeColor}
          height={typeof height === 'number' ? height : 360}
          showBorder={false}
          animated={false}
          accessibilityLabel="Live route map preview"
        />
      </View>
    );
  }

  return (
    <View style={[styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }]}>
      {React.createElement('iframe', {
        ref: iframeRef,
        title: 'Waymark Live Map',
        srcDoc,
        onLoad: () => {
          readyRef.current = true;
          iframeRef.current?.contentWindow?.postMessage(
            { type: 'waymark:update', payload: latestPayloadRef.current },
            '*',
          );
        },
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          pointerEvents: interactive ? 'auto' : 'none',
        },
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
