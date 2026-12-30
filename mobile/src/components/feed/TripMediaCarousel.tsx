import React, { useRef, useState } from 'react';
import {
  Dimensions,
  FlatList,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  View,
  ViewToken,
} from 'react-native';
import { RoutePolyline } from '@/components/ui/RoutePolyline';
import { theme } from '@/theme/tokens';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

export interface TripMediaSlide {
  type: 'map' | 'photo';
  /** For map slides: encoded polyline or raw points */
  encodedPolyline?: string | null;
  points?: ReadonlyArray<readonly [number, number]> | null;
  /** For photo slides: signed URL */
  photoUrl?: string;
  /** Accessibility label */
  label?: string;
}

export interface TripMediaCarouselProps {
  slides: TripMediaSlide[];
  height?: number;
  onPhotoPress?: (index: number) => void;
  accessibilityLabel?: string;
}

/**
 * Horizontal swipeable carousel for trip media (map snapshot + checkpoint photos).
 * Slide 0: Map activity snapshot (non-WebGL SVG polyline for smooth scrolling).
 * Slides 1..N: Checkpoint photos in chronological order.
 * Pagination dots below carousel (hidden when total slides === 1).
 */
export function TripMediaCarousel({
  slides,
  height = 220,
  onPhotoPress,
  accessibilityLabel = 'Trip media carousel',
}: TripMediaCarouselProps): React.ReactElement {
  const [activeIndex, setActiveIndex] = useState(0);
  const flatListRef = useRef<FlatList<TripMediaSlide>>(null);

  const onViewableItemsChanged = useRef(
    ({
      viewableItems,
    }: {
      viewableItems: Array<ViewToken>;
      changed: Array<ViewToken>;
    }) => {
      if (viewableItems.length > 0 && viewableItems[0]?.index !== null && viewableItems[0]?.index !== undefined) {
        setActiveIndex(viewableItems[0].index);
      }
    },
  ).current;

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 50,
  }).current;

  const renderSlide = ({ item, index }: { item: TripMediaSlide; index: number }) => {
    if (item.type === 'map') {
      return (
        <View style={[styles.slide, { width: SCREEN_WIDTH, height }]}>
          <RoutePolyline
            encodedPolyline={item.encodedPolyline}
            points={item.points}
            height={height}
            strokeColor={theme.colors.purple500}
            strokeWidth={3}
            showBorder={false}
            accessibilityLabel={item.label ?? 'Trip route map'}
          />
        </View>
      );
    }

    return (
      <Pressable
        onPress={() => onPhotoPress?.(index)}
        style={[styles.slide, { width: SCREEN_WIDTH, height }]}
        accessibilityRole="button"
        accessibilityLabel={item.label ?? `Photo ${index}`}
      >
        <Image
          source={{ uri: item.photoUrl }}
          style={styles.photo}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      </Pressable>
    );
  };

  const keyExtractor = (_item: TripMediaSlide, index: number) => `slide-${index}`;

  return (
    <View style={[styles.container, { height: height + 32 }]} accessible accessibilityLabel={accessibilityLabel}>
      <FlatList
        ref={flatListRef}
        data={slides}
        renderItem={renderSlide}
        keyExtractor={keyExtractor}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        snapToInterval={SCREEN_WIDTH}
        decelerationRate="fast"
        bounces={false}
        {...(Platform.OS === 'web' ? { snapToAlignment: 'center' } : {})}
      />

      {slides.length > 1 ? (
        <View style={styles.dotsContainer}>
          {slides.map((_, index) => (
            <View
              key={`dot-${index}`}
              style={[
                styles.dot,
                index === activeIndex ? styles.dotActive : styles.dotInactive,
              ]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: theme.colors.surfaceSubtle,
  },
  slide: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceSubtle,
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  dotsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  dot: {
    borderRadius: 4,
  },
  dotActive: {
    width: 8,
    height: 8,
    backgroundColor: theme.colors.purple500,
  },
  dotInactive: {
    width: 6,
    height: 6,
    backgroundColor: theme.colors.border,
    opacity: 0.4,
  },
});
