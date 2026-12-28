import React from 'react';
import {
  ScrollView,
  ScrollViewProps,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { Edge, useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '@/theme/tokens';

export interface ScreenProps {
  children: React.ReactNode;
  scroll?: boolean;
  padded?: boolean;
  edges?: ReadonlyArray<Edge>;
  backgroundColor?: string;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  scrollViewProps?: Omit<ScrollViewProps, 'contentContainerStyle' | 'children'>;
  reserveTabBar?: boolean;
}

/**
 * SafeArea-aware white canvas wrapper with optional ScrollView.
 */
export function Screen({
  children,
  scroll = false,
  padded = false,
  edges = ['top'],
  backgroundColor = theme.colors.canvas,
  style,
  contentContainerStyle,
  scrollViewProps,
  reserveTabBar = false,
}: ScreenProps): React.ReactElement {
  const insets = useSafeAreaInsets();
  const hasEdge = (edge: Edge) => edges.includes(edge);

  const paddingStyle: ViewStyle = {
    paddingTop: hasEdge('top') ? insets.top : 0,
    paddingBottom:
      (hasEdge('bottom') ? insets.bottom : 0) + (reserveTabBar ? theme.layout.navReserve : 0),
    paddingLeft: (hasEdge('left') ? insets.left : 0) + (padded ? theme.space.lg : 0),
    paddingRight: (hasEdge('right') ? insets.right : 0) + (padded ? theme.space.lg : 0),
  };

  if (scroll) {
    return (
      <View style={[styles.root, { backgroundColor }, style]}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          {...scrollViewProps}
          contentContainerStyle={[paddingStyle, contentContainerStyle]}
        >
          {children}
        </ScrollView>
      </View>
    );
  }

  return <View style={[styles.root, { backgroundColor }, paddingStyle, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
