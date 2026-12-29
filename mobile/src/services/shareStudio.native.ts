import * as Haptics from 'expo-haptics';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import type { ShareCardExportPayload, ShareCaptureResult } from '@/services/shareStudio.types';

export async function triggerLightHaptic(): Promise<void> {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // Non-fatal on unsupported devices.
  }
}

export async function triggerSuccessHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // Non-fatal on unsupported devices.
  }
}

/**
 * Captures the rendered share card via react-native-view-shot and shares using
 * expo-sharing (safe in Expo Go and EAS builds; avoids unlinked RNShare crashes).
 */
export async function exportAndShareCard(
  payload: ShareCardExportPayload,
): Promise<ShareCaptureResult> {
  const target = payload.viewRef.current;
  if (!target) {
    throw new Error('Share card view is not ready to capture yet.');
  }

  const uri = await captureRef(target, {
    format: 'png',
    quality: 1,
    result: 'tmpfile',
  });

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error('Sharing is not available on this device.');
  }

  await Sharing.shareAsync(uri, {
    mimeType: 'image/png',
    dialogTitle: `Share ${payload.title}`,
    UTI: 'public.png',
  });

  await triggerSuccessHaptic();
  return { method: 'native_share', uri };
}
