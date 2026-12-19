import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

type WatchSourceType =
  | 'youtube'
  | 'netflix'
  | 'prime'
  | 'hotstar'
  | 'drive'
  | 'local_file'
  | 'video_url'
  | 'screen_share';

type ControllerMode = 'host_only' | 'everyone';

interface RoomParticipant {
  socketId: string;
  uid: string;
  displayName: string;
  username: string;
  isHost: boolean;
  isSharingScreen: boolean;
  isMicOn: boolean;
  joinedAt: number;
}

interface PlaybackState {
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
  updatedAt: number;
  updatedBy: string;
}

interface QueueItem {
  id: string;
  title: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  addedByUid: string;
  addedByName: string;
}

interface RoomMessage {
  id: string;
  senderUid: string;
  senderName: string;
  type: 'text' | 'reaction' | 'system';
  text?: string;
  reaction?: string;
  createdAt: number;
}

interface WatchRoomServerState {
  id: string;
  code: string;
  title: string;
  hostUid: string;
  hostName: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  mediaTitle: string;
  controllerMode: ControllerMode;
  playback: PlaybackState;
  queue: QueueItem[];
  participants: RoomParticipant[];
  invitedUids: string[];
  messages: RoomMessage[];
  createdAt: number;
  lastActivityAt: number;
  emptySince: number | null;
}

interface ConnectedClient {
  socketId: string;
  ws: WebSocket;
  uid: string;
  displayName: string;
  username: string;
  roomId: string | null;
  authenticated: boolean;
  isAlive: boolean;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  name: string | null;
}

interface AuthenticatedRequest extends express.Request {
  authUser?: VerifiedFirebaseUser;
}

const PORT = 3000;
const HOST = '0.0.0.0';
const MEDIA_DIR = path.resolve(os.tmpdir(), 'rocket-together-media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
const CHAT_FILES_DIR = path.resolve(os.tmpdir(), 'rocket-chat-files');
fs.mkdirSync(CHAT_FILES_DIR, { recursive: true });
const CHAT_REGISTRY_PATH = path.join(CHAT_FILES_DIR, 'registry.json');
const ROOMS_STATE_PATH = path.join(MEDIA_DIR, 'rooms.json');

const EMPTY_ROOM_TTL_MS = 10 * 60_000;
const INACTIVE_ROOM_TTL_MS = 6 * 60 * 60_000;
const ROOM_SWEEP_INTERVAL_MS = 60_000;
const WS_HEARTBEAT_INTERVAL_MS = 25_000;

function loadFirebaseConfig(): { projectId: string; apiKey: string } {
  let projectId = '';
  let apiKey = '';
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: unknown;
        apiKey?: unknown;
      };
      if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
        projectId = parsed.projectId.trim();
      }
      if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
        apiKey = parsed.apiKey.trim();
      }
    }
  } catch {
    // ignore invalid config file
  }
  if (!projectId) {
    projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  }
  if (!apiKey) {
    apiKey = (process.env.FIREBASE_API_KEY || '').trim();
  }
  return { projectId, apiKey };
}

const FIREBASE_CFG = loadFirebaseConfig();
const FIREBASE_PROJECT_ID = FIREBASE_CFG.projectId;
const FIREBASE_API_KEY = FIREBASE_CFG.apiKey;
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedGoogleCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;
let cachedCertsFetchedAt = 0;
let certsFetchInFlight: Promise<Record<string, string>> | null = null;

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedGoogleCerts).length > 0 && now < cachedCertsExpiresAt) {
    return cachedGoogleCerts;
  }
  if (forceRefresh && now - cachedCertsFetchedAt < 60_000 && Object.keys(cachedGoogleCerts).length > 0) {
    return cachedGoogleCerts;
  }
  if (certsFetchInFlight) return certsFetchInFlight;

  certsFetchInFlight = (async () => {
    const response = await fetch(GOOGLE_CERTS_URL);
    if (!response.ok) {
      throw new Error(`Failed to fetch Firebase public certificates (${response.status})`);
    }
    const json = (await response.json()) as Record<string, unknown>;
    const nextCerts: Record<string, string> = {};
    for (const [k, v] of Object.entries(json)) {
      if (typeof v === 'string' && v.includes('BEGIN CERTIFICATE')) {
        nextCerts[k] = v;
      }
    }
    const cacheControl = response.headers.get('cache-control') || '';
    const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
    const maxAgeSec = maxAgeMatch ? Math.min(86_400, Math.max(60, parseInt(maxAgeMatch[1], 10))) : 3600;
    cachedGoogleCerts = nextCerts;
    cachedCertsFetchedAt = Date.now();
    cachedCertsExpiresAt = cachedCertsFetchedAt + maxAgeSec * 1000;
    return nextCerts;
  })();

  try {
    return await certsFetchInFlight;
  } finally {
    certsFetchInFlight = null;
  }
}

function decodeBase64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

interface VerifyResult {
  user: VerifiedFirebaseUser | null;
  reason: string;
}

async function verifyViaIdentityToolkit(token: string): Promise<VerifyResult> {
  if (!FIREBASE_API_KEY) return { user: null, reason: 'missing_api_key' };
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      },
    );
    const data = (await resp.json().catch(() => ({}))) as {
      error?: { message?: unknown };
      users?: Array<{ localId?: unknown; email?: unknown; displayName?: unknown }>;
    };
    if (!resp.ok) {
      const apiErr = typeof data.error?.message === 'string' ? data.error.message : `http_${resp.status}`;
      return { user: null, reason: `toolkit_${apiErr}` };
    }
    const u = data.users?.[0];
    if (!u || typeof u.localId !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(u.localId)) {
      return { user: null, reason: 'toolkit_no_user' };
    }
    return {
      user: {
        uid: u.localId,
        email: typeof u.email === 'string' ? u.email : null,
        name: typeof u.displayName === 'string' ? u.displayName : null,
      },
      reason: 'ok',
    };
  } catch (err) {
    return {
      user: null,
      reason: `toolkit_network_${err instanceof Error ? err.name : 'error'}`,
    };
  }
}

