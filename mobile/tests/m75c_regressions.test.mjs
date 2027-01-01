import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(MOBILE_ROOT, 'src');

function readSrc(relPath) {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

function listFilesRecursive(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test('RouteMapPreview never mounts LiveMapView or IntersectionObserver (zero WebGL in lists)', () => {
  const source = readSrc('components/ui/RouteMapPreview.tsx');
  assert.doesNotMatch(source, /import[^\n]*LiveMapView/);
  assert.doesNotMatch(source, /<LiveMapView/);
  assert.doesNotMatch(source, /IntersectionObserver/);
  assert.match(source, /<RoutePolyline/);
});

test('CheckInModal keeps FullBleedMap permanently mounted outside the step === "record" branch', () => {
  const source = readSrc('screens/CheckInModal.tsx');
  const mapIdx = source.indexOf('<FullBleedMap');
  const recordIdx = source.indexOf("{step === 'record' ?");
  assert.ok(mapIdx > -1, 'FullBleedMap must be rendered in CheckInModal');
  assert.ok(recordIdx > -1, 'step === record branch must exist');
  assert.ok(
    mapIdx < recordIdx,
    'FullBleedMap must stay mounted above/outside the conditional step === "record" branch',
  );
});

test('LiveMapView web uses ResizeObserver, webglcontextrestored, and 2D diamond user marker', () => {
  const webSource = readSrc('components/ui/LiveMapView.web.tsx');
  assert.match(webSource, /ResizeObserver/);
  assert.match(webSource, /webglcontextrestored/);
  assert.match(webSource, /createUserDiamondElement/);
  assert.match(webSource, /theme\.colors\.accent/);
  assert.match(webSource, /theme\.colors\.canvas/);
  assert.match(webSource, /rotate\(45deg\)/);
  assert.doesNotMatch(webSource, /setRotation/);
  assert.doesNotMatch(webSource, /createGpsArrowElement/);

  const nativeSource = readSrc('components/ui/LiveMapView.native.tsx');
  assert.match(nativeSource, /userLocation=\{userPt\}/);
  assert.doesNotMatch(nativeSource, /right:\s*18/);
  assert.doesNotMatch(nativeSource, /bottom:\s*18/);

  const polylineSource = readSrc('components/ui/RoutePolyline.tsx');
  assert.match(polylineSource, /userXY/);
  assert.match(polylineSource, /rotate\(45 /);
  assert.match(polylineSource, /theme\.colors\.accentSoft/);
});

test('TripMediaCarousel renders route slide 0, attached photos, and pagination dots for >= 2 slides', () => {
  const carousel = readSrc('components/feed/TripMediaCarousel.tsx');
  assert.match(carousel, /RouteMapPreview/);
  assert.match(carousel, /feed_url/);
  assert.match(carousel, /full_url/);
  assert.match(carousel, /slideCount >= 2/);
  assert.match(carousel, /pagingEnabled/);

  const lightbox = readSrc('components/feed/PhotoLightboxModal.tsx');
  assert.match(lightbox, /resizeMode="contain"/);
  assert.match(lightbox, /event\.key === 'Escape'/);
  assert.match(lightbox, /useSafeAreaInsets/);
  assert.match(lightbox, /pagingEnabled/);
});

test('P1 regression: PhotoLightboxModal updates pagination on web scroll via deduped onScroll', () => {
  const lightbox = readSrc('components/feed/PhotoLightboxModal.tsx');
  assert.match(lightbox, /onScroll=\{handleMomentumScrollEnd\}/);
  assert.match(lightbox, /onMomentumScrollEnd=\{handleMomentumScrollEnd\}/);
  assert.match(lightbox, /setActiveIndex\(\(prev\) => \(prev === clamped \? prev : clamped\)\)/);
});

test('P1 regression: TripMediaCarousel validates decoded polyline coordinates before counting slide 0', () => {
  const carousel = readSrc('components/feed/TripMediaCarousel.tsx');
  assert.match(carousel, /import \{ decodePolyline \} from '@\/components\/ui\/RoutePolyline'/);
  assert.match(carousel, /const decodedCoords = useMemo/);
  assert.match(carousel, /decodePolyline\(encodedPolyline\)/);
  assert.match(carousel, /const hasRoute = decodedCoords\.length >= 2/);
  assert.match(carousel, /points=\{decodedCoords\}/);
  assert.doesNotMatch(carousel, /encodedPolyline\.length > 0\)\s*\|\|/);
});

test('TripDetailModal uses LiveMapView, author_id ownership check, PhotoLightboxModal, and aligned renderableMedia indices', () => {
  const source = readSrc('screens/TripDetailModal.tsx');
  assert.match(source, /<LiveMapView/);
  assert.match(source, /trip\.author_id/);
  assert.match(source, /profile\.id/);
  assert.match(source, /useSafeAreaInsets/);
  assert.match(source, /PhotoLightboxModal/);
  assert.match(source, /const renderableMedia = useMemo/);
  assert.match(source, /renderableMedia\.map\(\(item\) => \(\{ id: item\.mediaId, uri: item\.fullUri \}\)\)/);
  assert.match(source, /renderableMedia\.map\(\(item, idx\) =>/);
  assert.doesNotMatch(source, /mediaAssets\.map\(\(asset, idx\) =>/);
});

test('ShareCardModal is deleted and unreferenced anywhere in mobile/src', () => {
  assert.equal(
    fs.existsSync(path.join(SRC_ROOT, 'components/ui/ShareCardModal.tsx')),
    false,
    'ShareCardModal.tsx must be deleted',
  );
  for (const file of listFilesRecursive(SRC_ROOT)) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      content.includes('ShareCardModal'),
      false,
      `Found lingering ShareCardModal reference in ${path.relative(MOBILE_ROOT, file)}`,
    );
  }
});

test('Badge suppresses BadgeIcon overlay when custom raster artwork is rendered', () => {
  const source = readSrc('components/Badge.tsx');
  assert.match(source, /const customImageSource = assetKey \? \{ uri: assetKey \} : BADGE_ARTWORK\[tier\];/);
  assert.match(source, /const hasCustomImage = Boolean\(customImageSource\);/);
  assert.match(source, /\{!hasCustomImage \? \(/);
  assert.doesNotMatch(source, /\{!assetKey \? \(/);
});

test('RouteMapPreview renders two-layer stack (RoutePolyline underneath + overlaid Image) without client MapTiler static URLs', () => {
  const mapCfg = readSrc('config/mapConfig.ts');
  assert.match(mapCfg, /export function buildStaticMapUrl\(/);
  assert.match(mapCfg, /FREE_LIGHT_FALLBACK_STYLE/);
  assert.doesNotMatch(mapCfg, /streets-v2-light\/static/);

  const preview = readSrc('components/ui/RouteMapPreview.tsx');
  assert.match(preview, /mapSnapshotUrl/);
  assert.match(preview, /<RoutePolyline/);
  assert.match(preview, /<Image/);
  assert.match(preview, /onLoad=\{\(\) => setSnapshotLoaded\(true\)\}/);
  assert.match(preview, /onError=\{\(\) => \{/);
  assert.match(preview, /setSnapshotFailed\(true\)/);
  assert.match(preview, /StyleSheet\.absoluteFillObject/);
  assert.match(preview, /theme\.colors\.surfaceMuted/);
  assert.doesNotMatch(preview, /buildStaticMapUrl/);
  assert.doesNotMatch(preview, /import[^\n]*LiveMapView/);
  assert.doesNotMatch(preview, /<LiveMapView/);
  assert.doesNotMatch(preview, /maplibre-gl/);

  const pulse = readSrc('screens/PulseScreen.tsx');
  const tripCard = readSrc('features/feed/TripFeedCard.tsx');
  assert.match(tripCard, /encodedPolyline=\{trip\.feed_polyline\}/);
  assert.match(tripCard, /mapSnapshotUrl=\{trip\.map_snapshot_url\}/);
  assert.match(tripCard, /Number\.isFinite\(trip\.distance_m\)/);
  assert.match(pulse, /navigation\.navigate\('TripDetail',/);
});
