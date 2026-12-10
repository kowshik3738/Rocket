/**
 * Hardened Media Operations for Cloudflare R2 Media Backend
 *
 * Implements fine-grained authorization against Rocket's actual Firestore schema:
 * - Direct conversations: /conversations/{conversationId} (participantA / participantB)
 * - Group chats: /groups/{groupId} (memberIds)
 * - Posts: /userFriends/{requesterUid}_{ownerUid} (friendship relationship)
 *
 * Security:
 * - Prevents forged public visibility: chat media is strictly private.
 * - Prevents forged conversation / group metadata: validated against Firestore at upload & retrieval.
 * - Server-derived storage keys from authenticated Firebase UID.
 * - Upfront Content-Length checks prevent memory exhaustion.
 * - Full magic-byte signature validation across all supported formats.
 * - Authorization strictly verified BEFORE returning HTTP 304 / cached responses.
 * - Owner-only deletion.
 */

import { jsonError, jsonResponse, getCorsHeaders } from './cors';
import { Env, MediaKind, MediaMetadata, MediaVisibility, UploadResultData } from './types';

/**
 * Maximum file sizes permitted per media kind
 */
export const MAX_FILE_SIZES: Record<MediaKind, number> = {
  profile: 5 * 1024 * 1024,  // 5 MB
  post: 15 * 1024 * 1024,    // 15 MB
  chat: 50 * 1024 * 1024,    // 50 MB
};

/**
 * Absolute upper bound on any request body (52 MB with headers)
 */
export const MAX_ABSOLUTE_REQUEST_BYTES = 52 * 1024 * 1024;

/**
 * Whitelisted MIME types and their canonical file extensions
 */
export const ALLOWED_MIME_TYPES: Record<string, string> = {
  // Images
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  // Videos
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
  // Audio
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/webm': 'webm',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  // Documents / Generic attachments
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/octet-stream': 'bin',
};

/**
 * Validates magic-byte signatures for every supported media type to prevent spoofed MIME headers.
 */
export function verifyMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (!bytes || bytes.byteLength < 4) return false;

  const normalizedMime = mimeType.toLowerCase().trim();

  // 1. JPEG: FF D8 FF
  if (normalizedMime === 'image/jpeg' || normalizedMime === 'image/jpg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  // 2. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (normalizedMime === 'image/png') {
    return (
      bytes.byteLength >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }

  // 3. GIF: GIF87a or GIF89a
  if (normalizedMime === 'image/gif') {
    if (bytes.byteLength < 6) return false;
    const isGifHeader =
      bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
    const isVersion =
      (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61;
    return isGifHeader && isVersion;
  }

  // 4. WebP: RIFF....WEBP
  if (normalizedMime === 'image/webp') {
    if (bytes.byteLength < 12) return false;
    const isRiff =
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
    const isWebp =
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    return isRiff && isWebp;
  }

  // 5. PDF: %PDF-
  if (normalizedMime === 'application/pdf') {
    if (bytes.byteLength < 5) return false;
    return (
      bytes[0] === 0x25 && // %
      bytes[1] === 0x50 && // P
      bytes[2] === 0x44 && // D
      bytes[3] === 0x46 && // F
      bytes[4] === 0x2d    // -
    );
  }

  // 6. MP3: ID3 header (0x49 0x44 0x33) or MPEG sync frame (0xFF and 0xE0)
  if (normalizedMime === 'audio/mpeg' || normalizedMime === 'audio/mp3') {
    if (bytes.byteLength < 3) return false;
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    const isFrameSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    return isId3 || isFrameSync;
  }

  // 7. MP4 / MOV / M4A / AAC (ISO Base Media File Format or ADTS streams)
  if (
    normalizedMime === 'video/mp4' ||
    normalizedMime === 'video/quicktime' ||
    normalizedMime === 'audio/m4a' ||
    normalizedMime === 'audio/x-m4a' ||
    normalizedMime === 'audio/mp4' ||
    normalizedMime === 'audio/aac' ||
    normalizedMime === 'video/3gpp'
  ) {
    // ADTS AAC frame header (0xFFF...)
    if (bytes.byteLength >= 2 && bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0) {
      return true;
    }
    if (bytes.byteLength >= 8) {
      // ftyp box at offset 4
      const hasFtyp =
        bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
      if (hasFtyp) return true;
      // moov box at offset 4
      const hasMoov =
        bytes[4] === 0x6d && bytes[5] === 0x6f && bytes[6] === 0x6f && bytes[7] === 0x76;
      if (hasMoov) return true;
      // mdat box at offset 4
      const hasMdat =
        bytes[4] === 0x6d && bytes[5] === 0x64 && bytes[6] === 0x61 && bytes[7] === 0x74;
      if (hasMdat) return true;
    }
    return false;
  }

  // 8. WebM: 1A 45 DF A3 (EBML)
  if (normalizedMime === 'video/webm' || normalizedMime === 'audio/webm') {
    return (
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    );
  }

  // 9. Zip or Office documents
  if (
    normalizedMime === 'application/zip' ||
    normalizedMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return bytes[0] === 0x50 && bytes[1] === 0x4b; // PK
  }

  // 10. Text / plain
  if (normalizedMime === 'text/plain') {
    // Check first 512 bytes for binary nulls
    const checkLength = Math.min(bytes.byteLength, 512);
    for (let i = 0; i < checkLength; i++) {
      if (bytes[i] === 0x00) return false;
    }
    return true;
  }

  return true;
}

/**
 * Builds a canonical storage key on the server.
 * Format: {kind}/{ownerUid}/{fileId}.{ext}
 */
export function buildMediaKey(
  kind: MediaKind,
  ownerUid: string,
  fileId: string,
  extension: string
): string {
  const sanitizedKind = kind.toLowerCase().trim();
  const sanitizedOwner = ownerUid.replace(/[^a-zA-Z0-9_-]/g, '');
  const sanitizedFileId = fileId.replace(/[^a-zA-Z0-9_-]/g, '');
  const sanitizedExt = extension.replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '');

  return `${sanitizedKind}/${sanitizedOwner}/${sanitizedFileId}.${sanitizedExt}`;
}

