import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { BadgeProps, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { PhotoLightboxModal, type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { AppText } from '@/components/ui/AppText';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { ErrorBanner } from '@/components/ui/StateViews';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { ProfileView, type ProfileGalleryItem } from '@/features/profile';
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
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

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
      prev ? { ...prev, is_following: nextFollowing, followers_count: nextCount } : prev,
    );
    try {
      const target = data.profile.id || data.profile.handle || '';
      const res = await apiRequest<{ following: boolean; follower_count: number }>(
        `/v1/users/${encodeURIComponent(target)}/follow`,
        { method: nextFollowing ? 'POST' : 'DELETE', token },
      );
      setData((prev) =>
        prev ? { ...prev, is_following: res.following, followers_count: res.follower_count } : prev,
      );
    } catch (err) {
      setData((prev) =>
        prev ? { ...prev, is_following: prevFollowing, followers_count: prevCount } : prev,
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

  const earnedBadges: BadgeProps[] = useMemo(
    () =>
      (data?.badges ?? []).map((ub) => ({
        name: ub.badge.name,
        tier: resolveBadgeTier(ub.badge.tier ?? ub.badge.rarity),
        emblem: resolveBadgeEmblem(ub.badge.emblem_key ?? ub.badge.icon),
        assetKey: ub.badge.asset_key ?? null,
        state: 'earned',
        progress: 1,
      })),
    [data?.badges],
  );

  const galleryItems = useMemo<ProfileGalleryItem[]>(() => {
    const items: ProfileGalleryItem[] = [];
    for (const trip of data?.trips ?? []) {
      for (const asset of trip.media_assets ?? []) {
        const thumbUri = asset.thumb_url ?? asset.feed_url ?? asset.full_url;
        const fullUri = asset.full_url ?? asset.feed_url ?? asset.thumb_url;
        if (thumbUri && fullUri) {
          items.push({ id: `media-${asset.media_id}`, thumbUri, fullUri });
        }
      }
    }
    return items;
  }, [data?.trips]);

  const galleryLightboxPhotos = useMemo<LightboxPhoto[]>(
    () => galleryItems.map((item) => ({ id: item.id, uri: item.fullUri })),
    [galleryItems],
  );

  const header = (
    <View style={[styles.header, { paddingTop: Math.max(theme.space.lg, insets.top + theme.space.sm) }]}>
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
  );

  const content = (
    <View style={styles.root}>
      {header}

      {loading && !data ? (
        <ActivityIndicator color={theme.colors.accent} style={styles.loader} />
      ) : null}

      {error ? (
        <View style={styles.errorWrap}>
          <ErrorBanner message={error} onRetry={() => void loadProfile()} />
        </View>
      ) : null}

      {data ? (
        <ProfileView
          isSelf={Boolean(data.is_self)}
          displayName={data.profile.display_name}
          handle={data.profile.handle}
          bio={data.profile.bio}
          region={data.profile.macro_region}
          explorerLevel={data.profile.explorer_level}
          totalPoints={data.profile.total_points ?? 0}
          activityCount={data.activity_count ?? data.trips.length}
          totalDistanceKm={(data.total_distance_m ?? 0) / 1000}
          completedQuestsCount={0}
          followersCount={data.followers_count}
          followingCount={data.following_count}
          streakWeeks={data.profile.current_streak_weeks ?? 0}
          weeklyBuckets={[]}
          activeDaysOfMonth={new Set<number>()}
          activeWeekdays={new Set<number>()}
          trips={data.trips}
          galleryItems={galleryItems}
          earnedBadges={earnedBadges}
          isFollowing={data.is_following}
          followBusy={followBusy}
          isBlocked={data.is_blocked}
          onToggleFollow={() => void handleToggleFollow()}
          onPressTrip={(trip) => setSelectedTrip(trip)}
          onPressGalleryPhoto={(idx) => setLightboxIndex(idx)}
          contentBottomPadding={Math.max(theme.space.xxl, insets.bottom + theme.space.lg)}
        />
      ) : null}

      <TripDetailModal
        visible={selectedTrip !== null}
        tripId={selectedTrip?.id ?? null}
        initialTrip={selectedTrip}
        onClose={() => setSelectedTrip(null)}
      />

      <PhotoLightboxModal
        visible={lightboxIndex !== null}
        photos={galleryLightboxPhotos}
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
  loader: {
    marginVertical: theme.space.xxl,
  },
  errorWrap: {
    padding: theme.space.lg,
  },
});
