import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { Avatar } from '@/components/ui/Avatar';
import { BadgeIcon } from '@/components/BadgeIcon';
import { RouteSketch } from '@/components/ui/MagicUI';
import { theme } from '@/theme/tokens';
import { PulsePostModel } from '@/types/domain';

function isRealPhoto(url: string | null): url is string {
  return typeof url === 'string' && url.trim().length > 260;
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
  const [index, setIndex] = useState(initialIndex);

  useEffect(() => {
    if (visible) {
      setIndex(Math.max(0, Math.min(initialIndex, Math.max(0, stories.length - 1))));
    }
  }, [initialIndex, stories.length, visible]);

  if (!visible || stories.length === 0) return null;

  const story = stories[Math.min(index, stories.length - 1)];
  const photoUrl = isRealPhoto(story.image_url) ? story.image_url : null;
  const photoSource = photoUrl
    ? { uri: photoUrl }
    : story.id === 'pp_maya_triund'
      ? require('../../assets/triund-trail.png')
      : null;

  const goPrev = () => setIndex((i) => Math.max(0, i - 1));
  const goNext = () => {
    if (index >= stories.length - 1) {
      onClose();
      return;
    }
    setIndex((i) => i + 1);
  };

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <StatusBar style="light" />
      <View
        style={[
          styles.root,
          {
            paddingTop: Math.max(18, insets.top + 8),
            paddingBottom: Math.max(20, insets.bottom + 10),
          },
        ]}
      >
        <View style={styles.frame}>
          <View style={styles.segRow}>
            {stories.map((s, idx) => (
              <View key={s.id} style={styles.segTrack}>
                <View style={[styles.segFill, { width: idx <= index ? '100%' : '0%' }]} />
              </View>
            ))}
          </View>

          <View style={styles.header}>
            <Avatar name={story.author_name} size={32} />
            <View style={{ flex: 1 }}>
              <Text style={styles.authorName}>{story.author_name}</Text>
              <Text style={styles.authorMeta}>
                {story.posted_bucket} · {story.region}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={10}>
              <X size={18} color={theme.colors.surface} strokeWidth={2} />
            </Pressable>
          </View>

          <View style={styles.stage}>
            <View style={styles.mediaCard}>
              {photoSource ? (
                <Image
                  source={photoSource}
                  style={styles.mediaImg}
                  resizeMode="cover"
                  accessibilityLabel={`Quest photo from ${story.spot_name}`}
                />
              ) : (
                <RouteSketch seed={story.id} height={240} />
              )}
              <View style={styles.badgeTag}>
                <BadgeIcon name={story.badge_icon} size={12} color={theme.colors.surface} />
                <Text style={styles.badgeTagText}>{story.badge_name}</Text>
              </View>
            </View>

            <View style={styles.copy}>
              <Text style={styles.spotTitle}>{story.spot_name}</Text>
              {story.caption ? <Text style={styles.caption}>{story.caption}</Text> : null}
              <Text style={styles.stats}>
                {story.elevation_label}  ·  +{story.points_awarded} pts  ·  Visible for 24h
              </Text>
            </View>

            <View style={styles.tapZones} pointerEvents="box-none">
              <Pressable style={styles.tapHalf} onPress={goPrev} accessibilityLabel="Previous story" />
              <Pressable style={styles.tapHalf} onPress={goNext} accessibilityLabel="Next story" />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.deep, alignItems: 'center' },
  frame: { flex: 1, width: '100%', maxWidth: 420, paddingHorizontal: 14, gap: 12 },
  segRow: { flexDirection: 'row', gap: 4 },
  segTrack: {
    flex: 1,
    height: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.2)',
    overflow: 'hidden',
  },
  segFill: { height: '100%', backgroundColor: theme.colors.accent },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, zIndex: 5 },
  authorName: {
    fontFamily: theme.font.family,
    color: theme.colors.surface,
    fontSize: 13,
    fontWeight: '500',
  },
  authorMeta: { fontFamily: theme.font.family, color: 'rgba(255,255,255,0.72)', fontSize: 11 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: { flex: 1, justifyContent: 'center', gap: 16 },
  mediaCard: {
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.deep,
  },
  mediaImg: { width: '100%', height: 360 },
  badgeTag: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(0,0,0,0.78)',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  badgeTagText: {
    fontFamily: theme.font.family,
    color: theme.colors.surface,
    fontSize: 10,
    fontWeight: '500',
  },
  copy: { gap: 5, paddingHorizontal: 4 },
  spotTitle: {
    fontFamily: theme.font.family,
    color: theme.colors.surface,
    fontSize: 19,
    fontWeight: '500',
    letterSpacing: -0.3,
  },
  caption: {
    fontFamily: theme.font.family,
    color: 'rgba(255,255,255,0.82)',
    fontSize: 14,
    lineHeight: 20,
  },
  stats: { fontFamily: theme.font.family, color: 'rgba(255,255,255,0.68)', fontSize: 11, marginTop: 2 },
  tapZones: { ...StyleSheet.absoluteFillObject, flexDirection: 'row', zIndex: 2 },
  tapHalf: { flex: 1 },
});
