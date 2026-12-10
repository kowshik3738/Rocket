/**
 * Rocket Media API Client
 *
 * Secure client for communicating with Rocket's Cloudflare R2 media backend (rocket-media-api).
 * Uses Firebase ID tokens minted by the existing Firebase Auth session.
 *
 * Security:
 * - Never includes R2 access keys or Google service-account secrets.
 * - ID tokens are refreshed automatically by the Firebase Auth SDK.
 * - Never logs, exposes, or persists raw ID tokens.
 */

import { Platform } from 'react-native';
import * as FileSystemLegacy from 'expo-file-system/legacy';

import { auth } from '../lib/firebase';
import {
  PRODUCTION_MEDIA_API_BASE_URL,
  DEFAULT_MEDIA_API_BASE_URL,
  getMediaApiBaseUrl,
  getConfiguredMediaOrigin,
} from '../lib/firebase-config';

export {
  PRODUCTION_MEDIA_API_BASE_URL,
  DEFAULT_MEDIA_API_BASE_URL,
  getMediaApiBaseUrl,
  getConfiguredMediaOrigin,
};

export const MEDIA_API_BASE_URL = (() => {
  try {
    return getMediaApiBaseUrl();
  } catch {
    return '';
  }
})();

/**
 * Strict regex for valid R2 media storage keys: {kind}/{ownerUid}/{fileId}.{ext}
 * Exactly 3 path segments, alphanumeric + underscore + hyphen.
 */
export const VALID_MEDIA_KEY_REGEX = /^(post|chat|profile)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/;

export function isValidMediaKeyFormat(key: string): boolean {
  if (!key || typeof key !== 'string') return false;
  const clean = key.replace(/^\/+/, '');
  return VALID_MEDIA_KEY_REGEX.test(clean);
}

/**
 * Strict validator for configured R2 Media API URLs.
 * Validates:
 * 1. Protocol is strictly 'https:'.
 * 2. Parsed origin exactly matches getConfiguredMediaOrigin().
 * 3. Pathname begins with '/media/'.
 *
 * Rejects arbitrary Worker domains, lookalikes, paths containing hostnames, and insecure HTTP.
 */
export function isValidConfiguredMediaUrl(
  url: string | null | undefined,
  envOverrides?: Record<string, string | undefined>
): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const configuredOrigin = getConfiguredMediaOrigin(envOverrides);
    if (!configuredOrigin || parsed.origin.toLowerCase() !== configuredOrigin) {
      return false;
    }
    return parsed.pathname.startsWith('/media/');
  } catch {
    return false;
  }
}

/**
 * Checks whether a given URL or relative key points to Rocket's configured Cloudflare R2 media API.
 * Strict guarantees:
 * - Absolute URLs must use HTTPS and their parsed origin must EXACTLY match the configured media origin.
 * - Path must start with /media/.
 * - Rejects arbitrary Worker domains, lookalike hostnames, and misleading paths.
 * - Relative R2 keys ({kind}/{ownerUid}/{filename}.{ext}) are validated and safely resolved.
 * - Cloudinary URLs and local assets return false.
 */
export function isR2MediaUrl(
  keyOrUrl: string | null | undefined,
  envOverrides?: Record<string, string | undefined>
): boolean {
  if (!keyOrUrl || typeof keyOrUrl !== 'string') return false;
  const trimmed = keyOrUrl.trim();
  if (!trimmed) return false;

  // 1. If it has a scheme or starts with //, it must be an absolute URL
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//')) {
    return isValidConfiguredMediaUrl(trimmed, envOverrides);
  }

  // 2. If it contains any other scheme (e.g. javascript:, data:, file:) -> reject
  if (trimmed.includes('://')) {
    return false;
  }

  // 3. If relative path starts with /media/, resolve against base URL
  if (trimmed.startsWith('/media/')) {
    try {
      const baseUrl = getMediaApiBaseUrl(envOverrides);
      return isValidConfiguredMediaUrl(`${baseUrl}${trimmed}`, envOverrides);
    } catch {
      return false;
    }
  }

  // 4. If relative key matching {kind}/{ownerUid}/{filename}.{ext}
  if (isValidMediaKeyFormat(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Configuration flag for enabling Cloudflare R2 for new post media uploads.
 * Defaults to false (Cloudinary remains the default until explicitly enabled).
 */
export function isR2PostMediaEnabled(): boolean {
  return process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA === 'true';
}

export interface AuthCheckResponse {
  status: 'ok' | 'error';
  authenticated: boolean;
  uid?: string;
  code?: string;
  message?: string;
}

export interface MediaApiAuthTestResult {
  httpStatus: number;
  authenticated: boolean;
  uid?: string;
  errorMessage?: string;
  errorCode?: string;
}

/**
 * Custom error class for Cloudflare Worker Media API responses.
 * Carries HTTP status code and API error code for failure classification.
 */
export class MediaApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'MediaApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Checks whether an R2 upload failure represents a server error, outage, or network failure
 * (e.g. HTTP 503 Service Unavailable, HTTP 500, 408, or offline network fetch error)
 * that warrants fallback to Cloudinary, rather than a client validation error (400, 413, 415).
 */
export function isR2ServerOrNetworkError(error: unknown): boolean {
  if (error instanceof MediaApiError) {
    return error.status >= 500 || error.status === 408 || error.status === 429;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('fetch') ||
      msg.includes('offline') ||
      msg.includes('timeout') ||
      msg.includes('failed to fetch') ||
      msg.includes('connection')
    );
  }
  return false;
}

/**
 * Retrieves a fresh or cached Firebase ID token for the currently authenticated user.
 */
export async function getFreshIdToken(forceRefresh: boolean = false): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('User is not signed in to Rocket.');
  }

  return currentUser.getIdToken(forceRefresh);
}

