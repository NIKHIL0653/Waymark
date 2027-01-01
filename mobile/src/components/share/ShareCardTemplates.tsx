import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Award } from 'lucide-react-native';
import { AppText } from '@/components/ui/AppText';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { RoutePolyline } from '@/components/ui/RoutePolyline';
import type { ShareTemplate } from '@/services/shareStudio.types';
import { theme } from '@/theme/tokens';

/**
 * Reusable Strava-style share card templates mapped strictly onto theme/tokens.ts.
 * Visual spec: docs/design-refs/m5.5.md.
 */
export interface ShareCardTemplateProps {
  template: ShareTemplate;
  title: string;
  subtitle?: string | null;
  distanceLabel: string;
  elevationLabel: string;
  durationLabel: string;
  badgeLabel?: string | null;
  encodedPolyline?: string | null;
  points?: ReadonlyArray<readonly [number, number]> | null;
  /** Server-generated signed static map snapshot URL (private GCS WebP). */
  mapSnapshotUrl?: string | null;
  /** Show map basemap behind square/story cards (ignored on transparent stickers). */
  showMap?: boolean;
  /** Disabled automatically during capture so screenshots never catch a mid-draw stroke. */
  animated?: boolean;
}

export const ShareCardTemplate = React.forwardRef<View, ShareCardTemplateProps>(
  function ShareCardTemplate(
    {
      template,
      title,
      subtitle,
      distanceLabel,
      elevationLabel,
      durationLabel,
      badgeLabel,
      encodedPolyline,
      points,
      mapSnapshotUrl = null,
      showMap = true,
      animated = false,
    },
    ref,
  ) {
    const isStory = template === 'story';
    const isSticker = template === 'sticker';
    const routeHeight = isStory ? 280 : isSticker ? 176 : 168;

    return (
      <View
        ref={ref}
        collapsable={false}
        style={[
          styles.cardBase,
          isStory ? styles.cardStory : styles.cardSquare,
          isSticker ? styles.cardSticker : styles.cardOpaque,
        ]}
      >
        <View style={styles.headerRow}>
          {badgeLabel ? (
            <View style={styles.badgePill}>
              <Award size={12} color={theme.colors.accentDark} strokeWidth={2.2} />
              <AppText variant="caption" style={styles.badgePillText} numberOfLines={1}>
                {badgeLabel}
              </AppText>
            </View>
          ) : (
            <AppText
              variant="caption"
              style={[styles.wordmark, isSticker && styles.wordmarkSticker]}
            >
              WAYMARK
            </AppText>
          )}
          {badgeLabel ? (
            <AppText
              variant="caption"
              style={[styles.wordmark, isSticker && styles.wordmarkSticker]}
            >
              WAYMARK
            </AppText>
          ) : null}
        </View>

        <View
          style={[
            styles.routeStage,
            !isSticker && styles.routeStageOpaque,
            { minHeight: routeHeight },
          ]}
        >
          {!isSticker && showMap ? (
            <RouteMapPreview
              encodedPolyline={encodedPolyline}
              points={points}
              mapSnapshotUrl={mapSnapshotUrl}
              height={routeHeight}
              strokeColor={theme.colors.accent}
              strokeWidth={3.5}
              showBorder={false}
              showAttribution
              animated={animated}
              accessibilityLabel={`Share card route map for ${title}`}
            />
          ) : (
            <RoutePolyline
              encodedPolyline={encodedPolyline}
              points={points}
              height={routeHeight}
              strokeColor={theme.colors.accent}
              strokeWidth={isSticker ? 4.5 : 3.5}
              backgroundColor={isSticker ? 'transparent' : theme.colors.surfaceSubtle}
              showBorder={false}
              animated={false}
              padding={isStory ? 28 : 24}
              viewWidth={isStory ? 280 : 320}
              viewHeight={isStory ? 340 : 180}
              accessibilityLabel={`Share card route for ${title}`}
            />
          )}
        </View>

        <View style={[styles.footerBlock, isSticker && styles.stickerFooterCard]}>
          <View style={styles.metaBlock}>
            <AppText
              variant="h2"
              style={[styles.title, isSticker && styles.textOnSticker]}
              numberOfLines={1}
            >
              {title}
            </AppText>
            {subtitle ? (
              <AppText
                variant="caption"
                color={isSticker ? 'onAccent' : 'secondary'}
                numberOfLines={1}
                style={isSticker ? styles.stickerSub : undefined}
              >
                {subtitle}
              </AppText>
            ) : null}
          </View>

          <View style={[styles.statGrid, !isSticker && styles.statGridBorder]}>
            <View style={styles.statCell}>
              <AppText
                variant="caption"
                style={[styles.statLabel, isSticker && styles.statLabelSticker]}
              >
                DISTANCE
              </AppText>
              <AppText
                variant="body"
                style={[styles.statValue, isSticker && styles.textOnSticker]}
                numberOfLines={1}
              >
                {distanceLabel}
              </AppText>
            </View>
            <View style={[styles.statDivider, isSticker && styles.statDividerSticker]} />
            <View style={styles.statCell}>
              <AppText
                variant="caption"
                style={[styles.statLabel, isSticker && styles.statLabelSticker]}
              >
                ELEVATION
              </AppText>
              <AppText
                variant="body"
                style={[styles.statValue, isSticker && styles.textOnSticker]}
                numberOfLines={1}
              >
                {elevationLabel}
              </AppText>
            </View>
            <View style={[styles.statDivider, isSticker && styles.statDividerSticker]} />
            <View style={styles.statCell}>
              <AppText
                variant="caption"
                style={[styles.statLabel, isSticker && styles.statLabelSticker]}
              >
                DURATION
              </AppText>
              <AppText
                variant="body"
                style={[styles.statValue, isSticker && styles.textOnSticker]}
                numberOfLines={1}
              >
                {durationLabel}
              </AppText>
            </View>
          </View>
        </View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  cardBase: {
    width: '100%',
    justifyContent: 'space-between',
    gap: theme.spacing[3],
  },
  cardSquare: {
    maxWidth: 340,
    aspectRatio: 1,
    padding: theme.spacing[5],
    borderRadius: theme.radius.lg,
  },
  cardStory: {
    maxWidth: 280,
    aspectRatio: 9 / 16,
    padding: theme.spacing[5],
    borderRadius: theme.radius.xxl,
  },
  cardOpaque: {
    backgroundColor: theme.colors.canvas,
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...theme.shadow.card,
  },
  cardSticker: {
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[2],
  },
  wordmark: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textPrimary,
    fontSize: 11,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  wordmarkSticker: {
    color: theme.colors.accent,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[1],
    backgroundColor: theme.colors.accentSoft,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    maxWidth: '65%',
  },
  badgePillText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.accentDark,
    fontSize: 11,
  },
  routeStage: {
    flex: 1,
    justifyContent: 'center',
    borderRadius: theme.radius.md,
    overflow: 'hidden',
  },
  routeStageOpaque: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  footerBlock: {
    gap: theme.spacing[2],
  },
  stickerFooterCard: {
    backgroundColor: theme.colors.surfaceOverlay,
    borderRadius: theme.radius.md,
    padding: theme.spacing[3],
  },
  stickerSub: {
    opacity: 0.85,
  },
  metaBlock: {
    gap: 2,
  },
  title: {
    fontFamily: theme.font.serif,
    color: theme.colors.textPrimary,
    fontSize: 19,
    lineHeight: 24,
  },
  textOnSticker: {
    color: theme.colors.textOnAccent,
  },
  statGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: theme.spacing[3],
  },
  statGridBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  statCell: {
    flex: 1,
    gap: 3,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    height: 30,
    backgroundColor: theme.colors.border,
    marginHorizontal: theme.spacing[2],
  },
  statDividerSticker: {
    backgroundColor: theme.colors.glassHighlight,
    opacity: 0.35,
  },
  statLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.textMuted,
    fontSize: 10,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
  },
  statLabelSticker: {
    color: theme.colors.textOnAccent,
    opacity: 0.82,
  },
  statValue: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textPrimary,
    fontSize: 17,
    lineHeight: 22,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
});