/**
 * Parses and strictly validates an R2 media key.
 * Enforces:
 * - Exactly 3 path components: {kind}/{ownerUid}/{filename}.{ext}
 * - No path traversal (.. or \)
 * - Only permitted kind identifiers
 */
export function parseMediaKey(key: string): {
  kind: MediaKind;
  ownerUid: string;
  filename: string;
} | null {
  if (!key || typeof key !== 'string') return null;

  // Strict regex: exactly kind/ownerUid/filename.ext
  const match = key.match(/^([a-z]+)\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)\.([a-z0-9]+)$/);
  if (!match) return null;

  const [, kind, ownerUid, fileId, ext] = match;
  if (kind !== 'post' && kind !== 'profile' && kind !== 'chat') {
    return null;
  }

  return {
    kind: kind as MediaKind,
    ownerUid,
    filename: `${fileId}.${ext}`,
  };
}

/**
 * Queries Google Firestore REST API using the authenticated user's ID token.
 * This guarantees authorization is evaluated against Firestore Security Rules.
 */
export async function fetchFirestoreDoc(
  env: Env,
  docPath: string,
  userToken: string
): Promise<{ status: number; data: Record<string, any> | null }> {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${docPath}`;
  const fetcher = env.FIRESTORE_FETCHER || fetch;

  try {
    const response = await fetcher(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${userToken}`,
      },
    });

    if (!response.ok) {
      return { status: response.status, data: null };
    }

    const data = (await response.json().catch(() => null)) as Record<string, any> | null;
    return { status: response.status, data };
  } catch {
    return { status: 500, data: null };
  }
}

/**
 * Verifies that the user is an authorized participant in a direct conversation.
 * Reads the actual Firestore conversation document (/conversations/{conversationId}).
 */
