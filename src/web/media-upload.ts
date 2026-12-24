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

async function fileToArrayBuffer(file: Blob): Promise<ArrayBuffer> {
  let lastError: unknown = null;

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

  const msg = lastError instanceof Error ? lastError.message : '';
  if (/notreadable|permission|could not be read/i.test(msg)) {
    throw new Error(
      'Could not read the selected file from your phone. Please pick it again from your Gallery or Files app.',
    );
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
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  return 'application/octet-stream';
}

/**
 * Reliable cross-platform upload helper using eager in-memory byte reads + XMLHttpRequest
 * so Android Capacitor WebView never hits NotReadableError on expiring Photo Picker URIs
 * or "TypeError: Failed to fetch" on raw File bodies.
 */
export async function uploadMediaFile(
  file: File,
  opts?: {
    onProgress?: (pct: number) => void;
    compressImage?: boolean;
    maxBytes?: number;
  },
): Promise<UploadedMediaResult> {
  const maxBytes = opts?.maxBytes ?? 48 * 1024 * 1024;
  const fileName = file.name || 'media';
  const fileMime = inferMimeFromFile(file);

  // CRITICAL: Start reading bytes from the File synchronously BEFORE any await!
  // On Android WebView, awaiting auth tokens or compression first can cause the
  // scoped Photo Picker content:// URI to expire and throw NotReadableError.
  const rawBufferPromise = fileToArrayBuffer(file);

  if (file.size === 0) {
    rawBufferPromise.catch(() => undefined);
    throw new Error('Selected file is empty.');
  }

  // Wait for raw bytes right away so the temporary URI is no longer needed
  const rawBytes = await rawBufferPromise;
  if (rawBytes.byteLength === 0) {
    throw new Error('Selected file is empty.');
  }

  const token = await getIdTokenOrNull();
  if (!token) {
    throw new Error('Please sign in to upload media.');
  }

  const inMemoryBlob = new Blob([rawBytes], { type: fileMime });
  const prepared =
    opts?.compressImage !== false && fileMime.startsWith('image/')
      ? await maybeCompressImage(inMemoryBlob, fileMime, fileName)
      : { blob: inMemoryBlob, mimeType: fileMime, name: fileName };

  if (prepared.blob.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`File is too large (max ${mb} MB). Try a shorter video or smaller photo.`);
  }

  const bytes = prepared.blob === inMemoryBlob ? rawBytes : await fileToArrayBuffer(prepared.blob);
  const endpoint = apiUrl('/api/chats/upload');

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);
    xhr.timeout = 120_000;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', prepared.mimeType || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(prepared.name || 'media'));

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
      reject(
        new Error(
          'Could not reach the Rocket upload server. Check your internet connection and that https://rockett.ai.studio is published.',
        ),
      );
    };

    xhr.ontimeout = () => {
      reject(new Error('Upload timed out. Try again on a faster connection.'));
    };

    xhr.send(bytes);
  });
}