/**
 * Calls GET /auth/check on the Cloudflare Worker to verify edge authentication.
 */
export async function verifyWorkerAuth(): Promise<AuthCheckResponse> {
  const baseUrl = getMediaApiBaseUrl();
  const idToken = await getFreshIdToken();

  const response = await fetch(`${baseUrl}/auth/check`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
  });

  const body = (await response.json()) as AuthCheckResponse;
  if (!response.ok) {
    throw new Error(body.message || `Media API authentication check failed (HTTP ${response.status})`);
  }

  return body;
}

/**
 * Development test helper to verify Firebase ID token authentication against the Cloudflare Worker.
 *
 * Security guarantees:
 * - Obtains the ID token via getIdToken()
 * - Strictly keeps the token in memory for the single HTTP Authorization header
 * - Never logs, prints, persists, or returns the raw ID token
 * - Gracefully handles missing user, expired session, network error, and HTTP error responses
 */
export async function testMediaApiAuth(): Promise<MediaApiAuthTestResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      httpStatus: 0,
      authenticated: false,
      errorMessage: 'No active Firebase session found. Please sign in to Rocket first.',
      errorCode: 'auth/no-current-user',
    };
  }

  let idToken: string;
  try {
    // Retrieve fresh or cached ID token using getIdToken()
    idToken = await currentUser.getIdToken();
  } catch (tokenErr) {
    const message = tokenErr instanceof Error ? tokenErr.message : 'Failed to retrieve Firebase ID token.';
    return {
      httpStatus: 0,
      authenticated: false,
      errorMessage: `Session token retrieval failed: ${message}`,
      errorCode: 'auth/token-retrieval-failed',
    };
  }

  let baseUrl: string;
  try {
    baseUrl = getMediaApiBaseUrl();
  } catch (urlErr) {
    const message = urlErr instanceof Error ? urlErr.message : 'Media API not configured';
    return {
      httpStatus: 0,
      authenticated: false,
      errorMessage: message,
      errorCode: 'media/not-configured',
    };
  }

  try {
    const response = await fetch(`${baseUrl}/auth/check`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
    });

    const status = response.status;
    let data: any = null;
    try {
      data = await response.json();
    } catch {
      // Body might not be JSON in case of network proxy/gateway error
    }

    if (response.ok && data?.authenticated === true) {
      return {
        httpStatus: status,
        authenticated: true,
        uid: data.uid || currentUser.uid,
      };
    }

    return {
      httpStatus: status,
      authenticated: false,
      errorMessage: data?.message || `Cloudflare Worker returned HTTP ${status}`,
      errorCode: data?.code || `HTTP_${status}`,
    };
  } catch (networkErr) {
    const message = networkErr instanceof Error ? networkErr.message : 'Network request failed';
    return {
      httpStatus: 0,
      authenticated: false,
      errorMessage: `Network request failed: ${message}. Check your internet connection.`,
      errorCode: 'network/request-failed',
    };
  }
}

/**
 * Checks the operational health of the Media API.
 */
