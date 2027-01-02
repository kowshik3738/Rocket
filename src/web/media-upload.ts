import { apiUrl, resolveMediaUrl } from './config';
import { getIdTokenOrNull } from './firebase';

export interface UploadedMediaResult {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: string;
  url: string;
  downloadUrl: string;
}

const MAX_IMAGE_DIMENSION = 1600;
const JPEG_QUALITY = 0.82;
const SKIP_COMPRESS_BYTES = 180 * 1024; // Small files stay untouched

function isUnreadableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === 'NotReadableError' ||
    e.name === 'SecurityError' ||
    /notreadable|permission|could not be read/i.test(e.message || '')
  );
}

function concatUint8Parts(parts: Uint8Array[], total: number): ArrayBuffer {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out.buffer;
}

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function readStreamToBuffer(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          void reader.cancel().catch(() => undefined);
          const mb = Math.round(maxBytes / (1024 * 1024));
          throw new Error(`File is too large (max ${mb} MB). Try a shorter video or smaller photo.`);
        }
        parts.push(value);
      }
    }
    return concatUint8Parts(parts, total);
  } catch (err) {
    void reader.cancel().catch(() => undefined);
    throw err;
  }
}

async function blobToArrayBuffer(
  file: Blob,
  maxBytes: number,
  preopenedReader?: ReadableStreamDefaultReader<Uint8Array> | null,
): Promise<ArrayBuffer> {
  let lastError: unknown = null;

  if (preopenedReader) {
    try {
      return await readStreamToBuffer(preopenedReader, maxBytes);
    } catch (err) {
      if (err instanceof Error && /File is too large/i.test(err.message)) throw err;
      lastError = err;
    }
  } else if (typeof file.stream === 'function') {
    try {
      return await readStreamToBuffer(file.stream().getReader(), maxBytes);
    } catch (err) {
      if (err instanceof Error && /File is too large/i.test(err.message)) throw err;
      lastError = err;
    }
  }

  if (typeof file.arrayBuffer === 'function') {
    try {
      return await file.arrayBuffer();
    } catch (err) {
      lastError = err;
    }
  }

  try {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(reader.result);
        else reject(new Error('Could not read file bytes.'));
      };
      reader.onerror = () => reject(reader.error || new Error('Could not read selected file.'));
      reader.readAsArrayBuffer(file);
    });
  } catch (err) {
    lastError = err;
  }

  try {
    const objUrl = URL.createObjectURL(file);
    try {
      const res = await fetch(objUrl);
      if (res.ok) {
        return await res.arrayBuffer();
      }
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch (err) {
    lastError = err;
  }

  // Only try DataURL for smaller files to avoid mobile browser OOM on large videos
  if (file.size > 0 && file.size <= 15 * 1024 * 1024) {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Could not read file data.'));
        };
        reader.onerror = () => reject(reader.error || new Error('Could not read selected file.'));
        reader.readAsDataURL(file);
      });
      return dataUrlToArrayBuffer(dataUrl);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Could not read selected file.');
}

async function maybeCompressImage(
  sourceBlob: Blob,
  mimeType: string,
  fileName: string,
): Promise<{ blob: Blob; mimeType: string; name: string }> {
  const mime = (mimeType || '').toLowerCase();
  if (
    !mime.startsWith('image/') ||
    mime === 'image/gif' ||
    mime === 'image/svg+xml' ||
    sourceBlob.size <= SKIP_COMPRESS_BYTES
  ) {
    return { blob: sourceBlob, mimeType: mimeType || 'application/octet-stream', name: fileName || 'media' };
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(sourceBlob);
    const img = new Image();
    const fallback = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ blob: sourceBlob, mimeType: mimeType || 'image/jpeg', name: fileName || 'photo.jpg' });
    };

    img.onload = () => {
      try {
        let { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h) {
          fallback();
          return;
        }
        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(w, h));
        if (scale < 1) {
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          fallback();
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (compressed) => {
            URL.revokeObjectURL(objectUrl);
            if (!compressed || compressed.size === 0 || (compressed.size >= sourceBlob.size && scale === 1)) {
              resolve({ blob: sourceBlob, mimeType: mimeType || 'image/jpeg', name: fileName || 'photo.jpg' });
              return;
            }
            const base = (fileName || 'photo').replace(/\.[^.]+$/, '');
            resolve({ blob: compressed, mimeType: 'image/jpeg', name: `${base}.jpg` });
          },
          'image/jpeg',
          JPEG_QUALITY,
        );
      } catch {
        fallback();
      }
    };
    img.onerror = fallback;
    img.src = objectUrl;
  });
}

