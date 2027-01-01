import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Download, Globe, Lock, MoreVertical, Share2, Trash2, Users, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { LiveMapView } from '@/components/ui/LiveMapView';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { decodePolyline } from '@/components/ui/RoutePolyline';
import { ErrorBanner } from '@/components/ui/StateViews';
import { ShareStudioModal } from '@/components/share/ShareStudioModal';
import { PhotoLightboxModal, type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { ExplorerProfileModal } from '@/screens/ExplorerProfileModal';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { useRefreshFeed } from '@/hooks/queries';
import { apiRequest } from '@/services/api';
import { triggerLightHaptic } from '@/services/shareStudio';
import { theme } from '@/theme/tokens';
import type { TripDetailDto, TripFeedItemDto, TripVisibility } from '@/types/domain';

const VISIBILITY_OPTIONS: ReadonlyArray<{
  value: TripVisibility;
  label: string;
  helper: string;
}> = [
  { value: 'private', label: 'Only me', helper: 'Visible only to you.' },
  {
    value: 'followers',
    label: 'Followers',
    helper: 'Visible to your followers. Hidden from public feeds.',
  },
  {
    value: 'public',
    label: 'Everyone',
    helper: 'Visible to everyone on Feed and Stories.',
  },
];

function formatDurationSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 1) return '< 1m';
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export interface TripDetailModalProps {
  visible: boolean;
  tripId: string | null;
  initialTrip?: TripDetailDto | TripFeedItemDto | null;
  onVisibilityChanged?: (updated: TripDetailDto) => void;
  onDeleted?: (tripId: string) => void;
  onClose: () => void;
  presentation?: 'modal' | 'screen';
}