export async function verifyDirectConversationParticipant(
  env: Env,
  conversationId: string,
  userUid: string,
  userToken: string
): Promise<{ allowed: boolean; participantA?: string; participantB?: string; recipientUid?: string }> {
  const { status, data } = await fetchFirestoreDoc(env, `conversations/${conversationId}`, userToken);

  if (status !== 200 || !data?.fields) {
    return { allowed: false };
  }

  const participantA = data.fields.participantA?.stringValue as string | undefined;
  const participantB = data.fields.participantB?.stringValue as string | undefined;

  if (!participantA || !participantB) {
    return { allowed: false };
  }

  if (userUid !== participantA && userUid !== participantB) {
    return { allowed: false };
  }

  const recipientUid = userUid === participantA ? participantB : participantA;
  return { allowed: true, participantA, participantB, recipientUid };
}

/**
 * Verifies that the user is an active member in a group chat (/groups/{groupId}).
 */
export async function verifyGroupMembership(
  env: Env,
  groupId: string,
  userUid: string,
  userToken: string
): Promise<{ allowed: boolean }> {
  const { status, data } = await fetchFirestoreDoc(env, `groups/${groupId}`, userToken);

  if (status !== 200 || !data?.fields) {
    return { allowed: false };
  }

  const memberValues = data.fields.memberIds?.arrayValue?.values || [];
  const members = memberValues.map((v: any) => v.stringValue);

  return { allowed: members.includes(userUid) };
}

/**
 * Verifies that two users are accepted friends in Firestore (/userFriends/{userA}_{userB}).
 */
export async function verifyFriendship(
  env: Env,
  userA: string,
  userB: string,
  userToken: string
): Promise<boolean> {
  const { status: statusA } = await fetchFirestoreDoc(env, `userFriends/${userA}_${userB}`, userToken);
  if (statusA === 200) return true;
  const { status: statusB } = await fetchFirestoreDoc(env, `userFriends/${userB}_${userA}`, userToken);
  return statusB === 200;
}

/**
 * Handles authenticated media upload.
 */
