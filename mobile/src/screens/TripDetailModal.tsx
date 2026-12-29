import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Globe, Lock, Share2, Users, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { ErrorBanner } from '@/components/ui/StateViews';
import { ShareStudioModal } from '@/components/share/ShareStudioModal';
import { ExplorerProfileModal } from '@/screens/ExplorerProfileModal';
import { useToast } from '@/components/ui/ToastProvider';
import { useApp } from '@/context/AppContext';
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
  onClose: () => void;
}

export function TripDetailModal({
  visible,
  tripId,
  initialTrip = null,
  onVisibilityChanged,
  onClose,
}: TripDetailModalProps): React.ReactElement {
  const { token, profile, refreshFeed } = useApp();
  const { showToast } = useToast();
  const [trip, setTrip] = useState<TripDetailDto | TripFeedItemDto | null>(initialTrip);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [visError, setVisError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [updatingVis, setUpdatingVis] = useState(false);
  const [authorProfileHandle, setAuthorProfileHandle] = useState<string | null>(null);

  const isOwner = Boolean(
    trip &&
      profile &&
      (trip.author_handle === profile.handle ||
        (!trip.author_handle && trip.author_name === profile.display_name)),
  );

  const handleChangeVisibility = async (nextVisibility: TripVisibility) => {
    if (!trip || updatingVis || trip.visibility === nextVisibility) return;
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

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <AppText variant="caption" color="muted" style={styles.eyebrow}>
              TRIP DETAIL
            </AppText>
            <AppText variant="h2" numberOfLines={1}>
              {trip?.title ?? 'Trip'}
            </AppText>
          </View>
          <View style={styles.headerActions}>
            {trip && trip.author_handle && trip.author_handle !== profile?.handle ? (
              <ReportBlockMenu
                targetKind="trip"
                targetId={trip.id}
                targetUserIdentifier={trip.author_handle}
                targetLabel={trip.title}
                onBlocked={onClose}
              />
            ) : null}
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close trip detail"
            >
              <X size={18} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          {loading && !trip ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator color={theme.colors.accent} />
            </View>
          ) : null}

          {error ? <ErrorBanner message={error} onRetry={() => void loadDetail()} /> : null}

          {trip ? (
            <>
              <View style={styles.routeCard}>
                <RouteMapPreview
                  encodedPolyline={polyline}
                  height={240}
                  strokeColor={theme.colors.accent}
                  strokeWidth={3.5}
                  animated
                  showBorder={false}
                  accessibilityLabel={`Route map for ${trip.title}`}
                />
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

              <View style={styles.metaSection}>
                <Pressable
                  disabled={!trip.author_handle}
                  onPress={() => trip.author_handle && setAuthorProfileHandle(trip.author_handle)}
                >
                  <AppText variant="body" color="secondary">
                    {trip.author_name} · {trip.started_bucket}
                  </AppText>
                </Pressable>
                {trip.description ? (
                  <AppText variant="body" color="primary">
                    {trip.description}
                  </AppText>
                ) : null}
              </View>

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

        {trip ? (
          <ShareStudioModal
            visible={shareOpen}
            title={trip.title}
            subtitle={`${trip.author_name} · ${trip.started_bucket}`}
            distanceLabel={distanceLabel}
            elevationLabel={elevationLabel}
            durationLabel={durationLabel}
            encodedPolyline={polyline}
            onClose={() => setShareOpen(false)}
          />
        ) : null}
        <ExplorerProfileModal
          visible={authorProfileHandle !== null}
          identifier={authorProfileHandle}
          onClose={() => setAuthorProfileHandle(null)}
          onBlocked={onClose}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: theme.spacing[10],
    paddingHorizontal: theme.spacing[5],
    paddingBottom: theme.spacing[4],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  headerText: {
    flex: 1,
    gap: 2,
    paddingRight: theme.spacing[3],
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
    width: 36,
    height: 36,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    padding: theme.spacing[5],
    gap: theme.spacing[4],
  },
  loadingWrap: {
    paddingVertical: theme.spacing[10],
    alignItems: 'center',
  },
  routeCard: {
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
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
  metaSection: {
    gap: theme.spacing[2],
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
});
