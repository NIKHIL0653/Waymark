import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { BadgeGrid, BadgeProps, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { ErrorBanner } from '@/components/ui/StateViews';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { TripDetailModal } from '@/screens/TripDetailModal';
import { apiRequest } from '@/services/api';
import { triggerLightHaptic } from '@/services/shareStudio';
import { theme } from '@/theme/tokens';
import type { TripFeedItemDto, UserProfileDetailDto } from '@/types/domain';

export interface ExplorerProfileModalProps {
  visible: boolean;
  identifier: string | null;
  onClose: () => void;
  onBlocked?: () => void;
  presentation?: 'modal' | 'screen';
}

export function ExplorerProfileModal({
  visible,
  identifier,
  onClose,
  onBlocked,
  presentation = 'modal',
}: ExplorerProfileModalProps): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { token, demoMode } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<UserProfileDetailDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const [selectedTrip, setSelectedTrip] = useState<TripFeedItemDto | null>(null);

  const loadProfile = useCallback(async () => {
    if (!identifier || demoMode) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<UserProfileDetailDto>(
        `/v1/users/${encodeURIComponent(identifier)}/profile`,
        { token },
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load explorer profile.');
    } finally {
      setLoading(false);
    }
  }, [demoMode, identifier, token]);

  useEffect(() => {
    if (!visible || !identifier) {
      setData(null);
      setError(null);
      return;
    }
    void loadProfile();
  }, [identifier, loadProfile, visible]);

  const handleToggleFollow = async () => {
    if (!data || !token || demoMode || followBusy) return;
    setFollowBusy(true);
    void triggerLightHaptic();
    const prevFollowing = data.is_following;
    const prevCount = data.followers_count;
    const nextFollowing = !prevFollowing;
    const nextCount = Math.max(0, prevCount + (nextFollowing ? 1 : -1));
    setData((prev) =>
      prev
        ? {
            ...prev,
            is_following: nextFollowing,
            followers_count: nextCount,
          }
        : prev,
    );
    try {
      const target = data.profile.id || data.profile.handle || '';
      const res = await apiRequest<{ following: boolean; follower_count: number }>(
        `/v1/users/${encodeURIComponent(target)}/follow`,
        { method: nextFollowing ? 'POST' : 'DELETE', token },
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              is_following: res.following,
              followers_count: res.follower_count,
            }
          : prev,
      );
    } catch (err) {
      setData((prev) =>
        prev
          ? {
              ...prev,
              is_following: prevFollowing,
              followers_count: prevCount,
            }
          : prev,
      );
      showToast({
        kind: 'error',
        title: 'Could not update follow',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setFollowBusy(false);
    }
  };

  const earnedBadges: BadgeProps[] = (data?.badges ?? []).map((ub) => ({
    name: ub.badge.name,
    tier: resolveBadgeTier(ub.badge.tier ?? ub.badge.rarity),
    emblem: resolveBadgeEmblem(ub.badge.emblem_key ?? ub.badge.icon),
    assetKey: ub.badge.asset_key ?? null,
    state: 'earned',
    progress: 1,
  }));

  const content = (
    <View style={[styles.root, { paddingTop: Math.max(theme.space.lg, insets.top + theme.space.sm) }]}>
        <View style={styles.header}>
          <AppText variant="h2" color="primary" numberOfLines={1} style={styles.headerTitle}>
            {data ? `@${data.profile.handle ?? 'explorer'}` : 'Explorer'}
          </AppText>
          <View style={styles.headerActions}>
            {data && !data.is_self ? (
              <ReportBlockMenu
                targetKind="user"
                targetId={data.profile.id}
                targetUserIdentifier={data.profile.id}
                targetLabel={data.profile.display_name}
                onBlocked={() => {
                  onBlocked?.();
                  onClose();
                }}
              />
            ) : null}
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close explorer profile"
            >
              <X size={18} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: Math.max(theme.space.xxl, insets.bottom + theme.space.lg) },
          ]}
        >
          {loading && !data ? (
            <ActivityIndicator color={theme.colors.accent} style={styles.loader} />
          ) : null}

          {error ? <ErrorBanner message={error} onRetry={() => void loadProfile()} /> : null}

          {data ? (
            <>
              <View style={styles.identityRow}>
                <Avatar name={data.profile.display_name} size={64} />
                <View style={styles.identityMeta}>
                  <AppText variant="h2" color="primary">
                    {data.profile.display_name}
                  </AppText>
                  <AppText variant="caption" color="secondary">
                    {data.profile.macro_region} · Lv. {data.profile.explorer_level}
                  </AppText>
                </View>
              </View>

              {data.profile.bio ? (
                <AppText variant="body" color="primary">
                  {data.profile.bio}
                </AppText>
              ) : null}

              <View style={styles.countsRow}>
                <AppText variant="body" color="primary" style={styles.tabular}>
                  {data.activity_count ?? data.trips.length}{' '}
                  <AppText variant="body" color="secondary">
                    {(data.activity_count ?? data.trips.length) === 1 ? 'activity' : 'activities'}
                  </AppText>
                </AppText>
                <AppText variant="body" color="primary" style={styles.tabular}>
                  {((data.total_distance_m ?? 0) / 1000).toFixed(1)}{' '}
                  <AppText variant="body" color="secondary">
                    km
                  </AppText>
                </AppText>
                <AppText variant="body" color="primary" style={styles.tabular}>
                  {data.followers_count}{' '}
                  <AppText variant="body" color="secondary">
                    followers
                  </AppText>
                </AppText>
                <AppText variant="body" color="primary" style={styles.tabular}>
                  {data.following_count}{' '}
                  <AppText variant="body" color="secondary">
                    following
                  </AppText>
                </AppText>
              </View>

              {!data.is_self && !data.is_blocked ? (
                <AppButton
                  label={data.is_following ? 'Following' : 'Follow'}
                  variant={data.is_following ? 'secondary' : 'primary'}
                  fullWidth
                  loading={followBusy}
                  onPress={() => void handleToggleFollow()}
                />
              ) : null}

              {data.is_blocked ? (
                <SurfaceCard variant="outlined">
                  <AppText variant="body" color="secondary">
                    You have blocked this explorer. Their trips and badges are hidden.
                  </AppText>
                </SurfaceCard>
              ) : (
                <>
                  <View style={styles.section}>
                    <View style={styles.sectionHeader}>
                      <AppText variant="h2" color="primary">
                        Trophies
                      </AppText>
                      <AppText variant="caption" color="muted" style={styles.tabular}>
                        {earnedBadges.length}
                      </AppText>
                    </View>
                    {earnedBadges.length === 0 ? (
                      <AppText variant="body" color="secondary">
                        No badges earned yet.
                      </AppText>
                    ) : (
                      <BadgeGrid badges={earnedBadges} size={96} />
                    )}
                  </View>

                  {data.trips.length > 0 ? (
                    <View style={styles.tripsSection}>
                      <View style={styles.padX}>
                        <AppText variant="h2" color="primary">
                          Recent Trips
                        </AppText>
                      </View>
                      {data.trips.map((trip, idx) => (
                        <Pressable
                          key={trip.id}
                          onPress={() => {
                            void triggerLightHaptic();
                            setSelectedTrip(trip);
                          }}
                          style={({ pressed }) => [styles.flatTripCard, pressed && { opacity: 0.85 }]}
                          accessibilityRole="button"
                          accessibilityLabel={`View trip details for ${trip.title}`}
                        >
                          <View style={styles.padX}>
                            <AppText variant="caption" color="muted">
                              {trip.started_bucket}
                            </AppText>
                            <AppText variant="h2" color="primary">
                              {trip.title}
                            </AppText>
                            <AppText variant="caption" color="secondary" style={styles.tabular}>
                              {(trip.distance_m / 1000).toFixed(2)} km · {Math.round(trip.elevation_gain_m)} m
                            </AppText>
                          </View>
                          {trip.media_assets && trip.media_assets.length > 0 ? (
                            <ScrollView
                              horizontal
                              showsHorizontalScrollIndicator={false}
                              contentContainerStyle={styles.mediaStrip}
                            >
                              {trip.media_assets.map((asset) => {
                                const uri = asset.thumb_url ?? asset.feed_url ?? asset.full_url;
                                if (!uri) return null;
                                return (
                                  <Image
                                    key={asset.media_id}
                                    source={{ uri }}
                                    style={styles.mediaThumb}
                                    resizeMode="cover"
                                  />
                                );
                              })}
                            </ScrollView>
                          ) : null}
                          {trip.feed_polyline || trip.map_snapshot_url ? (
                            <RouteMapPreview
                              encodedPolyline={trip.feed_polyline}
                              mapSnapshotUrl={trip.map_snapshot_url}
                              strokeColor={theme.colors.accent}
                              height={230}
                              showAttribution={false}
                              accessibilityLabel={`Route preview for ${trip.title}`}
                            />
                          ) : null}
                          {idx < data.trips.length - 1 ? <View style={styles.tripDivider} /> : null}
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </>
              )}
            </>
          ) : null}
        </ScrollView>
        <TripDetailModal
          visible={selectedTrip !== null}
          tripId={selectedTrip?.id ?? null}
          initialTrip={selectedTrip}
          onClose={() => setSelectedTrip(null)}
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
    backgroundColor: theme.colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space.lg,
    paddingBottom: theme.space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  headerTitle: {
    flex: 1,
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
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.lg,
    gap: theme.space.lg,
  },
  loader: {
    marginVertical: theme.space.xxl,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
  },
  identityMeta: {
    flex: 1,
    gap: theme.space.xs,
  },
  countsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.lg,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  section: {
    gap: theme.space.md,
    marginTop: theme.space.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  padX: {
    paddingHorizontal: theme.space.lg,
  },
  tripsSection: {
    marginHorizontal: -theme.space.lg,
    gap: theme.space.md,
    marginTop: theme.space.sm,
  },
  flatTripCard: {
    gap: theme.space.sm,
    paddingTop: theme.space.xs,
  },
  mediaStrip: {
    paddingHorizontal: theme.space.lg,
    gap: theme.space.sm,
  },
  mediaThumb: {
    width: 140,
    height: 100,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  tripDivider: {
    height: 6,
    backgroundColor: theme.colors.ink100,
    marginTop: theme.space.sm,
  },
});