export async function getMediaApiHealth(): Promise<{ status: string; service: string }> {
  const baseUrl = getMediaApiBaseUrl();
  const response = await fetch(`${baseUrl}/health`);
  if (!response.ok) {
    throw new Error(`Media API health check failed (HTTP ${response.status})`);
  }
  return response.json();
}

function guessExtensionAndMime(
  mimeType?: string | null,
  uri?: string | null,
  fileName?: string | null
): { ext: string; mime: string } {
  let mime = mimeType?.toLowerCase().trim() || '';
  let ext = '';

  if (fileName) {
    const match = fileName.match(/\.([a-zA-Z0-9]+)$/);
    if (match) ext = match[1].toLowerCase();
  } else if (uri) {
    const match = uri.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/);
    if (match) ext = match[1].toLowerCase();
  }

  if (!mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream') {
    if (ext === 'jpg' || ext === 'jpeg') mime = 'image/jpeg';
    else if (ext === 'png') mime = 'image/png';
    else if (ext === 'webp') mime = 'image/webp';
    else if (ext === 'gif') mime = 'image/gif';
    else if (ext === 'heic') mime = 'image/heic';
    else if (ext === 'mp4') mime = 'video/mp4';
    else if (ext === 'mov') mime = 'video/quicktime';
    else if (ext === 'webm') mime = 'video/webm';
    else if (ext === 'm4a') mime = 'audio/m4a';
    else if (ext === 'mp3') mime = 'audio/mpeg';
    else if (ext === 'wav') mime = 'audio/wav';
    else if (ext === 'pdf') mime = 'application/pdf';
    else if (ext === 'txt') mime = 'text/plain';
    else if (ext === 'zip') mime = 'application/zip';
    else if (ext === 'doc') mime = 'application/msword';
    else if (ext === 'docx') mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    else if (ext === 'xls') mime = 'application/vnd.ms-excel';
    else if (ext === 'xlsx') mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    else if (ext === 'ppt') mime = 'application/vnd.ms-powerpoint';
    else if (ext === 'pptx') mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    else if (ext === 'csv') mime = 'text/csv';
    else if (ext === 'json') mime = 'application/json';
    else mime = 'application/octet-stream';
  }

  if (!ext) {
    if (mime.includes('png')) ext = 'png';
    else if (mime.includes('webp')) ext = 'webp';
    else if (mime.includes('gif')) ext = 'gif';
    else if (mime.includes('heic')) ext = 'heic';
    else if (mime.includes('mp4')) ext = 'mp4';
    else if (mime.includes('quicktime') || mime.includes('mov')) ext = 'mov';
    else if (mime.includes('webm')) ext = 'webm';
    else if (mime.includes('m4a') || mime.includes('audio/mp4')) ext = 'm4a';
    else if (mime.includes('mpeg') || mime.includes('mp3')) ext = 'mp3';
    else if (mime.includes('wav')) ext = 'wav';
    else if (mime.includes('pdf')) ext = 'pdf';
    else if (mime.includes('text')) ext = 'txt';
    else ext = 'jpg';
  }

  return { ext, mime };
}

export interface R2UploadOptions {
  fileUri?: string | null;
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  kind?: 'post' | 'profile' | 'chat';
  visibility?: 'public' | 'private';
  conversationId?: string | null;
  groupId?: string | null;
  recipientUid?: string | null;
  postId?: string | null;
}

export interface R2UploadResult {
  key: string;
  url: string;
  kind: 'post' | 'profile' | 'chat';
  visibility: 'public' | 'private';
  contentType: string;
  sizeBytes: number;
  createdAt: number;
}

/**
 * Uploads media to Cloudflare R2 via rocket-media-api.
 * Automatically attaches the current user's Firebase ID token for edge authentication.
 *
 * Returned `result.url` is the clean permanent URL (WITHOUT ANY TOKENS).
 * This URL is safe to store in Firestore documents.
 */
