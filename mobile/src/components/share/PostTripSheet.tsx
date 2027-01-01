import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Award, CheckCircle2, Globe, Lock, Share2, Users, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { ErrorBanner } from '@/components/ui/StateViews';
import { ShareStudioModal } from '@/components/share/ShareStudioModal';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { useRefreshFeed } from '@/hooks/queries';
import { apiRequest } from '@/services/api';
import { triggerLightHaptic } from '@/services/shareStudio';
import { theme } from '@/theme/tokens';
import type { TripCompleteResponseDto, TripDetailDto, TripVisibility } from '@/types/domain';

const VISIBILITY_CHOICES: ReadonlyArray<{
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
    helper: 'Visible to everyone on Waymark Feed.',
  },
];

export interface PostTripSheetProps {
  visible: boolean;
  tripResult: TripCompleteResponseDto | null;
  fallbackPoints?: ReadonlyArray<readonly [number, number]>;
  loggedPhotos?: ReadonlyArray<string>;
  durationLabel: string;
  stopsLabel?: string;
  onClose: () => void;
}

export function PostTripSheet({
  visible,
  tripResult,
  fallbackPoints,
  loggedPhotos = [],
  durationLabel,
  stopsLabel = '0',
  onClose,
}: PostTripSheetProps): React.ReactElement | null {
  const { token } = useAuth();
  const refreshFeed = useRefreshFeed();
  const { showToast } = useToast();
  const [shareOpen, setShareOpen] = useState(false);
  const [visibility, setVisibility] = useState<TripVisibility>(
    tripResult?.trip.visibility ?? 'private',
  );
  const [shareToStories, setShareToStories] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !tripResult) return;
    setVisibility(tripResult.trip.visibility ?? 'private');
    setShareToStories(Boolean(tripResult.trip.share_to_stories) && tripResult.trip.visibility !== 'private');
    setSaveError(null);
  }, [tripResult, visible]);

  if (!tripResult) return null;

  const trip = tripResult.trip;
  const distanceKm = (trip.distance_m / 1000).toFixed(2);
  const distanceLabel = `${distanceKm} km`;
  const elevationLabel = `${Math.round(trip.elevation_gain_m)} m`;
  const primaryBadge = tripResult.newly_awarded_badges[0]?.name ?? null;
  const polyline = trip.detail_polyline ?? trip.feed_polyline ?? null;

  const handleSaveVisibility = async (targetVisibility?: TripVisibility) => {
    if (saving) return;
    const finalVisibility = targetVisibility ?? visibility;
    setSaving(true);
    setSaveError(null);
    try {
      await apiRequest<TripDetailDto>(`/v1/trips/${encodeURIComponent(trip.id)}`, {
        method: 'PATCH',
        token,
        body: {
          visibility: finalVisibility,
          share_to_stories: finalVisibility === 'private' ? false : shareToStories,
        },
      });
      void refreshFeed();
      showToast({
        kind: 'success',
        title: finalVisibility === 'private' ? 'Activity saved' : 'Posted to Waymark Feed',
        description:
          finalVisibility === 'private'
            ? 'Visible only to you.'
            : finalVisibility === 'followers'
              ? 'Visible to your followers. Hidden from public feeds.'
              : 'Visible to everyone on Waymark Feed.',
      });
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not update trip visibility.');
    } finally {
      setSaving(false);
    }
  };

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
              <RouteMapPreview
                encodedPolyline={polyline}
                points={!polyline ? fallbackPoints : undefined}
                mapSnapshotUrl={trip.map_snapshot_url}
                height={200}
                strokeColor={theme.colors.accent}
                strokeWidth={3.5}
                animated
                showBorder={false}
                accessibilityLabel="Completed trip route"
              />
            </View>

            {loggedPhotos.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.loggedPhotosStrip}
              >
                {loggedPhotos.map((uri, idx) => (
                  <Image
                    key={`${idx}-${uri.slice(-16)}`}
                    source={{ uri }}
                    style={styles.loggedPhotoThumb}
                    resizeMode="cover"
                    accessibilityLabel={`Logged photo ${idx + 1}`}
                  />
                ))}
              </ScrollView>
            ) : null}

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

            <View style={styles.visibilitySection}>
              <AppText variant="caption" color="muted" style={styles.eyebrow}>
                WHO CAN SEE THIS TRIP
              </AppText>
              <View style={styles.visibilitySegmented}>
                {VISIBILITY_CHOICES.map((opt) => {
                  const active = visibility === opt.value;
                  const Icon =
                    opt.value === 'private' ? Lock : opt.value === 'followers' ? Users : Globe;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => {
                        void triggerLightHaptic();
                        setVisibility(opt.value);
                        if (opt.value === 'private') {
                          setShareToStories(false);
                        }
                      }}
                      style={[
                        styles.visibilityOption,
                        active && styles.visibilityOptionActive,
                      ]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                    >
                      <Icon
                        size={14}
                        color={active ? theme.colors.accentDark : theme.colors.textSecondary}
                        strokeWidth={2}
                      />
                      <AppText
                        variant="caption"
                        style={[
                          styles.visibilityLabel,
                          active && styles.visibilityLabelActive,
                        ]}
                      >
                        {opt.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
              <AppText variant="caption" color="secondary">
                {VISIBILITY_CHOICES.find((opt) => opt.value === visibility)?.helper ?? ''}
              </AppText>
            </View>

            {saveError ? (
              <ErrorBanner message={saveError} onRetry={() => void handleSaveVisibility()} />
            ) : null}
          </ScrollView>

          <View style={styles.actions}>
            <View style={styles.storiesRow}>
              <View style={styles.storiesTextWrap}>
                <AppText variant="body" color={visibility === 'private' ? 'muted' : 'primary'}>
                  Share to Status / Stories
                </AppText>
                <AppText variant="caption" color="secondary">
                  {visibility === 'private'
                    ? 'Select Followers or Everyone to enable Stories.'
                    : 'Appears in the 24h status strip.'}
                </AppText>
              </View>
              <Switch
                value={visibility === 'private' ? false : shareToStories}
                disabled={visibility === 'private'}
                onValueChange={(val) => {
                  void triggerLightHaptic();
                  setShareToStories(val);
                }}
                trackColor={{ false: theme.colors.border, true: theme.colors.accent }}
                thumbColor={theme.colors.canvas}
                accessibilityLabel="Share to Status / Stories"
              />
            </View>
            <View style={styles.primaryActionsRow}>
              <AppButton
                label="Post to Feed"
                variant="primary"
                loading={saving}
                onPress={() =>
                  void handleSaveVisibility(visibility === 'private' ? 'public' : visibility)
                }
                style={styles.secondaryActionBtn}
              />
              <AppButton
                label="Save Activity"
                variant="secondary"
                disabled={saving}
                onPress={() => void handleSaveVisibility(visibility)}
                style={styles.secondaryActionBtn}
              />
            </View>
            <View style={styles.secondaryActionsRow}>
              <AppButton
                label="Share card"
                variant="secondary"
                icon={<Share2 size={15} color={theme.colors.textPrimary} strokeWidth={2} />}
                onPress={() => {
                  void triggerLightHaptic();
                  setShareOpen(true);
                }}
                style={styles.secondaryActionBtn}
              />
              <AppButton
                label="Done"
                variant="ghost"
                onPress={onClose}
                style={styles.secondaryActionBtn}
              />
            </View>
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
        mapSnapshotUrl={trip.map_snapshot_url}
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
  storiesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  storiesTextWrap: {
    flex: 1,
    gap: 2,
  },
  secondaryActionsRow: {
    flexDirection: 'row',
    gap: theme.spacing[2],
  },
  primaryActionsRow: {
    flexDirection: 'row',
    gap: theme.spacing[2],
  },
  loggedPhotosStrip: {
    gap: theme.spacing[2],
  },
  loggedPhotoThumb: {
    width: 96,
    height: 72,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  secondaryActionBtn: {
    flex: 1,
  },
  visibilitySection: {
    gap: theme.spacing[2],
  },
  visibilitySegmented: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radius.md,
    padding: 3,
    gap: 4,
  },
  visibilityOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: theme.spacing[2],
    borderRadius: theme.radius.sm,
  },
  visibilityOptionActive: {
    backgroundColor: theme.colors.canvas,
    ...theme.shadow.card,
  },
  visibilityLabel: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.textSecondary,
    fontSize: 12,
  },
  visibilityLabelActive: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.accentDark,
  },
});