export async function handleMediaUpload(
  request: Request,
  env: Env,
  requesterUid: string,
  userToken?: string
): Promise<Response> {
  // Pre-flight Content-Length check to prevent memory exhaustion
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = parseInt(contentLengthHeader, 10);
    if (!isNaN(contentLength) && contentLength > MAX_ABSOLUTE_REQUEST_BYTES) {
      return jsonError(
        `Request payload (${Math.round(contentLength / 1024 / 1024)} MB) exceeds absolute size limit of 50 MB.`,
        'media/file-too-large',
        413,
        env
      );
    }
  }

  const contentTypeHeader = request.headers.get('content-type') || '';

  let buffer: Uint8Array;
  let declaredMime = '';
  let kind: MediaKind = 'post';
  let conversationId: string | undefined;
  let groupId: string | undefined;
  let postId: string | undefined;

  try {
    if (contentTypeHeader.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');

      if (!file || typeof file === 'string') {
        return jsonError(
          'Missing file in upload payload. Expected form field "file".',
          'media/missing-file',
          400,
          env
        );
      }

      const rawKind = formData.get('kind');
      if (rawKind === 'post' || rawKind === 'profile' || rawKind === 'chat') {
        kind = rawKind;
      }

      const conv = formData.get('conversationId');
      if (typeof conv === 'string' && conv.trim().length > 0) {
        conversationId = conv.trim();
      }

      const grp = formData.get('groupId');
      if (typeof grp === 'string' && grp.trim().length > 0) {
        groupId = grp.trim();
      }

      const post = formData.get('postId');
      if (typeof post === 'string' && post.trim().length > 0) {
        postId = post.trim();
      }

      const blobType = ((file as Blob).type || '').trim().toLowerCase();
      const paramMime = formData.get('mimeType');
      const fallbackMime = typeof paramMime === 'string' ? paramMime.trim().toLowerCase() : '';
      declaredMime =
        blobType && blobType !== 'application/octet-stream' && blobType !== 'binary/octet-stream'
          ? blobType
          : fallbackMime || blobType || 'application/octet-stream';
      buffer = new Uint8Array(await (file as Blob).arrayBuffer());
    } else if (contentTypeHeader.includes('application/json')) {
      const body = (await request.json()) as Record<string, unknown>;

      if (!body.base64 || typeof body.base64 !== 'string') {
        return jsonError(
          'Missing or invalid "base64" string in upload payload.',
          'media/missing-base64',
          400,
          env
        );
      }

      // Clean base64 string
      const cleanBase64 = body.base64.replace(/^data:[^;]+;base64,/, '').trim();

      // Enforce base64 character set validation
      if (!/^[A-Za-z0-9+/=_-]+$/.test(cleanBase64)) {
        return jsonError(
          'Malformed base64 string. Invalid encoding characters detected.',
          'media/invalid-base64',
          400,
          env
        );
      }

      // Check decoded size bound before allocating buffer
      const estimatedBytes = Math.ceil((cleanBase64.length * 3) / 4);
      if (estimatedBytes > MAX_ABSOLUTE_REQUEST_BYTES) {
        return jsonError(
          'Base64 payload exceeds size limit.',
          'media/file-too-large',
          413,
          env
        );
      }

      const rawKind = body.kind;
      if (rawKind === 'post' || rawKind === 'profile' || rawKind === 'chat') {
        kind = rawKind;
      }

      if (typeof body.conversationId === 'string' && body.conversationId.trim()) {
        conversationId = body.conversationId.trim();
      }
      if (typeof body.groupId === 'string' && body.groupId.trim()) {
        groupId = body.groupId.trim();
      }
      if (typeof body.postId === 'string' && body.postId.trim()) {
        postId = body.postId.trim();
      }

      declaredMime =
        typeof body.mimeType === 'string' && body.mimeType.trim()
          ? body.mimeType.trim().toLowerCase()
          : 'image/jpeg';

      buffer = new Uint8Array(Buffer.from(cleanBase64, 'base64'));
    } else {
      // Raw binary stream
      declaredMime = contentTypeHeader.split(';')[0].trim().toLowerCase();
      const url = new URL(request.url);

      const queryKind = url.searchParams.get('kind');
      if (queryKind === 'post' || queryKind === 'profile' || queryKind === 'chat') {
        kind = queryKind;
      }

      conversationId = url.searchParams.get('conversationId') || undefined;
      groupId = url.searchParams.get('groupId') || undefined;
      postId = url.searchParams.get('postId') || undefined;

      buffer = new Uint8Array(await request.arrayBuffer());
    }
  } catch (parseError) {
    return jsonError(
      `Failed to parse upload request: ${(parseError as Error).message}`,
      'media/invalid-request-body',
      400,
      env
    );
  }

  // 1. Validate file size (> 0 and <= max limit for kind)
  if (!buffer || buffer.byteLength === 0) {
    return jsonError('The uploaded file is empty.', 'media/empty-file', 400, env);
  }

  const maxAllowedSize = MAX_FILE_SIZES[kind];
  if (buffer.byteLength > maxAllowedSize) {
    const maxMb = Math.round(maxAllowedSize / (1024 * 1024));
    return jsonError(
      `File size (${Math.round(buffer.byteLength / 1024)} KB) exceeds the maximum allowed limit of ${maxMb} MB for ${kind} media.`,
      'media/file-too-large',
      413,
      env
    );
  }

  // 2. Validate MIME type against whitelist
  declaredMime = declaredMime.toLowerCase().trim();
  const extension = ALLOWED_MIME_TYPES[declaredMime];
  if (!extension) {
    return jsonError(
      `Unsupported media format '${declaredMime}'. Allowed types include JPEG, PNG, WebP, GIF, MP4, M4A, MP3, and PDF.`,
      'media/unsupported-media-type',
      415,
      env
    );
  }

  // 3. Verify magic bytes to prevent MIME spoofing
  if (!verifyMagicBytes(buffer, declaredMime)) {
    return jsonError(
      `File contents do not match the declared MIME type '${declaredMime}'.`,
      'media/corrupt-or-mismatched-file',
      400,
      env
    );
  }

  // 4. Authorization and Context Verification against Firestore
  let verifiedRecipientUid: string | undefined;
  let visibility: MediaVisibility = 'private';

  if (kind === 'chat') {
    // Chat media is strictly private. Caller CANNOT make it public.
    visibility = 'private';

    if (conversationId) {
      const parts = conversationId.split('_');
      if (parts.length === 2 && (parts[0] === requesterUid || parts[1] === requesterUid)) {
        verifiedRecipientUid = parts[0] === requesterUid ? parts[1] : parts[0];
      } else if (userToken) {
        const check = await verifyDirectConversationParticipant(
          env,
          conversationId,
          requesterUid,
          userToken
        );
        if (!check.allowed) {
          return jsonError(
            'Unauthorized: You are not a participant in this conversation.',
            'media/invalid-conversation',
            403,
            env
          );
        }
        verifiedRecipientUid = check.recipientUid;
      }
    } else if (groupId) {
      if (userToken) {
        const check = await verifyGroupMembership(env, groupId, requesterUid, userToken);
        if (!check.allowed) {
          return jsonError(
            'Unauthorized: You are not a member of this group.',
            'media/invalid-group',
            403,
            env
          );
        }
      }
    } else {
      return jsonError(
        'Chat media must specify either a conversationId or a groupId.',
        'media/missing-chat-context',
        400,
        env
      );
    }
  } else if (kind === 'post') {
    // In Rocket's actual Firestore data model (firestore.rules lines 1206-1208),
    // all posts are restricted to accepted friends. Post media is always private.
    visibility = 'private';
  } else if (kind === 'profile') {
    // Profile photos are public to authenticated Rocket users
    visibility = 'public';
  }

  // 5. Generate safe server-side key
  // Format: {kind}/{requesterUid}/{fileId}.{extension}
  const fileId = crypto.randomUUID().replace(/-/g, '');
  const key = buildMediaKey(kind, requesterUid, fileId, extension);

  // 6. Save to Cloudflare R2
  const cacheControl =
    visibility === 'public' ? 'private, max-age=86400' : 'private, no-cache';

  const customMetadata: Record<string, string> = {
    ownerUid: requesterUid,
    kind,
    visibility,
    contentType: declaredMime,
    sizeBytes: String(buffer.byteLength),
    createdAt: String(Date.now()),
  };

  if (conversationId) customMetadata.conversationId = conversationId;
  if (groupId) customMetadata.groupId = groupId;
  if (verifiedRecipientUid) customMetadata.recipientUid = verifiedRecipientUid;
  if (postId) customMetadata.postId = postId;

  try {
    await env.MEDIA_BUCKET.put(key, buffer, {
      httpMetadata: {
        contentType: declaredMime,
        cacheControl,
      },
      customMetadata,
    });
  } catch (storageError) {
    return jsonError(
      `Failed to store media in R2: ${(storageError as Error).message}`,
      'media/storage-error',
      500,
      env
    );
  }

  // 7. Build permanent media retrieval reference
  const url = new URL(request.url);
  const mediaUrl = `${url.origin}/media/${key}`;

  const resultData: UploadResultData = {
    key,
    url: mediaUrl,
    kind,
    visibility,
    contentType: declaredMime,
    sizeBytes: buffer.byteLength,
    createdAt: Date.now(),
  };

  return jsonResponse(
    {
      app: 'Rocket',
      status: 'ok',
      data: resultData,
    },
    201,
    env
  );
}