export async function uploadMediaToR2(options: R2UploadOptions): Promise<R2UploadResult> {
  const baseUrl = getMediaApiBaseUrl();
  const idToken = await getFreshIdToken();
  const uploadUrl = `${baseUrl}/media/upload`;

  if (options.fileUri) {
    const { ext, mime } = guessExtensionAndMime(
      options.mimeType,
      options.fileUri,
      options.fileName
    );
    const defaultFileName = `upload_${Date.now()}.${ext}`;

    // On native platforms (iOS / Android), prefer native multipart upload directly to bypass
    // expo/fetch's WinterCG "Unsupported FormDataPart implementation" limitation and avoid
    // large base64 JSON payloads in JS memory.
    if (Platform.OS !== 'web') {
      const parameters: Record<string, string> = {
        mimeType: mime,
        fileName: options.fileName || defaultFileName,
      };
      if (options.kind) parameters.kind = options.kind;
      if (options.visibility) parameters.visibility = options.visibility;
      if (options.conversationId) parameters.conversationId = options.conversationId;
      if (options.groupId) parameters.groupId = options.groupId;
      if (options.recipientUid) parameters.recipientUid = options.recipientUid;
      if (options.postId) parameters.postId = options.postId;

      let uploadResult: FileSystemLegacy.FileSystemUploadResult | null = null;
      try {
        uploadResult = await FileSystemLegacy.uploadAsync(uploadUrl, options.fileUri, {
          httpMethod: 'POST',
          uploadType: FileSystemLegacy.FileSystemUploadType.MULTIPART,
          fieldName: 'file',
          mimeType: mime,
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
          parameters,
        });
      } catch {
        // Native upload threw (e.g. content URI resolution). Fallback: use supplied base64 or read file as base64.
        try {
          const base64Content =
            options.base64 ||
            (await FileSystemLegacy.readAsStringAsync(options.fileUri, {
              encoding: FileSystemLegacy.EncodingType.Base64,
            }));
          return await uploadMediaToR2({
            ...options,
            base64: base64Content,
            fileUri: undefined,
            mimeType: mime,
          });
        } catch (readErr) {
          throw new MediaApiError(
            `Could not read media file for upload: ${readErr instanceof Error ? readErr.message : String(readErr)}`,
            400,
            'media/file-read-error'
          );
        }
      }

      let payload: { status?: string; data?: R2UploadResult; message?: string; code?: string } | null = null;
      try {
        payload = JSON.parse(uploadResult.body || '{}');
      } catch {
        payload = null;
      }

      if (uploadResult.status < 200 || uploadResult.status >= 300 || payload?.status !== 'ok' || !payload.data) {
        throw new MediaApiError(
          payload?.message || `Media upload failed (HTTP ${uploadResult.status}).`,
          uploadResult.status,
          payload?.code
        );
      }

      return payload.data;
    }

    // On Web: Convert fileUri to standard Web Blob and use FormData
    let fileBlob: Blob | null = null;
    try {
      const fileRes = await fetch(options.fileUri);
      fileBlob = await fileRes.blob();
    } catch {
      // If fetching blob fails, construct FormData directly
    }

    const formData = new FormData();
    if (fileBlob) {
      formData.append('file', fileBlob, options.fileName || defaultFileName);
    } else {
      formData.append('file', {
        uri: options.fileUri,
        name: options.fileName || defaultFileName,
        type: mime,
      } as any);
    }

    if (options.kind) formData.append('kind', options.kind);
    if (options.visibility) formData.append('visibility', options.visibility);
    if (options.conversationId) formData.append('conversationId', options.conversationId);
    if (options.groupId) formData.append('groupId', options.groupId);
    if (options.recipientUid) formData.append('recipientUid', options.recipientUid);
    if (options.postId) formData.append('postId', options.postId);

    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      body: formData,
    });

    const payload = (await response.json().catch(() => null)) as {
      status?: string;
      data?: R2UploadResult;
      message?: string;
      code?: string;
    } | null;

    if (!response.ok || payload?.status !== 'ok' || !payload.data) {
      throw new MediaApiError(
        payload?.message || `Media upload failed (HTTP ${response.status}).`,
        response.status,
        payload?.code
      );
    }

    return payload.data;
  }

  if (options.base64) {
    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        base64: options.base64,
        mimeType: options.mimeType || 'image/jpeg',
        kind: options.kind || 'post',
        visibility: options.visibility || 'private',
        conversationId: options.conversationId || undefined,
        groupId: options.groupId || undefined,
        recipientUid: options.recipientUid || undefined,
        postId: options.postId || undefined,
      }),
    });

    const payload = (await response.json().catch(() => null)) as {
      status?: string;
      data?: R2UploadResult;
      message?: string;
      code?: string;
    } | null;

    if (!response.ok || payload?.status !== 'ok' || !payload.data) {
      throw new MediaApiError(
        payload?.message || `Media upload failed (HTTP ${response.status}).`,
        response.status,
        payload?.code
      );
    }

    return payload.data;
  }

  throw new Error('No media data provided for upload.');
}

