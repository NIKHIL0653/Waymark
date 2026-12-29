import { decodePolyline } from '@/components/ui/RoutePolyline';
import { theme } from '@/theme/tokens';
import type { ShareCardExportPayload, ShareCaptureResult } from '@/services/shareStudio.types';

/** Web haptic calls are silent no-ops. */
export async function triggerLightHaptic(): Promise<void> {
  return;
}

export async function triggerSuccessHaptic(): Promise<void> {
  return;
}

function getCardDimensions(template: ShareCardExportPayload['template']): {
  width: number;
  height: number;
} {
  if (template === 'story') return { width: 1080, height: 1920 };
  return { width: 1080, height: 1080 };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function resolveCoords(payload: ShareCardExportPayload): Array<[number, number]> {
  if (payload.encodedPolyline && payload.encodedPolyline.length > 0) {
    return decodePolyline(payload.encodedPolyline);
  }
  if (payload.points && payload.points.length > 0) {
    return payload.points.map(([lat, lng]) => [lat, lng]);
  }
  return [];
}

function projectToBox(
  coords: Array<[number, number]>,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  maxZoom = 17,
): {
  project: (pt: [number, number]) => [number, number];
  zoom: number;
  centerLat: number;
  centerLng: number;
} {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of coords) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  const toWorldX = (lng: number, zoom: number) => ((lng + 180) / 360) * 256 * Math.pow(2, zoom);
  const toWorldY = (lat: number, zoom: number) => {
    const rad = (lat * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 256 * Math.pow(2, zoom);
  };

  const pad = Math.min(boxW, boxH) * 0.14;
  const availW = Math.max(boxW - pad * 2, 10);
  const availH = Math.max(boxH - pad * 2, 10);
  let zoom = maxZoom;
  for (let z = maxZoom; z >= 2; z -= 1) {
    const spanX = Math.abs(toWorldX(maxLng, z) - toWorldX(minLng, z));
    const spanY = Math.abs(toWorldY(maxLat, z) - toWorldY(minLat, z));
    if (spanX <= availW && spanY <= availH) {
      zoom = z;
      break;
    }
    zoom = z;
  }

  const cx = toWorldX(centerLng, zoom);
  const cy = toWorldY(centerLat, zoom);
  const project = ([lat, lng]: [number, number]): [number, number] => [
    boxX + boxW / 2 + (toWorldX(lng, zoom) - cx),
    boxY + boxH / 2 + (toWorldY(lat, zoom) - cy),
  ];

  return { project, zoom, centerLat, centerLng };
}

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

async function drawMapTilesOnCanvas(
  ctx: CanvasRenderingContext2D,
  centerLat: number,
  centerLng: number,
  zoom: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): Promise<boolean> {
  const scale = Math.pow(2, zoom);
  const tileSize = 256;
  const centerWorldX = ((centerLng + 180) / 360) * tileSize * scale;
  const rad = (centerLat * Math.PI) / 180;
  const centerWorldY =
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * tileSize * scale;

  const leftWorld = centerWorldX - boxW / 2;
  const topWorld = centerWorldY - boxH / 2;
  const minTx = Math.floor(leftWorld / tileSize);
  const maxTx = Math.floor((leftWorld + boxW) / tileSize);
  const minTy = Math.floor(topWorld / tileSize);
  const maxTy = Math.floor((topWorld + boxH) / tileSize);

  const tasks: Array<{ tx: number; ty: number; dx: number; dy: number }> = [];
  for (let tx = minTx; tx <= maxTx; tx += 1) {
    for (let ty = minTy; ty <= maxTy; ty += 1) {
      if (ty < 0 || ty >= scale) continue;
      tasks.push({
        tx: ((tx % scale) + scale) % scale,
        ty,
        dx: boxX + tx * tileSize - leftWorld,
        dy: boxY + ty * tileSize - topWorld,
      });
    }
  }
  if (tasks.length === 0 || tasks.length > 25) return false;

  const imgs = await Promise.all(
    tasks.map((t) => loadCorsImage(`https://tile.openstreetmap.org/${zoom}/${t.tx}/${t.ty}.png`)),
  );
  let loaded = 0;
  ctx.save();
  roundRect(ctx, boxX, boxY, boxW, boxH, 32);
  ctx.clip();
  imgs.forEach((img, i) => {
    if (!img) return;
    ctx.drawImage(img, tasks[i].dx, tasks[i].dy, tileSize, tileSize);
    loaded += 1;
  });
  ctx.restore();

  if (loaded > 0) {
    ctx.save();
    ctx.font = '500 18px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = 'rgba(20,18,26,0.68)';
    ctx.textAlign = 'right';
    ctx.fillText('© OpenStreetMap', boxX + boxW - 18, boxY + boxH - 16);
    ctx.restore();
    return true;
  }
  return false;
}

function drawRouteOnCanvas(
  ctx: CanvasRenderingContext2D,
  coords: Array<[number, number]>,
  project: (pt: [number, number]) => [number, number],
  strokeWidth: number,
): void {
  if (coords.length < 2) return;
  ctx.save();
  ctx.beginPath();
  coords.forEach((pt, idx) => {
    const [x, y] = project(pt);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = theme.colors.accent;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  const [sx, sy] = project(coords[0]);
  const [ex, ey] = project(coords[coords.length - 1]);
  ctx.beginPath();
  ctx.arc(sx, sy, strokeWidth * 0.9, 0, Math.PI * 2);
  ctx.fillStyle = theme.colors.canvas;
  ctx.fill();
  ctx.lineWidth = strokeWidth * 0.45;
  ctx.strokeStyle = theme.colors.accent;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(ex, ey, strokeWidth * 1.05, 0, Math.PI * 2);
  ctx.fillStyle = theme.colors.accent;
  ctx.fill();
  ctx.lineWidth = strokeWidth * 0.35;
  ctx.strokeStyle = theme.colors.canvas;
  ctx.stroke();
  ctx.restore();
}

async function renderCardToPngBlob(
  payload: ShareCardExportPayload,
  includeMap: boolean,
): Promise<{ blob: Blob; mapFallback: boolean }> {
  if (typeof document === 'undefined') {
    throw new Error('Canvas export is unavailable in this environment.');
  }
  const { width, height } = getCardDimensions(payload.template);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context.');
  }

  const isSticker = payload.template === 'sticker';
  const isStory = payload.template === 'story';
  const pad = isStory ? 84 : 72;

  if (!isSticker) {
    ctx.fillStyle = theme.colors.canvas;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.clearRect(0, 0, width, height);
  }

  // Wordmark
  ctx.font = '600 28px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = isSticker ? theme.colors.accent : theme.colors.textPrimary;
  ctx.textAlign = 'left';
  ctx.fillText('WAYMARK', pad, pad + 26);

  // Optional badge pill
  if (payload.badgeLabel) {
    ctx.font = '600 24px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    const textW = ctx.measureText(payload.badgeLabel).width;
    const pillW = textW + 44;
    const pillH = 52;
    const pillX = width - pad - pillW;
    const pillY = pad - 8;
    roundRect(ctx, pillX, pillY, pillW, pillH, 26);
    ctx.fillStyle = theme.colors.accentSoft;
    ctx.fill();
    ctx.fillStyle = theme.colors.accentDark;
    ctx.textAlign = 'center';
    ctx.fillText(payload.badgeLabel, pillX + pillW / 2, pillY + 34);
  }

  // Route stage
  const stageTop = pad + 88;
  const statsHeight = isStory ? 340 : 280;
  const stageW = width - pad * 2;
  const stageH = height - stageTop - statsHeight - pad;
  if (!isSticker) {
    roundRect(ctx, pad, stageTop, stageW, stageH, 32);
    ctx.fillStyle = theme.colors.surfaceSubtle;
    ctx.fill();
    ctx.strokeStyle = theme.colors.border;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const coords = resolveCoords(payload);
  let mapFallback = false;
  if (coords.length >= 2) {
    const { project, zoom, centerLat, centerLng } = projectToBox(
      coords,
      pad,
      stageTop,
      stageW,
      stageH,
      17,
    );
    if (!isSticker && includeMap) {
      const rendered = await drawMapTilesOnCanvas(
        ctx,
        centerLat,
        centerLng,
        zoom,
        pad,
        stageTop,
        stageW,
        stageH,
      );
      if (!rendered) {
        mapFallback = true;
      }
    }
    drawRouteOnCanvas(ctx, coords, project, isSticker ? 16 : 12);
  }

  // Sticker footer backing (AllTrails-style high-contrast card so stats stay legible on any photo)
  const titleY = stageTop + stageH + 74;
  if (isSticker) {
    roundRect(ctx, pad - 12, titleY - 58, width - (pad - 12) * 2, statsHeight - 10, 28);
    ctx.fillStyle = theme.colors.surfaceOverlay;
    ctx.fill();
  }

  // Title
  ctx.textAlign = 'left';
  ctx.font = '600 48px Georgia, serif';
  ctx.fillStyle = isSticker ? theme.colors.canvas : theme.colors.textPrimary;
  ctx.fillText(payload.title.slice(0, 32), pad, titleY);

  // Hairline divider
  const dividerY = titleY + 34;
  if (!isSticker) {
    ctx.strokeStyle = theme.colors.border;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pad, dividerY);
    ctx.lineTo(width - pad, dividerY);
    ctx.stroke();
  }

  // 3-column tabular stats
  const stats = [
    { label: 'DISTANCE', value: payload.distanceLabel },
    { label: 'ELEVATION', value: payload.elevationLabel },
    { label: 'DURATION', value: payload.durationLabel },
  ];
  const colW = (width - pad * 2) / 3;
  const statLabelY = dividerY + 52;
  const statValY = statLabelY + 58;

  stats.forEach((stat, idx) => {
    const x = pad + colW * idx;
    if (idx > 0 && !isSticker) {
      ctx.strokeStyle = theme.colors.border;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 20, dividerY + 28);
      ctx.lineTo(x - 20, statValY + 12);
      ctx.stroke();
    }
    ctx.textAlign = 'left';
    ctx.font = '500 22px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = isSticker ? 'rgba(255,255,255,0.85)' : theme.colors.textMuted;
    ctx.fillText(stat.label, x, statLabelY);

    ctx.font = '600 48px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = isSticker ? theme.colors.canvas : theme.colors.textPrimary;
    ctx.fillText(stat.value, x, statValY);
  });

  const blob = await new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((out) => {
        if (out) resolve(out);
        else reject(new Error('Failed to encode PNG image.'));
      }, 'image/png');
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to encode PNG image.'));
    }
  });
  return { blob, mapFallback };
}

