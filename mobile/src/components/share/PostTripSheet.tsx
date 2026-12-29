import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Award, CheckCircle2, Share2, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { RoutePolyline } from '@/components/ui/RoutePolyline';
import { ShareStudioModal } from '@/components/share/ShareStudioModal';
import { triggerLightHaptic } from '@/services/shareStudio';
import { theme } from '@/theme/tokens';
import type { TripCompleteResponseDto } from '@/types/domain';

export interface PostTripSheetProps {
  visible: boolean;
  tripResult: TripCompleteResponseDto | null;
  fallbackPoints?: ReadonlyArray<readonly [number, number]>;
  durationLabel: string;
  stopsLabel?: string;
  onClose: () => void;
}

export function PostTripSheet({
  visible,
  tripResult,
  fallbackPoints,
  durationLabel,
  stopsLabel = '0',
  onClose,
}: PostTripSheetProps): React.ReactElement | null {
  const [shareOpen, setShareOpen] = useState(false);

  if (!tripResult) return null;

  const trip = tripResult.trip;
  const distanceKm = (trip.distance_m / 1000).toFixed(2);
  const distanceLabel = `${distanceKm} km`;
  const elevationLabel = `${Math.round(trip.elevation_gain_m)} m`;
  const primaryBadge = tripResult.newly_awarded_badges[0]?.name ?? null;
  const polyline = trip.detail_polyline ?? trip.feed_polyline ?? null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <CheckCircle2 size={22} color={theme.colors.success} strokeWidth={2.2} />
              <View>
                <AppText variant="caption" color="muted" style={styles.eyebrow}>
                  TRIP SAVED & SYNCED
                </AppText>
                <AppText variant="h2" numberOfLines={1}>
                  {trip.title || 'Waymark Trip'}
                </AppText>
              </View>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close trip summary"
            >
              <X size={18} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <View style={styles.routeWrap}>
              <RoutePolyline
                encodedPolyline={polyline}
                points={!polyline ? fallbackPoints : undefined}
                height={200}
                strokeColor={theme.colors.accent}
                strokeWidth={3.5}
                animated
                showBorder={false}
                accessibilityLabel="Completed trip route"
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
                  DURATION
                </AppText>
                <AppText variant="body" style={styles.statValue}>
                  {durationLabel}
                </AppText>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statCell}>
                <AppText variant="caption" color="muted" style={styles.eyebrow}>
                  STOPS
                </AppText>
                <AppText variant="body" style={styles.statValue}>
                  {stopsLabel}
                </AppText>
              </View>
            </View>

            {primaryBadge || tripResult.xp_earned > 0 ? (
              <View style={styles.rewardBanner}>
                <Award size={18} color={theme.colors.accentDark} strokeWidth={2} />
                <AppText variant="caption" style={styles.rewardText}>
                  {primaryBadge
                    ? `Unlocked ${primaryBadge}${tripResult.xp_earned > 0 ? ` · +${tripResult.xp_earned} XP` : ''}`
                    : `Earned +${tripResult.xp_earned} XP`}
                </AppText>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.actions}>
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
            <AppButton label="Done" variant="secondary" fullWidth onPress={onClose} />
          </View>
        </View>
      </View>

      <ShareStudioModal
        visible={shareOpen}
        title={trip.title || 'Waymark Trip'}
        subtitle={trip.started_bucket || null}
        distanceLabel={distanceLabel}
        elevationLabel={elevationLabel}
        durationLabel={durationLabel}
        badgeLabel={primaryBadge}
        encodedPolyline={polyline}
        points={!polyline ? fallbackPoints : undefined}
        onClose={() => setShareOpen(false)}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: theme.colors.surfaceOverlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '88%',
    backgroundColor: theme.colors.canvas,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    borderTopWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing[5],
    paddingTop: theme.spacing[5],
    paddingBottom: theme.spacing[6],
    gap: theme.spacing[4],
    ...theme.shadow.float,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[3],
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
  },
  eyebrow: {
    fontFamily: theme.font.sansMedium,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
    fontSize: 10.5,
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
  content: {
    gap: theme.spacing[4],
  },
  routeWrap: {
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
  rewardBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    backgroundColor: theme.colors.accentSoft,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
  },
  rewardText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.accentDark,
  },
  actions: {
    gap: theme.spacing[2],
  },
});
