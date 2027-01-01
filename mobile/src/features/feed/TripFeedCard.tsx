import React from 'react';
import { Pressable, View } from 'react-native';
import { Badge, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { TripMediaCarousel } from '@/components/feed/TripMediaCarousel';
import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { theme } from '@/theme/tokens';
import type { TripFeedItemDto } from '@/types/domain';
import { feedCardStyles as styles } from './feedCardStyles';

export const TripFeedCard = React.memo(function TripFeedCard({
  trip,
  isMine,
  isFollowing,
  showDivider,
  onPressAuthor,
  onToggleFollow,
  onPressTrip,
  onPressPhoto,
  onBlocked,
}: {
  trip: TripFeedItemDto;
  isMine: boolean;
  isFollowing: boolean;
  showDivider: boolean;
  onPressAuthor: (identifier: string) => void;
  onToggleFollow: (handle: string) => void;
  onPressTrip: (trip: TripFeedItemDto) => void;
  onPressPhoto: (photos: LightboxPhoto[], initialIndex: number) => void;
  onBlocked: () => void;
}): React.ReactElement {
  const authorHandle = trip.author_handle ?? '';
  const firstBadge =
    trip.earned_badges && trip.earned_badges.length > 0 ? trip.earned_badges[0] : null;
  const hasMedia =
    Boolean(trip.feed_polyline) ||
    Boolean(trip.map_snapshot_url) ||
    (trip.media_assets && trip.media_assets.length > 0);
  const authorTarget = authorHandle || trip.author_id;

  return (
    <View>
      <View style={styles.flatPost}>
        <View style={[styles.postHeader, styles.padX]}>
          <Pressable
            onPress={() => {
              if (authorTarget) onPressAuthor(authorTarget);
            }}
            accessibilityRole="button"
            accessibilityLabel={`View ${trip.author_name}'s profile`}
          >
            <Avatar name={trip.author_name} size={42} />
          </Pressable>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.authorLine}>
              <Pressable
                onPress={() => {
                  if (authorTarget) onPressAuthor(authorTarget);
                }}
              >
                <AppText style={styles.authorName}>{trip.author_name}</AppText>
              </Pressable>
              {!isMine && authorHandle ? (
                <Pressable onPress={() => onToggleFollow(authorHandle)} hitSlop={6}>
                  <AppText
                    style={[styles.followText, isFollowing && { color: theme.colors.ink400 }]}
                  >
                    {isFollowing ? 'Following' : 'Follow'}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.metaLine}>
              <AppText style={styles.authorMeta} numberOfLines={1}>
                {trip.started_bucket}
              </AppText>
            </View>
          </View>
          {!isMine ? (
            <ReportBlockMenu
              targetKind="post"
              targetId={trip.id}
              targetUserIdentifier={trip.author_id}
              targetLabel={trip.title}
              iconSize={20}
              iconColor={theme.colors.ink400}
              onBlocked={onBlocked}
            />
          ) : null}
        </View>

        <Pressable
          onPress={() => onPressTrip(trip)}
          style={({ pressed }) => [styles.titleRow, styles.padX, pressed && { opacity: 0.78 }]}
          accessibilityRole="button"
          accessibilityLabel={`Open trip details for ${trip.title}`}
        >
          <View style={styles.titleBlock}>
            <AppText
              style={[styles.postTitle, firstBadge && styles.postTitleHighlight]}
              numberOfLines={2}
            >
              {trip.title}
            </AppText>
            {trip.description ? (
              <AppText style={styles.caption} numberOfLines={3}>
                {trip.description}
              </AppText>
            ) : null}
          </View>
          {firstBadge ? (
            <View style={styles.earnedBadgeWrap}>
              <Badge
                name={String(firstBadge.name ?? 'Badge')}
                tier={resolveBadgeTier(String(firstBadge.tier ?? 'bronze'))}
                emblem={resolveBadgeEmblem(
                  String(firstBadge.emblem_key ?? firstBadge.icon ?? 'footprint'),
                )}
                assetKey={typeof firstBadge.asset_key === 'string' ? firstBadge.asset_key : null}
                state="earned"
                size={64}
                showLabel={false}
              />
            </View>
          ) : null}
        </Pressable>

        <View style={[styles.statsRow, styles.padX]}>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Distance</AppText>
            <AppText style={styles.statVal}>
              {((Number.isFinite(trip.distance_m) ? trip.distance_m : 0) / 1000).toFixed(2)} km
            </AppText>
          </View>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Elevation</AppText>
            <AppText style={styles.statVal}>
              {Math.round(Number.isFinite(trip.elevation_gain_m) ? trip.elevation_gain_m : 0)} m
            </AppText>
          </View>
          {firstBadge ? (
            <View style={[styles.statCol, styles.achievementCol]}>
              <AppText style={styles.statLabel}>Badge</AppText>
              <AppText style={styles.achievementVal} numberOfLines={1}>
                Earned
              </AppText>
            </View>
          ) : null}
        </View>

        {hasMedia ? (
          <TripMediaCarousel
            encodedPolyline={trip.feed_polyline}
            mapSnapshotUrl={trip.map_snapshot_url}
            mediaAssets={trip.media_assets}
            height={250}
            accessibilityLabel={`Route preview for ${trip.title}`}
            onPressPhoto={onPressPhoto}
          />
        ) : null}

        <View style={[styles.kudosRow, styles.padX]}>
          <View style={styles.kudosDots}>
            <View style={[styles.kudosDot, { backgroundColor: theme.colors.purple200 }]} />
            <View
              style={[styles.kudosDot, { backgroundColor: theme.colors.border, marginLeft: -6 }]}
            />
            <View
              style={[styles.kudosDot, { backgroundColor: theme.colors.purple300, marginLeft: -6 }]}
            />
          </View>
          <AppText style={styles.kudosText}>
            {trip.like_count === 0 ? 'Be first to give kudos' : `${trip.like_count} gave kudos`}
          </AppText>
        </View>
      </View>
      {showDivider ? <View style={styles.sectionDivider} /> : null}
    </View>
  );
});
