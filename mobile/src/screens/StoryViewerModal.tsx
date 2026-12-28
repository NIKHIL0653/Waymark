import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, Modal, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { RotateCcw, Share2, X } from 'lucide-react-native';
import { Avatar } from '@/components/ui/Avatar';
import { BadgeIcon } from '@/components/BadgeIcon';
import { theme } from '@/theme/tokens';
import { PulsePostModel } from '@/types/domain';

const STORY_DURATION_MS = 4500;

function isRealPhoto(url: string | null): url is string {
  return typeof url === 'string' && url.trim().length > 260;
}

interface UserStoryGroup {
  handle: string;
  authorName: string;
  items: PulsePostModel[];
}

function groupStoriesByUser(stories: PulsePostModel[]): UserStoryGroup[] {
  const map = new Map<string, UserStoryGroup>();
  for (const s of stories) {
    const existing = map.get(s.author_handle);
    if (existing) {
      existing.items.push(s);
    } else {
      map.set(s.author_handle, {
        handle: s.author_handle,
        authorName: s.author_name,
        items: [s],
      });
    }
  }
  return Array.from(map.values());
}

/**
 * Full-bleed Strava-style topographic route poster backdrop.
 */
function StoryMapPoster({ seed }: { seed: string }): React.ReactElement {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const variant = Math.abs(hash) % 3;

  const routePath =
    variant === 0
      ? 'M 58 290 L 96 185 L 154 205 L 190 128 L 260 225 L 320 350'
      : variant === 1
        ? 'M 52 245 L 125 140 L 185 215 L 245 125 L 295 250 L 332 340'
        : 'M 64 310 L 118 220 L 160 150 L 222 178 L 278 118 L 326 320';

  const startX = variant === 0 ? 58 : variant === 1 ? 52 : 64;
  const startY = variant === 0 ? 290 : variant === 1 ? 245 : 310;
  const endX = variant === 0 ? 320 : variant === 1 ? 332 : 326;
  const endY = variant === 0 ? 350 : variant === 1 ? 340 : 320;

  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 380 560"
      preserveAspectRatio="xMidYMid slice"
      style={StyleSheet.absoluteFill}
    >
      <Rect x={0} y={0} width={380} height={560} fill="#14131A" />
      <Path d="M-20 80 Q110 20 220 90 T420 65" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={1.2} />
      <Path d="M-20 155 Q120 95 250 175 T420 140" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={1.2} />
      <Path d="M-20 230 Q105 170 230 250 T420 210" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth={1.2} />
      <Path d="M-20 315 Q130 265 265 340 T420 295" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth={1.2} />
      <Path d="M-20 400 Q115 355 245 430 T420 385" fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth={1.2} />
      <Path d="M70 0 L145 560 M185 0 L240 560 M300 0 L215 560" fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth={1} />
      <Path d="M0 190 L380 120 M0 340 L380 270" fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth={1} />
      <Path
        d={routePath}
        fill="none"
        stroke="#5B4BD5"
        strokeWidth={18}
        strokeOpacity={0.22}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d={routePath}
        fill="none"
        stroke="#8B7BEA"
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={startX} cy={startY} r={6} fill="#0B0A0F" stroke="#FFFFFF" strokeWidth={2.5} />
      <Circle cx={endX} cy={endY} r={12} fill="#8B7BEA" fillOpacity={0.28} />
      <Circle cx={endX} cy={endY} r={6} fill="#FFFFFF" stroke="#5B4BD5" strokeWidth={2.5} />
    </Svg>
  );
}