/**
 * Uploads a user avatar to Cloudflare R2 with public visibility.
 * Returns the permanent HTTPS URL for storage in the user profile document.
 */
export async function uploadProfilePhoto(options: {
  fileUri?: string | null;
  base64?: string | null;
  mimeType?: string | null;
}): Promise<string> {
  const result = await uploadMediaToR2({
    ...options,
    kind: 'profile',
    visibility: 'public',
  });
  return result.url;
}

/**
 * Uploads media for direct or group chat messages to Cloudflare R2 with private visibility.
 * Returns the permanent HTTPS URL for storage in the chat message document.
 */
export async function uploadChatMessageMedia(options: {
  fileUri?: string | null;
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  conversationId?: string | null;
  groupId?: string | null;
  recipientUid?: string | null;
}): Promise<string> {
  const result = await uploadMediaToR2({
    ...options,
    kind: 'chat',
    visibility: 'private',
  });
  return result.url;
}

/**
 * Uploads a recorded voice message to Cloudflare R2 with private visibility.
 * Returns the permanent HTTPS URL for storage in the chat message document.
 */
export async function uploadChatVoiceMessage(
  uri: string,
  context?: {
    conversationId?: string | null;
    groupId?: string | null;
    recipientUid?: string | null;
  }
): Promise<string> {
  const isWebm = uri.endsWith('.webm');
  const result = await uploadMediaToR2({
    fileUri: uri,
    mimeType: isWebm ? 'audio/webm' : 'audio/m4a',
    fileName: `voice_${Date.now()}.${isWebm ? 'webm' : 'm4a'}`,
    kind: 'chat',
    visibility: 'private',
    conversationId: context?.conversationId || undefined,
    groupId: context?.groupId || undefined,
    recipientUid: context?.recipientUid || undefined,
  });
  return result.url;
}

/**
 * Uploads story media (photo or video) to Cloudflare R2 with private visibility.
 * Returns the permanent HTTPS URL for storage in the stories collection.
 */
export async function uploadStoryMedia(options: {
  fileUri: string;
  mimeType?: string | null;
  fileName?: string | null;
}): Promise<string> {
  const result = await uploadMediaToR2({
    fileUri: options.fileUri,
    mimeType: options.mimeType || 'image/jpeg',
    fileName: options.fileName,
    kind: 'post',
    visibility: 'private',
  });
  return result.url;
}

/**
 * Uploads post image to Cloudflare R2 with private visibility.
 * Returns the permanent HTTPS URL for storage in the posts collection.
 */
export async function uploadPostMedia(options: {
  fileUri?: string | null;
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
}): Promise<string> {
  const result = await uploadMediaToR2({
    ...options,
    kind: 'post',
    visibility: 'private',
  });
  return result.url;
}

/**
 * Returns the canonical permanent media URL without credentials.
 * This URL is safe for storage in Firestore documents.
 */
export function getPermanentMediaUrl(key: string): string {
  if (!key || typeof key !== 'string') {
    throw new Error('Invalid media key provided.');
  }
  if (key.includes('://')) {
    throw new Error(`Cannot create permanent media URL from absolute URL with scheme: '${key}'`);
  }
  const cleanKey = key.replace(/^\/+/, '');
  const baseUrl = getMediaApiBaseUrl();
  return `${baseUrl}/media/${cleanKey}`;
}

/**
 * Returns an image source object with Authorization headers for expo-image.
 * Strictly guarantees:
 * - Never attaches credentials to untrusted, lookalike, or external domains.
 * - Validates the target URL before obtaining or attaching tokens.
 * - Strips query parameters and hash fragments to prevent token leakage.
 */
export async function getAuthenticatedImageSource(
  keyOrUrl: string
): Promise<{ uri: string; headers: Record<string, string> }> {
  if (!keyOrUrl || typeof keyOrUrl !== 'string') {
    throw new Error('Invalid media identifier provided.');
  }

  let targetUrl: string;
  if (!keyOrUrl.startsWith('http://') && !keyOrUrl.startsWith('https://')) {
    if (keyOrUrl.includes('://')) {
      throw new Error(`Unsupported URL scheme in media identifier: '${keyOrUrl}'`);
    }
    // Relative R2 object key: resolve against configured base URL
    targetUrl = getPermanentMediaUrl(keyOrUrl);
  } else {
    // Strip any query parameters or hash fragments
    const parsed = new URL(keyOrUrl);
    parsed.search = '';
    parsed.hash = '';
    targetUrl = parsed.toString();
  }

  // STRICT VALIDATION: Ensure the target URL belongs to the configured media API origin
  if (!isValidConfiguredMediaUrl(targetUrl)) {
    throw new Error(
      `Refusing to attach authentication token to untrusted or malformed media URL: '${targetUrl}'`
    );
  }

  // Obtain fresh ID token ONLY after validating the target URL
  const idToken = await getFreshIdToken();

  return {
    uri: targetUrl,
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  };
}

