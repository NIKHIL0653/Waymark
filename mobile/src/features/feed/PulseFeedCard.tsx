import React from 'react';
import { Pressable, View } from 'react-native';
import { MessageSquare, Share as ShareIcon, ThumbsUp } from 'lucide-react-native';
import { Badge, resolveBadgeEmblem, resolveBadgeTier } from '@/components/Badge';
import { BadgeIcon } from '@/components/BadgeIcon';
import { type LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { TripMediaCarousel } from '@/components/feed/TripMediaCarousel';
import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { theme } from '@/theme/tokens';
import type { PulsePostModel } from '@/types/domain';
import { feedCardStyles as styles } from './feedCardStyles';

export function isRealPhoto(url: string | null): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return true;
  if (trimmed.startsWith('data:image/')) return trimmed.length > 60;
  return false;
}

export const PulseFeedCard = React.memo(function PulseFeedCard({
  post,
  isMine,
  isFollowing,
  showDivider,
  questMatchTier,
  questMatchIcon,
  displayBadgeName,
  isCompleted,
  cleanProgress,
  visitedList,
  onPressAuthor,
  onToggleFollow,
  onPressKudos,
  onPressComment,
  onPressShare,
  onPressPhoto,
  onBlocked,
}: {
  post: PulsePostModel;
  isMine: boolean;
  isFollowing: boolean;
  showDivider: boolean;
  questMatchTier: string;
  questMatchIcon: string;
  displayBadgeName: string;
  isCompleted: boolean;
  cleanProgress: string;
  visitedList: string;
  onPressAuthor: (handle: string) => void;
  onToggleFollow: (handle: string) => void;
  onPressKudos: (postId: string) => void;
  onPressComment: (post: PulsePostModel) => void;
  onPressShare: (post: PulsePostModel) => void;
  onPressPhoto: (photos: LightboxPhoto[], initialIndex: number) => void;
  onBlocked: () => void;
}): React.ReactElement {
  const photoUrl = isRealPhoto(post.image_url) ? post.image_url : null;

  return (
    <View>
      <View style={styles.flatPost}>
        <View style={[styles.postHeader, styles.padX]}>
          <Pressable
            onPress={() => onPressAuthor(post.author_handle)}
            accessibilityRole="button"
            accessibilityLabel={`View ${post.author_name}'s profile`}
          >
            <Avatar name={post.author_name} size={42} />
          </Pressable>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.authorLine}>
              <Pressable onPress={() => onPressAuthor(post.author_handle)}>
                <AppText style={styles.authorName}>{post.author_name}</AppText>
              </Pressable>
              {!isMine ? (
                <Pressable onPress={() => onToggleFollow(post.author_handle)} hitSlop={6}>
                  <AppText
                    style={[styles.followText, isFollowing && { color: theme.colors.ink400 }]}
                  >
                    {isFollowing ? 'Following' : 'Follow'}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.metaLine}>
              <BadgeIcon name={post.badge_icon} size={12} color={theme.colors.ink400} />
              <AppText style={styles.authorMeta} numberOfLines={1}>
                {post.posted_bucket} · {post.region}
              </AppText>
            </View>
          </View>

          {!isMine ? (
            <ReportBlockMenu
              targetKind="post"
              targetId={post.id}
              targetUserIdentifier={post.author_handle}
              targetLabel={post.spot_name}
              iconSize={20}
              iconColor={theme.colors.ink400}
              onBlocked={onBlocked}
            />
          ) : null}
        </View>

        <View style={[styles.titleRow, styles.padX]}>
          <View style={styles.titleBlock}>
            <AppText
              style={[styles.postTitle, isCompleted && styles.postTitleHighlight]}
              numberOfLines={2}
            >
              {post.quest_title || post.spot_name}
            </AppText>
            <AppText style={styles.visitedSpots} numberOfLines={3}>
              {visitedList}
            </AppText>
            {post.caption &&
            !post.caption.startsWith('Verified check-in at ') &&
            !post.caption.startsWith('Completed ') ? (
              <AppText style={styles.caption} numberOfLines={3}>
                {post.caption}
              </AppText>
            ) : null}
          </View>
          {isCompleted ? (
            <View style={styles.earnedBadgeWrap}>
              <Badge
                name={displayBadgeName}
                tier={resolveBadgeTier(questMatchTier)}
                emblem={resolveBadgeEmblem(questMatchIcon)}
                state="earned"
                size={64}
                showLabel={false}
              />
            </View>
          ) : null}
        </View>

        <View style={[styles.statsRow, styles.padX]}>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Points</AppText>
            <AppText style={styles.statVal}>+{post.points_awarded} pts</AppText>
          </View>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Elevation</AppText>
            <AppText style={styles.statVal}>{post.elevation_label}</AppText>
          </View>
          <View style={styles.statCol}>
            <AppText style={styles.statLabel}>Stops</AppText>
            <AppText style={styles.statVal}>{cleanProgress}</AppText>
          </View>
          {isCompleted ? (
            <View style={[styles.statCol, styles.achievementCol]}>
              <AppText style={styles.statLabel}>Badge</AppText>
              <AppText style={styles.achievementVal} numberOfLines={1}>
                Earned
              </AppText>
            </View>
          ) : null}
        </View>

        {photoUrl || (post.route_points && post.route_points.length >= 2) ? (
          <TripMediaCarousel
            points={post.route_points as Array<[number, number]> | undefined}
            fallbackPhotoUrl={photoUrl}
            height={250}
            accessibilityLabel={`Route preview for ${post.spot_name}`}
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
            {post.kudos_count === 0
              ? 'Be first to give kudos'
              : `${post.kudos_count} gave kudos`}
          </AppText>
        </View>

        <View style={styles.actionsBar}>
          <Pressable
            onPress={() => onPressKudos(post.id)}
            style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
            accessibilityLabel="Give kudos"
          >
            <ThumbsUp
              size={21}
              color={post.liked_by_me ? theme.colors.purple500 : theme.colors.ink900}
              fill={post.liked_by_me ? theme.colors.purple500 : 'transparent'}
              strokeWidth={1.75}
            />
          </Pressable>

          <Pressable
            onPress={() => onPressComment(post)}
            style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
            accessibilityLabel="Comments"
          >
            <MessageSquare size={21} color={theme.colors.ink900} strokeWidth={1.75} />
          </Pressable>

          <Pressable
            onPress={() => onPressShare(post)}
            style={({ pressed }) => [styles.actionSlot, pressed && { opacity: 0.6 }]}
            accessibilityLabel="Share"
          >
            <ShareIcon size={20} color={theme.colors.ink900} strokeWidth={1.75} />
          </Pressable>
        </View>
      </View>

      {showDivider ? <View style={styles.sectionDivider} /> : null}
    </View>
  );
});