export function StoryViewerModal({
  visible,
  stories,
  initialIndex,
  onClose,
}: {
  visible: boolean;
  stories: PulsePostModel[];
  initialIndex: number;
  onClose: () => void;
}): React.ReactElement | null {
  const insets = useSafeAreaInsets();
  const groups = useMemo(() => groupStoriesByUser(stories), [stories]);
  const [userIdx, setUserIdx] = useState(0);
  const [storyIdx, setStoryIdx] = useState(0);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Map initialIndex (into flat stories or user group) on open
  useEffect(() => {
    if (!visible || groups.length === 0) return;
    const clampedUser = Math.max(0, Math.min(initialIndex, groups.length - 1));
    setUserIdx(clampedUser);
    setStoryIdx(0);
  }, [groups.length, initialIndex, visible]);

  const activeGroup = groups[userIdx] ?? groups[0];
  const activeStory = activeGroup?.items[storyIdx] ?? activeGroup?.items[0];

  const goNext = useCallback(() => {
    if (!activeGroup) {
      onCloseRef.current();
      return;
    }
    if (storyIdx < activeGroup.items.length - 1) {
      setStoryIdx((s) => s + 1);
      return;
    }
    if (userIdx < groups.length - 1) {
      setUserIdx((u) => u + 1);
      setStoryIdx(0);
      return;
    }
    onCloseRef.current();
  }, [activeGroup, groups.length, storyIdx, userIdx]);

  const goPrev = useCallback(() => {
    if (storyIdx > 0) {
      setStoryIdx((s) => s - 1);
      return;
    }
    if (userIdx > 0) {
      const prevGroup = groups[userIdx - 1];
      setUserIdx((u) => u - 1);
      setStoryIdx(Math.max(0, prevGroup.items.length - 1));
    }
  }, [groups, storyIdx, userIdx]);

  // 4.5s gradual progress fill + auto-advance to next story / next user
  useEffect(() => {
    if (!visible || !activeStory) return;
    progressAnim.stopAnimation();
    progressAnim.setValue(0);

    const anim = Animated.timing(progressAnim, {
      toValue: 1,
      duration: STORY_DURATION_MS,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    anim.start(({ finished }) => {
      if (finished) {
        goNext();
      }
    });

    return () => {
      anim.stop();
    };
  }, [activeStory, goNext, progressAnim, storyIdx, userIdx, visible]);

  if (!visible || !activeGroup || !activeStory) return null;

  const photoUrl = isRealPhoto(activeStory.image_url) ? activeStory.image_url : null;
  const cleanProgress = activeStory.quest_progress.replace(' cleared', '');

  const handleShare = async () => {
    try {
      await Share.share({
        message: `${activeStory.author_name} checked in at ${activeStory.spot_name} (${activeStory.elevation_label}, +${activeStory.points_awarded} pts) on Waymark.`,
      });
    } catch {
      // user cancelled share sheet
    }
  };

  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View
        style={[
          styles.root,
          {
            paddingTop: Math.max(18, insets.top + 8),
            paddingBottom: Math.max(22, insets.bottom + 12),
          },
        ]}
      >
        <View style={styles.frame}>
          {/* Top Brand + Close */}
          <View style={styles.brandRow}>
            <View style={{ width: 34 }} />
            <Text style={styles.brandWordmark}>WAYMARK</Text>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={10}
              accessibilityLabel="Close status"
            >
              <X size={20} color="#FFFFFF" strokeWidth={2} />
            </Pressable>
          </View>

          {/* Segmented 4.5s Animated Progress Bars (current user's stories) */}
          <View style={styles.segRow}>
            {activeGroup.items.map((item, idx) => (
              <View key={item.id} style={styles.segTrack}>
                {idx < storyIdx ? (
                  <View style={styles.segFillFull} />
                ) : idx === storyIdx ? (
                  <Animated.View
                    style={[
                      styles.segFillAnim,
                      {
                        transform: [{ scaleX: progressAnim }],
                      },
                    ]}
                  />
                ) : null}
              </View>
            ))}
          </View>

          {/* Full-Bleed Strava Poster Card */}
          <View style={styles.posterCard}>
            {photoUrl ? (
              <Image source={{ uri: photoUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : (
              <StoryMapPoster seed={activeStory.id} />
            )}

            <Svg
              width="100%"
              height="100%"
              viewBox="0 0 380 560"
              preserveAspectRatio="none"
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            >
              <Defs>
                <LinearGradient id="storyTopScrim" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor="#0B0A0F" stopOpacity="0.72" />
                  <Stop offset="0.28" stopColor="#0B0A0F" stopOpacity="0.0" />
                </LinearGradient>
                <LinearGradient id="storyBottomScrim" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0.38" stopColor="#0B0A0F" stopOpacity="0.0" />
                  <Stop offset="0.68" stopColor="#0B0A0F" stopOpacity="0.78" />
                  <Stop offset="1" stopColor="#0B0A0F" stopOpacity="0.96" />
                </LinearGradient>
              </Defs>
              <Rect x={0} y={0} width={380} height={560} fill="url(#storyTopScrim)" />
              <Rect x={0} y={0} width={380} height={560} fill="url(#storyBottomScrim)" />
            </Svg>

            {/* Top Overlay */}
            <View style={styles.posterTop}>
              <View style={styles.authorRow}>
                <Avatar name={activeStory.author_name} size={36} ring ringColor="#8B7BEA" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.authorName}>{activeStory.author_name}</Text>
                  <Text style={styles.authorMeta}>
                    {activeStory.posted_bucket} · {activeStory.region}
                  </Text>
                </View>
              </View>
              <View style={styles.expiryPill}>
                <Text style={styles.expiryText}>
                  {storyIdx + 1}/{activeGroup.items.length} · 24H
                </Text>
              </View>
            </View>

            {/* Bottom Strava Stat Overlay */}
            <View style={styles.posterBottom}>
              <View style={styles.badgeIconRow}>
                <View style={styles.emblemWrap}>
                  <BadgeIcon name={activeStory.badge_icon} size={18} color="#FFFFFF" />
                </View>
                <Text style={styles.questLabel} numberOfLines={1}>
                  {activeStory.quest_title}
                </Text>
              </View>

              <Text style={styles.spotTitle} numberOfLines={2}>
                {activeStory.spot_name}
              </Text>

              {activeStory.caption ? (
                <Text style={styles.caption} numberOfLines={2}>
                  {activeStory.caption}
                </Text>
              ) : null}

              <View style={styles.statGrid}>
                <View style={styles.statCell}>
                  <Text style={styles.statLabel}>Elevation</Text>
                  <Text style={styles.statValue}>{activeStory.elevation_label}</Text>
                </View>
                <View style={styles.statCell}>
                  <Text style={styles.statLabel}>Points</Text>
                  <Text style={styles.statValue}>+{activeStory.points_awarded} pts</Text>
                </View>
              </View>

              <View style={styles.posterFooterRow}>
                <View style={styles.statCell}>
                  <Text style={styles.statLabel}>Progress</Text>
                  <Text style={styles.statValue}>{cleanProgress}</Text>
                </View>
                <Text style={styles.posterWatermark}>WAYMARK</Text>
              </View>
            </View>

            <View style={styles.tapZones} pointerEvents="box-none">
              <Pressable style={styles.tapHalf} onPress={goPrev} accessibilityLabel="Previous story" />
              <Pressable style={styles.tapHalf} onPress={goNext} accessibilityLabel="Next story" />
            </View>
          </View>

          {/* Bottom Controls */}
          <View style={styles.controls}>
            <Pressable
              onPress={() => void handleShare()}
              style={({ pressed }) => [styles.shareBtn, pressed && { opacity: 0.88, transform: [{ scale: 0.98 }] }]}
            >
              <Share2 size={17} color="#14121A" strokeWidth={2} />
              <Text style={styles.shareBtnText}>Share status</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                setUserIdx(0);
                setStoryIdx(0);
              }}
              style={({ pressed }) => [styles.replayBtn, pressed && { opacity: 0.7 }]}
            >
              <RotateCcw size={13} color="rgba(255,255,255,0.72)" strokeWidth={2} />
              <Text style={styles.replayText}>Replay</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0B0A0F',
    alignItems: 'center',
  },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 420,
    paddingHorizontal: 16,
    gap: 12,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandWordmark: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 13,
    letterSpacing: 2.2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segRow: { flexDirection: 'row', gap: 5 },
  segTrack: {
    flex: 1,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.24)',
    overflow: 'hidden',
  },
  segFillFull: { width: '100%', height: '100%', backgroundColor: '#FFFFFF' },
  segFillAnim: {
    width: '100%',
    height: '100%',
    backgroundColor: '#FFFFFF',
    transformOrigin: 'left',
  },
  posterCard: {
    flex: 1,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: '#14131A',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'space-between',
  },
  posterTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    zIndex: 4,
  },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  authorName: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 14,
  },
  authorMeta: {
    fontFamily: theme.font.sans,
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    marginTop: 1,
  },
  expiryPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9999,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  expiryText: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 10,
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  posterBottom: {
    padding: 20,
    gap: 10,
    zIndex: 4,
  },
  badgeIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  emblemWrap: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: 'rgba(139, 123, 234, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(139, 123, 234, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  questLabel: {
    fontFamily: theme.font.sansMedium,
    color: 'rgba(255,255,255,0.82)',
    fontSize: 12.5,
    letterSpacing: 0.3,
  },
  spotTitle: {
    fontFamily: theme.font.serif,
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '500',
    lineHeight: 32,
    letterSpacing: -0.4,
  },
  caption: {
    fontFamily: theme.font.sans,
    color: 'rgba(255,255,255,0.76)',
    fontSize: 13.5,
    lineHeight: 19,
  },
  statGrid: {
    flexDirection: 'row',
    gap: 24,
    marginTop: 6,
  },
  statCell: { gap: 2 },
  statLabel: {
    fontFamily: theme.font.sansMedium,
    color: 'rgba(255,255,255,0.6)',
    fontSize: 11.5,
    letterSpacing: 0.3,
  },
  statValue: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 24,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  posterFooterRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  posterWatermark: {
    fontFamily: theme.font.sansSemibold,
    color: '#8B7BEA',
    fontSize: 14,
    letterSpacing: 2,
  },
  tapZones: { ...StyleSheet.absoluteFillObject, flexDirection: 'row', zIndex: 2 },
  tapHalf: { flex: 1 },
  controls: {
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    height: 46,
    paddingHorizontal: 26,
    borderRadius: 12,
    minWidth: 210,
  },
  shareBtnText: {
    fontFamily: theme.font.sansSemibold,
    color: '#14121A',
    fontSize: 14.5,
  },
  replayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  replayText: {
    fontFamily: theme.font.sansMedium,
    color: 'rgba(255,255,255,0.72)',
    fontSize: 13,
  },
});
