import { apiRequest, apiRequestWithStatus } from '@/services/api';
import type { components } from '@/types/api.generated';

export type MediaUploadState = 'idle' | 'uploading' | 'processing' | 'ready' | 'error';

export class MediaUploadError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'MediaUploadError';
    this.code = code;
  }
}

export type AllowedMediaContentType = 'image/jpeg' | 'image/png' | 'image/webp';

const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const PUT_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 800;
const MAX_POLL_ATTEMPTS = 10;

type MediaPresignResponse = components['schemas']['MediaPresignResponse'];

interface MediaFinalizeResponse {
  media_id: string;
  status: 'pending_upload' | 'processing' | 'ready' | 'failed';
}

interface MediaStatusResponse {
  media_id: string;
  status: 'pending_upload' | 'processing' | 'ready' | 'failed';
  variant_urls: Record<string, string>;
  exif_stripped_at: string | null;
  error_code: string | null;
}

export interface UploadedMediaResult {
  mediaId: string;
  status: 'processing' | 'ready';
  variantUrls: Record<string, string>;
}

const ALLOWED_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

async function dataUrlToBlob(
  dataUrl: string,
): Promise<{ blob: Blob; contentType: AllowedMediaContentType }> {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  const rawType = (blob.type || 'image/jpeg').toLowerCase();
  const contentType = (ALLOWED_TYPES.has(rawType) ? rawType : 'image/jpeg') as AllowedMediaContentType;
  if (blob.size <= 0) {
    throw new MediaUploadError('Selected image is empty.', 'media_empty');
  }
  if (blob.size > MAX_MEDIA_BYTES) {
    throw new MediaUploadError('Image exceeds the 15 MB upload limit.', 'media_too_large');
  }
  return { blob, contentType };
}

async function putBinaryToPresignedUrl(
  uploadUrl: string,
  blob: Blob,
  contentType: AllowedMediaContentType,
  requiredHeaders?: Record<string, string>,
): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PUT_TIMEOUT_MS);
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'x-goog-content-length-range': `1,${MAX_MEDIA_BYTES}`,
    ...(requiredHeaders ?? {}),
  };
  try {
    const res = await fetch(uploadUrl, {
      method: 'PUT',
      signal: controller.signal,
      headers,
      body: blob,
    });
    if (!res.ok) {
      if (res.status === 403) {
        throw new MediaUploadError(
          'Upload signature or headers were rejected by storage (HTTP 403). Please retry.',
          'media_put_rejected',
        );
      }
      if (res.status >= 400 && res.status < 500) {
        throw new MediaUploadError(
          `Direct media upload rejected (HTTP ${res.status}).`,
          'media_put_rejected',
        );
      }
      throw new Error(`Direct media upload failed (HTTP ${res.status}).`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function pollMediaUntilSettled(
  mediaId: string,
  token: string,
): Promise<MediaStatusResponse> {
  let last: MediaStatusResponse = {
    media_id: mediaId,
    status: 'processing',
    variant_urls: {},
    exif_stripped_at: null,
    error_code: null,
  };
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    last = await apiRequest<MediaStatusResponse>(`/v1/media/${encodeURIComponent(mediaId)}`, {
      method: 'GET',
      token,
    });
    if (last.status === 'ready') {
      return last;
    }
    if (last.status === 'failed') {
      throw new MediaUploadError(
        `Photo processing failed${last.error_code ? ` (${last.error_code})` : ''}. Please retake and retry.`,
        last.error_code ?? 'media_processing_failed',
      );
    }
  }
  throw new MediaUploadError(
    'Photo processing timed out. Please retry in a moment.',
    'media_processing_timeout',
  );
}

/**
 * Direct client-to-storage upload pipeline:
 * 1. POST /v1/media/presign
 * 2. PUT raw binary directly to upload_url (never passes through FastAPI RAM)
 * 3. POST /v1/media/{media_id}/finalize (202 Accepted)
 * 4. Poll GET /v1/media/{media_id} until ready or failed
 */
export async function uploadMediaPresigned(
  dataUrl: string,
  token: string,
  onStateChange?: (state: MediaUploadState) => void,
): Promise<UploadedMediaResult> {
  try {
    const { blob, contentType } = await dataUrlToBlob(dataUrl);
    onStateChange?.('uploading');

    const presign = await apiRequest<MediaPresignResponse>('/v1/media/presign', {
      method: 'POST',
      token,
      body: {
        content_type: contentType,
        size_bytes: blob.size,
      },
    });

    await putBinaryToPresignedUrl(
      presign.upload_url,
      blob,
      contentType,
      presign.required_headers,
    );

    onStateChange?.('processing');
    const { status: httpStatus, data: finalizeData } =
      await apiRequestWithStatus<MediaFinalizeResponse>(
        `/v1/media/${encodeURIComponent(presign.media_id)}/finalize`,
        {
          method: 'POST',
          token,
        },
      );

    if (httpStatus !== 202 && finalizeData.status !== 'ready') {
      throw new MediaUploadError(
        `Unexpected finalize response (HTTP ${httpStatus}).`,
        'media_finalize_unexpected',
      );
    }

    if (finalizeData.status === 'ready') {
      onStateChange?.('ready');
      return {
        mediaId: presign.media_id,
        status: 'ready',
        variantUrls: {},
      };
    }

    const settled = await pollMediaUntilSettled(presign.media_id, token);
    onStateChange?.('ready');
    return {
      mediaId: presign.media_id,
      status: 'ready',
      variantUrls: settled.variant_urls,
    };
  } catch (err) {
    onStateChange?.('error');
    throw err;
  }
}
