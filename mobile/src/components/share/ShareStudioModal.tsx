import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Download, Share2, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { EASING_STANDARD, useReduceMotion } from '@/components/ui/MotionPrimitives';
import { ErrorBanner } from '@/components/ui/StateViews';
import { useToast } from '@/components/ui/ToastProvider';
import { ShareCardTemplate } from '@/components/share/ShareCardTemplates';
import {
  exportAndShareCard,
  ShareTemplate,
  triggerLightHaptic,
} from '@/services/shareStudio';
import { theme } from '@/theme/tokens';

const TEMPLATE_OPTIONS: ReadonlyArray<{ key: ShareTemplate; label: string }> = [
  { key: 'square', label: '1:1 Square' },
  { key: 'story', label: '9:16 Story' },
  { key: 'sticker', label: 'Sticker PNG' },
];

export interface ShareStudioModalProps {
  visible: boolean;
  title: string;
  subtitle?: string | null;
  distanceLabel: string;
  elevationLabel: string;
  durationLabel: string;
  badgeLabel?: string | null;
  encodedPolyline?: string | null;
  points?: ReadonlyArray<readonly [number, number]> | null;
  mapSnapshotUrl?: string | null;
  onClose: () => void;
}

export function ShareStudioModal({
  visible,
  title,
  subtitle,
  distanceLabel,
  elevationLabel,
  durationLabel,
  badgeLabel,
  encodedPolyline,
  points,
  mapSnapshotUrl = null,
  onClose,
}: ShareStudioModalProps): React.ReactElement {
  const { showToast } = useToast();
  const reduced = useReduceMotion();
  const cardRef = useRef<View | null>(null);

  const [template, setTemplate] = useState<ShareTemplate>('square');
  const [showMap, setShowMap] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slideAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    setError(null);
    if (reduced) {
      slideAnim.setValue(1);
      return;
    }
    slideAnim.setValue(0);
    Animated.timing(slideAnim, {
      toValue: 1,
      duration: 240,
      easing: EASING_STANDARD,
      useNativeDriver: true,
    }).start();
  }, [reduced, slideAnim, visible]);

  const handleSelectTemplate = (next: ShareTemplate) => {
    void triggerLightHaptic();
    setError(null);
    setTemplate(next);
  };

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    setError(null);
    try {
      const result = await exportAndShareCard({
        template,
        title,
        subtitle,
        distanceLabel,
        elevationLabel,
        durationLabel,
        badgeLabel,
        encodedPolyline,
        points,
        mapSnapshotUrl,
        showMap: template !== 'sticker' && showMap,
        viewRef: cardRef,
      });
      if (result.mapFallback) {
        showToast({
          kind: 'info',
          title: 'Exported without map tiles',
          description: 'Map tiles could not be captured; saved the clean vector route card instead.',
        });
      } else if (result.method === 'download') {
        showToast({
          kind: 'success',
          title: 'PNG saved',
          description: 'Share it outside Waymark (Instagram Stories, Messages, etc.).',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export share card.');
    } finally {
      setSharing(false);
    }
  };

  const isSticker = template === 'sticker';
  const translateY = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [28, 0],
  });

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Animated.View
          style={[
            styles.sheet,
            { opacity: slideAnim, transform: [{ translateY }] },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerText}>
              <AppText variant="caption" color="muted" style={styles.eyebrow}>
                SHARE STUDIO
              </AppText>
              <AppText variant="h2">Share your route</AppText>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close share studio"
            >
              <X size={18} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
          </View>

          <View style={styles.segmented}>
            {TEMPLATE_OPTIONS.map((opt) => {
              const active = opt.key === template;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => handleSelectTemplate(opt.key)}
                  style={({ pressed }) => [
                    styles.segmentBtn,
                    active && styles.segmentBtnActive,
                    pressed && styles.pressedScale,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <AppText
                    variant="caption"
                    style={[
                      styles.segmentText,
                      active && styles.segmentTextActive,
                    ]}
                  >
                    {opt.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          {!isSticker ? (
            <Pressable
              onPress={() => {
                void triggerLightHaptic();
                setShowMap((prev) => !prev);
              }}
              style={styles.mapToggleRow}
              accessibilityRole="switch"
              accessibilityState={{ checked: showMap }}
              accessibilityLabel="Toggle map background"
            >
              <AppText variant="caption" color="secondary" style={styles.mapToggleLabel}>
                Map background
              </AppText>
              <View style={[styles.mapTogglePill, showMap && styles.mapTogglePillOn]}>
                <AppText
                  variant="caption"
                  style={[styles.mapToggleText, showMap && styles.mapToggleTextOn]}
                >
                  {showMap ? 'On' : 'Off'}
                </AppText>
              </View>
            </Pressable>
          ) : null}

          <ScrollView
            contentContainerStyle={[
              styles.previewStage,
              isSticker && styles.previewStageSticker,
            ]}
            showsVerticalScrollIndicator={false}
          >
            <ShareCardTemplate
              ref={cardRef}
              template={template}
              title={title}
              subtitle={subtitle}
              distanceLabel={distanceLabel}
              elevationLabel={elevationLabel}
              durationLabel={durationLabel}
              badgeLabel={badgeLabel}
              encodedPolyline={encodedPolyline}
              points={points}
              mapSnapshotUrl={mapSnapshotUrl}
              showMap={showMap}
              animated={false}
            />
          </ScrollView>

          {error ? <ErrorBanner message={error} onRetry={() => void handleShare()} /> : null}

          <View style={styles.footer}>
            <AppButton
              label="Export Image (PNG)"
              variant="primary"
              loading={sharing}
              fullWidth
              icon={
                Platform.OS === 'web' ? (
                  <Download size={16} color={theme.colors.textOnAccent} strokeWidth={2} />
                ) : (
                  <Share2 size={16} color={theme.colors.textOnAccent} strokeWidth={2} />
                )
              }
              onPress={() => void handleShare()}
            />
            <AppText variant="caption" color="muted" style={styles.hintText}>
              {isSticker
                ? 'Exports a transparent PNG outside Waymark to layer over photos.'
                : 'Exports a PNG image outside Waymark (does not post to your Waymark Feed).'}
            </AppText>
          </View>
        </Animated.View>
      </View>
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
    maxHeight: '92%',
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
  },
  headerText: {
    gap: 2,
  },
  eyebrow: {
    fontFamily: theme.font.sansMedium,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
    fontSize: 11,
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
  segmented: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radius.md,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: theme.spacing[2],
    borderRadius: theme.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: theme.colors.canvas,
    ...theme.shadow.card,
  },
  segmentText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.textSecondary,
    fontSize: 12,
  },
  segmentTextActive: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.accentDark,
  },
  previewStage: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[2],
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  previewStageSticker: {
    backgroundColor: theme.colors.ink900,
  },
  footer: {
    gap: theme.spacing[2],
  },
  hintText: {
    textAlign: 'center',
  },
  mapToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing[1],
  },
  mapToggleLabel: {
    fontFamily: theme.font.sansMedium,
  },
  mapTogglePill: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  mapTogglePillOn: {
    backgroundColor: theme.colors.accentSoft,
    borderColor: theme.colors.accent,
  },
  mapToggleText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textSecondary,
    fontSize: 11,
  },
  mapToggleTextOn: {
    color: theme.colors.accentDark,
  },
  pressedScale: {
    transform: [{ scale: 0.97 }],
  },
});