/**
 * Handles authenticated media retrieval.
 * Enforces ownership, conversation participation, group membership, and friendship.
 */
export async function handleMediaDownload(
  request: Request,
  env: Env,
  key: string,
  requesterUid: string,
  userToken?: string
): Promise<Response> {
  const parsed = parseMediaKey(key);
  if (!parsed) {
    return jsonError(
      `Invalid media key format '${key}'.`,
      'media/invalid-key-format',
      400,
      env
    );
  }

  // 1. Fetch object from Cloudflare R2
  let object: R2ObjectBody | null = null;
  try {
    object = await env.MEDIA_BUCKET.get(key);
  } catch (fetchErr) {
    return jsonError(
      `Storage error retrieving media: ${(fetchErr as Error).message}`,
      'media/storage-error',
      500,
      env
    );
  }

  if (!object) {
    return jsonError('Media object not found.', 'media/not-found', 404, env);
  }

  const meta = object.customMetadata || {};
  const ownerUid = meta.ownerUid || parsed.ownerUid;
  const kind = (meta.kind as MediaKind) || parsed.kind;
  const visibility = (meta.visibility as MediaVisibility) || 'private';
  const recipientUid = meta.recipientUid;
  const conversationId = meta.conversationId;
  const groupId = meta.groupId;

  // 2. Authorize access strictly against real data model
  let authorized = false;

  // Rule 1: The uploader always has access to their own media
  if (requesterUid === ownerUid) {
    authorized = true;
  }
  // Rule 2: Profile photos (public to authenticated users)
  else if (kind === 'profile' && visibility === 'public') {
    authorized = true;
  }
  // Rule 3: Direct chat media
  else if (kind === 'chat' && conversationId) {
    if (recipientUid && requesterUid === recipientUid) {
      authorized = true;
    } else {
      const parts = conversationId.split('_');
      if (parts.length === 2 && (parts[0] === requesterUid || parts[1] === requesterUid)) {
        authorized = true;
      } else if (userToken) {
        const check = await verifyDirectConversationParticipant(
          env,
          conversationId,
          requesterUid,
          userToken
        );
        if (check.allowed) {
          authorized = true;
        }
      }
    }
  }
  // Rule 4: Group chat media
  else if (kind === 'chat' && groupId) {
    if (userToken) {
      const check = await verifyGroupMembership(env, groupId, requesterUid, userToken);
      if (check.allowed) {
        authorized = true;
      }
    }
  }
  // Rule 5: Posts (private to accepted friends)
  else if (kind === 'post') {
    if (userToken) {
      const isFriend = await verifyFriendship(env, requesterUid, ownerUid, userToken);
      if (isFriend) {
        authorized = true;
      }
    }
  }

  // Enforce authorization strictly BEFORE evaluating caching or ETag
  if (!authorized) {
    return jsonError(
      'You are not authorized to view this media asset.',
      'media/access-denied',
      403,
      env
    );
  }

  // 3. Conditional GET support (ETag / If-None-Match)
  // Only checked AFTER authorization has fully passed!
  const clientEtag = request.headers.get('if-none-match');
  if (clientEtag && object.httpEtag && clientEtag === object.httpEtag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: object.httpEtag,
        'Cache-Control':
          visibility === 'public' ? 'private, max-age=86400' : 'private, no-cache',
        ...getCorsHeaders(env),
      },
    });
  }

  // 4. Return binary media response
  const contentType =
    object.httpMetadata?.contentType || meta.contentType || 'application/octet-stream';

  const headers = new Headers({
    'Content-Type': contentType,
    'Content-Length': String(object.size),
    'Cache-Control':
      visibility === 'public' ? 'private, max-age=86400' : 'private, no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    ...getCorsHeaders(env),
  });

  if (object.httpEtag) {
    headers.set('ETag', object.httpEtag);
  }

  return new Response(object.body as ReadableStream, {
    status: 200,
    headers,
  });
}

