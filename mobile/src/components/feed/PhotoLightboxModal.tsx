import React, { useEffect } from 'react';
import {
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { AppImage } from '@/components/ui/AppImage';
import { AppText } from '@/components/ui/AppText';
import { theme } from '@/theme/tokens';

export interface LightboxPhoto {
  id: string;
  uri: string;
  caption?: string | null;
}

export interface PhotoLightboxModalProps {
  visible: boolean;
  photos: ReadonlyArray<LightboxPhoto>;
  initialIndex?: number;
  onClose: () => void;
}

/**
 * Fullscreen dark-backdrop photo lightbox using the full_url (2048px) variant,
 * resizeMode="contain", horizontal swipe paging, SafeArea close button, and
 * Escape key close on web.
 */
export function PhotoLightboxModal({
  visible,
  photos,
  initialIndex = 0,
  onClose,
}: PhotoLightboxModalProps): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const scrollRef = React.useRef<ScrollView | null>(null);
  const [activeIndex, setActiveIndex] = React.useState(initialIndex);

  useEffect(() => {
    if (!visible) return;
    const clamped = Math.max(0, Math.min(initialIndex, Math.max(0, photos.length - 1)));
    setActiveIndex(clamped);
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ x: clamped * width, animated: false });
    });
  }, [initialIndex, photos.length, visible, width]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, visible]);

  const handleMomentumScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return;
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / width);
    const clamped = Math.max(0, Math.min(nextIndex, Math.max(0, photos.length - 1)));
    setActiveIndex((prev) => (prev === clamped ? prev : clamped));
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.topBar,
            { paddingTop: Math.max(theme.spacing[4], insets.top + theme.spacing[2]) },
          ]}
        >
          {photos.length > 1 ? (
            <View style={styles.counterPill}>
              <AppText variant="caption" style={styles.counterText}>
                {activeIndex + 1} / {photos.length}
              </AppText>
            </View>
          ) : (
            <View />
          )}
          <Pressable
            onPress={onClose}
            hitSlop={10}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close photo viewer"
          >
            <X size={20} color={theme.colors.textOnAccent} strokeWidth={2.2} />
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onScroll={handleMomentumScrollEnd}
          scrollEventThrottle={16}
          style={styles.pager}
        >
          {photos.map((photo) => (
            <View key={photo.id} style={[styles.slide, { width, height }]}>
              <AppImage
                source={{ uri: photo.uri }}
                style={{ width, height: Math.max(240, height - 120), backgroundColor: theme.colors.ink900 }}
                resizeMode="contain"
                accessibilityLabel={photo.caption ?? 'Trip photo'}
              />
            </View>
          ))}
        </ScrollView>

        {photos.length > 1 ? (
          <View
            style={[
              styles.dotsBar,
              { paddingBottom: Math.max(theme.spacing[6], insets.bottom + theme.spacing[3]) },
            ]}
          >
            {photos.map((photo, idx) => (
              <View
                key={`dot-${photo.id}`}
                style={[styles.dot, idx === activeIndex && styles.dotActive]}
              />
            ))}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: theme.colors.ink900,
    justifyContent: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing[4],
    zIndex: 20,
  },
  counterPill: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceOverlay,
  },
  counterText: {
    color: theme.colors.textOnAccent,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceOverlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pager: {
    flex: 1,
  },
  slide: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotsBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    zIndex: 20,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.ink400,
  },
  dotActive: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.canvas,
  },
});
