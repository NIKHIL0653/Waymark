import { StyleSheet } from 'react-native';
import { theme } from '@/theme/tokens';

export const feedCardStyles = StyleSheet.create({
  padX: {
    paddingHorizontal: theme.space.lg,
  },
  flatPost: {
    paddingVertical: 14,
    gap: 12,
    backgroundColor: theme.colors.canvas,
  },
  postHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  authorLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  authorName: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 14.5,
    color: theme.colors.ink900,
  },
  followText: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 13,
    color: theme.colors.purple500,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  authorMeta: {
    fontFamily: theme.font.family,
    fontSize: 12.5,
    color: theme.colors.ink400,
    flexShrink: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleBlock: {
    flex: 1,
    gap: 4,
  },
  postTitle: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 19,
    lineHeight: 24,
    letterSpacing: -0.3,
    color: theme.colors.ink900,
  },
  postTitleHighlight: {
    color: theme.colors.ink900,
  },
  visitedSpots: {
    fontFamily: theme.font.family,
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.ink600,
  },
  caption: {
    fontFamily: theme.font.family,
    fontSize: 14.5,
    lineHeight: 20,
    color: theme.colors.ink600,
  },
  earnedBadgeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
  },
  statCol: {
    gap: 1,
  },
  statLabel: {
    fontFamily: theme.font.family,
    fontSize: 12,
    color: theme.colors.ink400,
  },
  statVal: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 15.5,
    color: theme.colors.ink900,
    fontVariant: ['tabular-nums'],
  },
  achievementCol: {
    marginLeft: 'auto',
    alignItems: 'flex-end',
  },
  achievementVal: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 14,
    color: theme.colors.purple600,
  },
  kudosRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  kudosDots: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  kudosDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: theme.colors.canvas,
  },
  kudosText: {
    fontFamily: theme.font.family,
    fontSize: 12.5,
    color: theme.colors.ink600,
  },
  actionsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border,
  },
  actionSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  sectionDivider: {
    height: 8,
    backgroundColor: theme.colors.ink100,
  },
});
