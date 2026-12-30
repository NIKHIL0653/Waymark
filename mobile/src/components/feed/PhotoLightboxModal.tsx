import React, { useEffect } from 'react';
import {
  Dimensions,
  Image,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  View,
} from 'react-native';
import { X, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { AppText } from '@/components/ui/AppText';
import { theme } from '@/theme/tokens';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

export interface PhotoLightboxModalProps {
  visible: boolean;
  photos: Array<{ url: string; label?: string }>;
  initialIndex?: number;
  onClose: () => void;
}

/**
 * Full-screen photo lightbox viewer with swipe navigation.
 * - Full-screen dark backdrop (rgba(0,0,0,0.92))
 * - resizeMode="contain" so entire photo is visible (no crop)
 * - Close button (top-right X, white, 24 px)
 * - Optional checkpoint label (overlay bottom-left pill)
 * - SafeArea-aware (iOS notch, Android edge-to-edge)
 * - Escape key close on web
 */
export function PhotoLightboxModal({
  visible,
  photos,
  initialIndex = 0,
  onClose,
}: PhotoLightboxModalProps): React.ReactElement {
  const [currentIndex, setCurrentIndex] = React.useState(initialIndex);

  useEffect(() => {
    if (visible) {
      setCurrentIndex(initialIndex);
    }
  }, [initialIndex, visible]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [onClose, visible]);

  const currentPhoto = photos[currentIndex];
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < photos.length - 1;

  const handlePrev = () => {
    if (hasPrev) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const handleNext = () => {
    if (hasNext) {
      setCurrentIndex((prev) => prev + 1);
    }
  };

  if (!currentPhoto) return <View />;

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.backdrop}>
          {/* Close Button (top-right) */}
          <Pressable
            onPress={onClose}
            style={styles.closeBtn}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close lightbox"
          >
            <X size={28} color={theme.colors.canvas} strokeWidth={2} />
          </Pressable>

          {/* Photo */}
          <View style={styles.photoContainer}>
            <Image
              source={{ uri: currentPhoto.url }}
              style={styles.photo}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
              accessibilityLabel={currentPhoto.label ?? `Photo ${currentIndex + 1} of ${photos.length}`}
            />
          </View>

          {/* Optional Label (bottom-left pill) */}
          {currentPhoto.label ? (
            <View style={styles.labelPill}>
              <AppText variant="caption" style={styles.labelText}>
                {currentPhoto.label}
              </AppText>
            </View>
          ) : null}

          {/* Prev/Next Navigation (only if multiple photos) */}
          {photos.length > 1 ? (
            <>
              {hasPrev ? (
                <Pressable
                  onPress={handlePrev}
                  style={[styles.navBtn, styles.navBtnLeft]}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Previous photo"
                >
                  <ChevronLeft size={32} color={theme.colors.canvas} strokeWidth={2.5} />
                </Pressable>
              ) : null}

              {hasNext ? (
                <Pressable
                  onPress={handleNext}
                  style={[styles.navBtn, styles.navBtnRight]}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Next photo"
                >
                  <ChevronRight size={32} color={theme.colors.canvas} strokeWidth={2.5} />
                </Pressable>
              ) : null}

              {/* Page indicator (bottom-center) */}
              <View style={styles.pageIndicator}>
                <AppText variant="caption" style={styles.pageText}>
                  {currentIndex + 1} / {photos.length}
                </AppText>
              </View>
            </>
          ) : null}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
  },
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 50 : 20,
    right: 20,
    zIndex: 10,
    padding: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  photoContainer: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT * 0.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  labelPill: {
    position: 'absolute',
    bottom: 60,
    left: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  },
  labelText: {
    color: theme.colors.canvas,
    fontWeight: '600',
  },
  navBtn: {
    position: 'absolute',
    top: '50%',
    marginTop: -20,
    padding: 12,
    borderRadius: 24,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  navBtnLeft: {
    left: 20,
  },
  navBtnRight: {
    right: 20,
  },
  pageIndicator: {
    position: 'absolute',
    bottom: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  pageText: {
    color: theme.colors.canvas,
    fontWeight: '600',
  },
});