async function verifyFirebaseIdToken(token: string): Promise<VerifyResult> {
  if (!FIREBASE_PROJECT_ID) {
    console.warn('[Rocket Auth] Missing FIREBASE_PROJECT_ID');
    return { user: null, reason: 'missing_project_id' };
  }
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 8192) {
    console.warn('[Rocket Auth] Token missing or exceeds max length');
    return { user: null, reason: 'bad_token_length' };
  }
  const parts = trimmed.split('.');
  if (parts.length !== 3) {
    console.warn('[Rocket Auth] Invalid JWT segment count');
    return { user: null, reason: 'bad_jwt_format' };
  }
  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header: { alg?: unknown; kid?: unknown };
  let payload: {
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email?: unknown;
    name?: unknown;
  };
  try {
    header = JSON.parse(decodeBase64UrlToBuffer(encodedHeader).toString('utf8')) as {
      alg?: unknown;
      kid?: unknown;
    };
    payload = JSON.parse(decodeBase64UrlToBuffer(encodedPayload).toString('utf8')) as typeof payload;
  } catch {
    console.warn('[Rocket Auth] Failed to decode JWT JSON');
    return { user: null, reason: 'jwt_decode_failed' };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    console.warn('[Rocket Auth] Unsupported alg or missing kid');
    return { user: null, reason: 'bad_alg_or_kid' };
  }

  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    console.warn(`[Rocket Auth] aud mismatch (expected ${FIREBASE_PROJECT_ID})`);
    return { user: null, reason: 'project_mismatch' };
  }
  if (payload.iss !== expectedIss) {
    console.warn('[Rocket Auth] iss mismatch');
    return { user: null, reason: 'iss_mismatch' };
  }
  if (typeof payload.sub !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(payload.sub)) {
    console.warn('[Rocket Auth] Invalid sub claim');
    return { user: null, reason: 'bad_sub' };
  }

  // Try fast local X.509 RS256 verification first
  let localReason = 'cert_unverified';
  const nowSec = Math.floor(Date.now() / 1000);
  const CLOCK_SKEW_SEC = 300;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - CLOCK_SKEW_SEC) {
    localReason = 'expired_local';
  } else if (typeof payload.iat !== 'number' || payload.iat > nowSec + CLOCK_SKEW_SEC) {
    localReason = 'iat_future_local';
  } else if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + CLOCK_SKEW_SEC) {
    localReason = 'auth_time_future_local';
  } else {
    try {
      let certs = await getGooglePublicCerts(false);
      if (!certs[header.kid]) {
        certs = await getGooglePublicCerts(true);
      }
      const certPem = certs[header.kid];
      if (!certPem) {
        localReason = 'unknown_kid';
      } else {
        const verifier = crypto.createVerify('RSA-SHA256');
        verifier.update(`${encodedHeader}.${encodedPayload}`);
        verifier.end();
        const sigBuf = decodeBase64UrlToBuffer(encodedSignature);
        if (verifier.verify(certPem, sigBuf)) {
          return {
            user: {
              uid: payload.sub,
              email: typeof payload.email === 'string' ? payload.email : null,
              name: typeof payload.name === 'string' ? payload.name : null,
            },
            reason: 'ok',
          };
        }
        localReason = 'sig_mismatch';
      }
    } catch (err) {
      localReason = `cert_fetch_${err instanceof Error ? err.name : 'error'}`;
    }
  }

  // Fall back to Google Identity Toolkit verification (handles clock skew & cert rotation)
  const toolkitResult = await verifyViaIdentityToolkit(trimmed);
  if (toolkitResult.user) return toolkitResult;

  const combinedReason = `${localReason}|${toolkitResult.reason}`;
  console.warn('[Rocket Auth] Verification failed:', combinedReason);
  return { user: null, reason: combinedReason };
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1].trim() : null;
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction,
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.', reason: 'missing_token' });
    return;
  }
  const result = await verifyFirebaseIdToken(token);
  if (!result.user) {
    res.status(401).json({
      error: 'Invalid or expired session. Please sign in again.',
      reason: result.reason,
    });
    return;
  }
  req.authUser = result.user;
  next();
}

function writeJsonAtomic(filePath: string, data: unknown) {
  try {
    const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.error('[Rocket] Failed to persist state file:', filePath, err instanceof Error ? err.message : err);
  }
}

interface StoredChatFileMeta {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'video' | 'audio' | 'file';
  uploaderUid?: string;
}

const chatFileRegistry = new Map<string, StoredChatFileMeta>();

function loadChatFileRegistry() {
  try {
    if (!fs.existsSync(CHAT_REGISTRY_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(CHAT_REGISTRY_PATH, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return;
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const meta = entry as StoredChatFileMeta;
      if (typeof meta.id !== 'string' || !/^[a-f0-9-]{36}$/.test(meta.id)) continue;
      const binPath = path.resolve(CHAT_FILES_DIR, `${meta.id}.bin`);
      if (!binPath.startsWith(CHAT_FILES_DIR + path.sep) || !fs.existsSync(binPath)) continue;
      chatFileRegistry.set(meta.id, {
        id: meta.id,
        originalName: typeof meta.originalName === 'string' ? meta.originalName : 'attachment',
        mimeType: typeof meta.mimeType === 'string' ? meta.mimeType : 'application/octet-stream',
        size: typeof meta.size === 'number' ? meta.size : 0,
        kind:
          meta.kind === 'image' || meta.kind === 'video' || meta.kind === 'audio' ? meta.kind : 'file',
        uploaderUid: typeof meta.uploaderUid === 'string' ? meta.uploaderUid : undefined,
      });
    }
  } catch {
    // ignore corrupt registry file
  }
}

function persistChatFileRegistry() {
  writeJsonAtomic(CHAT_REGISTRY_PATH, Array.from(chatFileRegistry.values()));
}

loadChatFileRegistry();

// Safe inline preview allowlists (SVG/HTML/XML intentionally excluded from inline preview to prevent script execution)
const SAFE_INLINE_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
]);

const SAFE_INLINE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
]);

const SAFE_INLINE_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
]);

function classifyChatAttachment(mimeType: string): 'image' | 'video' | 'audio' | 'file' {
  if (SAFE_INLINE_IMAGE_MIMES.has(mimeType)) return 'image';
  if (SAFE_INLINE_VIDEO_MIMES.has(mimeType)) return 'video';
  if (SAFE_INLINE_AUDIO_MIMES.has(mimeType)) return 'audio';
  return 'file';
}

function sanitizeAttachmentFilename(raw: string): string {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // keep raw if malformed URI encoding
  }
  const base = path.basename(decoded).replace(/[\r\n\0<>:"/\\|?*]+/g, '_').trim();
  return (base || 'attachment').slice(0, 180);
}

const ALLOWED_VIDEO_MIMES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogg',
  'video/quicktime': 'mov',
};

const VALID_SOURCES = new Set<WatchSourceType>([
  'youtube',
  'netflix',
  'prime',
  'hotstar',
  'drive',
  'local_file',
  'video_url',
  'screen_share',
]);

const VALID_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'request_stream']);