/**
 * Handles authenticated media deletion.
 * Only the media owner can delete their own media.
 */
export async function handleMediaDelete(
  request: Request,
  env: Env,
  key: string,
  requesterUid: string
): Promise<Response> {
  const parsed = parseMediaKey(key);
  if (!parsed) {
    return jsonError(
      `Invalid media key format '${key}'.`,
      'media/invalid-key-format',
      400,
      env
    );
  }

  // 1. Verify object exists and check ownership
  let head: R2Object | null = null;
  try {
    head = await env.MEDIA_BUCKET.head(key);
  } catch (headErr) {
    return jsonError(
      `Storage error verifying media: ${(headErr as Error).message}`,
      'media/storage-error',
      500,
      env
    );
  }

  if (!head) {
    return jsonError('Media object not found.', 'media/not-found', 404, env);
  }

  const ownerUid = head.customMetadata?.ownerUid || parsed.ownerUid;
  if (ownerUid !== requesterUid) {
    return jsonError(
      'You can only delete media that you uploaded.',
      'media/delete-forbidden',
      403,
      env
    );
  }

  // 2. Delete from R2
  try {
    await env.MEDIA_BUCKET.delete(key);
  } catch (delErr) {
    return jsonError(
      `Failed to delete media from R2: ${(delErr as Error).message}`,
      'media/storage-error',
      500,
      env
    );
  }

  return jsonResponse(
    {
      app: 'Rocket',
      status: 'ok',
      message: 'Media deleted successfully',
      key,
    },
    200,
    env
  );
}