/**
 * Generates an ephemeral URL with ?token= for media players (e.g. expo-audio)
 * that cannot pass custom HTTP Authorization headers.
 *
 * CRITICAL SECURITY GUARANTEE:
 * NEVER store or persist this URL in Firestore. It expires with the Firebase session.
 * Rejects untrusted or third-party URLs.
 */
export async function getEphemeralMediaUrl(keyOrUrl: string): Promise<string> {
  if (!keyOrUrl || typeof keyOrUrl !== 'string') {
    throw new Error('Invalid media identifier provided.');
  }

  let cleanKey: string;
  if (keyOrUrl.startsWith('http://') || keyOrUrl.startsWith('https://')) {
    if (!isValidConfiguredMediaUrl(keyOrUrl)) {
      throw new Error(
        `Refusing to generate authenticated media URL for untrusted URL: '${keyOrUrl}'`
      );
    }
    const parsed = new URL(keyOrUrl);
    cleanKey = decodeURIComponent(parsed.pathname.substring('/media/'.length));
  } else {
    if (keyOrUrl.includes('://')) {
      throw new Error(`Unsupported URL scheme in media identifier: '${keyOrUrl}'`);
    }
    cleanKey = keyOrUrl.replace(/^\/+/, '');
  }

  if (!isValidMediaKeyFormat(cleanKey)) {
    throw new Error(`Invalid media key format: '${cleanKey}'`);
  }

  const baseUrl = getMediaApiBaseUrl();
  const idToken = await getFreshIdToken();
  return `${baseUrl}/media/${encodeURIComponent(cleanKey)}?token=${encodeURIComponent(idToken)}`;
}

/**
 * Alias for getEphemeralMediaUrl for backward compatibility.
 */
export async function getAuthenticatedMediaUrl(keyOrUrl: string): Promise<string> {
  return getEphemeralMediaUrl(keyOrUrl);
}

/**
 * Returns authentication headers for loading R2 media assets with expo-image.
 * Validates the target URL if provided to prevent token leakage.
 */
export async function getAuthenticatedMediaHeaders(
  targetUrl?: string
): Promise<Record<string, string>> {
  if (targetUrl && !isValidConfiguredMediaUrl(targetUrl)) {
    throw new Error(`Refusing to generate media headers for untrusted URL: '${targetUrl}'`);
  }
  const idToken = await getFreshIdToken();
  return {
    Authorization: `Bearer ${idToken}`,
  };
}

/**
 * Deletes a media asset from R2. Only the uploader can delete their asset.
 * Validates the deletion target URL/key to ensure credentials are never sent to untrusted origins.
 */
export async function deleteMediaFromR2(keyOrUrl: string): Promise<void> {
  if (!keyOrUrl || typeof keyOrUrl !== 'string') {
    throw new Error('Invalid media identifier for deletion.');
  }

  let cleanKey: string;
  if (keyOrUrl.startsWith('http://') || keyOrUrl.startsWith('https://')) {
    if (!isValidConfiguredMediaUrl(keyOrUrl)) {
      throw new Error(
        `Refusing to execute authenticated DELETE on untrusted media URL: '${keyOrUrl}'`
      );
    }
    const parsed = new URL(keyOrUrl);
    cleanKey = decodeURIComponent(parsed.pathname.substring('/media/'.length));
  } else {
    if (keyOrUrl.includes('://')) {
      throw new Error(`Unsupported URL scheme in deletion target: '${keyOrUrl}'`);
    }
    cleanKey = keyOrUrl.replace(/^\/+/, '');
  }

  if (!isValidMediaKeyFormat(cleanKey)) {
    throw new Error(`Invalid media key format for deletion: '${cleanKey}'`);
  }

  // Obtain ID token ONLY after validating deletion target
  const baseUrl = getMediaApiBaseUrl();
  const idToken = await getFreshIdToken();

  const response = await fetch(`${baseUrl}/media/${encodeURIComponent(cleanKey)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message || `Failed to delete media (HTTP ${response.status}).`);
  }
}
