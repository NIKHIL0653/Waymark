import type { RefObject } from 'react';
import type { View } from 'react-native';

export type ShareTemplate = 'square' | 'story' | 'sticker';

export interface ShareCardExportPayload {
  template: ShareTemplate;
  title: string;
  subtitle?: string | null;
  distanceLabel: string;
  elevationLabel: string;
  durationLabel: string;
  badgeLabel?: string | null;
  encodedPolyline?: string | null;
  points?: ReadonlyArray<readonly [number, number]> | null;
  viewRef: RefObject<View | null>;
}

export interface ShareCaptureResult {
  method: 'native_share' | 'web_share' | 'download';
  uri?: string;
}