function inferMimeFromFile(file: File): string {
  if (file.type && file.type.trim()) return file.type.trim();
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  return 'application/octet-stream';
}

/**
 * Reliable cross-platform upload helper:
 * 1. Opens file.stream().getReader() synchronously BEFORE any await so Android WebView
 *    scoped Photo Picker URIs never expire mid-pick.
 * 2. Falls back through arrayBuffer, FileReader, ObjectURL fetch, and finally direct XHR
 *    streaming if Android blocks JS buffer reads with NotReadableError.
 */
export async function uploadMediaFile(
  file: File,
  opts?: {
    onProgress?: (pct: number) => void;
    compressImage?: boolean;
    maxBytes?: number;
    category?: MediaCleanupCategory;
  },
): Promise<UploadedMediaResult> {
  const maxBytes = opts?.maxBytes ?? 48 * 1024 * 1024;
  const fileName = file.name || 'media';
  const fileMime = inferMimeFromFile(file);

  if (file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`File is too large (max ${mb} MB). Try a shorter video or smaller photo.`);
  }

  // CRITICAL: Grab stream & start reading synchronously BEFORE any await!
  let preopenedReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    if (typeof file.stream === 'function') {
      preopenedReader = file.stream().getReader();
    }
  } catch {
    preopenedReader = null;
  }

  const rawBufferPromise = blobToArrayBuffer(file, maxBytes, preopenedReader);
  const tokenPromise = getIdTokenOrNull();

  let rawBytes: ArrayBuffer | null = null;
  let readErr: unknown = null;
  try {
    rawBytes = await rawBufferPromise;
  } catch (err) {
    readErr = err;
    if (err instanceof Error && /File is too large/i.test(err.message)) {
      throw err;
    }
  }

  const token = await tokenPromise;
  if (!token) {
    throw new Error('Please sign in to upload media.');
  }

  if (rawBytes !== null && rawBytes.byteLength === 0) {
    throw new Error('Selected file is empty.');
  }

  let uploadBody: ArrayBuffer | Blob = file;
  let uploadMime = fileMime;
  let uploadName = fileName;
  let usedDirectFileFallback = false;

  if (rawBytes !== null) {
    const inMemoryBlob = new Blob([rawBytes], { type: fileMime });
    const prepared =
      opts?.compressImage !== false && fileMime.startsWith('image/')
        ? await maybeCompressImage(inMemoryBlob, fileMime, fileName)
        : { blob: inMemoryBlob, mimeType: fileMime, name: fileName };

    if (prepared.blob.size > maxBytes) {
      const mb = Math.round(maxBytes / (1024 * 1024));
      throw new Error(`File is too large (max ${mb} MB). Try a shorter video or smaller photo.`);
    }

    if (prepared.blob === inMemoryBlob) {
      uploadBody = rawBytes;
    } else {
      try {
        uploadBody = await blobToArrayBuffer(prepared.blob, maxBytes);
      } catch {
        uploadBody = prepared.blob;
      }
    }
    uploadMime = prepared.mimeType;
    uploadName = prepared.name;
  } else {
    // JS reading hit NotReadableError/SecurityError — let Chromium's native XHR layer stream the File directly.
    if (file.size === 0) {
      if (isUnreadableError(readErr)) {
        throw new Error(
          'Could not read the selected file from your phone. Please pick it again from your Gallery or Files app.',
        );
      }
      throw readErr instanceof Error ? readErr : new Error('Selected file is empty.');
    }
    usedDirectFileFallback = true;
  }

  const catQuery = opts?.category ? `?category=${encodeURIComponent(opts.category)}` : '';
  const endpoint = apiUrl(`/api/chats/upload${catQuery}`);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);
    xhr.timeout = 300_000;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', uploadMime || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(uploadName || 'media'));

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && opts?.onProgress) {
        opts.onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      }
    };

    xhr.onload = () => {
      const ctype = (xhr.getResponseHeader('content-type') || '').toLowerCase();
      if (xhr.status >= 200 && xhr.status < 300) {
        if (!ctype.includes('application/json')) {
          reject(
            new Error(
              'Upload server returned HTML instead of JSON. Check VITE_SERVER_URL in the APK.',
            ),
          );
          return;
        }
        try {
          const parsed = JSON.parse(xhr.responseText) as UploadedMediaResult;
          if (parsed && parsed.url) {
            resolve({
              ...parsed,
              url: resolveMediaUrl(parsed.url),
              downloadUrl: resolveMediaUrl(parsed.downloadUrl || parsed.url),
            });
            return;
          }
        } catch {
          reject(new Error('Invalid upload response from server.'));
          return;
        }
      }
      let errMsg = `Upload failed (HTTP ${xhr.status}).`;
      if (ctype.includes('application/json')) {
        try {
          const parsed = JSON.parse(xhr.responseText) as { error?: string };
          if (parsed?.error) errMsg = parsed.error;
        } catch {
          // keep default message
        }
      } else if (xhr.status === 413) {
        errMsg = 'File is too large for the upload server. Try a smaller photo or video.';
      }
      reject(new Error(errMsg));
    };

    xhr.onerror = () => {
      if (usedDirectFileFallback && isUnreadableError(readErr)) {
        reject(
          new Error(
            'Could not read that file from your phone (permission expired or cloud-only file). Pick one saved on your device and try again.',
          ),
        );
        return;
      }
      reject(
        new Error(
          'Could not reach the Rocket upload server. Check your internet connection and try again.',
        ),
      );
    };

    xhr.ontimeout = () => {
      reject(new Error('Upload timed out. Try again on a faster connection.'));
    };

    xhr.send(uploadBody);
  });
}