/**
 * Direct Canvas PNG export on Web PWA (avoids html2canvas SVG issues).
 * Renders CORS-safe OpenStreetMap tiles when enabled; falls back cleanly to vector-only on taint/load error.
 * Uses Web Share API file sharing when supported, falling back to PNG download.
 */
export async function exportAndShareCard(
  payload: ShareCardExportPayload,
): Promise<ShareCaptureResult> {
  const wantsMap = Boolean(payload.showMap) && payload.template !== 'sticker';
  let result: { blob: Blob; mapFallback: boolean };
  try {
    result = await renderCardToPngBlob(payload, wantsMap);
  } catch {
    if (!wantsMap) {
      throw new Error('Could not export share card.');
    }
    // Canvas was tainted by cross-origin tiles; retry vector-only cleanly.
    const fallback = await renderCardToPngBlob(payload, false);
    result = { blob: fallback.blob, mapFallback: true };
  }
  const { blob, mapFallback } = result;
  const safeName = payload.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'waymark-trip';
  const fileName = `${safeName}-${payload.template}.png`;

  if (typeof navigator !== 'undefined' && typeof File !== 'undefined') {
    const file = new File([blob], fileName, { type: 'image/png' });
    const navWithShare = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
    };
    if (navWithShare.share && navWithShare.canShare?.({ files: [file] })) {
      try {
        await navWithShare.share({ files: [file], title: payload.title });
        return { method: 'web_share', mapFallback };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return { method: 'web_share', mapFallback };
        }
        // Fall through to PNG download.
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { method: 'download', uri: url, mapFallback };
}