function isSafeMediaUrl(url: string, sourceType: WatchSourceType): boolean {
  if (sourceType === 'screen_share') return true;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (sourceType === 'youtube' && /^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return true;
  if (trimmed.startsWith('/api/together/media/')) {
    return /^\/api\/together\/media\/[a-f0-9-]+\.(mp4|webm|ogg|mov)$/.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function computeAuthoritativeTime(playback: PlaybackState, nowMs = Date.now()): number {
  if (!playback.isPlaying) return Math.max(0, playback.currentTime);
  const elapsedSec = Math.max(0, (nowMs - playback.updatedAt) / 1000);
  return Math.max(0, playback.currentTime + elapsedSec * playback.playbackRate);
}

const rooms = new Map<string, WatchRoomServerState>();
const clients = new Map<string, ConnectedClient>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const existingCodes = new Set(Array.from(rooms.values()).map((r) => r.code.toUpperCase()));
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let out = '';
    for (let i = 0; i < 6; i += 1) {
      out += chars[crypto.randomInt(0, chars.length)];
    }
    if (!existingCodes.has(out)) return out;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 8);
}

function cleanupOrphanedRoomMedia(mediaUrl: string) {
  if (!mediaUrl.startsWith('/api/together/media/')) return;
  const filename = mediaUrl.slice('/api/together/media/'.length);
  if (!/^[a-f0-9-]+\.(mp4|webm|ogg|mov)$/.test(filename)) return;
  const stillUsed = Array.from(rooms.values()).some(
    (r) => r.mediaUrl === mediaUrl || r.queue.some((q) => q.mediaUrl === mediaUrl),
  );
  if (stillUsed) return;
  const targetPath = path.resolve(MEDIA_DIR, filename);
  if (targetPath.startsWith(MEDIA_DIR + path.sep)) {
    fs.unlink(targetPath, () => undefined);
  }
}

let saveRoomsTimer: NodeJS.Timeout | null = null;
function schedulePersistRooms() {
  if (saveRoomsTimer) return;
  saveRoomsTimer = setTimeout(() => {
    saveRoomsTimer = null;
    const serializable = Array.from(rooms.values()).map((r) => ({
      ...r,
      participants: [],
      emptySince: r.participants.length === 0 ? r.emptySince ?? Date.now() : Date.now(),
    }));
    writeJsonAtomic(ROOMS_STATE_PATH, serializable);
  }, 500);
}

function loadPersistedRooms() {
  try {
    if (!fs.existsSync(ROOMS_STATE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(ROOMS_STATE_PATH, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return;
    const now = Date.now();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const room = item as Partial<WatchRoomServerState>;
      if (
        typeof room.id !== 'string' ||
        typeof room.code !== 'string' ||
        typeof room.hostUid !== 'string' ||
        typeof room.sourceType !== 'string' ||
        !VALID_SOURCES.has(room.sourceType as WatchSourceType)
      ) {
        continue;
      }
      const lastActivityAt = typeof room.lastActivityAt === 'number' ? room.lastActivityAt : now;
      if (now - lastActivityAt > INACTIVE_ROOM_TTL_MS) continue;
      if (typeof room.mediaUrl === 'string' && room.mediaUrl.startsWith('/api/together/media/')) {
        const filename = room.mediaUrl.slice('/api/together/media/'.length);
        const targetPath = path.resolve(MEDIA_DIR, filename);
        if (!targetPath.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(targetPath)) {
          continue;
        }
      }
      rooms.set(room.id, {
        id: room.id,
        code: room.code.toUpperCase(),
        title: typeof room.title === 'string' ? room.title : 'Rocket Watch Party',
        hostUid: room.hostUid,
        hostName: typeof room.hostName === 'string' ? room.hostName : 'Host',
        sourceType: room.sourceType as WatchSourceType,
        mediaUrl: typeof room.mediaUrl === 'string' ? room.mediaUrl : '',
        mediaTitle: typeof room.mediaTitle === 'string' ? room.mediaTitle : 'Shared Video',
        controllerMode: room.controllerMode === 'everyone' ? 'everyone' : 'host_only',
        playback:
          room.playback && typeof room.playback === 'object'
            ? {
                isPlaying: Boolean(room.playback.isPlaying),
                currentTime:
                  typeof room.playback.currentTime === 'number' && Number.isFinite(room.playback.currentTime)
                    ? Math.max(0, room.playback.currentTime)
                    : 0,
                playbackRate:
                  typeof room.playback.playbackRate === 'number' &&
                  room.playback.playbackRate >= 0.5 &&
                  room.playback.playbackRate <= 2
                    ? room.playback.playbackRate
                    : 1,
                updatedAt: typeof room.playback.updatedAt === 'number' ? room.playback.updatedAt : now,
                updatedBy: typeof room.playback.updatedBy === 'string' ? room.playback.updatedBy : room.hostUid,
              }
            : { isPlaying: false, currentTime: 0, playbackRate: 1, updatedAt: now, updatedBy: room.hostUid },
        queue: Array.isArray(room.queue) ? room.queue.slice(0, 25) : [],
        participants: [],
        invitedUids: Array.isArray(room.invitedUids) ? room.invitedUids.slice(0, 50) : [],
        messages: Array.isArray(room.messages) ? room.messages.slice(-150) : [],
        createdAt: typeof room.createdAt === 'number' ? room.createdAt : now,
        lastActivityAt,
        emptySince: now,
      });
    }
  } catch {
    // ignore corrupt rooms file
  }
}

loadPersistedRooms();

function serializeRoomSummary(room: WatchRoomServerState) {
  return {
    id: room.id,
    code: room.code,
    title: room.title,
    hostUid: room.hostUid,
    hostName: room.hostName,
    sourceType: room.sourceType,
    mediaUrl: room.mediaUrl,
    mediaTitle: room.mediaTitle,
    controllerMode: room.controllerMode,
    isPlaying: room.playback.isPlaying,
    participantCount: room.participants.length,
    participants: room.participants,
    invitedUids: room.invitedUids,
    queueCount: room.queue.length,
    createdAt: room.createdAt,
  };
}

function serializeRoomFull(room: WatchRoomServerState) {
  const now = Date.now();
  return {
    id: room.id,
    code: room.code,
    title: room.title,
    hostUid: room.hostUid,
    hostName: room.hostName,
    sourceType: room.sourceType,
    mediaUrl: room.mediaUrl,
    mediaTitle: room.mediaTitle,
    controllerMode: room.controllerMode,
    playback: {
      ...room.playback,
      currentTime: computeAuthoritativeTime(room.playback, now),
      updatedAt: now,
    },
    queue: room.queue,
    participants: room.participants,
    invitedUids: room.invitedUids,
    messages: room.messages,
    createdAt: room.createdAt,
  };
}

function sendJson(ws: WebSocket, data: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function getSortedRoomSummaries() {
  return Array.from(rooms.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(serializeRoomSummary);
}

function broadcastRoomsList() {
  const payload = { type: 'rooms:list', rooms: getSortedRoomSummaries(), serverTime: Date.now() };
  for (const client of clients.values()) {
    if (client.authenticated) {
      sendJson(client.ws, payload);
    }
  }
}

function broadcastToRoom(roomId: string, data: unknown, excludeSocketId?: string) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const p of room.participants) {
    if (excludeSocketId && p.socketId === excludeSocketId) continue;
    const client = clients.get(p.socketId);
    if (client && client.authenticated) sendJson(client.ws, data);
  }
}

function broadcastRoomState(roomId: string) {
  const room = rooms.get(roomId);
  if (!room) return;
  broadcastToRoom(roomId, {
    type: 'room:state',
    room: serializeRoomFull(room),
    serverTime: Date.now(),
  });
}

function appendRoomMessage(room: WatchRoomServerState, msg: RoomMessage) {
  if (room.messages.some((m) => m.id === msg.id)) return;
  room.messages.push(msg);
  if (room.messages.length > 150) {
    room.messages.splice(0, room.messages.length - 150);
  }
}

function canControlRoom(room: WatchRoomServerState, client: ConnectedClient): boolean {
  const inRoom = room.participants.some((p) => p.socketId === client.socketId);
  if (!inRoom) return false;
  if (room.controllerMode === 'everyone') return true;
  return (
    room.hostUid === client.uid ||
    room.participants.some((p) => p.socketId === client.socketId && p.isHost)
  );
}

function destroyRoomAndMedia(room: WatchRoomServerState) {
  const mediaUrls = new Set<string>([room.mediaUrl, ...room.queue.map((q) => q.mediaUrl)]);
  rooms.delete(room.id);
  for (const url of mediaUrls) {
    cleanupOrphanedRoomMedia(url);
  }
  schedulePersistRooms();
}

function removeClientFromCurrentRoom(client: ConnectedClient) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  const oldRoomId = client.roomId;
  client.roomId = null;
  if (!room) return;

  const prevLen = room.participants.length;
  room.participants = room.participants.filter((p) => p.socketId !== client.socketId);
  if (room.participants.length === prevLen) return;

  const now = Date.now();
  room.lastActivityAt = now;
  appendRoomMessage(room, {
    id: `sys-${now}-${crypto.randomBytes(3).toString('hex')}`,
    senderUid: client.uid,
    senderName: client.displayName,
    type: 'system',
    text: 'left the watch party',
    createdAt: now,
  });

  if (room.participants.length === 0) {
    room.emptySince = now;
    room.playback = {
      ...room.playback,
      currentTime: computeAuthoritativeTime(room.playback, now),
      isPlaying: false,
      updatedAt: now,
    };
  } else if (!room.participants.some((p) => p.isHost)) {
    room.participants[0].isHost = true;
    room.hostUid = room.participants[0].uid;
    room.hostName = room.participants[0].displayName;
  }

  schedulePersistRooms();
  broadcastRoomState(oldRoomId);
  broadcastRoomsList();
}

function sweepExpiredRooms() {
  const now = Date.now();
  let removedAny = false;
  for (const room of Array.from(rooms.values())) {
    const expiredEmpty =
      room.participants.length === 0 && room.emptySince !== null && now - room.emptySince > EMPTY_ROOM_TTL_MS;
    const expiredInactive = now - room.lastActivityAt > INACTIVE_ROOM_TTL_MS;
    if (expiredEmpty || expiredInactive) {
      if (room.participants.length > 0) {
        broadcastToRoom(room.id, {
          type: 'room:ended',
          roomId: room.id,
          reason: 'Watch party expired due to inactivity.',
        });
        for (const p of room.participants) {
          const c = clients.get(p.socketId);
          if (c && c.roomId === room.id) c.roomId = null;
        }
      }
      destroyRoomAndMedia(room);
      removedAny = true;
    }
  }
  if (removedAny) {
    broadcastRoomsList();
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Upload local video for synchronized streaming to all friends in a watch room
  app.post(
    '/api/together/upload',
    requireAuth,
    express.raw({
      type: ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'],
      limit: '80mb',
    }),
    (req: AuthenticatedRequest, res) => {
      const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const rawExt = ALLOWED_VIDEO_MIMES[contentType] || null;
      if (!rawExt) {
        res.status(400).json({ error: 'Unsupported video format. Please upload MP4, WebM, OGG, or MOV.' });
        return;
      }

      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Empty video file.' });
        return;
      }

      const filename = `${crypto.randomUUID()}.${rawExt}`;
      const targetPath = path.resolve(MEDIA_DIR, filename);
      if (!targetPath.startsWith(MEDIA_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }

      fs.writeFile(targetPath, body, (err) => {
        if (err) {
          res.status(500).json({ error: 'Could not store uploaded video.' });
          return;
        }
        res.json({
          url: `/api/together/media/${filename}`,
          mediaId: filename,
          size: body.length,
        });
      });
    },
  );

  // HTTP Range-capable video streaming so all friends can seek smoothly
  app.get('/api/together/media/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-f0-9-]+\.(mp4|webm|ogg|mov)$/.test(filename)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }

    const filePath = path.resolve(MEDIA_DIR, filename);
    if (!filePath.startsWith(MEDIA_DIR + path.sep)) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const ext = path.extname(filename).slice(1);
    const mimeMap: Record<string, string> = {
      mp4: 'video/mp4',
      webm: 'video/webm',
      ogg: 'video/ogg',
      mov: 'video/quicktime',
    };
    const contentType = mimeMap[ext] || 'video/mp4';
    const range = req.headers.range;

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=3600',
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': total,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  app.get('/api/together/health', (_req, res) => {
    res.json({
      ok: true,
      activeRooms: rooms.size,
      projectIdConfigured: Boolean(FIREBASE_PROJECT_ID),
      serverTime: Date.now(),
    });
  });

  app.get('/api/together/auth-check', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      ok: true,
      uid: req.authUser?.uid || null,
      serverTime: Date.now(),
    });
  });

  app.get('/api/together/rooms', requireAuth, (_req, res) => {
    res.json({ rooms: getSortedRoomSummaries(), serverTime: Date.now() });
  });

  app.post('/api/together/rooms', requireAuth, (req: AuthenticatedRequest, res) => {
    if (rooms.size >= 100) {
      res.status(429).json({ error: 'Too many active watch parties right now. Please try again shortly.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const sourceType = body.sourceType as WatchSourceType;
    if (!VALID_SOURCES.has(sourceType)) {
      res.status(400).json({ error: 'Invalid watch source.' });
      return;
    }
    const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
    if (!isSafeMediaUrl(mediaUrl, sourceType)) {
      res.status(400).json({ error: 'Please provide a valid http(s) media link.' });
      return;
    }
    const title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 80)
        : 'Rocket Watch Party';
    const mediaTitle =
      typeof body.mediaTitle === 'string' && body.mediaTitle.trim()
        ? body.mediaTitle.trim().slice(0, 80)
        : title;
    const controllerMode: ControllerMode =
      body.controllerMode === 'everyone' ? 'everyone' : 'host_only';
    const invitedUids = Array.isArray(body.invitedUids)
      ? Array.from(
          new Set(
            body.invitedUids
              .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
              .map((u) => u.trim().slice(0, 128)),
          ),
        ).slice(0, 30)
      : [];
    const hostUid = req.authUser?.uid || '';
    const hostName =
      typeof body.hostName === 'string' && body.hostName.trim()
        ? body.hostName.trim().slice(0, 60)
        : req.authUser?.name || 'Host';

    const now = Date.now();
    const roomId = `room-${crypto.randomUUID().slice(0, 8)}`;
    const code = generateRoomCode();
    const room: WatchRoomServerState = {
      id: roomId,
      code,
      title,
      hostUid,
      hostName,
      sourceType,
      mediaUrl,
      mediaTitle,
      controllerMode,
      playback: {
        isPlaying: sourceType !== 'screen_share',
        currentTime: 0,
        playbackRate: 1,
        updatedAt: now,
        updatedBy: hostUid,
      },
      queue: [],
      participants: [],
      invitedUids,
      messages: [
        {
          id: `sys-${now}`,
          senderUid: hostUid,
          senderName: hostName,
          type: 'system',
          text: `started "${title}" · Code ${code}`,
          createdAt: now,
        },
      ],
      createdAt: now,
      lastActivityAt: now,
      emptySince: now,
    };

    rooms.set(roomId, room);
    schedulePersistRooms();
    broadcastRoomsList();

    if (invitedUids.length > 0) {
      for (const target of clients.values()) {
        if (target.authenticated && target.uid !== hostUid && invitedUids.includes(target.uid)) {
          sendJson(target.ws, {
            type: 'invite:received',
            roomId: room.id,
            code: room.code,
            title: room.title,
            hostName,
            sourceType: room.sourceType,
          });
        }
      }
    }

    res.status(201).json({ room: serializeRoomFull(room), serverTime: Date.now() });
  });

  app.post('/api/together/rooms/join', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const roomIdParam = typeof body.roomId === 'string' ? body.roomId.trim() : '';
    const codeParam = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    let room = roomIdParam ? rooms.get(roomIdParam) : undefined;
    if (!room && codeParam) {
      room = Array.from(rooms.values()).find((r) => r.code.toUpperCase() === codeParam);
    }
    if (!room) {
      res.status(404).json({ error: 'Watch party not found. Check the room code and try again.' });
      return;
    }
    res.json({ room: serializeRoomFull(room), serverTime: Date.now() });
  });

  app.get('/api/together/rooms/:codeOrId', requireAuth, (req, res) => {
    const key = String(req.params.codeOrId || '').trim();
    if (!key) {
      res.status(400).json({ error: 'Room code or ID is required.' });
      return;
    }
    const upper = key.toUpperCase();
    const room =
      rooms.get(key) || Array.from(rooms.values()).find((r) => r.code.toUpperCase() === upper);
    if (!room) {
      res.status(404).json({ error: 'Watch party not found.' });
      return;
    }
    res.json({ room: serializeRoomSummary(room), serverTime: Date.now() });
  });

  // Upload any chat attachment or post image up to 50MB
  app.post(
    '/api/chats/upload',
    requireAuth,
    express.raw({ type: '*/*', limit: '50mb' }),
    (req: AuthenticatedRequest, res) => {
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Empty file upload.' });
        return;
      }

      const rawNameHeader = String(req.headers['x-file-name'] || 'attachment');
      const originalName = sanitizeAttachmentFilename(rawNameHeader);
      const rawMime = String(req.headers['content-type'] || 'application/octet-stream')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const mimeType = rawMime || 'application/octet-stream';
      const kind = classifyChatAttachment(mimeType);

      const id = crypto.randomUUID();
      const targetPath = path.resolve(CHAT_FILES_DIR, `${id}.bin`);
      if (!targetPath.startsWith(CHAT_FILES_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }

      fs.writeFile(targetPath, body, (err) => {
        if (err) {
          res.status(500).json({ error: 'Could not store file.' });
          return;
        }
        const meta: StoredChatFileMeta = {
          id,
          originalName,
          mimeType,
          size: body.length,
          kind,
          uploaderUid: req.authUser?.uid,
        };
        chatFileRegistry.set(id, meta);
        persistChatFileRegistry();
        res.json({
          id,
          name: originalName,
          mimeType,
          size: body.length,
          kind,
          url: `/api/chats/files/${id}`,
          downloadUrl: `/api/chats/files/${id}?download=1`,
        });
      });
    },
  );

  // Serve chat attachment safely: inline preview only for safe raster/video/audio, forced attachment download for all other files
  app.get('/api/chats/files/:id', (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-f0-9-]{36}$/.test(id)) {
      res.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }

    const filePath = path.resolve(CHAT_FILES_DIR, `${id}.bin`);
    if (!filePath.startsWith(CHAT_FILES_DIR + path.sep)) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const meta = chatFileRegistry.get(id);
    const stat = fs.statSync(filePath);
    const total = stat.size;
    const forceDownload = req.query.download === '1';
    const allowInline = !forceDownload && meta && meta.kind !== 'file';
    const contentType = allowInline ? meta.mimeType : 'application/octet-stream';
    const safeFilename = (meta?.originalName || 'attachment').replace(/["\\]/g, '_');

    const baseHeaders: Record<string, string | number> = {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=3600',
    };

    if (!allowInline) {
      baseHeaders['Content-Disposition'] = `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`;
    } else {
      baseHeaders['Accept-Ranges'] = 'bytes';
    }

    const range = allowInline ? req.headers.range : undefined;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': total,
    });
    fs.createReadStream(filePath).pipe(res);
  });

  // Consistent JSON error responses for body-size/parse errors on API routes
  app.use(
    (
      err: { type?: string; status?: number; statusCode?: number; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (!req.path.startsWith('/api/')) {
        next(err);
        return;
      }
      if (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413) {
        res.status(413).json({ error: 'Uploaded file is too large.' });
        return;
      }
      if (err instanceof SyntaxError || err.status === 400 || err.statusCode === 400) {
        res.status(400).json({ error: 'Invalid request payload.' });
        return;
      }
      res.status(500).json({ error: 'Server error while processing request.' });
    },
  );

  // Return JSON 404 for unknown /api/* routes instead of serving SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite middleware in dev or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    // HMR is disabled in this environment; serve a lightweight /@vite/client
    // module with CSS style-injection helpers so Vite never opens a doomed HMR WebSocket.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws/together',
    maxPayload: 256 * 1024,
  });

  const heartbeatInterval = setInterval(() => {
    for (const [socketId, client] of clients.entries()) {
      if (!client.isAlive) {
        removeClientFromCurrentRoom(client);
        clients.delete(socketId);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, WS_HEARTBEAT_INTERVAL_MS);

  const sweepInterval = setInterval(sweepExpiredRooms, ROOM_SWEEP_INTERVAL_MS);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
    clearInterval(sweepInterval);
  });

  wss.on('connection', (ws) => {
    const socketId = crypto.randomUUID();
    const client: ConnectedClient = {
      socketId,
      ws,
      uid: '',
      displayName: 'User',
      username: 'user',
      roomId: null,
      authenticated: false,
      isAlive: true,
    };
    clients.set(socketId, client);

    sendJson(ws, {
      type: 'connected',
      socketId,
      serverTime: Date.now(),
    });

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', async (raw) => {
      try {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof data.type === 'string' ? data.type : '';

      if (type === 'auth:hello') {
        const token = typeof data.token === 'string' ? data.token : '';
        if (!token) {
          client.authenticated = false;
          sendJson(ws, {
            type: 'auth:error',
            reason: 'missing_token',
            message: 'Please refresh the page to connect to Rocket Together.',
          });
          return;
        }
        const authResult = await verifyFirebaseIdToken(token);
        if (!authResult.user) {
          client.authenticated = false;
          sendJson(ws, {
            type: 'auth:error',
            reason: authResult.reason,
            message: 'Session could not be verified. Please sign out and sign in again.',
          });
          return;
        }
        const verified = authResult.user;

        client.authenticated = true;
        client.uid = verified.uid;
        if (typeof data.displayName === 'string' && data.displayName.trim()) {
          client.displayName = data.displayName.trim().slice(0, 60);
        } else if (verified.name) {
          client.displayName = verified.name.trim().slice(0, 60);
        }
        if (typeof data.username === 'string' && data.username.trim()) {
          client.username = data.username.trim().slice(0, 40);
        }

        // Refresh participant profile display if already inside a room
        if (client.roomId) {
          const room = rooms.get(client.roomId);
          const participant = room?.participants.find((p) => p.socketId === client.socketId);
          if (room && participant) {
            participant.uid = client.uid;
            participant.displayName = client.displayName;
            participant.username = client.username;
            broadcastRoomState(room.id);
          }
        }

        sendJson(ws, {
          type: 'auth:ok',
          uid: verified.uid,
          serverTime: Date.now(),
        });
        sendJson(ws, {
          type: 'rooms:list',
          rooms: getSortedRoomSummaries(),
          serverTime: Date.now(),
        });
        return;
      }

      if (!client.authenticated) {
        sendJson(ws, {
          type: 'error',
          message: 'Please sign in to use Rocket Together.',
        });
        return;
      }

      if (type === 'room:create') {
        if (rooms.size >= 100) {
          sendJson(ws, {
            type: 'error',
            message: 'Too many active watch parties right now. Please try again shortly.',
          });
          return;
        }
        const sourceType = data.sourceType as WatchSourceType;
        if (!VALID_SOURCES.has(sourceType)) {
          sendJson(ws, { type: 'error', message: 'Invalid watch source.' });
          return;
        }
        const mediaUrl = typeof data.mediaUrl === 'string' ? data.mediaUrl.trim() : '';
        if (!isSafeMediaUrl(mediaUrl, sourceType)) {
          sendJson(ws, { type: 'error', message: 'Please provide a valid http(s) media link.' });
          return;
        }
        const title =
          typeof data.title === 'string' && data.title.trim()
            ? data.title.trim().slice(0, 80)
            : 'Rocket Watch Party';
        const mediaTitle =
          typeof data.mediaTitle === 'string' && data.mediaTitle.trim()
            ? data.mediaTitle.trim().slice(0, 80)
            : title;
        const controllerMode: ControllerMode =
          data.controllerMode === 'everyone' ? 'everyone' : 'host_only';
        const invitedUids = Array.isArray(data.invitedUids)
          ? Array.from(
              new Set(
                data.invitedUids
                  .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
                  .map((u) => u.trim().slice(0, 128)),
              ),
            ).slice(0, 30)
          : [];

        removeClientFromCurrentRoom(client);

        const now = Date.now();
        const roomId = `room-${crypto.randomUUID().slice(0, 8)}`;
        const code = generateRoomCode();
        const room: WatchRoomServerState = {
          id: roomId,
          code,
          title,
          hostUid: client.uid,
          hostName: client.displayName,
          sourceType,
          mediaUrl,
          mediaTitle,
          controllerMode,
          playback: {
            isPlaying: sourceType !== 'screen_share',
            currentTime: 0,
            playbackRate: 1,
            updatedAt: now,
            updatedBy: client.uid,
          },
          queue: [],
          participants: [
            {
              socketId: client.socketId,
              uid: client.uid,
              displayName: client.displayName,
              username: client.username,
              isHost: true,
              isSharingScreen: false,
              isMicOn: false,
              joinedAt: now,
            },
          ],
          invitedUids,
          messages: [
            {
              id: `sys-${now}`,
              senderUid: client.uid,
              senderName: client.displayName,
              type: 'system',
              text: `started "${title}" · Code ${code}`,
              createdAt: now,
            },
          ],
          createdAt: now,
          lastActivityAt: now,
          emptySince: null,
        };

        rooms.set(roomId, room);
        client.roomId = roomId;
        schedulePersistRooms();

        sendJson(ws, {
          type: 'room:created',
          room: serializeRoomFull(room),
          serverTime: Date.now(),
        });
        broadcastRoomsList();

        // Notify connected invited friends in real time
        if (invitedUids.length > 0) {
          for (const target of clients.values()) {
            if (
              target.authenticated &&
              target.socketId !== client.socketId &&
              invitedUids.includes(target.uid)
            ) {
              sendJson(target.ws, {
                type: 'invite:received',
                roomId: room.id,
                code: room.code,
                title: room.title,
                hostName: client.displayName,
                sourceType: room.sourceType,
              });
            }
          }
        }
        return;
      }

      if (type === 'room:join') {
        const roomIdParam = typeof data.roomId === 'string' ? data.roomId.trim() : '';
        const codeParam = typeof data.code === 'string' ? data.code.trim().toUpperCase() : '';
        let room = roomIdParam ? rooms.get(roomIdParam) : undefined;
        if (!room && codeParam) {
          room = Array.from(rooms.values()).find((r) => r.code.toUpperCase() === codeParam);
        }
        if (!room) {
          sendJson(ws, {
            type: 'error',
            message: 'Watch party not found. Check the room code and try again.',
          });
          return;
        }

        if (client.roomId && client.roomId !== room.id) {
          removeClientFromCurrentRoom(client);
        }

        const now = Date.now();
        client.roomId = room.id;
        room.emptySince = null;
        room.lastActivityAt = now;
        const alreadyIn = room.participants.find((p) => p.socketId === client.socketId);
        if (!alreadyIn) {
          const isHost = room.participants.length === 0 || room.hostUid === client.uid;
          if (isHost && room.participants.length === 0) {
            room.hostUid = client.uid;
            room.hostName = client.displayName;
          }
          room.participants.push({
            socketId: client.socketId,
            uid: client.uid,
            displayName: client.displayName,
            username: client.username,
            isHost,
            isSharingScreen: false,
            isMicOn: false,
            joinedAt: now,
          });
          appendRoomMessage(room, {
            id: `sys-${now}-${crypto.randomBytes(3).toString('hex')}`,
            senderUid: client.uid,
            senderName: client.displayName,
            type: 'system',
            text: 'joined the watch party',
            createdAt: now,
          });
        }

        schedulePersistRooms();
        broadcastRoomState(room.id);
        broadcastRoomsList();
        return;
      }

      if (type === 'room:leave') {
        removeClientFromCurrentRoom(client);
        return;
      }

      if (type === 'room:end') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const isHost =
          room.hostUid === client.uid ||
          room.participants.some((p) => p.socketId === client.socketId && p.isHost);
        if (!isHost) {
          removeClientFromCurrentRoom(client);
          return;
        }
        broadcastToRoom(roomId, {
          type: 'room:ended',
          roomId,
          reason: `${client.displayName} ended the watch party.`,
        });
        for (const p of room.participants) {
          const c = clients.get(p.socketId);
          if (c && c.roomId === roomId) c.roomId = null;
        }
        destroyRoomAndMedia(room);
        broadcastRoomsList();
        return;
      }

      if (type === 'room:playback') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        if (!room.participants.some((p) => p.socketId === client.socketId)) return;

        const action = typeof data.action === 'string' ? data.action : '';
        if (action === 'sync_request') {
          sendJson(ws, {
            type: 'room:playback',
            roomId,
            playback: {
              ...room.playback,
              currentTime: computeAuthoritativeTime(room.playback),
              updatedAt: Date.now(),
            },
            serverTime: Date.now(),
          });
          return;
        }

        if (!canControlRoom(room, client)) {
          sendJson(ws, { type: 'error', message: 'Only the host can control playback right now.' });
          return;
        }

        const now = Date.now();
        const computedNow = computeAuthoritativeTime(room.playback, now);
        const requestedTime =
          typeof data.currentTime === 'number' && Number.isFinite(data.currentTime)
            ? Math.max(0, data.currentTime)
            : computedNow;

        if (action === 'play') {
          room.playback = {
            ...room.playback,
            isPlaying: true,
            currentTime: requestedTime,
            updatedAt: now,
            updatedBy: client.uid,
          };
        } else if (action === 'pause') {
          room.playback = {
            ...room.playback,
            isPlaying: false,
            currentTime: requestedTime,
            updatedAt: now,
            updatedBy: client.uid,
          };
        } else if (action === 'seek') {
          room.playback = {
            ...room.playback,
            currentTime: requestedTime,
            updatedAt: now,
            updatedBy: client.uid,
          };
        } else if (action === 'rate') {
          const rate =
            typeof data.playbackRate === 'number' &&
            Number.isFinite(data.playbackRate) &&
            data.playbackRate >= 0.5 &&
            data.playbackRate <= 2
              ? data.playbackRate
              : 1;
          room.playback = {
            ...room.playback,
            currentTime: computedNow,
            playbackRate: rate,
            updatedAt: now,
            updatedBy: client.uid,
          };
        } else {
          return;
        }

        room.lastActivityAt = now;
        schedulePersistRooms();
        broadcastToRoom(roomId, {
          type: 'room:playback',
          roomId,
          playback: room.playback,
          actorName: client.displayName,
          action,
          serverTime: now,
        });
        broadcastRoomsList();
        return;
      }

      if (type === 'room:settings') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const isHost =
          room.hostUid === client.uid ||
          room.participants.some((p) => p.socketId === client.socketId && p.isHost);
        if (!isHost) {
          sendJson(ws, { type: 'error', message: 'Only the host can change room controls.' });
          return;
        }
        if (data.controllerMode === 'host_only' || data.controllerMode === 'everyone') {
          const now = Date.now();
          room.controllerMode = data.controllerMode;
          room.lastActivityAt = now;
          appendRoomMessage(room, {
            id: `sys-${now}-${crypto.randomBytes(3).toString('hex')}`,
            senderUid: client.uid,
            senderName: client.displayName,
            type: 'system',
            text:
              room.controllerMode === 'everyone'
                ? 'enabled playback controls for everyone'
                : 'restricted playback controls to host only',
            createdAt: now,
          });
          schedulePersistRooms();
        }
        broadcastRoomState(roomId);
        broadcastRoomsList();
        return;
      }

      if (type === 'room:source') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room || !canControlRoom(room, client)) return;

        const sourceType = data.sourceType as WatchSourceType;
        const mediaUrl = typeof data.mediaUrl === 'string' ? data.mediaUrl.trim() : '';
        if (!VALID_SOURCES.has(sourceType) || !isSafeMediaUrl(mediaUrl, sourceType)) {
          sendJson(ws, { type: 'error', message: 'Invalid media URL.' });
          return;
        }
        const mediaTitle =
          typeof data.mediaTitle === 'string' && data.mediaTitle.trim()
            ? data.mediaTitle.trim().slice(0, 80)
            : 'Shared Video';

        const prevUrl = room.mediaUrl;
        const now = Date.now();
        room.sourceType = sourceType;
        room.mediaUrl = mediaUrl;
        room.mediaTitle = mediaTitle;
        room.lastActivityAt = now;
        room.playback = {
          isPlaying: sourceType !== 'screen_share',
          currentTime: 0,
          playbackRate: 1,
          updatedAt: now,
          updatedBy: client.uid,
        };
        appendRoomMessage(room, {
          id: `sys-${now}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'system',
          text: `switched playback to "${mediaTitle}"`,
          createdAt: now,
        });
        if (prevUrl !== mediaUrl) {
          cleanupOrphanedRoomMedia(prevUrl);
        }
        schedulePersistRooms();
        broadcastRoomState(roomId);
        broadcastRoomsList();
        return;
      }

      if (type === 'room:queue_add') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;

        const sourceType = data.sourceType as WatchSourceType;
        const mediaUrl = typeof data.mediaUrl === 'string' ? data.mediaUrl.trim() : '';
        if (!VALID_SOURCES.has(sourceType) || !isSafeMediaUrl(mediaUrl, sourceType)) {
          sendJson(ws, { type: 'error', message: 'Enter a valid video link to add to queue.' });
          return;
        }
        const title =
          typeof data.title === 'string' && data.title.trim()
            ? data.title.trim().slice(0, 80)
            : 'Queued Video';

        if (room.queue.length >= 25) {
          sendJson(ws, { type: 'error', message: 'Queue limit reached (25 items).' });
          return;
        }

        const now = Date.now();
        room.lastActivityAt = now;
        room.queue.push({
          id: `q-${crypto.randomUUID().slice(0, 8)}`,
          title,
          sourceType,
          mediaUrl,
          addedByUid: client.uid,
          addedByName: client.displayName,
        });
        appendRoomMessage(room, {
          id: `sys-${now}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'system',
          text: `added "${title}" to the queue`,
          createdAt: now,
        });
        schedulePersistRooms();
        broadcastRoomState(roomId);
        return;
      }

      if (type === 'room:queue_play') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const itemId = typeof data.itemId === 'string' ? data.itemId : '';
        if (!roomId || !itemId) return;
        const room = rooms.get(roomId);
        if (!room || !canControlRoom(room, client)) return;

        const idx = room.queue.findIndex((q) => q.id === itemId);
        if (idx === -1) return;
        const prevUrl = room.mediaUrl;
        const [item] = room.queue.splice(idx, 1);
        const now = Date.now();
        room.sourceType = item.sourceType;
        room.mediaUrl = item.mediaUrl;
        room.mediaTitle = item.title;
        room.lastActivityAt = now;
        room.playback = {
          isPlaying: true,
          currentTime: 0,
          playbackRate: 1,
          updatedAt: now,
          updatedBy: client.uid,
        };
        appendRoomMessage(room, {
          id: `sys-${now}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'system',
          text: `started playing "${item.title}"`,
          createdAt: now,
        });
        if (prevUrl !== item.mediaUrl) {
          cleanupOrphanedRoomMedia(prevUrl);
        }
        schedulePersistRooms();
        broadcastRoomState(roomId);
        broadcastRoomsList();
        return;
      }

      if (type === 'room:queue_remove') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const itemId = typeof data.itemId === 'string' ? data.itemId : '';
        if (!roomId || !itemId) return;
        const room = rooms.get(roomId);
        if (!room || !canControlRoom(room, client)) return;
        const removed = room.queue.find((q) => q.id === itemId);
        room.queue = room.queue.filter((q) => q.id !== itemId);
        room.lastActivityAt = Date.now();
        if (removed) cleanupOrphanedRoomMedia(removed.mediaUrl);
        schedulePersistRooms();
        broadcastRoomState(roomId);
        return;
      }

      if (type === 'room:chat') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const text = typeof data.text === 'string' ? data.text.trim().slice(0, 500) : '';
        if (!roomId || !text) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;

        const now = Date.now();
        room.lastActivityAt = now;
        const msg: RoomMessage = {
          id: `msg-${now}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'text',
          text,
          createdAt: now,
        };
        appendRoomMessage(room, msg);
        schedulePersistRooms();
        broadcastToRoom(roomId, { type: 'room:message', roomId, message: msg });
        return;
      }

      if (type === 'room:reaction') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const reaction = typeof data.reaction === 'string' ? data.reaction.trim().slice(0, 8) : '';
        if (!roomId || !reaction) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;

        const now = Date.now();
        room.lastActivityAt = now;
        const msg: RoomMessage = {
          id: `rx-${now}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'reaction',
          reaction,
          createdAt: now,
        };
        appendRoomMessage(room, msg);
        broadcastToRoom(roomId, { type: 'room:reaction', roomId, message: msg });
        return;
      }

      if (type === 'room:invite') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const targetUids = Array.isArray(data.targetUids)
          ? Array.from(
              new Set(
                data.targetUids
                  .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
                  .map((u) => u.trim().slice(0, 128)),
              ),
            ).slice(0, 20)
          : [];
        if (!roomId || targetUids.length === 0) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;

        room.lastActivityAt = Date.now();
        room.invitedUids = Array.from(new Set([...room.invitedUids, ...targetUids])).slice(0, 50);
        for (const target of clients.values()) {
          if (
            target.authenticated &&
            target.socketId !== client.socketId &&
            targetUids.includes(target.uid)
          ) {
            sendJson(target.ws, {
              type: 'invite:received',
              roomId: room.id,
              code: room.code,
              title: room.title,
              hostName: client.displayName,
              sourceType: room.sourceType,
            });
          }
        }
        schedulePersistRooms();
        broadcastRoomState(roomId);
        return;
      }

      if (type === 'room:media_status') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const participant = room.participants.find((p) => p.socketId === client.socketId);
        if (!participant) return;
        if (typeof data.isSharingScreen === 'boolean') {
          participant.isSharingScreen = data.isSharingScreen;
        }
        if (typeof data.isMicOn === 'boolean') {
          participant.isMicOn = data.isMicOn;
        }
        room.lastActivityAt = Date.now();
        broadcastRoomState(roomId);
        return;
      }

      if (type === 'webrtc:signal') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const targetSocketId = typeof data.targetSocketId === 'string' ? data.targetSocketId : '';
        const signalType = typeof data.signalType === 'string' ? data.signalType : '';
        if (!roomId || !targetSocketId || !VALID_SIGNAL_TYPES.has(signalType)) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const senderInRoom = room.participants.some((p) => p.socketId === client.socketId);
        const targetInRoom = room.participants.some((p) => p.socketId === targetSocketId);
        if (!senderInRoom || !targetInRoom) return;

        const targetClient = clients.get(targetSocketId);
        if (!targetClient || !targetClient.authenticated) return;
        sendJson(targetClient.ws, {
          type: 'webrtc:signal',
          roomId,
          fromSocketId: client.socketId,
          fromUid: client.uid,
          fromName: client.displayName,
          signalType,
          kind: data.kind === 'audio' ? 'audio' : 'screen',
          payload: data.payload,
        });
      }
      } catch (err) {
        console.error('[Rocket WS] Message handler error:', err instanceof Error ? err.message : err);
        sendJson(ws, { type: 'error', message: 'Something went wrong in the watch party.' });
      }
    });

    ws.on('close', () => {
      removeClientFromCurrentRoom(client);
      clients.delete(socketId);
    });
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`[Rocket] Server listening on http://${HOST}:${PORT}`);
  });
}

void startServer();