export type MediaCleanupCategory = 'story' | 'view_once' | 'post' | 'chat' | 'profile';

export interface StorageStatsResponse {
  ok: boolean;
  autoCleanupEnabled: boolean;
  storyTtlHours: number;
  viewOnceAutoDelete: boolean;
  isAdmin: boolean;
  cleanupStats: {
    totalDeletedCount: number;
    totalDeletedBytes: number;
    lastSweepAt: number;
    pendingAutoCleanupCount: number;
  };
  cloud?: {
    usedBytes: number;
    limitBytes: number;
    bandwidthBytes?: number;
    objectsCount: number;
    plan?: string;
    usedPercent: number;
  } | null;
}

export async function registerUploadedMedia(params: {
  url: string;
  category: MediaCleanupCategory;
  recipientUid?: string;
  sizeBytes?: number;
}): Promise<void> {
  if (!params.url) return;
  try {
    const token = await getIdTokenOrNull();
    if (!token) return;
    await fetch(apiUrl('/api/media/register'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: params.url.split('#')[0],
        category: params.category,
        recipientUid: params.recipientUid,
        sizeBytes: params.sizeBytes,
      }),
    });
  } catch {
    // non-fatal background tracking
  }
}

export async function deleteUploadedMedia(
  url: string | null | undefined,
  reason?: 'view_once_opened' | 'deleted',
): Promise<boolean> {
  if (!url) return false;
  const cleanUrl = url.split('#')[0].trim();
  if (!cleanUrl) return false;
  try {
    const token = await getIdTokenOrNull();
    if (!token) return false;
    const resp = await fetch(apiUrl('/api/media/delete'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: cleanUrl, reason }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function fetchStorageStats(refresh = false): Promise<StorageStatsResponse | null> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return null;
    const qs = refresh ? '?refresh=1' : '';
    const resp = await fetch(apiUrl(`/api/media/storage-stats${qs}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as StorageStatsResponse;
  } catch {
    return null;
  }
}

export async function runStorageCleanupNow(): Promise<{
  ok: boolean;
  deletedCount: number;
  freedBytes: number;
  cloud?: StorageStatsResponse['cloud'];
} | null> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return null;
    const resp = await fetch(apiUrl('/api/media/cleanup-now'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as {
      ok: boolean;
      deletedCount: number;
      freedBytes: number;
      cloud?: StorageStatsResponse['cloud'];
    };
  } catch {
    return null;
  }
}