export function TripDetailModal({
  visible,
  tripId,
  initialTrip = null,
  onVisibilityChanged,
  onDeleted,
  onClose,
  presentation = 'modal',
}: TripDetailModalProps): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { token, profile } = useAuth();
  const refreshFeed = useRefreshFeed();
  const { showToast } = useToast();
  const [trip, setTrip] = useState<TripDetailDto | TripFeedItemDto | null>(initialTrip);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [visError, setVisError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [updatingVis, setUpdatingVis] = useState(false);
  const [ownerMenuOpen, setOwnerMenuOpen] = useState(false);
  const [exportingGpx, setExportingGpx] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [authorProfileHandle, setAuthorProfileHandle] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const isOwner = Boolean(
    trip &&
      profile &&
      (trip.author_id && profile.id
        ? trip.author_id === profile.id
        : Boolean(trip.author_handle && profile.handle && trip.author_handle === profile.handle)),
  );

  const handleExportGpx = async () => {
    if (!trip || exportingGpx || !token) return;
    setExportingGpx(true);
    setOwnerMenuOpen(false);
    try {
      const apiBase = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000';
      const res = await fetch(`${apiBase}/v1/trips/${encodeURIComponent(trip.id)}/gpx`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/gpx+xml',
        },
      });
      if (!res.ok) {
        throw new Error(`Export failed (HTTP ${res.status})`);
      }
      const gpxXml = await res.text();
      const safeSlug =
        trip.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || trip.id.slice(0, 8);
      const filename = `waymark-${safeSlug}.gpx`;

      if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
        const blob = new Blob([gpxXml], { type: 'application/gpx+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } else {
        await Share.share({ title: filename, message: gpxXml });
      }
      showToast({
        kind: 'success',
        title: 'GPX exported',
        description: filename,
      });
    } catch (err) {
      showToast({
        kind: 'error',
        title: 'Could not export GPX',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setExportingGpx(false);
    }
  };

  const handleDeleteTrip = async () => {
    if (!trip || deleting) return;
    setDeleting(true);
    try {
      await apiRequest(`/v1/trips/${encodeURIComponent(trip.id)}`, {
        method: 'DELETE',
        token,
      });
      setConfirmDeleteOpen(false);
      setOwnerMenuOpen(false);
      onDeleted?.(trip.id);
      void refreshFeed();
      showToast({
        kind: 'success',
        title: 'Activity deleted',
        description: 'Removed from your profile and feeds.',
      });
      onClose();
    } catch (err) {
      showToast({
        kind: 'error',
        title: 'Could not delete activity',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleChangeVisibility = async (nextVisibility: TripVisibility) => {
    if (!trip || updatingVis || trip.visibility === nextVisibility) return;
    void triggerLightHaptic();
    const prevTrip = trip;
    setVisError(null);
    setUpdatingVis(true);
    setTrip({ ...trip, visibility: nextVisibility });
    try {
      const updated = await apiRequest<TripDetailDto>(
        `/v1/trips/${encodeURIComponent(trip.id)}`,
        {
          method: 'PATCH',
          token,
          body: { visibility: nextVisibility },
        },
      );
      setTrip(updated);
      onVisibilityChanged?.(updated);
      void refreshFeed();
      showToast({
        kind: 'success',
        title: 'Visibility updated',
        description:
          nextVisibility === 'private'
            ? 'Visible only to you.'
            : nextVisibility === 'followers'
              ? 'Visible to your followers. Hidden from public feeds.'
              : 'Visible to everyone on Feed and Stories.',
      });
    } catch (err) {
      setTrip(prevTrip);
      const message = err instanceof Error ? err.message : 'Could not update visibility.';
      setVisError(message);
      showToast({
        kind: 'error',
        title: 'Could not update visibility',
        description: message,
      });
    } finally {
      setUpdatingVis(false);
    }
  };

  const loadDetail = useCallback(async () => {
    if (!tripId) return;
    setLoading(true);
    setError(null);
    try {
      const detail = await apiRequest<TripDetailDto>(`/v1/trips/${tripId}`, { token });
      setTrip(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load trip details.');
    } finally {
      setLoading(false);
    }
  }, [token, tripId]);

  useEffect(() => {
    if (!visible) return;
    setTrip(initialTrip);
    if (tripId) {
      void loadDetail();
    }
  }, [initialTrip, loadDetail, tripId, visible]);

  const distanceLabel = trip ? `${(trip.distance_m / 1000).toFixed(2)} km` : '0.00 km';
  const elevationLabel = trip ? `${Math.round(trip.elevation_gain_m)} m` : '0 m';
  const durationSeconds = trip && 'duration_seconds' in trip ? trip.duration_seconds : null;
  const durationLabel = formatDurationSeconds(durationSeconds);
  const polyline =
    trip && 'detail_polyline' in trip && trip.detail_polyline
      ? trip.detail_polyline
      : (trip?.feed_polyline ?? null);

  const mapPoints = useMemo(() => {
    if (!polyline) return [];
    return decodePolyline(polyline)
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0))
      .map(([lat, lng]) => ({ lat, lng }));
  }, [polyline]);

  const renderableMedia = useMemo(() => {
    const items: Array<{ mediaId: string; thumbUri: string; fullUri: string }> = [];
    for (const asset of trip?.media_assets ?? []) {
      const thumbUri = asset.thumb_url ?? asset.feed_url ?? asset.full_url ?? null;
      const fullUri = asset.full_url ?? asset.feed_url ?? asset.thumb_url ?? null;
      if (thumbUri && fullUri) {
        items.push({ mediaId: asset.media_id, thumbUri, fullUri });
      }
    }
    return items;
  }, [trip?.media_assets]);

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () => renderableMedia.map((item) => ({ id: item.mediaId, uri: item.fullUri })),
    [renderableMedia],
  );

  const topInset = Math.max(theme.spacing[4], insets.top + theme.spacing[2]);
  const bottomInset = Math.max(theme.spacing[6], insets.bottom + theme.spacing[3]);

  const content = (
    <View style={styles.root}>
        {/* Interactive Map Hero (fills remaining space above the sheet with zero dead gap) */}
        <View style={styles.fullMapWrap}>
          {trip ? (
            <LiveMapView
              points={mapPoints}
              strokeColor={theme.colors.accent}
              interactive
              showFinishPin
              showAttribution={false}
              height="100%"
              accessibilityLabel={`Route map for ${trip.title}`}
            />
          ) : loading ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator color={theme.colors.accent} />
            </View>
          ) : null}

          {/* Top Floating Bar: Back/Close + 3-dots Owner Delete / Report menu */}
          <View style={[styles.header, { top: topInset }]}>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close trip detail"
            >
              <X size={18} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
            <View style={styles.headerActions}>
              {trip && isOwner ? (
                <Pressable
                  onPress={() => setOwnerMenuOpen((v) => !v)}
                  style={styles.closeBtn}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Activity options"
                >
                  <MoreVertical size={18} color={theme.colors.textPrimary} strokeWidth={2} />
                </Pressable>
              ) : trip && !isOwner && trip.author_handle ? (
                <ReportBlockMenu
                  targetKind="trip"
                  targetId={trip.id}
                  targetUserIdentifier={trip.author_handle}
                  targetLabel={trip.title}
                  onBlocked={onClose}
                />
              ) : null}
            </View>
          </View>

          {/* Owner 3-dots Dropdown Menu */}
          {ownerMenuOpen && trip && isOwner ? (
            <View style={[styles.ownerMenuCard, { top: topInset + 46 }]}>
              <Pressable
                onPress={() => void handleExportGpx()}
                disabled={exportingGpx}
                style={({ pressed }) => [styles.ownerMenuItem, pressed && { opacity: 0.72 }]}
                accessibilityRole="button"
                accessibilityLabel="Export GPX"
              >
                <Download size={16} color={theme.colors.textPrimary} strokeWidth={2} />
                <AppText variant="body">
                  {exportingGpx ? 'Exporting...' : 'Export GPX'}
                </AppText>
              </Pressable>
              <Pressable
                onPress={() => {
                  setOwnerMenuOpen(false);
                  setConfirmDeleteOpen(true);
                }}
                style={({ pressed }) => [styles.ownerMenuItem, pressed && { opacity: 0.72 }]}
                accessibilityRole="button"
                accessibilityLabel="Delete activity"
              >
                <Trash2 size={16} color={theme.colors.danger} strokeWidth={2} />
                <AppText variant="body" style={styles.deleteMenuLabel}>
                  Delete post
                </AppText>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Bottom Trip Details Sheet */}
        <View style={styles.bottomSheet}>
          <View style={styles.sheetGrabber} />
          <ScrollView
            contentContainerStyle={[styles.scroll, { paddingBottom: bottomInset }]}
            showsVerticalScrollIndicator={false}
          >
            {error ? <ErrorBanner message={error} onRetry={() => void loadDetail()} /> : null}

            {trip ? (
              <>
                <View style={styles.titleBlock}>
                  <AppText variant="caption" color="muted" style={styles.eyebrow}>
                    TRIP DETAIL
                  </AppText>
                  <AppText variant="h2" numberOfLines={2}>
                    {trip.title}
                  </AppText>
                  <Pressable
                    disabled={!trip.author_handle}
                    onPress={() => trip.author_handle && setAuthorProfileHandle(trip.author_handle)}
                  >
                    <AppText variant="caption" color="secondary">
                      {trip.author_name} · {trip.started_bucket}
                      {durationLabel !== '—' ? ` · ${durationLabel}` : ''}
                    </AppText>
                  </Pressable>
                </View>

                <View style={styles.statGrid}>
                  <View style={styles.statCell}>
                    <AppText variant="caption" color="muted" style={styles.eyebrow}>
                      DISTANCE
                    </AppText>
                    <AppText variant="body" style={styles.statValue}>
                      {distanceLabel}
                    </AppText>
                  </View>
                  <View style={styles.statDivider} />
                  <View style={styles.statCell}>
                    <AppText variant="caption" color="muted" style={styles.eyebrow}>
                      ELEVATION
                    </AppText>
                    <AppText variant="body" style={styles.statValue}>
                      {elevationLabel}
                    </AppText>
                  </View>
                  <View style={styles.statDivider} />
                  <View style={styles.statCell}>
                    <AppText variant="caption" color="muted" style={styles.eyebrow}>
                      LIKES
                    </AppText>
                    <AppText variant="body" style={styles.statValue}>
                      {trip.like_count}
                    </AppText>
                  </View>
                </View>

                {trip.description ? (
                  <AppText variant="body" color="primary">
                    {trip.description}
                  </AppText>
                ) : null}

                {lightboxPhotos.length > 0 ? (
                  <View style={styles.photosSection}>
                    <AppText variant="caption" color="muted" style={styles.eyebrow}>
                      PHOTOS
                    </AppText>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.photosRow}
                    >
                      {renderableMedia.map((item, idx) => (
                        <Pressable
                          key={item.mediaId}
                          onPress={() => setLightboxIndex(idx)}
                          accessibilityRole="button"
                          accessibilityLabel={`Open photo ${idx + 1} fullscreen`}
                        >
                          <Image
                            source={{ uri: item.thumbUri }}
                            style={styles.photoThumb}
                            resizeMode="cover"
                          />
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                ) : null}

                {isOwner ? (
                  <View style={styles.visSection}>
                    <AppText variant="caption" color="muted" style={styles.eyebrow}>
                      VISIBILITY
                    </AppText>
                    <View style={styles.visSegmented}>
                      {VISIBILITY_OPTIONS.map((opt) => {
                        const active = trip.visibility === opt.value;
                        const Icon =
                          opt.value === 'private' ? Lock : opt.value === 'followers' ? Users : Globe;
                        return (
                          <Pressable
                            key={opt.value}
                            disabled={updatingVis}
                            onPress={() => {
                              void triggerLightHaptic();
                              void handleChangeVisibility(opt.value);
                            }}
                            style={[
                              styles.visBtn,
                              active && styles.visBtnActive,
                              updatingVis && styles.visBtnDisabled,
                            ]}
                            accessibilityRole="radio"
                            accessibilityState={{ selected: active, disabled: updatingVis }}
                          >
                            <Icon
                              size={14}
                              color={active ? theme.colors.accentDark : theme.colors.textSecondary}
                              strokeWidth={2}
                            />
                            <AppText
                              variant="caption"
                              style={[styles.visLabel, active && styles.visLabelActive]}
                            >
                              {opt.label}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </View>
                    <AppText variant="caption" color="secondary" style={styles.visHelper}>
                      {VISIBILITY_OPTIONS.find((opt) => opt.value === trip.visibility)?.helper ?? ''}
                    </AppText>
                    {visError ? <ErrorBanner message={visError} /> : null}
                  </View>
                ) : null}

                <AppButton
                  label="Share card"
                  variant="primary"
                  fullWidth
                  icon={<Share2 size={16} color={theme.colors.textOnAccent} strokeWidth={2} />}
                  onPress={() => {
                    void triggerLightHaptic();
                    setShareOpen(true);
                  }}
                />
              </>
            ) : null}
          </ScrollView>
        </View>

        {/* Delete Post Confirmation Overlay */}
        {confirmDeleteOpen ? (
          <View style={styles.confirmBackdrop}>
            <View style={styles.confirmCard}>
              <AppText variant="h2">Delete this post?</AppText>
              <AppText variant="body" color="secondary">
                This permanently removes the activity from your profile and for all other users.
              </AppText>
              <View style={styles.confirmActions}>
                <AppButton
                  label="Cancel"
                  variant="secondary"
                  onPress={() => setConfirmDeleteOpen(false)}
                  style={{ flex: 1 }}
                />
                <AppButton
                  label="Delete"
                  variant="danger"
                  loading={deleting}
                  onPress={() => void handleDeleteTrip()}
                  style={{ flex: 1 }}
                />
              </View>
            </View>
          </View>
        ) : null}

        {trip ? (
          <ShareStudioModal
            visible={shareOpen}
            title={trip.title}
            subtitle={`${trip.author_name} · ${trip.started_bucket}`}
            distanceLabel={distanceLabel}
            elevationLabel={elevationLabel}
            durationLabel={durationLabel}
            encodedPolyline={polyline}
            mapSnapshotUrl={trip.map_snapshot_url}
            onClose={() => setShareOpen(false)}
          />
        ) : null}
        <ExplorerProfileModal
          visible={authorProfileHandle !== null}
          identifier={authorProfileHandle}
          onClose={() => setAuthorProfileHandle(null)}
          onBlocked={onClose}
        />
        <PhotoLightboxModal
          visible={lightboxIndex !== null}
          photos={lightboxPhotos}
          initialIndex={lightboxIndex ?? 0}
          onClose={() => setLightboxIndex(null)}
        />
    </View>
  );

  if (presentation === 'screen') {
    return content;
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.mapLand,
  },
  fullMapWrap: {
    flex: 1,
    minHeight: 240,
    backgroundColor: theme.colors.mapLand,
    position: 'relative',
  },
  header: {
    position: 'absolute',
    left: theme.spacing[4],
    right: theme.spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 15,
  },
  eyebrow: {
    fontFamily: theme.font.sansMedium,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
    fontSize: 10.5,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.canvas,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.card,
  },
  ownerMenuCard: {
    position: 'absolute',
    right: theme.spacing[4],
    minWidth: 168,
    backgroundColor: theme.colors.canvas,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: 'hidden',
    zIndex: 20,
    ...theme.shadow.float,
  },
  ownerMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
  },
  deleteMenuLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.danger,
    fontSize: 14,
  },
  bottomSheet: {
    flexShrink: 0,
    maxHeight: '58%',
    marginTop: -theme.radius.xxl,
    backgroundColor: theme.colors.canvas,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    borderTopWidth: 1,
    borderColor: theme.colors.border,
    paddingTop: theme.spacing[2],
    zIndex: 10,
    ...theme.shadow.float,
  },
  photosSection: {
    gap: theme.spacing[2],
  },
  photosRow: {
    gap: theme.spacing[2],
  },
  photoThumb: {
    width: 84,
    height: 84,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceMuted,
  },
  sheetGrabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.ink200,
    marginBottom: theme.spacing[1],
  },
  titleBlock: {
    gap: 3,
  },
  scroll: {
    paddingHorizontal: theme.spacing[5],
    paddingTop: theme.spacing[2],
    paddingBottom: theme.spacing[8],
    gap: theme.spacing[4],
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing[3],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  statCell: {
    flex: 1,
    gap: 3,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    height: 32,
    backgroundColor: theme.colors.border,
    marginHorizontal: theme.spacing[2],
  },
  statValue: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textPrimary,
    fontSize: 18,
    lineHeight: 22,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  visSection: {
    gap: theme.spacing[2],
  },
  visSegmented: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radius.md,
    padding: 3,
    gap: 4,
  },
  visBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: theme.spacing[2],
    borderRadius: theme.radius.sm,
  },
  visBtnActive: {
    backgroundColor: theme.colors.canvas,
    ...theme.shadow.card,
  },
  visBtnDisabled: {
    opacity: 0.6,
  },
  visHelper: {
    paddingHorizontal: theme.spacing[1],
  },
  visLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.textSecondary,
    fontSize: 12,
  },
  visLabelActive: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.accentDark,
  },
  confirmBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: theme.colors.surfaceOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing[6],
    zIndex: 40,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: theme.colors.canvas,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.spacing[5],
    gap: theme.spacing[3],
    ...theme.shadow.float,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: theme.spacing[2],
    marginTop: theme.spacing[1],
  },
});
