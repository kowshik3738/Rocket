import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import express from 'express';
import ffmpegStatic from 'ffmpeg-static';
import nodemailer from 'nodemailer';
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

interface LiveChatReplyPreview {
  messageId: string;
  senderUid: string;
  senderName: string;
  text: string;
}

interface RoomMessage {
  id: string;
  senderUid: string;
  senderName: string;
  type: 'text' | 'reaction' | 'system';
  text?: string;
  reaction?: string;
  replyTo?: LiveChatReplyPreview | null;
  reactions?: Record<string, string>;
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
  gameId: string | null;
  authenticated: boolean;
  isAlive: boolean;
  isForeground: boolean;
  lastForegroundPingAt: number;
  activeChatId: string | null;
  activeChatIsGroup: boolean;
}

type GameType = 'tictactoe' | 'connect4' | 'rps' | 'wordguess';
type RpsMove = 'rock' | 'paper' | 'scissors';

interface GamePlayer {
  socketId: string;
  uid: string;
  displayName: string;
  username: string;
  seat: 0 | 1 | -1;
}

interface GameChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  type: 'text' | 'system';
  text: string;
  replyTo?: LiveChatReplyPreview | null;
  reactions?: Record<string, string>;
  createdAt: number;
}

interface RpsRoundRecord {
  round: number;
  p0Move: RpsMove;
  p1Move: RpsMove;
  winnerSeat: 0 | 1 | 'draw';
}

interface ServerGameRoom {
  id: string;
  code: string;
  gameType: GameType;
  title: string;
  hostUid: string;
  hostName: string;
  status: 'waiting' | 'playing' | 'finished';
  players: GamePlayer[];
  scores: [number, number];
  startingSeat: 0 | 1;
  invitedUids: string[];
  messages: GameChatMessage[];
  tictactoe?: {
    board: Array<0 | 1 | null>;
    turnSeat: 0 | 1;
    winnerSeat: 0 | 1 | 'draw' | null;
    winLine: number[] | null;
  };
  connect4?: {
    board: Array<0 | 1 | null>;
    turnSeat: 0 | 1;
    winnerSeat: 0 | 1 | 'draw' | null;
    winCells: number[] | null;
    lastCell: number | null;
  };
  rps?: {
    round: number;
    firstTo: number;
    pending: [RpsMove | null, RpsMove | null];
    lastRound: RpsRoundRecord | null;
    history: RpsRoundRecord[];
    winnerSeat: 0 | 1 | null;
  };
  wordguess?: {
    setterSeat: 0 | 1;
    phase: 'setting' | 'guessing' | 'won' | 'lost';
    secretWord: string;
    hint: string;
    guessedLetters: string[];
    wrongCount: number;
    maxWrong: number;
    winnerSeat: 0 | 1 | null;
  };
  createdAt: number;
  lastActivityAt: number;
  emptySince: number | null;
}

const VALID_GAME_TYPES = new Set<string>(['tictactoe', 'connect4', 'rps', 'wordguess']);
const VALID_RPS_MOVES = new Set<string>(['rock', 'paper', 'scissors']);
const GAME_DEFAULT_TITLES: Record<GameType, string> = {
  tictactoe: 'Tic Tac Toe',
  connect4: 'Connect 4',
  rps: 'Rock Paper Scissors',
  wordguess: 'Word Guess',
};
const WORD_GUESS_BANK: Array<{ word: string; hint: string }> = [
  { word: 'ROCKET', hint: 'Blasts off into orbit' },
  { word: 'GALAXY', hint: 'Billions of stars together' },
  { word: 'COFFEE', hint: 'Morning energy booster' },
  { word: 'GUITAR', hint: 'Six-string instrument' },
  { word: 'PIZZA', hint: 'Cheesy slice night' },
  { word: 'SUNSET', hint: 'Colors at dusk' },
  { word: 'PLANET', hint: 'Orbits a star' },
  { word: 'PUZZLE', hint: 'Pieces that fit together' },
  { word: 'CASTLE', hint: 'Medieval stone fortress' },
  { word: 'LANTERN', hint: 'Portable glowing light' },
  { word: 'DOLPHIN', hint: 'Friendly ocean swimmer' },
  { word: 'THUNDER', hint: 'Follows a flash of lightning' },
  { word: 'COMPASS', hint: 'Points north for explorers' },
  { word: 'POPCORN', hint: 'Classic watch party snack' },
  { word: 'BALLOON', hint: 'Floats up at parties' },
  { word: 'VOYAGE', hint: 'A long exciting journey' },
];
const games = new Map<string, ServerGameRoom>();

type DirectCallKind = 'voice' | 'video';

interface DirectCallServerState {
  id: string;
  kind: DirectCallKind;
  callerUid: string;
  callerName: string;
  callerPhotoUrl: string | null;
  callerSocketId: string;
  calleeUid: string;
  calleeName: string;
  calleeSocketId: string | null;
  status: 'ringing' | 'accepted';
  createdAt: number;
  acceptedAt: number | null;
  ringTimer: NodeJS.Timeout | null;
}

const directCalls = new Map<string, DirectCallServerState>();
const VALID_DIRECT_CALL_SIGNALS = new Set(['offer', 'answer', 'candidate', 'media-state']);

function getAuthenticatedClientsByUid(uid: string): ConnectedClient[] {
  const list: ConnectedClient[] = [];
  for (const c of clients.values()) {
    if (c.authenticated && c.uid === uid) list.push(c);
  }
  return list;
}

function isClientActivelyForeground(c: ConnectedClient): boolean {
  return (
    c.isForeground &&
    c.ws.readyState === WebSocket.OPEN &&
    Date.now() - c.lastForegroundPingAt < 45_000
  );
}

function findActiveCallForUid(uid: string): DirectCallServerState | null {
  for (const call of directCalls.values()) {
    if (call.callerUid === uid || call.calleeUid === uid) return call;
  }
  return null;
}

type DirectCallOutcome = 'completed' | 'missed' | 'declined' | 'cancelled';

function endDirectCall(
  call: DirectCallServerState,
  reason: string,
  notifyAll = true,
  outcomeOverride?: DirectCallOutcome,
) {
  if (call.ringTimer) {
    clearTimeout(call.ringTimer);
    call.ringTimer = null;
  }
  clearDirectCallDisconnectTimer(`caller:${call.id}`);
  clearDirectCallDisconnectTimer(`callee:${call.id}`);
  directCalls.delete(call.id);
  if (!notifyAll) return;

  const endedAt = Date.now();
  const outcome: DirectCallOutcome =
    outcomeOverride || (call.acceptedAt ? 'completed' : 'cancelled');
  const durationSec =
    outcome === 'completed' && call.acceptedAt
      ? Math.max(1, Math.round((endedAt - call.acceptedAt) / 1000))
      : 0;

  const callerClient = clients.get(call.callerSocketId);
  const callerConnected = Boolean(callerClient && callerClient.authenticated);
  const calleeClient = call.calleeSocketId ? clients.get(call.calleeSocketId) : null;
  const calleeConnected = Boolean(calleeClient && calleeClient.authenticated);
  const fallbackCalleeSockets = calleeConnected ? [] : getAuthenticatedClientsByUid(call.calleeUid);
  const logOwnerUid = callerConnected
    ? call.callerUid
    : calleeConnected || fallbackCalleeSockets.length > 0
      ? call.calleeUid
      : '';

  const payload = {
    type: 'call:ended',
    callId: call.id,
    reason,
    kind: call.kind,
    callerUid: call.callerUid,
    calleeUid: call.calleeUid,
    outcome,
    answeredAt: call.acceptedAt,
    endedAt,
    durationSec,
    logOwnerUid,
  };

  if (callerClient && callerClient.authenticated) {
    sendJson(callerClient.ws, payload);
  }
  if (calleeClient && calleeClient.authenticated) {
    sendJson(calleeClient.ws, payload);
  } else {
    for (const c of fallbackCalleeSockets) {
      sendJson(c.ws, payload);
    }
  }

  // Clear active ringing notification/tone on callee's phone when caller cancels or call misses
  if (!call.acceptedAt && FCM_ACCOUNT) {
    void sendFcmToUsers([call.calleeUid], {
      title: '',
      body: '',
      channelId: 'calls',
      priority: 'HIGH',
      ttlSec: 30,
      dataOnly: true,
      data: {
        type: 'call_cancel',
        callId: call.id,
      },
    });
  }

  // Send a missed-call push alert if callee wasn't actively watching in the foreground
  if (outcome === 'missed' && !call.acceptedAt) {
    const calleeHasForeground = getAuthenticatedClientsByUid(call.calleeUid).some((c) =>
      isClientActivelyForeground(c),
    );
    if (!calleeHasForeground) {
      const convId =
        call.callerUid < call.calleeUid
          ? `${call.callerUid}_${call.calleeUid}`
          : `${call.calleeUid}_${call.callerUid}`;
      const hideMissed = isPushContentHiddenForUser(call.calleeUid);
      void sendFcmToUsers([call.calleeUid], {
        title: hideMissed ? 'Rocket' : call.callerName,
        body: hideMissed
          ? 'Content hidden'
          : `Missed ${call.kind === 'video' ? 'video' : 'voice'} call`,
        channelId: 'calls',
        tag: `missed_${call.id}`,
        priority: 'HIGH',
        ttlSec: 3600,
        data: {
          type: 'call',
          subtype: 'missed',
          callId: call.id,
          kind: call.kind,
          callerUid: call.callerUid,
          callerName: hideMissed ? 'Rocket' : call.callerName,
          chatId: convId,
          ...(hideMissed ? { hidden: '1' } : {}),
        },
      });
    }
  }
}

const directCallDisconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearDirectCallDisconnectTimer(key: string) {
  const timer = directCallDisconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    directCallDisconnectTimers.delete(key);
  }
}

function reattachDirectCallsForClient(client: ConnectedClient) {
  for (const call of directCalls.values()) {
    if (call.callerUid === client.uid) {
      clearDirectCallDisconnectTimer(`caller:${call.id}`);
      const oldCaller = clients.get(call.callerSocketId);
      if (!oldCaller || !oldCaller.authenticated) {
        call.callerSocketId = client.socketId;
      }
      if (call.status === 'ringing') {
        sendJson(client.ws, {
          type: 'call:outgoing',
          callId: call.id,
          kind: call.kind,
          peerUid: call.calleeUid,
          peerName: call.calleeName,
          peerPhotoUrl: null,
          startedAt: call.createdAt,
          delivery: getAuthenticatedClientsByUid(call.calleeUid).some((c) =>
            isClientActivelyForeground(c),
          )
            ? 'ringing'
            : 'notifying',
        });
      }
    }
    if (call.calleeUid === client.uid) {
      clearDirectCallDisconnectTimer(`callee:${call.id}`);
      if (call.status === 'ringing') {
        // Re-deliver incoming call when callee socket connects/reconnects during the 45s ring window
        sendJson(client.ws, {
          type: 'call:incoming',
          callId: call.id,
          kind: call.kind,
          peerUid: call.callerUid,
          peerName: call.callerName,
          peerPhotoUrl: call.callerPhotoUrl,
          startedAt: call.createdAt,
        });
      } else if (call.status === 'accepted') {
        const oldCallee = call.calleeSocketId ? clients.get(call.calleeSocketId) : null;
        if (!oldCallee || !oldCallee.authenticated) {
          call.calleeSocketId = client.socketId;
        }
      }
    }
  }
}

function cleanupDirectCallsForSocket(client: ConnectedClient) {
  for (const call of Array.from(directCalls.values())) {
    if (call.callerSocketId === client.socketId) {
      // Allow a 15s reconnect grace period so brief mobile Wi-Fi/background blips don't drop a live call
      const key = `caller:${call.id}`;
      clearDirectCallDisconnectTimer(key);
      const timer = setTimeout(() => {
        directCallDisconnectTimers.delete(key);
        const live = directCalls.get(call.id);
        if (!live) return;
        const stillOnline = getAuthenticatedClientsByUid(live.callerUid)[0];
        if (stillOnline) {
          live.callerSocketId = stillOnline.socketId;
          return;
        }
        endDirectCall(
          live,
          live.status === 'accepted' ? 'Call ended' : 'Call cancelled',
          true,
          live.status === 'accepted' ? 'completed' : 'cancelled',
        );
      }, 15000);
      directCallDisconnectTimers.set(key, timer);
      continue;
    }
    if (call.calleeSocketId === client.socketId && call.status === 'accepted') {
      const key = `callee:${call.id}`;
      clearDirectCallDisconnectTimer(key);
      const timer = setTimeout(() => {
        directCallDisconnectTimers.delete(key);
        const live = directCalls.get(call.id);
        if (!live) return;
        const stillOnline = getAuthenticatedClientsByUid(live.calleeUid)[0];
        if (stillOnline) {
          live.calleeSocketId = stillOnline.socketId;
          return;
        }
        endDirectCall(live, 'Call ended', true, 'completed');
      }, 15000);
      directCallDisconnectTimers.set(key, timer);
      continue;
    }
    // Keep ringing calls alive when a callee socket drops (e.g. Android background/reconnect);
    // the 45-second ringTimer or caller cancel will end it if the callee never returns.
  }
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
const VIDEO_UPLOAD_DIR = path.join(MEDIA_DIR, '.uploads');
fs.mkdirSync(VIDEO_UPLOAD_DIR, { recursive: true });
const MAX_LOCAL_VIDEO_BYTES = 200 * 1024 * 1024;
const PENDING_UPLOAD_TTL_MS = 30 * 60_000;
const SUBTITLES_DIR = path.resolve(os.tmpdir(), 'rocket-together-subtitles');
fs.mkdirSync(SUBTITLES_DIR, { recursive: true });
const CHAT_FILES_DIR = path.resolve(os.tmpdir(), 'rocket-chat-files');
fs.mkdirSync(CHAT_FILES_DIR, { recursive: true });
const CHAT_REGISTRY_PATH = path.join(CHAT_FILES_DIR, 'registry.json');
const ROOMS_STATE_PATH = path.join(MEDIA_DIR, 'rooms.json');

const EMPTY_ROOM_TTL_MS = 10 * 60_000;
const INACTIVE_ROOM_TTL_MS = 6 * 60 * 60_000;
const ROOM_SWEEP_INTERVAL_MS = 60_000;
const WS_HEARTBEAT_INTERVAL_MS = 45_000;

function loadFirebaseConfig(): { projectId: string; apiKey: string } {
  let projectId = '';
  let apiKey = '';
  const candidates = ['rocket-firebase-config.json', 'firebase-applet-config.json'];
  for (const filename of candidates) {
    if (projectId && apiKey) break;
    try {
      const cfgPath = path.resolve(process.cwd(), filename);
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
          projectId?: unknown;
          apiKey?: unknown;
        };
        if (!projectId && typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
          projectId = parsed.projectId.trim();
        }
        if (!apiKey && typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
          apiKey = parsed.apiKey.trim();
        }
      }
    } catch {
      // ignore invalid config file
    }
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

const lockedUserUids = new Set<string>();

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
  if (lockedUserUids.has(result.user.uid) && !isAdminAuthUser(result.user)) {
    res.status(403).json({
      error: 'Your account has been locked by the app admin. Contact rocketapp.contact@gmail.com for help.',
      reason: 'account_locked',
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

// ==================== ZERO-COST FCM HTTP v1 PUSH NOTIFICATIONS ====================
const PUSH_DATA_DIR = (process.env.ROCKET_DATA_DIR || '').trim()
  ? path.resolve(process.env.ROCKET_DATA_DIR!.trim())
  : path.resolve(os.tmpdir(), 'rocket-push');
fs.mkdirSync(PUSH_DATA_DIR, { recursive: true });
const PUSH_TOKENS_PATH = path.join(PUSH_DATA_DIR, 'tokens.json');

interface StoredPushDevice {
  deviceId: string;
  token: string;
  platform: 'android' | 'ios' | 'web';
  updatedAt: number;
}

const pushTokensByUid = new Map<string, StoredPushDevice[]>();

function loadPushTokens() {
  try {
    if (!fs.existsSync(PUSH_TOKENS_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(PUSH_TOKENS_PATH, 'utf8')) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return;
    for (const [uid, list] of Object.entries(raw)) {
      if (!Array.isArray(list)) continue;
      const clean: StoredPushDevice[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const d = item as Partial<StoredPushDevice>;
        if (
          typeof d.deviceId === 'string' &&
          typeof d.token === 'string' &&
          d.deviceId.length > 0 &&
          d.token.length > 0
        ) {
          clean.push({
            deviceId: d.deviceId.slice(0, 160),
            token: d.token.slice(0, 4096),
            platform: d.platform === 'ios' ? 'ios' : d.platform === 'web' ? 'web' : 'android',
            updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : Date.now(),
          });
        }
      }
      if (clean.length > 0) pushTokensByUid.set(uid, clean.slice(0, 10));
    }
  } catch {
    // ignore corrupt push token registry
  }
}

function persistPushTokens() {
  const obj: Record<string, StoredPushDevice[]> = {};
  for (const [uid, list] of pushTokensByUid.entries()) {
    if (list.length > 0) obj[uid] = list;
  }
  writeJsonAtomic(PUSH_TOKENS_PATH, obj);
}

loadPushTokens();

const PUSH_PREFS_PATH = path.join(PUSH_DATA_DIR, 'prefs.json');
const userPushHideContent = new Map<string, boolean>();

function loadPushPrefs() {
  try {
    if (!fs.existsSync(PUSH_PREFS_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(PUSH_PREFS_PATH, 'utf8')) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return;
    for (const [uid, val] of Object.entries(raw)) {
      if (val === true) userPushHideContent.set(uid, true);
    }
  } catch {
    // ignore corrupt push prefs
  }
}

function persistPushPrefs() {
  const obj: Record<string, boolean> = {};
  for (const [uid, val] of userPushHideContent.entries()) {
    if (val) obj[uid] = true;
  }
  writeJsonAtomic(PUSH_PREFS_PATH, obj);
}

function isPushContentHiddenForUser(uid: string): boolean {
  return Boolean(userPushHideContent.get(uid));
}

loadPushPrefs();

function upsertPushToken(
  uid: string,
  deviceId: string,
  token: string,
  platform: 'android' | 'ios' | 'web',
) {
  const existing = pushTokensByUid.get(uid) || [];
  const filtered = existing.filter((d) => d.deviceId !== deviceId && d.token !== token);
  filtered.unshift({ deviceId, token, platform, updatedAt: Date.now() });
  pushTokensByUid.set(uid, filtered.slice(0, 10));
  persistPushTokens();
}

function removePushDevice(uid: string, deviceId: string) {
  const existing = pushTokensByUid.get(uid);
  if (!existing) return;
  const next = existing.filter((d) => d.deviceId !== deviceId);
  if (next.length > 0) {
    pushTokensByUid.set(uid, next);
  } else {
    pushTokensByUid.delete(uid);
  }
  persistPushTokens();
}

function removeInvalidPushToken(uid: string, token: string) {
  const existing = pushTokensByUid.get(uid);
  if (!existing) return;
  const next = existing.filter((d) => d.token !== token);
  if (next.length === existing.length) return;
  if (next.length > 0) {
    pushTokensByUid.set(uid, next);
  } else {
    pushTokensByUid.delete(uid);
  }
  persistPushTokens();
}

function getPushTokenCountForUid(uid: string): number {
  return (pushTokensByUid.get(uid) || []).length;
}

const firestorePushSyncAt = new Map<string, number>();

interface FcmServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

function loadFcmServiceAccount(): FcmServiceAccount | null {
  let rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_KEY || process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    if (!rawJson.startsWith('{') && /^[A-Za-z0-9+/=\s]+$/.test(rawJson)) {
      try {
        const decoded = Buffer.from(rawJson.replace(/\s+/g, ''), 'base64').toString('utf8');
        if (decoded.trim().startsWith('{')) {
          rawJson = decoded.trim();
        }
      } catch {
        // keep rawJson
      }
    }
    try {
      const parsed = JSON.parse(rawJson) as {
        project_id?: unknown;
        client_email?: unknown;
        private_key?: unknown;
      };
      const projectId =
        (typeof parsed.project_id === 'string' && parsed.project_id.trim()) || FIREBASE_PROJECT_ID;
      const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
      const privateKey =
        typeof parsed.private_key === 'string' ? parsed.private_key.replace(/\\n/g, '\n').trim() : '';
      if (projectId && clientEmail && privateKey.includes('PRIVATE KEY')) {
        return { projectId, clientEmail, privateKey };
      }
    } catch {
      console.warn('[Rocket Push] Invalid service account JSON in FIREBASE_SERVICE_ACCOUNT_KEY / FIREBASE_SERVICE_ACCOUNT_JSON');
    }
  }
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim() || FIREBASE_PROJECT_ID;
  if (projectId && clientEmail && privateKey.includes('PRIVATE KEY')) {
    return { projectId, clientEmail, privateKey };
  }
  return null;
}

const FCM_ACCOUNT = loadFcmServiceAccount();
if (FCM_ACCOUNT) {
  console.log(`[Rocket Push] FCM enabled for project: ${FCM_ACCOUNT.projectId}`);
} else {
  console.log(
    '[Rocket Push] FCM disabled (set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY on server)',
  );
}
let fcmAccessToken = '';
let fcmAccessTokenExpiresAt = 0;
let fcmTokenPromise: Promise<string | null> | null = null;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getFcmAccessToken(): Promise<string | null> {
  if (!FCM_ACCOUNT) return null;
  if (fcmAccessToken && Date.now() < fcmAccessTokenExpiresAt - 60_000) {
    return fcmAccessToken;
  }
  if (fcmTokenPromise) return fcmTokenPromise;

  fcmTokenPromise = (async () => {
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const claimSet = base64UrlEncode(
        JSON.stringify({
          iss: FCM_ACCOUNT.clientEmail,
          scope:
            'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
          aud: 'https://oauth2.googleapis.com/token',
          iat: nowSec,
          exp: nowSec + 3600,
        }),
      );
      const unsigned = `${header}.${claimSet}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(unsigned);
      signer.end();
      const signature = base64UrlEncode(signer.sign(FCM_ACCOUNT.privateKey));
      const assertion = `${unsigned}.${signature}`;

      const resp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
      });
      if (!resp.ok) {
        console.warn('[Rocket Push] OAuth token exchange failed:', resp.status);
        return null;
      }
      const data = (await resp.json()) as { access_token?: unknown; expires_in?: unknown };
      if (typeof data.access_token !== 'string' || !data.access_token) return null;
      const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
      fcmAccessToken = data.access_token;
      fcmAccessTokenExpiresAt = Date.now() + expiresInSec * 1000;
      return fcmAccessToken;
    } catch (err) {
      console.warn('[Rocket Push] Failed to mint access token:', err instanceof Error ? err.message : err);
      return null;
    } finally {
      fcmTokenPromise = null;
    }
  })();

  return fcmTokenPromise;
}

// ==================== EMAIL OTP & UNIFIED USERNAME/GOOGLE AUTH ====================
const AUTH_INDEX_PATH = path.join(PUSH_DATA_DIR, 'auth-index.json');
const OTP_SECRET = (process.env.OTP_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const OTP_TTL_MS = 10 * 60_000;
const OTP_RESEND_COOLDOWN_MS = 45_000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RATE_WINDOW_MS = 15 * 60_000;
const EMAIL_VERIFY_TOKEN_TTL_MS = 10 * 60_000;
const SIGNIN_RATE_WINDOW_MS = 5 * 60_000;

interface AuthIndexEntry {
  uid: string;
  email: string;
  usernameLower: string;
  updatedAt: number;
}

interface PendingEmailOtp {
  email: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
  sendTimestamps: number[];
}

const authIndexByUsername = new Map<string, AuthIndexEntry>();
const pendingEmailOtps = new Map<string, PendingEmailOtp>();
const otpIpTimestamps = new Map<string, number[]>();
const signinRateBuckets = new Map<string, number[]>();

let identityAccessToken = '';
let identityAccessTokenExpiresAt = 0;

function loadAuthIndex() {
  try {
    if (!fs.existsSync(AUTH_INDEX_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(AUTH_INDEX_PATH, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const entry = v as Partial<AuthIndexEntry>;
      const usernameLower = k.trim().toLowerCase();
      if (
        /^[a-z0-9_.]{3,24}$/.test(usernameLower) &&
        typeof entry.uid === 'string' &&
        typeof entry.email === 'string' &&
        entry.email.includes('@')
      ) {
        authIndexByUsername.set(usernameLower, {
          uid: entry.uid,
          email: entry.email.toLowerCase(),
          usernameLower,
          updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
        });
      }
    }
  } catch {
    // ignore corrupt cache file
  }
}
loadAuthIndex();

function persistAuthIndex() {
  const out: Record<string, AuthIndexEntry> = {};
  for (const [k, v] of authIndexByUsername.entries()) {
    out[k] = v;
  }
  writeJsonAtomic(AUTH_INDEX_PATH, out);
}

// ==================== SERVER-ONLY APP LOCK STATE & ADMIN OPTIONS ====================
const PUBLIC_CONTACT_EMAIL = 'rocketapp.contact@gmail.com';
const ADMIN_EMAILS = new Set(
  (process.env.ROCKET_ADMIN_EMAILS || 'kkowshikreddy19@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

function isAdminAuthUser(user?: VerifiedFirebaseUser): boolean {
  return Boolean(user?.email && ADMIN_EMAILS.has(user.email.trim().toLowerCase()));
}

function isAdminEmailString(email?: string): boolean {
  return Boolean(email && ADMIN_EMAILS.has(email.trim().toLowerCase()));
}

interface AppLockStateRecord {
  uid: string;
  email: string;
  displayName: string;
  username: string;
  enabled: boolean;
  pinLength: 4 | 6;
  resetVersion: number;
  adminResetAt: number;
  resetRequested: boolean;
  resetRequestedAt: number;
  accountLocked?: boolean;
  accountLockedReason?: string;
  accountLockedAt?: number;
  updatedAt: number;
}

const APP_LOCK_STATE_PATH = path.join(PUSH_DATA_DIR, 'app-lock-state.json');
const appLockStates = new Map<string, AppLockStateRecord>();
let appLockFirestoreLoaded = false;

function loadAppLockStates() {
  try {
    if (!fs.existsSync(APP_LOCK_STATE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(APP_LOCK_STATE_PATH, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object') return;
    for (const [uid, entry] of Object.entries(raw as Record<string, Partial<AppLockStateRecord>>)) {
      if (!uid || !entry || typeof entry !== 'object') continue;
      const accountLocked = Boolean(entry.accountLocked);
      appLockStates.set(uid, {
        uid,
        email: typeof entry.email === 'string' ? entry.email : '',
        displayName: typeof entry.displayName === 'string' ? entry.displayName : '',
        username: typeof entry.username === 'string' ? entry.username : '',
        enabled: Boolean(entry.enabled),
        pinLength: entry.pinLength === 6 ? 6 : 4,
        resetVersion:
          typeof entry.resetVersion === 'number' && Number.isFinite(entry.resetVersion)
            ? entry.resetVersion
            : 0,
        adminResetAt:
          typeof entry.adminResetAt === 'number' && Number.isFinite(entry.adminResetAt)
            ? entry.adminResetAt
            : 0,
        resetRequested: Boolean(entry.resetRequested),
        resetRequestedAt:
          typeof entry.resetRequestedAt === 'number' && Number.isFinite(entry.resetRequestedAt)
            ? entry.resetRequestedAt
            : 0,
        accountLocked,
        accountLockedReason: typeof entry.accountLockedReason === 'string' ? entry.accountLockedReason : '',
        accountLockedAt:
          typeof entry.accountLockedAt === 'number' && Number.isFinite(entry.accountLockedAt)
            ? entry.accountLockedAt
            : 0,
        updatedAt:
          typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)
            ? entry.updatedAt
            : Date.now(),
      });
      if (accountLocked) {
        lockedUserUids.add(uid);
      } else {
        lockedUserUids.delete(uid);
      }
    }
  } catch {
    // ignore corrupt cache
  }
}
loadAppLockStates();

function persistAppLockStates() {
  const out: Record<string, AppLockStateRecord> = {};
  for (const [k, v] of appLockStates.entries()) out[k] = v;
  writeJsonAtomic(APP_LOCK_STATE_PATH, out);
}

async function fetchAppLockStateFromFirestore(uid: string): Promise<AppLockStateRecord | null> {
  if (!FCM_ACCOUNT) return null;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return null;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/appLockStates/${encodeURIComponent(uid)}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      fields?: Record<
        string,
        { stringValue?: string; booleanValue?: boolean; integerValue?: string }
      >;
    };
    const f = data.fields || {};
    const rec: AppLockStateRecord = {
      uid,
      email: f.email?.stringValue || '',
      displayName: f.displayName?.stringValue || '',
      username: f.username?.stringValue || '',
      enabled: Boolean(f.enabled?.booleanValue),
      pinLength: Number(f.pinLength?.integerValue) === 6 ? 6 : 4,
      resetVersion: Number(f.resetVersion?.integerValue) || 0,
      adminResetAt: Number(f.adminResetAt?.integerValue) || 0,
      resetRequested: Boolean(f.resetRequested?.booleanValue),
      resetRequestedAt: Number(f.resetRequestedAt?.integerValue) || 0,
      accountLocked: Boolean(f.accountLocked?.booleanValue),
      accountLockedReason: f.accountLockedReason?.stringValue || '',
      accountLockedAt: Number(f.accountLockedAt?.integerValue) || 0,
      updatedAt: Number(f.updatedAt?.integerValue) || Date.now(),
    };
    appLockStates.set(uid, rec);
    if (rec.accountLocked) lockedUserUids.add(uid);
    else lockedUserUids.delete(uid);
    persistAppLockStates();
    return rec;
  } catch {
    return null;
  }
}

async function persistAppLockStateRecord(rec: AppLockStateRecord): Promise<void> {
  appLockStates.set(rec.uid, rec);
  if (rec.accountLocked) lockedUserUids.add(rec.uid);
  else lockedUserUids.delete(rec.uid);
  persistAppLockStates();
  if (!FCM_ACCOUNT) return;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/appLockStates/${encodeURIComponent(rec.uid)}`;
    await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          uid: { stringValue: rec.uid },
          email: { stringValue: rec.email },
          displayName: { stringValue: rec.displayName },
          username: { stringValue: rec.username },
          enabled: { booleanValue: rec.enabled },
          pinLength: { integerValue: String(rec.pinLength) },
          resetVersion: { integerValue: String(rec.resetVersion) },
          adminResetAt: { integerValue: String(rec.adminResetAt) },
          resetRequested: { booleanValue: rec.resetRequested },
          resetRequestedAt: { integerValue: String(rec.resetRequestedAt) },
          accountLocked: { booleanValue: Boolean(rec.accountLocked) },
          accountLockedReason: { stringValue: rec.accountLockedReason || '' },
          accountLockedAt: { integerValue: String(rec.accountLockedAt || 0) },
          updatedAt: { integerValue: String(rec.updatedAt) },
        },
      }),
    });
  } catch {
    // keep local persisted copy
  }
}

async function loadAllAppLockStatesFromFirestore(): Promise<void> {
  if (appLockFirestoreLoaded || !FCM_ACCOUNT) return;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/appLockStates?pageSize=300`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as {
      documents?: Array<{
        name?: string;
        fields?: Record<
          string,
          { stringValue?: string; booleanValue?: boolean; integerValue?: string }
        >;
      }>;
    };
    for (const docItem of data.documents || []) {
      const uid = (docItem.name || '').split('/').pop() || '';
      if (!uid) continue;
      const f = docItem.fields || {};
      const remoteUpdated = Number(f.updatedAt?.integerValue) || 0;
      const existing = appLockStates.get(uid);
      if (!existing || remoteUpdated >= existing.updatedAt) {
        const accountLocked = Boolean(f.accountLocked?.booleanValue);
        appLockStates.set(uid, {
          uid,
          email: f.email?.stringValue || existing?.email || '',
          displayName: f.displayName?.stringValue || existing?.displayName || '',
          username: f.username?.stringValue || existing?.username || '',
          enabled: Boolean(f.enabled?.booleanValue),
          pinLength: Number(f.pinLength?.integerValue) === 6 ? 6 : 4,
          resetVersion: Number(f.resetVersion?.integerValue) || 0,
          adminResetAt: Number(f.adminResetAt?.integerValue) || 0,
          resetRequested: Boolean(f.resetRequested?.booleanValue),
          resetRequestedAt: Number(f.resetRequestedAt?.integerValue) || 0,
          accountLocked,
          accountLockedReason: f.accountLockedReason?.stringValue || '',
          accountLockedAt: Number(f.accountLockedAt?.integerValue) || 0,
          updatedAt: remoteUpdated || Date.now(),
        });
        if (accountLocked) lockedUserUids.add(uid);
        else lockedUserUids.delete(uid);
      }
    }
    appLockFirestoreLoaded = true;
    persistAppLockStates();
  } catch {
    // ignore transient Firestore read failure
  }
}

interface AdminFirebaseUserRaw {
  localId?: string;
  email?: string;
  displayName?: string;
  photoUrl?: string;
  disabled?: boolean;
  createdAt?: string;
  lastLoginAt?: string;
  providerUserInfo?: Array<{ providerId?: string }>;
}

async function fetchAllFirebaseAuthUsers(): Promise<AdminFirebaseUserRaw[]> {
  if (!FCM_ACCOUNT) return [];
  const accessToken = await getIdentityAccessToken();
  if (!accessToken) return [];
  const out: AdminFirebaseUserRaw[] = [];
  let pageToken = '';
  for (let page = 0; page < 5; page++) {
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/accounts:batchGet?maxResults=500${pageToken ? `&nextPageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) break;
    const data = (await resp.json().catch(() => ({}))) as {
      users?: AdminFirebaseUserRaw[];
      nextPageToken?: string;
    };
    if (Array.isArray(data.users)) out.push(...data.users);
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return out;
}

async function lookupFirebaseAuthUserByUid(uid: string): Promise<AdminFirebaseUserRaw | null> {
  if (!FCM_ACCOUNT || !uid) return null;
  const accessToken = await getIdentityAccessToken();
  if (!accessToken) return null;
  try {
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/accounts:lookup`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ localId: [uid] }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => ({}))) as { users?: AdminFirebaseUserRaw[] };
    return data.users?.[0] || null;
  } catch {
    return null;
  }
}

async function fetchFirestoreUsersProfileMap(): Promise<
  Map<string, { displayName: string; username: string; photoUrl: string }>
> {
  const map = new Map<string, { displayName: string; username: string; photoUrl: string }>();
  if (!FCM_ACCOUNT) return map;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return map;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/users?pageSize=500`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return map;
    const data = (await resp.json().catch(() => ({}))) as {
      documents?: Array<{
        name?: string;
        fields?: Record<string, { stringValue?: string }>;
      }>;
    };
    for (const docItem of data.documents || []) {
      const uid = (docItem.name || '').split('/').pop() || '';
      if (!uid) continue;
      const f = docItem.fields || {};
      map.set(uid, {
        displayName: f.displayName?.stringValue || '',
        username: f.username?.stringValue || '',
        photoUrl: f.photoUrl?.stringValue || '',
      });
    }
  } catch {
    // non-fatal
  }
  return map;
}

async function deleteFirestoreDocument(collectionName: string, docId: string): Promise<void> {
  if (!FCM_ACCOUNT || !docId) return;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    // ignore missing doc or transient errors
  }
}

function isValidRealEmail(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  if (clean.length < 5 || clean.length > 254) return false;
  if (clean.endsWith('@users.rocket.app')) return false;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    clean,
  );
}

function normalizeHandle(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, 24);
}

function escapeEmailHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hashOtpCode(email: string, code: string): string {
  return crypto.createHmac('sha256', OTP_SECRET).update(`${email}:${code}`).digest('hex');
}

function safeHexEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function signEmailVerifyToken(email: string): string {
  const payload = base64UrlEncode(
    JSON.stringify({
      email: email.toLowerCase(),
      purpose: 'signup',
      exp: Date.now() + EMAIL_VERIFY_TOKEN_TTL_MS,
    }),
  );
  const sig = crypto.createHmac('sha256', OTP_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyEmailVerifyToken(token: string, expectedEmail: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', OTP_SECRET).update(payload).digest('base64url');
  if (!safeHexEqual(sig, expectedSig)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: string;
      purpose?: string;
      exp?: number;
    };
    return (
      parsed.purpose === 'signup' &&
      typeof parsed.exp === 'number' &&
      Date.now() < parsed.exp &&
      typeof parsed.email === 'string' &&
      parsed.email.toLowerCase() === expectedEmail.toLowerCase()
    );
  } catch {
    return false;
  }
}

function getClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkRateBucket(map: Map<string, number[]>, key: string, maxCount: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= maxCount) {
    map.set(key, list);
    return false;
  }
  list.push(now);
  map.set(key, list);
  return true;
}

function isEmailOtpConfigured(): boolean {
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  if (smtpUser && smtpPass) return true;
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  return resendKey.startsWith('re_');
}

async function sendVerificationOtpEmail(toEmail: string, code: string): Promise<void> {
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const fromHeader = (process.env.EMAIL_FROM || '').trim();
  const safeCode = escapeEmailHtml(code);
  const subject = `${code} is your Rocket verification code`;
  const text = `Your Rocket email verification code is: ${code}\n\nThis code expires in 10 minutes. If you didn't request this, you can safely ignore this email.`;
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 440px; margin: 0 auto; padding: 28px; background: #0d111a; color: #f8fafc; border-radius: 18px; border: 1px solid #1e293b;">
      <div style="font-size: 20px; font-weight: 800; color: #a78bfa; margin-bottom: 12px;">Rocket</div>
      <div style="font-size: 16px; font-weight: 700; margin-bottom: 8px;">Verify your email address</div>
      <div style="font-size: 13px; color: #94a3b8; line-height: 1.5; margin-bottom: 20px;">
        Enter this 6-digit code in Rocket to finish creating your account. It expires in 10 minutes.
      </div>
      <div style="font-size: 32px; font-weight: 900; letter-spacing: 8px; text-align: center; padding: 16px; background: #161d2e; border-radius: 12px; color: #ffffff; border: 1px solid #334155;">
        ${safeCode}
      </div>
      <div style="font-size: 11px; color: #64748b; margin-top: 18px;">
        If you didn't request this code, you can safely ignore this email.
      </div>
    </div>
  `;

  if (smtpUser && smtpPass) {
    const smtpHost = (process.env.SMTP_HOST || '').trim() || 'smtp.gmail.com';
    const smtpPort = Number(process.env.SMTP_PORT) || 465;
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass.replace(/\s+/g, ''),
      },
    });
    await transporter.sendMail({
      from: fromHeader || `Rocket <${smtpUser}>`,
      to: toEmail,
      subject,
      text,
      html,
    });
    return;
  }

  if (resendKey.startsWith('re_')) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromHeader || 'Rocket <onboarding@resend.dev>',
        to: [toEmail],
        subject,
        text,
        html,
      }),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      console.error('[Rocket Auth OTP] Resend error:', resp.status, body.slice(0, 200));
      throw new Error('Could not send verification email right now. Please try again in a moment.');
    }
    return;
  }

  throw new Error('EMAIL_OTP_NOT_CONFIGURED');
}

async function getIdentityAccessToken(): Promise<string | null> {
  if (!FCM_ACCOUNT) return null;
  if (identityAccessToken && Date.now() < identityAccessTokenExpiresAt - 60_000) {
    return identityAccessToken;
  }
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimSet = base64UrlEncode(
      JSON.stringify({
        iss: FCM_ACCOUNT.clientEmail,
        scope: 'https://www.googleapis.com/auth/identitytoolkit',
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    );
    const unsigned = `${header}.${claimSet}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signature = base64UrlEncode(signer.sign(FCM_ACCOUNT.privateKey));
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    identityAccessToken = data.access_token;
    identityAccessTokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
    return identityAccessToken;
  } catch {
    return null;
  }
}

async function markFirebaseEmailVerified(uid: string): Promise<void> {
  if (!FCM_ACCOUNT || !uid) return;
  const accessToken = await getIdentityAccessToken();
  if (!accessToken) return;
  try {
    await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
        FCM_ACCOUNT.projectId,
      )}/accounts:update`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          localId: uid,
          emailVerified: true,
        }),
      },
    );
  } catch {
    // non-fatal
  }
}

async function lookupAuthIndex(usernameLower: string): Promise<AuthIndexEntry | null> {
  const cached = authIndexByUsername.get(usernameLower);
  if (cached) return cached;
  if (!FCM_ACCOUNT) return null;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return null;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/authIndex/${encodeURIComponent(usernameLower)}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      fields?: {
        uid?: { stringValue?: string };
        email?: { stringValue?: string };
      };
    };
    const uid = data.fields?.uid?.stringValue?.trim() || '';
    const email = data.fields?.email?.stringValue?.trim().toLowerCase() || '';
    if (!uid || !email) return null;
    const entry: AuthIndexEntry = { uid, email, usernameLower, updatedAt: Date.now() };
    authIndexByUsername.set(usernameLower, entry);
    persistAuthIndex();
    return entry;
  } catch {
    return null;
  }
}

async function isUsernameTakenOnFirestore(usernameLower: string): Promise<boolean> {
  const existing = authIndexByUsername.get(usernameLower);
  if (existing) return true;
  if (!FCM_ACCOUNT) return false;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return false;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/usernames/${encodeURIComponent(usernameLower)}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function persistAuthIndexEntry(entry: AuthIndexEntry, previousUsernameLower?: string): Promise<void> {
  authIndexByUsername.set(entry.usernameLower, entry);
  if (previousUsernameLower && previousUsernameLower !== entry.usernameLower) {
    const prev = authIndexByUsername.get(previousUsernameLower);
    if (prev && prev.uid === entry.uid) {
      authIndexByUsername.delete(previousUsernameLower);
    }
  }
  persistAuthIndex();

  if (!FCM_ACCOUNT) return;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/authIndex/${encodeURIComponent(entry.usernameLower)}`;
    await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          uid: { stringValue: entry.uid },
          email: { stringValue: entry.email },
          usernameLower: { stringValue: entry.usernameLower },
          updatedAt: { integerValue: String(entry.updatedAt) },
        },
      }),
    });
    if (previousUsernameLower && previousUsernameLower !== entry.usernameLower) {
      const prevUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FCM_ACCOUNT.projectId,
      )}/databases/(default)/documents/authIndex/${encodeURIComponent(previousUsernameLower)}`;
      const prevResp = await fetch(prevUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (prevResp.ok) {
        const prevDoc = (await prevResp.json()) as { fields?: { uid?: { stringValue?: string } } };
        if (prevDoc.fields?.uid?.stringValue === entry.uid) {
          await fetch(prevUrl, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${accessToken}` },
          });
        }
      }
    }
  } catch {
    // non-fatal mirror failure; local index already saved
  }
}

async function verifyFirebasePassword(email: string, password: string): Promise<boolean> {
  if (!FIREBASE_API_KEY) return false;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(
        FIREBASE_API_KEY,
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: false }),
      },
    );
    return resp.ok;
  } catch {
    return false;
  }
}

async function hydratePushTokensFromFirestore(
  uid: string,
  force = false,
): Promise<StoredPushDevice[]> {
  const cached = pushTokensByUid.get(uid) || [];
  const lastSync = firestorePushSyncAt.get(uid) || 0;
  if (!FCM_ACCOUNT || !uid) return cached;
  if (!force && cached.length > 0 && Date.now() - lastSync < 60_000) return cached;
  if (!force && Date.now() - lastSync < 15_000) return cached;

  firestorePushSyncAt.set(uid, Date.now());
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return cached;

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/users/${encodeURIComponent(uid)}/pushTokens?pageSize=10`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return cached;
    const payload = (await resp.json()) as {
      documents?: Array<{
        name?: string;
        fields?: {
          token?: { stringValue?: string };
          platform?: { stringValue?: string };
        };
      }>;
    };
    const docs = Array.isArray(payload.documents) ? payload.documents : [];
    let merged = [...cached];
    let changed = false;
    for (const d of docs) {
      const token = d.fields?.token?.stringValue?.trim() || '';
      if (!token) continue;
      const docNameParts = (d.name || '').split('/');
      const deviceId = docNameParts[docNameParts.length - 1] || `fs_${token.slice(0, 12)}`;
      const rawPlatform = d.fields?.platform?.stringValue || 'android';
      const platform: 'android' | 'ios' | 'web' =
        rawPlatform === 'ios' ? 'ios' : rawPlatform === 'web' ? 'web' : 'android';
      const existing = merged.find((item) => item.token === token || item.deviceId === deviceId);
      if (!existing) {
        merged.unshift({ deviceId, token, platform, updatedAt: Date.now() });
        changed = true;
      }
    }
    if (changed) {
      merged = merged.slice(0, 10);
      pushTokensByUid.set(uid, merged);
      persistPushTokens();
    }
    return merged;
  } catch (err) {
    console.warn('[Rocket Push] Firestore token sync skipped:', err instanceof Error ? err.message : err);
    return cached;
  }
}

async function mirrorPushTokenToFirestore(uid: string, device: StoredPushDevice): Promise<void> {
  if (!FCM_ACCOUNT || !uid || !device.deviceId || !device.token) return;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FCM_ACCOUNT.projectId,
    )}/databases/(default)/documents/users/${encodeURIComponent(
      uid,
    )}/pushTokens/${encodeURIComponent(device.deviceId)}?updateMask.fieldPaths=token&updateMask.fieldPaths=platform&updateMask.fieldPaths=updatedAt`;
    await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          token: { stringValue: device.token },
          platform: { stringValue: device.platform },
          updatedAt: { timestampValue: new Date().toISOString() },
        },
      }),
    });
  } catch {
    // non-fatal mirror failure; local registry still holds token
  }
}

function getCallActionHmacSecret(): string {
  return FCM_ACCOUNT?.privateKey || FIREBASE_PROJECT_ID || 'rocket-call-fallback';
}

function signCallDeclineToken(callId: string, calleeUid: string): string {
  return crypto
    .createHmac('sha256', getCallActionHmacSecret())
    .update(`${callId}:${calleeUid}`)
    .digest('hex')
    .slice(0, 32);
}

function verifyCallDeclineToken(callId: string, calleeUid: string, sig: string): boolean {
  if (!callId || !calleeUid || !sig) return false;
  const expected = signCallDeclineToken(callId, calleeUid);
  if (expected.length !== sig.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

interface FcmPushPayload {
  title: string;
  body: string;
  channelId: 'messages' | 'calls';
  tag?: string;
  priority?: 'HIGH' | 'NORMAL';
  ttlSec?: number;
  dataOnly?: boolean;
  isPrivate?: boolean;
  data: Record<string, string>;
}

async function sendFcmToUsers(uids: string[], payload: FcmPushPayload): Promise<number> {
  if (!FCM_ACCOUNT || uids.length === 0) return 0;
  const accessToken = await getFcmAccessToken();
  if (!accessToken) return 0;

  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(FCM_ACCOUNT.projectId)}/messages:send`;
  const uniqueUids = Array.from(new Set(uids.filter(Boolean)));
  await Promise.all(uniqueUids.map((uid) => hydratePushTokensFromFirestore(uid)));
  let sentCount = 0;

  await Promise.all(
    uniqueUids.flatMap((uid) => {
      const devices = pushTokensByUid.get(uid) || [];
      return devices.map(async (device) => {
        try {
          const messageBody: Record<string, unknown> = {
            token: device.token,
            data: payload.data,
            android: payload.dataOnly
              ? {
                  priority: payload.priority || 'HIGH',
                  ttl: `${Math.max(10, Math.min(86400, payload.ttlSec || 45))}s`,
                }
              : {
                  priority: payload.priority || 'HIGH',
                  ttl: `${Math.max(10, Math.min(86400, payload.ttlSec || 3600))}s`,
                  notification: {
                    channel_id: payload.channelId,
                    sound: 'default',
                    color: '#7052FF',
                    default_vibrate_timings: true,
                    notification_priority: 'PRIORITY_HIGH',
                    visibility: payload.isPrivate ? 'PRIVATE' : 'PUBLIC',
                    ...(payload.tag ? { tag: payload.tag.slice(0, 64) } : {}),
                  },
                },
          };
          if (!payload.dataOnly) {
            messageBody.notification = {
              title: payload.title.slice(0, 120),
              body: payload.body.slice(0, 240),
            };
          }
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: messageBody,
            }),
          });
          if (resp.ok) {
            sentCount += 1;
            return;
          }
          const errText = await resp.text().catch(() => '');
          console.warn(`[Rocket Push] FCM send failed (${resp.status}):`, errText.slice(0, 180));
          if (resp.status === 404 || errText.includes('UNREGISTERED')) {
            removeInvalidPushToken(uid, device.token);
          }
        } catch (err) {
          console.warn('[Rocket Push] FCM fetch error:', err instanceof Error ? err.message : err);
        }
      });
    }),
  );

  return sentCount;
}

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

function getCloudinaryConfig(): { cloudName: string; apiKey: string; apiSecret: string } | null {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cloudName)) return null;
  return { cloudName, apiKey, apiSecret };
}

function classifyCloudinaryResourceType(
  mimeType: string,
  originalName: string,
  kind: 'image' | 'video' | 'audio' | 'file',
): 'image' | 'video' | 'raw' {
  const m = mimeType.toLowerCase();
  const n = originalName.toLowerCase();
  if (kind === 'image' || m === 'image/heic' || m === 'image/heif' || /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(n)) {
    return 'image';
  }
  if (
    kind === 'video' ||
    kind === 'audio' ||
    m.startsWith('video/') ||
    m.startsWith('audio/') ||
    /\.(mp4|mov|webm|mkv|m4v|ogv|ogg|3gp|mp3|wav|m4a|aac|flac)$/i.test(n)
  ) {
    // Cloudinary stores audio/voice notes under the 'video' resource type, matching Firestore rules.
    return 'video';
  }
  return 'raw';
}

async function uploadBufferToCloudinary(
  buffer: Buffer,
  options: {
    originalName: string;
    mimeType: string;
    kind: 'image' | 'video' | 'audio' | 'file';
  },
): Promise<{ secureUrl: string; downloadUrl: string; publicId: string; resourceType: 'image' | 'video' | 'raw' }> {
  const cfg = getCloudinaryConfig();
  if (!cfg) {
    throw new Error('Cloudinary credentials are not configured.');
  }
  const resourceType = classifyCloudinaryResourceType(options.mimeType, options.originalName, options.kind);
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = 'rocket';
  const signBase = `folder=${folder}&timestamp=${timestamp}${cfg.apiSecret}`;
  const signature = crypto.createHash('sha1').update(signBase).digest('hex');

  const form = new FormData();
  const safeBytes = new Uint8Array(buffer.byteLength);
  safeBytes.set(buffer);
  const blob = new Blob([safeBytes], { type: options.mimeType || 'application/octet-stream' });
  form.append('file', blob, options.originalName || 'media');
  form.append('api_key', cfg.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/${resourceType}/upload`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(240_000),
  });
  const rawText = await resp.text();
  let parsed: { secure_url?: string; public_id?: string; error?: { message?: string } } = {};
  try {
    parsed = JSON.parse(rawText) as typeof parsed;
  } catch {
    // non-JSON response handled below
  }
  if (!resp.ok || !parsed.secure_url) {
    const errMsg = parsed.error?.message || `Cloudinary upload failed (HTTP ${resp.status}).`;
    throw new Error(errMsg);
  }
  const secureUrl = parsed.secure_url;
  const downloadUrl =
    resourceType === 'raw'
      ? secureUrl
      : secureUrl.replace('/upload/', '/upload/fl_attachment/');
  return {
    secureUrl,
    downloadUrl,
    publicId: parsed.public_id || '',
    resourceType,
  };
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
  'video/x-m4v': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogg',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/mkv': 'mkv',
};

interface PendingVideoUpload {
  id: string;
  uid: string;
  ext: string;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: Set<number>;
  partPath: string;
  createdAt: number;
  updatedAt: number;
}

const pendingVideoUploads = new Map<string, PendingVideoUpload>();

function resolveVideoExt(contentType: string, rawFileName: string): string | null {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  if (ALLOWED_VIDEO_MIMES[mime]) return ALLOWED_VIDEO_MIMES[mime];
  let decoded = rawFileName;
  try {
    decoded = decodeURIComponent(rawFileName);
  } catch {
    // keep raw
  }
  const match = decoded.toLowerCase().match(/\.(mp4|m4v|webm|ogg|ogv|mov|mkv)$/);
  if (!match) return null;
  if (match[1] === 'm4v') return 'mp4';
  if (match[1] === 'ogv') return 'ogg';
  return match[1];
}

function sweepStaleVideoUploads(now = Date.now()) {
  for (const [id, session] of Array.from(pendingVideoUploads.entries())) {
    if (now - session.updatedAt > PENDING_UPLOAD_TTL_MS) {
      pendingVideoUploads.delete(id);
      fs.unlink(session.partPath, () => undefined);
    }
  }
  try {
    for (const entry of fs.readdirSync(VIDEO_UPLOAD_DIR)) {
      const fullPath = path.join(VIDEO_UPLOAD_DIR, entry);
      if (!entry.endsWith('.part')) continue;
      const id = entry.slice(0, -5);
      if (pendingVideoUploads.has(id)) continue;
      const st = fs.statSync(fullPath);
      if (now - st.mtimeMs > PENDING_UPLOAD_TTL_MS) {
        fs.unlink(fullPath, () => undefined);
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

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
  if (!trimmed) return false;
  if (trimmed.length > 2048) return false;
  if (sourceType === 'youtube' && /^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return true;
  if (trimmed.startsWith('/api/together/media/')) {
    return /^\/api\/together\/media\/[a-f0-9-]+\.(mp4|webm|ogg|mov|mkv)$/.test(trimmed);
  }
  if (trimmed.startsWith('/api/together/drive-stream/')) {
    return /^\/api\/together\/drive-stream\/[a-zA-Z0-9_-]{15,80}$/.test(trimmed);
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
  if (!/^[a-f0-9-]+\.(mp4|webm|ogg|mov|mkv)$/.test(filename)) return;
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

const ROOM_LEAVE_GRACE_MS = 15_000;
const pendingRoomLeaves = new Map<string, ReturnType<typeof setTimeout>>();

function pendingLeaveKey(roomId: string, uid: string): string {
  return `${roomId}:${uid}`;
}

function clearPendingRoomLeave(roomId: string, uid: string) {
  const key = pendingLeaveKey(roomId, uid);
  const timer = pendingRoomLeaves.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingRoomLeaves.delete(key);
  }
}

function isRoomVisibleToUser(room: WatchRoomServerState, uid: string): boolean {
  if (!uid) return false;
  return (
    room.hostUid === uid ||
    room.invitedUids.includes(uid) ||
    room.participants.some((p) => p.uid === uid)
  );
}

function getSortedRoomSummaries(uid?: string) {
  return Array.from(rooms.values())
    .filter((room) => (uid ? isRoomVisibleToUser(room, uid) : false))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(serializeRoomSummary);
}

function broadcastRoomsList() {
  const now = Date.now();
  for (const client of clients.values()) {
    if (client.authenticated && client.uid) {
      sendJson(client.ws, {
        type: 'rooms:list',
        rooms: getSortedRoomSummaries(client.uid),
        serverTime: now,
      });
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

const ALLOWED_CHAT_REACTIONS = new Set(['❤️', '👍', '😂', '😮', '😢', '🔥', '🍿', '🤯', '🚀']);
const LIVE_TYPING_TTL_MS = 6000;
const roomTypingUsers = new Map<string, Map<string, { name: string; socketId: string; at: number }>>();
const gameTypingUsers = new Map<string, Map<string, { name: string; socketId: string; at: number }>>();

function getFreshTypingList(
  map: Map<string, Map<string, { name: string; socketId: string; at: number }>>,
  id: string,
): Array<{ uid: string; name: string }> {
  const entries = map.get(id);
  if (!entries) return [];
  const now = Date.now();
  const out: Array<{ uid: string; name: string }> = [];
  for (const [uid, info] of entries.entries()) {
    if (now - info.at > LIVE_TYPING_TTL_MS) {
      entries.delete(uid);
      continue;
    }
    out.push({ uid, name: info.name });
  }
  if (entries.size === 0) map.delete(id);
  return out;
}

function broadcastRoomTyping(roomId: string) {
  broadcastToRoom(roomId, {
    type: 'room:typing',
    roomId,
    users: getFreshTypingList(roomTypingUsers, roomId),
  });
}

function setRoomTypingState(roomId: string, uid: string, name: string, socketId: string, isTyping: boolean) {
  if (isTyping) {
    let entries = roomTypingUsers.get(roomId);
    if (!entries) {
      entries = new Map();
      roomTypingUsers.set(roomId, entries);
    }
    entries.set(uid, { name, socketId, at: Date.now() });
  } else {
    const entries = roomTypingUsers.get(roomId);
    if (!entries || !entries.delete(uid)) return;
    if (entries.size === 0) roomTypingUsers.delete(roomId);
  }
  broadcastRoomTyping(roomId);
}

function broadcastGameTyping(gameId: string) {
  const game = games.get(gameId);
  if (!game) return;
  const users = getFreshTypingList(gameTypingUsers, gameId);
  for (const p of game.players) {
    const c = clients.get(p.socketId);
    if (c && c.authenticated) {
      sendJson(c.ws, { type: 'game:typing', gameId, users });
    }
  }
}

function setGameTypingState(gameId: string, uid: string, name: string, socketId: string, isTyping: boolean) {
  if (isTyping) {
    let entries = gameTypingUsers.get(gameId);
    if (!entries) {
      entries = new Map();
      gameTypingUsers.set(gameId, entries);
    }
    entries.set(uid, { name, socketId, at: Date.now() });
  } else {
    const entries = gameTypingUsers.get(gameId);
    if (!entries || !entries.delete(uid)) return;
    if (entries.size === 0) gameTypingUsers.delete(gameId);
  }
  broadcastGameTyping(gameId);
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

function removeClientFromCurrentRoom(client: ConnectedClient, options?: { onlyIfSocketId?: string }) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  const oldRoomId = client.roomId;
  client.roomId = null;
  clearPendingRoomLeave(oldRoomId, client.uid);
  if (!room) return;

  const targetSocketId = options?.onlyIfSocketId || client.socketId;
  const prevLen = room.participants.length;
  room.participants = room.participants.filter((p) => p.socketId !== targetSocketId);
  if (room.participants.length === prevLen) return;
  setRoomTypingState(oldRoomId, client.uid, client.displayName, client.socketId, false);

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
  }
  // Never overwrite room.hostUid or promote another participant to host:
  // the original creator keeps host ownership and regains it automatically on rejoin.

  schedulePersistRooms();
  broadcastRoomState(oldRoomId);
  broadcastRoomsList();
}

function scheduleClientLeaveFromCurrentRoom(client: ConnectedClient) {
  if (!client.roomId) return;
  const roomId = client.roomId;
  const uid = client.uid;
  const disconnectedSocketId = client.socketId;
  clearPendingRoomLeave(roomId, uid);

  const timer = setTimeout(() => {
    pendingRoomLeaves.delete(pendingLeaveKey(roomId, uid));
    const room = rooms.get(roomId);
    if (!room) return;
    const participant = room.participants.find((p) => p.uid === uid && p.socketId === disconnectedSocketId);
    if (!participant) {
      // User already reconnected with a newer socket or explicitly left
      return;
    }
    const stubClient: ConnectedClient = {
      ...client,
      roomId,
      socketId: disconnectedSocketId,
    };
    removeClientFromCurrentRoom(stubClient, { onlyIfSocketId: disconnectedSocketId });
  }, ROOM_LEAVE_GRACE_MS);

  pendingRoomLeaves.set(pendingLeaveKey(roomId, uid), timer);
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

  let removedGame = false;
  for (const game of Array.from(games.values())) {
    const expiredEmpty =
      game.players.length === 0 && game.emptySince !== null && now - game.emptySince > EMPTY_ROOM_TTL_MS;
    const expiredInactive = now - game.lastActivityAt > INACTIVE_ROOM_TTL_MS;
    if (expiredEmpty || expiredInactive) {
      for (const p of game.players) {
        const c = clients.get(p.socketId);
        if (c && c.gameId === game.id) {
          c.gameId = null;
          sendJson(c.ws, { type: 'game:left', gameId: game.id, reason: 'Game room expired.' });
        }
      }
      games.delete(game.id);
      removedGame = true;
    }
  }
  if (removedGame) {
    broadcastGamesList();
  }
  sweepStaleVideoUploads(now);
}

// ==================== MINI-GAMES ENGINE (SERVER AUTHORITATIVE) ====================
function generateGameCode(): string {
  const existingCodes = new Set(Array.from(games.values()).map((g) => g.code.toUpperCase()));
  for (let i = 0; i < 40; i++) {
    const code = generateRoomCode();
    if (!existingCodes.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function appendGameMessage(game: ServerGameRoom, msg: GameChatMessage) {
  game.messages.push(msg);
  if (game.messages.length > 80) {
    game.messages = game.messages.slice(-80);
  }
}

function initGameRoundState(game: ServerGameRoom) {
  const seatedCount = game.players.filter((p) => p.seat === 0 || p.seat === 1).length;
  game.status = seatedCount >= 2 ? 'playing' : 'waiting';
  if (game.gameType === 'tictactoe') {
    game.tictactoe = {
      board: Array(9).fill(null) as Array<0 | 1 | null>,
      turnSeat: game.startingSeat,
      winnerSeat: null,
      winLine: null,
    };
  } else if (game.gameType === 'connect4') {
    game.connect4 = {
      board: Array(42).fill(null) as Array<0 | 1 | null>,
      turnSeat: game.startingSeat,
      winnerSeat: null,
      winCells: null,
      lastCell: null,
    };
  } else if (game.gameType === 'rps') {
    game.rps = {
      round: 1,
      firstTo: 3,
      pending: [null, null],
      lastRound: null,
      history: [],
      winnerSeat: null,
    };
  } else if (game.gameType === 'wordguess') {
    game.wordguess = {
      setterSeat: game.startingSeat,
      phase: 'setting',
      secretWord: '',
      hint: '',
      guessedLetters: [],
      wrongCount: 0,
      maxWrong: 6,
      winnerSeat: null,
    };
  }
}

function checkTicTacToeWinner(board: Array<0 | 1 | null>): { winnerSeat: 0 | 1 | 'draw' | null; winLine: number[] | null } {
  const lines = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];
  for (const line of lines) {
    const [a, b, c] = line;
    if (board[a] !== null && board[a] === board[b] && board[b] === board[c]) {
      return { winnerSeat: board[a], winLine: line };
    }
  }
  if (board.every((cell) => cell !== null)) {
    return { winnerSeat: 'draw', winLine: null };
  }
  return { winnerSeat: null, winLine: null };
}

function checkConnect4Winner(board: Array<0 | 1 | null>): { winnerSeat: 0 | 1 | 'draw' | null; winCells: number[] | null } {
  const rows = 6;
  const cols = 7;
  const dirs: Array<[number, number]> = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const seat = board[r * cols + c];
      if (seat === null) continue;
      for (const [dr, dc] of dirs) {
        const cells = [r * cols + c];
        for (let step = 1; step < 4; step++) {
          const nr = r + dr * step;
          const nc = c + dc * step;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) break;
          if (board[nr * cols + nc] !== seat) break;
          cells.push(nr * cols + nc);
        }
        if (cells.length === 4) {
          return { winnerSeat: seat, winCells: cells };
        }
      }
    }
  }
  if (board.every((cell) => cell !== null)) {
    return { winnerSeat: 'draw', winCells: null };
  }
  return { winnerSeat: null, winCells: null };
}

function resolveRpsWinner(m0: RpsMove, m1: RpsMove): 0 | 1 | 'draw' {
  if (m0 === m1) return 'draw';
  if (
    (m0 === 'rock' && m1 === 'scissors') ||
    (m0 === 'paper' && m1 === 'rock') ||
    (m0 === 'scissors' && m1 === 'paper')
  ) {
    return 0;
  }
  return 1;
}

function buildMaskedWord(secret: string, guessed: string[]): string {
  const set = new Set(guessed);
  return secret
    .split('')
    .map((ch) => (set.has(ch) ? ch : '_'))
    .join('');
}

function getGameRoomSummaries() {
  return Array.from(games.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((g) => ({
      id: g.id,
      code: g.code,
      gameType: g.gameType,
      title: g.title,
      hostUid: g.hostUid,
      hostName: g.hostName,
      status: g.status,
      playerCount: g.players.length,
      seatedCount: g.players.filter((p) => p.seat === 0 || p.seat === 1).length,
      scores: g.scores,
      invitedUids: g.invitedUids,
      createdAt: g.createdAt,
    }));
}

function serializeGameForClient(game: ServerGameRoom, viewerSocketId: string) {
  const viewer = game.players.find((p) => p.socketId === viewerSocketId);
  const viewerSeat = viewer?.seat ?? -1;

  const base = {
    id: game.id,
    code: game.code,
    gameType: game.gameType,
    title: game.title,
    hostUid: game.hostUid,
    hostName: game.hostName,
    status: game.status,
    players: game.players,
    scores: game.scores,
    startingSeat: game.startingSeat,
    invitedUids: game.invitedUids,
    messages: game.messages,
    createdAt: game.createdAt,
  };

  if (game.gameType === 'tictactoe' && game.tictactoe) {
    return { ...base, tictactoe: game.tictactoe };
  }
  if (game.gameType === 'connect4' && game.connect4) {
    return { ...base, connect4: game.connect4 };
  }
  if (game.gameType === 'rps' && game.rps) {
    const myLockedMove =
      viewerSeat === 0 ? game.rps.pending[0] : viewerSeat === 1 ? game.rps.pending[1] : null;
    return {
      ...base,
      rps: {
        round: game.rps.round,
        firstTo: game.rps.firstTo,
        myLockedMove,
        p0Locked: game.rps.pending[0] !== null,
        p1Locked: game.rps.pending[1] !== null,
        lastRound: game.rps.lastRound,
        history: game.rps.history,
        winnerSeat: game.rps.winnerSeat,
      },
    };
  }
  if (game.gameType === 'wordguess' && game.wordguess) {
    const wg = game.wordguess;
    const canSeeSecret =
      viewerSeat === wg.setterSeat || wg.phase === 'won' || wg.phase === 'lost';
    return {
      ...base,
      wordguess: {
        setterSeat: wg.setterSeat,
        phase: wg.phase,
        maskedWord: wg.secretWord ? buildMaskedWord(wg.secretWord, wg.guessedLetters) : '',
        wordLength: wg.secretWord.length,
        hint: wg.hint,
        guessedLetters: wg.guessedLetters,
        wrongCount: wg.wrongCount,
        maxWrong: wg.maxWrong,
        revealedWord: canSeeSecret && wg.secretWord ? wg.secretWord : null,
        winnerSeat: wg.winnerSeat,
      },
    };
  }
  return base;
}

function broadcastGamesList() {
  const payload = {
    type: 'games:list',
    games: getGameRoomSummaries(),
    serverTime: Date.now(),
  };
  for (const client of clients.values()) {
    if (client.authenticated) {
      sendJson(client.ws, payload);
    }
  }
}

function broadcastGameState(gameId: string) {
  const game = games.get(gameId);
  if (!game) return;
  const serverTime = Date.now();
  for (const p of game.players) {
    const c = clients.get(p.socketId);
    if (c && c.authenticated) {
      sendJson(c.ws, {
        type: 'game:state',
        game: serializeGameForClient(game, c.socketId),
        serverTime,
      });
    }
  }
}

function sendGameInvites(game: ServerGameRoom, senderName: string, targetUids: string[]) {
  const targetSet = new Set(targetUids.filter((u) => typeof u === 'string' && u.trim()));
  for (const uid of targetSet) {
    if (!game.invitedUids.includes(uid)) game.invitedUids.push(uid);
  }
  for (const c of clients.values()) {
    if (c.authenticated && targetSet.has(c.uid) && c.uid !== game.hostUid) {
      sendJson(c.ws, {
        type: 'game:invite',
        gameId: game.id,
        code: game.code,
        gameType: game.gameType,
        title: game.title,
        hostName: senderName,
      });
    }
  }
  broadcastGamesList();
}

function removeClientFromCurrentGame(client: ConnectedClient) {
  if (!client.gameId) return;
  const game = games.get(client.gameId);
  const oldGameId = client.gameId;
  client.gameId = null;
  if (!game) return;

  const prevLen = game.players.length;
  game.players = game.players.filter((p) => p.socketId !== client.socketId);
  if (game.players.length === prevLen) return;
  setGameTypingState(oldGameId, client.uid, client.displayName, client.socketId, false);

  const now = Date.now();
  game.lastActivityAt = now;
  appendGameMessage(game, {
    id: `gsys-${now}-${crypto.randomBytes(3).toString('hex')}`,
    senderUid: client.uid,
    senderName: client.displayName,
    type: 'system',
    text: 'left the game',
    createdAt: now,
  });

  if (game.players.length === 0) {
    game.emptySince = now;
    if (game.status === 'playing') game.status = 'waiting';
  } else {
    const seatedCount = game.players.filter((p) => p.seat === 0 || p.seat === 1).length;
    if (seatedCount < 2 && game.status === 'playing') {
      game.status = 'waiting';
    }
    if (!game.players.some((p) => p.uid === game.hostUid)) {
      game.hostUid = game.players[0].uid;
      game.hostName = game.players[0].displayName;
    }
  }

  broadcastGameState(oldGameId);
  broadcastGamesList();
}

async function startServer() {
  const app = express();
  const extraAllowedOrigin = (process.env.ALLOWED_ORIGIN || '').trim().replace(/\/+$/, '');
  const allowedOrigins = new Set([
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    ...(extraAllowedOrigin ? [extraAllowedOrigin] : []),
  ]);
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-File-Name,Range,X-Drive-Token');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range,Accept-Ranges,Content-Length,Content-Type');
    }
    if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // Chunked local video upload (bypasses Cloud Run's 32MB single-request limit and handles mobile retries cleanly)
  app.post('/api/together/upload/init', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid || '';
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : '';
    const totalSize = Number(req.body?.totalSize);
    const chunkSize = Number(req.body?.chunkSize);
    const totalChunks = Number(req.body?.totalChunks);

    const ext = resolveVideoExt(mimeType, fileName);
    if (!ext) {
      res.status(400).json({ error: 'Unsupported video format. Please upload MP4, WebM, OGG, MOV, or MKV.' });
      return;
    }
    if (!Number.isFinite(totalSize) || totalSize <= 0 || !Number.isInteger(totalSize)) {
      res.status(400).json({ error: 'Invalid video file size.' });
      return;
    }
    if (totalSize > MAX_LOCAL_VIDEO_BYTES) {
      res.status(413).json({ error: 'Video exceeds the 200 MB limit. Please pick a smaller video or compress it.' });
      return;
    }
    if (
      !Number.isInteger(chunkSize) ||
      chunkSize < 256 * 1024 ||
      chunkSize > 8 * 1024 * 1024 ||
      !Number.isInteger(totalChunks) ||
      totalChunks <= 0 ||
      totalChunks !== Math.ceil(totalSize / chunkSize)
    ) {
      res.status(400).json({ error: 'Invalid chunked upload parameters.' });
      return;
    }

    const uploadId = crypto.randomUUID();
    const partPath = path.resolve(VIDEO_UPLOAD_DIR, `${uploadId}.part`);
    if (!partPath.startsWith(VIDEO_UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload destination.' });
      return;
    }

    try {
      const fh = await fs.promises.open(partPath, 'w');
      await fh.close();
    } catch {
      res.status(500).json({ error: 'Could not initialize video upload.' });
      return;
    }

    const now = Date.now();
    pendingVideoUploads.set(uploadId, {
      id: uploadId,
      uid,
      ext,
      totalSize,
      chunkSize,
      totalChunks,
      receivedChunks: new Set<number>(),
      partPath,
      createdAt: now,
      updatedAt: now,
    });

    res.json({ uploadId, chunkSize, maxBytes: MAX_LOCAL_VIDEO_BYTES });
  });

  app.post(
    '/api/together/upload/chunk',
    requireAuth,
    express.raw({ type: '*/*', limit: '8mb' }),
    async (req: AuthenticatedRequest, res) => {
      const uploadId = typeof req.query.uploadId === 'string' ? req.query.uploadId.trim() : '';
      const index = Number(req.query.index);
      if (!/^[a-f0-9-]{36}$/.test(uploadId) || !Number.isInteger(index) || index < 0) {
        res.status(400).json({ error: 'Invalid upload chunk parameters.' });
        return;
      }
      const session = pendingVideoUploads.get(uploadId);
      if (!session || session.uid !== (req.authUser?.uid || '')) {
        res.status(404).json({ error: 'Upload session expired. Please try uploading again.' });
        return;
      }
      if (index >= session.totalChunks) {
        res.status(400).json({ error: 'Chunk index out of range.' });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Empty upload chunk.' });
        return;
      }
      const offset = index * session.chunkSize;
      if (body.length > session.chunkSize || offset + body.length > session.totalSize) {
        res.status(400).json({ error: 'Upload chunk size mismatch.' });
        return;
      }

      try {
        const fh = await fs.promises.open(session.partPath, 'r+');
        try {
          await fh.write(body, 0, body.length, offset);
        } finally {
          await fh.close();
        }
        session.receivedChunks.add(index);
        session.updatedAt = Date.now();
        res.json({
          ok: true,
          index,
          received: session.receivedChunks.size,
          totalChunks: session.totalChunks,
        });
      } catch {
        res.status(500).json({ error: 'Could not write video chunk.' });
      }
    },
  );

  app.post('/api/together/upload/complete', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';
    if (!/^[a-f0-9-]{36}$/.test(uploadId)) {
      res.status(400).json({ error: 'Invalid upload ID.' });
      return;
    }
    const session = pendingVideoUploads.get(uploadId);
    if (!session || session.uid !== (req.authUser?.uid || '')) {
      res.status(404).json({ error: 'Upload session expired. Please try uploading again.' });
      return;
    }
    if (session.receivedChunks.size !== session.totalChunks) {
      res.status(400).json({
        error: `Upload incomplete (${session.receivedChunks.size}/${session.totalChunks} parts received).`,
      });
      return;
    }

    const filename = `${crypto.randomUUID()}.${session.ext}`;
    const targetPath = path.resolve(MEDIA_DIR, filename);
    if (!targetPath.startsWith(MEDIA_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload destination.' });
      return;
    }

    try {
      const st = await fs.promises.stat(session.partPath);
      if (st.size !== session.totalSize) {
        res.status(400).json({ error: 'Uploaded video size did not match. Please try again.' });
        return;
      }
      await fs.promises.rename(session.partPath, targetPath);
      pendingVideoUploads.delete(uploadId);
      res.json({
        url: `/api/together/media/${filename}`,
        mediaId: filename,
        size: st.size,
      });
    } catch {
      pendingVideoUploads.delete(uploadId);
      fs.unlink(session.partPath, () => undefined);
      res.status(500).json({ error: 'Could not finalize uploaded video.' });
    }
  });

  // Upload local video for synchronized streaming to all friends in a watch room (legacy single-shot fallback)
  app.post(
    '/api/together/upload',
    requireAuth,
    express.raw({
      type: ['video/mp4', 'video/x-m4v', 'video/webm', 'video/ogg', 'video/quicktime', 'video/x-matroska', 'video/mkv', 'application/octet-stream'],
      limit: '80mb',
    }),
    (req: AuthenticatedRequest, res) => {
      const contentType = String(req.headers['content-type'] || '');
      const rawName = String(req.headers['x-file-name'] || '');
      const rawExt = resolveVideoExt(contentType, rawName);
      if (!rawExt) {
        res.status(400).json({ error: 'Unsupported video format. Please upload MP4, WebM, OGG, MOV, or MKV.' });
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

  // Return JSON errors (including 413 PayloadTooLargeError) for API routes instead of HTML pages
  app.use('/api/together/upload', (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    const errObj = err as { type?: string; status?: number };
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      res.status(413).json({ error: 'Video chunk or file is too large. Please try a smaller video (up to 200 MB).' });
      return;
    }
    next(err);
  });

  // HTTP Range-capable video streaming so all friends can seek smoothly
  app.get('/api/together/media/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-f0-9-]+\.(mp4|webm|ogg|mov|mkv)$/.test(filename)) {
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
      mkv: 'video/x-matroska',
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

  let cloudinaryStatusCache: {
    verified: boolean;
    error?: string;
    checkedAt: number;
  } | null = null;

  const verifyCloudinaryOnce = async () => {
    const cld = getCloudinaryConfig();
    if (!cld) return null;
    if (cloudinaryStatusCache) return cloudinaryStatusCache;
    try {
      const auth = Buffer.from(`${cld.apiKey}:${cld.apiSecret}`).toString('base64');
      const resp = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cld.cloudName)}/usage`,
        {
          headers: { Authorization: `Basic ${auth}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (resp.ok) {
        cloudinaryStatusCache = { verified: true, checkedAt: Date.now() };
      } else {
        const data = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
        cloudinaryStatusCache = {
          verified: false,
          error: data.error?.message || `HTTP ${resp.status}`,
          checkedAt: Date.now(),
        };
      }
    } catch (err) {
      cloudinaryStatusCache = {
        verified: false,
        error: err instanceof Error ? err.message : 'Network error',
        checkedAt: Date.now(),
      };
    }
    return cloudinaryStatusCache;
  };
  void verifyCloudinaryOnce();

  app.get('/api/together/health', async (_req, res) => {
    const cld = getCloudinaryConfig();
    const cldCheck = cld ? await verifyCloudinaryOnce() : null;
    res.json({
      ok: true,
      activeRooms: rooms.size,
      projectIdConfigured: Boolean(FIREBASE_PROJECT_ID),
      fcmEnabled: Boolean(FCM_ACCOUNT),
      cloudinaryEnabled: Boolean(cld),
      cloudinaryCloudName: cld?.cloudName || null,
      cloudinaryVerified: cldCheck ? cldCheck.verified : false,
      cloudinaryError: cldCheck && !cldCheck.verified ? cldCheck.error || null : null,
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

  app.get('/api/together/rooms', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid || '';
    res.json({ rooms: getSortedRoomSummaries(uid), serverTime: Date.now() });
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

  app.get('/api/together/rooms/:codeOrId', requireAuth, (req: AuthenticatedRequest, res) => {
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
    const uid = req.authUser?.uid || '';
    if (key.toUpperCase() !== room.code.toUpperCase() && !isRoomVisibleToUser(room, uid)) {
      res.status(403).json({ error: 'This watch party is private. Enter the room code or ask the host for an invite.' });
      return;
    }
    res.json({ room: serializeRoomSummary(room), serverTime: Date.now() });
  });

  // ==================== GOOGLE DRIVE RESOLVER, TRACK PROBE, AUDIO SWITCH & SUBTITLES ====================
  const DRIVE_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const DRIVE_CACHE_TTL_MS = 20 * 60_000;
  const PROBE_CACHE_TTL_MS = 15 * 60_000;
  const SUBTITLE_CACHE_MAX = 40;
  const BROWSER_VIDEO_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
  const BROWSER_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
  const TEXT_SUBTITLE_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

  interface CachedDriveSource {
    url: string;
    cookieHeader: string;
    authHeader?: string;
    contentType: string;
    fileName: string;
    contentLength: string | null;
    resolvedAt: number;
  }

  interface DriveResolveError {
    ok: false;
    code: 'private' | 'quota' | 'unavailable' | 'drive_auth_expired';
    status: number;
    message: string;
  }

  interface DriveStreamTicket {
    accessToken: string;
    fileId: string;
    createdAt: number;
    expiresAt: number;
  }

  const DRIVE_TICKET_TTL_MS = 55 * 60 * 1000;
  const DRIVE_TICKET_MAX = 1000;
  const driveStreamTickets = new Map<string, DriveStreamTicket>();

  function pruneDriveTickets() {
    const now = Date.now();
    for (const [key, entry] of driveStreamTickets.entries()) {
      if (now >= entry.expiresAt) driveStreamTickets.delete(key);
    }
    while (driveStreamTickets.size >= DRIVE_TICKET_MAX) {
      const oldest = driveStreamTickets.keys().next().value;
      if (!oldest) break;
      driveStreamTickets.delete(oldest);
    }
  }

  function sanitizeDriveAccessToken(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const clean = raw.trim();
    if (clean.length < 20 || clean.length > 4096 || /[\r\n\s]/.test(clean)) return null;
    return clean;
  }

  function getDriveTokenFromRequest(
    req: express.Request,
    expectedFileId: string,
    ticketOverride?: string,
  ): { token: string | null; ticketInvalid: boolean } {
    const headerToken = sanitizeDriveAccessToken(req.headers['x-drive-token']);
    if (headerToken) return { token: headerToken, ticketInvalid: false };

    const ticket =
      typeof ticketOverride === 'string' && ticketOverride.trim()
        ? ticketOverride.trim()
        : typeof req.query.ticket === 'string'
          ? req.query.ticket.trim()
          : '';
    if (!ticket) return { token: null, ticketInvalid: false };
    const entry = driveStreamTickets.get(ticket);
    if (!entry || Date.now() >= entry.expiresAt || entry.fileId !== expectedFileId) {
      if (entry && Date.now() >= entry.expiresAt) driveStreamTickets.delete(ticket);
      return { token: null, ticketInvalid: true };
    }
    return { token: entry.accessToken, ticketInvalid: false };
  }

  // Exchange a client-side Google Drive OAuth token (header only) for an opaque, file-scoped ticket
  // so <video src="..."> can stream authenticated Drive videos without placing tokens in URLs.
  app.post('/api/together/drive-session', (req, res) => {
    const fileId = typeof req.body?.fileId === 'string' ? req.body.fileId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{15,80}$/.test(fileId)) {
      res.status(400).json({ ok: false, errorCode: 'invalid', error: 'Invalid Google Drive file ID.' });
      return;
    }
    const accessToken = sanitizeDriveAccessToken(req.headers['x-drive-token']);
    if (!accessToken) {
      res.status(401).json({
        ok: false,
        errorCode: 'drive_auth_expired',
        error: 'Missing or invalid Google Drive authorization token.',
      });
      return;
    }
    pruneDriveTickets();
    const ticket = crypto.randomBytes(24).toString('base64url');
    const now = Date.now();
    const expiresAt = now + DRIVE_TICKET_TTL_MS;
    driveStreamTickets.set(ticket, { accessToken, fileId, createdAt: now, expiresAt });
    res.json({ ok: true, ticket, expiresAt });
  });

  interface MediaAudioTrack {
    audioIndex: number;
    language: string;
    title: string;
    codec: string;
    channels: number;
    label: string;
    isDefault: boolean;
  }

  interface MediaSubtitleTrack {
    subIndex: number;
    language: string;
    title: string;
    codec: string;
    label: string;
    isTextBased: boolean;
    isDefault: boolean;
  }

  interface MediaTracksInfo {
    ok: true;
    sourceKind: 'drive' | 'local' | 'remote';
    fileName: string;
    duration: number;
    videoCodec: string;
    videoPixFmt: string;
    container: string;
    needsRemux: boolean;
    ffmpegAvailable?: boolean;
    audioTracks: MediaAudioTrack[];
    subtitleTracks: MediaSubtitleTrack[];
    cachedAt: number;
  }

  interface ResolvedBinary {
    path: string;
    source: 'system' | 'bundled';
  }
  const binaryPathCache = new Map<'ffmpeg' | 'ffprobe', ResolvedBinary | null>();

  function getBundledBinaryPath(name: 'ffmpeg' | 'ffprobe'): string | null {
    if (name !== 'ffmpeg') return null;
    try {
      const mod = ffmpegStatic as unknown as string | { default?: string | null } | null;
      if (typeof mod === 'string' && mod) return mod;
      if (mod && typeof mod === 'object' && typeof mod.default === 'string' && mod.default) {
        return mod.default;
      }
      return null;
    } catch {
      return null;
    }
  }

  function resolveBinary(name: 'ffmpeg' | 'ffprobe'): ResolvedBinary | null {
    if (binaryPathCache.has(name)) {
      return binaryPathCache.get(name) ?? null;
    }

    // 1. Prefer system binary if installed on PATH
    try {
      const check = spawnSync(name, ['-version'], { stdio: 'ignore', timeout: 3000 });
      if (!check.error && check.status === 0) {
        const resolved: ResolvedBinary = { path: name, source: 'system' };
        binaryPathCache.set(name, resolved);
        return resolved;
      }
    } catch {
      // fall through to bundled binary
    }

    // 2. Fall back to bundled static binary from npm dependencies (for Cloud Run / production hosts)
    const bundled = getBundledBinaryPath(name);
    if (bundled && fs.existsSync(bundled)) {
      try {
        fs.chmodSync(bundled, 0o755);
      } catch {
        // ignore chmod errors on read-only filesystems
      }
      try {
        const check = spawnSync(bundled, ['-version'], { stdio: 'ignore', timeout: 5000 });
        if (!check.error && check.status === 0) {
          const resolved: ResolvedBinary = { path: bundled, source: 'bundled' };
          binaryPathCache.set(name, resolved);
          return resolved;
        }
      } catch {
        // fall through to null
      }
    }

    binaryPathCache.set(name, null);
    return null;
  }

  function resolveBinaryPath(name: 'ffmpeg' | 'ffprobe'): string | null {
    return resolveBinary(name)?.path ?? null;
  }

  function isBinaryAvailable(name: 'ffmpeg' | 'ffprobe'): boolean {
    return resolveBinary(name) !== null;
  }

  const driveSourceCache = new Map<string, CachedDriveSource>();
  const mediaTracksCache = new Map<string, MediaTracksInfo>();
  const subtitleVttCache = new Map<string, string>();

  const LANG_NAME_MAP: Record<string, string> = {
    en: 'English', eng: 'English',
    hi: 'Hindi', hin: 'Hindi',
    te: 'Telugu', tel: 'Telugu',
    ta: 'Tamil', tam: 'Tamil',
    kn: 'Kannada', kan: 'Kannada',
    ml: 'Malayalam', mal: 'Malayalam',
    bn: 'Bengali', ben: 'Bengali',
    mr: 'Marathi', mar: 'Marathi',
    gu: 'Gujarati', guj: 'Gujarati',
    pa: 'Punjabi', pan: 'Punjabi',
    ur: 'Urdu', urd: 'Urdu',
    or: 'Odia', ori: 'Odia',
    es: 'Spanish', spa: 'Spanish',
    fr: 'French', fra: 'French', fre: 'French',
    de: 'German', deu: 'German', ger: 'German',
    it: 'Italian', ita: 'Italian',
    pt: 'Portuguese', por: 'Portuguese',
    ru: 'Russian', rus: 'Russian',
    ja: 'Japanese', jpn: 'Japanese',
    ko: 'Korean', kor: 'Korean',
    zh: 'Chinese', zho: 'Chinese', chi: 'Chinese',
    ar: 'Arabic', ara: 'Arabic',
    tr: 'Turkish', tur: 'Turkish',
    th: 'Thai', tha: 'Thai',
    id: 'Indonesian', ind: 'Indonesian',
    vi: 'Vietnamese', vie: 'Vietnamese',
    nl: 'Dutch', nld: 'Dutch', dut: 'Dutch',
    pl: 'Polish', pol: 'Polish',
    sv: 'Swedish', swe: 'Swedish',
    und: 'Unknown',
  };

  function formatLanguageLabel(code: string | undefined): string {
    const clean = (code || '').trim().toLowerCase();
    if (!clean) return '';
    return LANG_NAME_MAP[clean] || clean.toUpperCase();
  }

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#x27;/gi, "'");
  }

  function isAllowedGoogleHost(urlStr: string): boolean {
    try {
      const parsed = new URL(urlStr);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return (
        host === 'drive.google.com' ||
        host.endsWith('.drive.google.com') ||
        host === 'drive.usercontent.google.com' ||
        host === 'docs.google.com' ||
        host.endsWith('.docs.google.com') ||
        host.endsWith('.googleusercontent.com') ||
        host.endsWith('.googlevideo.com')
      );
    } catch {
      return false;
    }
  }

  function isPrivateIpAddress(ip: string): boolean {
    const version = net.isIP(ip);
    if (version === 4) {
      const parts = ip.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (version === 6) {
      const lower = ip.toLowerCase();
      if (lower === '::1' || lower === '::') return true;
      if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
      if (lower.startsWith('fe80:')) return true;
      if (lower.startsWith('::ffff:')) {
        return isPrivateIpAddress(lower.slice(7));
      }
      return false;
    }
    return true;
  }

  async function validatePublicMediaUrl(rawUrl: string): Promise<string | null> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
      return null;
    }
    if (net.isIP(host)) {
      return isPrivateIpAddress(host) ? null : parsed.toString();
    }
    try {
      const resolved = await dns.lookup(host, { all: true });
      if (resolved.length === 0) return null;
      for (const entry of resolved) {
        if (isPrivateIpAddress(entry.address)) return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function mergeSetCookies(jar: Map<string, string>, headers: Headers) {
    const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawCookies: string[] =
      typeof getSetCookie === 'function'
        ? getSetCookie.call(headers)
        : headers.get('set-cookie')
          ? [headers.get('set-cookie')!]
          : [];
    for (const line of rawCookies) {
      const pair = line.split(';')[0]?.trim();
      if (!pair) continue;
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).replace(/[\r\n]/g, '').trim();
      const value = pair.slice(eq + 1).replace(/[\r\n]/g, '').trim();
      if (name) jar.set(name, value);
    }
  }

  function serializeCookies(jar: Map<string, string>): string {
    return Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  function extractFilenameFromDisposition(disposition: string | null): string {
    if (!disposition) return '';
    const utf8 = disposition.match(/filename\*=UTF-8''([^;\r\n]+)/i);
    if (utf8) {
      try {
        return decodeURIComponent(utf8[1].replace(/["']/g, '')).trim();
      } catch {
        // fallback below
      }
    }
    const plain = disposition.match(/filename="?([^";\r\n]+)"?/i);
    return plain ? plain[1].trim() : '';
  }

  function inferVideoMime(rawContentType: string, fileName: string): string {
    const ct = rawContentType.split(';')[0].trim().toLowerCase();
    if (ct.startsWith('video/') || ct.startsWith('audio/')) return ct;
    const lowerName = fileName.toLowerCase();
    if (lowerName.endsWith('.mkv')) return 'video/x-matroska';
    if (lowerName.endsWith('.webm')) return 'video/webm';
    if (lowerName.endsWith('.mov')) return 'video/quicktime';
    if (lowerName.endsWith('.ogg') || lowerName.endsWith('.ogv')) return 'video/ogg';
    if (lowerName.endsWith('.avi')) return 'video/x-msvideo';
    return 'video/mp4';
  }

  function extractGoogleDriveFileIdFromAny(input: string): string | null {
    const clean = input.trim();
    if (/^[a-zA-Z0-9_-]{15,80}$/.test(clean)) return clean;
    const streamMatch = clean.match(/\/api\/together\/drive-stream\/([a-zA-Z0-9_-]{15,80})/);
    if (streamMatch) return streamMatch[1];
    const fileMatch = clean.match(/\/file\/d\/([a-zA-Z0-9_-]{10,120})/);
    if (fileMatch) return fileMatch[1];
    const openMatch = clean.match(/\/d\/([a-zA-Z0-9_-]{15,120})/);
    if (openMatch) return openMatch[1];
    try {
      const url = new URL(clean);
      const id = url.searchParams.get('id');
      if (id && /^[a-zA-Z0-9_-]{10,120}$/.test(id)) return id;
    } catch {
      return null;
    }
    return null;
  }

  function extractGoogleDriveResourceKey(input: string): string | null {
    const clean = input.trim();
    if (!clean) return null;
    try {
      const url = new URL(clean);
      const rk = url.searchParams.get('resourcekey') || url.searchParams.get('resourceKey');
      if (rk && /^[a-zA-Z0-9_-]{4,120}$/.test(rk)) return rk;
    } catch {
      const m = clean.match(/[?&]resourcekey=([a-zA-Z0-9_-]{4,120})/i);
      if (m) return m[1];
    }
    return null;
  }

  function isRealDrivePrivateHtml(html: string): boolean {
    // Avoid false positives from generic "ServiceLogin" / "request access" strings embedded in Google JS bundles.
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = (titleMatch ? titleMatch[1] : '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (
      title.includes('access denied') ||
      title.includes('you need access') ||
      title.includes('request access') ||
      title.includes('sign in')
    ) {
      return true;
    }
    const lower = html.toLowerCase();
    if (lower.includes('<h1') && (lower.includes('>you need access<') || lower.includes('>access denied<'))) {
      return true;
    }
    if (lower.includes('name="email"') && lower.includes('identifierid')) {
      return true;
    }
    return false;
  }

  function isRealDriveQuotaHtml(html: string): boolean {
    const visible = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();
    return (
      visible.includes('quota exceeded') ||
      visible.includes('too many users have viewed or downloaded') ||
      visible.includes('download quota exceeded')
    );
  }

  function pickBestDriveStreamUrl(found: Map<string, string>): string {
    // Prefer highest compatible MP4 itag: 37 (1080p), 22 (720p), 59 (480p), 18 (360p)
    const preferred = ['37', '22', '59', '18'];
    for (const itag of preferred) {
      const u = found.get(itag);
      if (u) return u;
    }
    return found.size > 0 ? Array.from(found.values())[0] : '';
  }

  function parseDriveFmtStreamMap(rawMap: string, found: Map<string, string>) {
    if (!rawMap) return;
    for (const pair of rawMap.split(',')) {
      const pipe = pair.indexOf('|');
      if (pipe <= 0) continue;
      const itag = pair.slice(0, pipe).trim();
      const streamUrl = pair.slice(pipe + 1).trim();
      if (streamUrl && isAllowedGoogleHost(streamUrl)) {
        found.set(itag, streamUrl);
      }
    }
  }

  function parseDriveUrlEncodedFmtStreamMap(rawMap: string, found: Map<string, string>) {
    if (!rawMap) return;
    for (const entry of rawMap.split(',')) {
      const item = new URLSearchParams(entry);
      const itag = (item.get('itag') || '').trim();
      const streamUrl = (item.get('url') || '').trim();
      if (itag && streamUrl && isAllowedGoogleHost(streamUrl) && !found.has(itag)) {
        found.set(itag, streamUrl);
      }
    }
  }

  function unescapeDriveJsonStr(raw: string): string {
    return raw
      .replace(/\\u0026/gi, '&')
      .replace(/\\u003d/gi, '=')
      .replace(/\\u0025/gi, '%')
      .replace(/\\u002f/gi, '/')
      .replace(/\\\//g, '/')
      .replace(/\\x26/gi, '&')
      .replace(/\\x3d/gi, '=');
  }

  async function tryResolveDriveViaGetVideoInfo(
    fileId: string,
    resourceKey: string | null,
    cookieJar: Map<string, string>,
  ): Promise<({ ok: true } & CachedDriveSource) | null> {
    const rkParam = resourceKey ? `&resourcekey=${encodeURIComponent(resourceKey)}` : '';
    const eurl = encodeURIComponent(`https://youtube.googleapis.com/v/${fileId}`);
    const infoUrls = [
      `https://drive.google.com/get_video_info?docid=${encodeURIComponent(fileId)}${rkParam}`,
      `https://docs.google.com/get_video_info?docid=${encodeURIComponent(fileId)}${rkParam}`,
      `https://drive.google.com/get_video_info?docid=${encodeURIComponent(fileId)}&html5=1&eurl=${eurl}${rkParam}`,
    ];
    for (const infoUrl of infoUrls) {
      try {
        const res = await followGoogleDriveRequest(infoUrl, cookieJar, {
          Referer: 'https://drive.google.com/',
        });
        if (!res || !res.response.ok) {
          void res?.response.body?.cancel().catch(() => undefined);
          continue;
        }
        const text = await readBoundedText(res.response, 256 * 1024);
        const params = new URLSearchParams(text);
        if (params.get('status') !== 'ok') continue;
        const title = params.get('title') || `${fileId}.mp4`;
        const found = new Map<string, string>();
        parseDriveFmtStreamMap(params.get('fmt_stream_map') || '', found);
        parseDriveUrlEncodedFmtStreamMap(params.get('url_encoded_fmt_stream_map') || '', found);
        const bestUrl = pickBestDriveStreamUrl(found);
        if (bestUrl) {
          return {
            ok: true,
            url: bestUrl,
            cookieHeader: serializeCookies(cookieJar),
            contentType: 'video/mp4',
            fileName: title.toLowerCase().endsWith('.mp4') ? title : `${title}.mp4`,
            contentLength: null,
            resolvedAt: Date.now(),
          };
        }
      } catch {
        // try next endpoint
      }
    }

    // Secondary player-page scrape: extract fmt_stream_map / url_encoded_fmt_stream_map from Drive /view
    try {
      const viewUrl = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view${resourceKey ? `?resourcekey=${encodeURIComponent(resourceKey)}` : ''}`;
      const viewRes = await followGoogleDriveRequest(viewUrl, cookieJar, {
        Referer: 'https://drive.google.com/',
      });
      if (viewRes && viewRes.response.ok) {
        const html = await readBoundedText(viewRes.response, 512 * 1024);
        const found = new Map<string, string>();
        const fmtMatch = html.match(/["']fmt_stream_map["']\s*[,:]\s*["']([^"']+)["']/i);
        if (fmtMatch) {
          parseDriveFmtStreamMap(unescapeDriveJsonStr(fmtMatch[1]), found);
        }
        const encMatch = html.match(/["']url_encoded_fmt_stream_map["']\s*[,:]\s*["']([^"']+)["']/i);
        if (encMatch) {
          parseDriveUrlEncodedFmtStreamMap(unescapeDriveJsonStr(encMatch[1]), found);
        }
        const bestUrl = pickBestDriveStreamUrl(found);
        if (bestUrl) {
          const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
          const rawTitle = decodeHtmlEntities((titleMatch ? titleMatch[1] : '').replace(/\s*-\s*Google Drive\s*$/i, '').trim());
          const fileName = rawTitle ? (rawTitle.toLowerCase().endsWith('.mp4') ? rawTitle : `${rawTitle}.mp4`) : `${fileId}.mp4`;
          return {
            ok: true,
            url: bestUrl,
            cookieHeader: serializeCookies(cookieJar),
            contentType: 'video/mp4',
            fileName,
            contentLength: null,
            resolvedAt: Date.now(),
          };
        }
      } else {
        void viewRes?.response.body?.cancel().catch(() => undefined);
      }
    } catch {
      // ignore fallback error
    }

    return null;
  }

  async function followGoogleDriveRequest(
    startUrl: string,
    cookieJar: Map<string, string>,
    extraHeaders?: Record<string, string>,
  ): Promise<{ response: Response; finalUrl: string } | null> {
    let currentUrl = startUrl;
    for (let hop = 0; hop < 8; hop++) {
      if (!isAllowedGoogleHost(currentUrl)) return null;
      const cookieHeader = serializeCookies(cookieJar);
      const headers: Record<string, string> = {
        'User-Agent': DRIVE_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(extraHeaders || {}),
      };
      if (cookieHeader) headers.Cookie = cookieHeader;

      const resp = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
      });
      mergeSetCookies(cookieJar, resp.headers);

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        void resp.body?.cancel().catch(() => undefined);
        if (!location) return null;
        const nextUrl = new URL(location, currentUrl).toString();
        // If redirected to accounts.google.com, file requires sign-in (private)
        try {
          if (new URL(nextUrl).hostname.toLowerCase() === 'accounts.google.com') {
            return { response: resp, finalUrl: nextUrl };
          }
        } catch {
          return null;
        }
        currentUrl = nextUrl;
        continue;
      }

      return { response: resp, finalUrl: currentUrl };
    }
    return null;
  }

  async function readBoundedText(resp: Response, maxBytes = 256 * 1024): Promise<string> {
    if (!resp.body) return '';
    const reader = resp.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(Buffer.from(value));
          total += value.byteLength;
        }
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    return Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8');
  }

  function extractDriveConfirmUrl(html: string, baseUrl: string, fileId: string): string | null {
    // 1. Modern Google Drive virus-scan warning <form id="download-form" action="...">
    const formRegex = /<form[^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/gi;
    let formMatch: RegExpExecArray | null;
    while ((formMatch = formRegex.exec(html)) !== null) {
      const actionRaw = decodeHtmlEntities(formMatch[1]);
      let actionUrl: URL;
      try {
        actionUrl = new URL(actionRaw, baseUrl);
      } catch {
        continue;
      }
      if (!isAllowedGoogleHost(actionUrl.toString())) continue;
      if (!/download|\/uc/i.test(actionUrl.pathname)) continue;
      const body = formMatch[2];
      const inputRegex = /<input[^>]*>/gi;
      let inputMatch: RegExpExecArray | null;
      while ((inputMatch = inputRegex.exec(body)) !== null) {
        const tag = inputMatch[0];
        const nameMatch = tag.match(/name=["']([^"']+)["']/i);
        const valueMatch = tag.match(/value=["']([^"']*)["']/i);
        if (nameMatch) {
          actionUrl.searchParams.set(
            decodeHtmlEntities(nameMatch[1]),
            decodeHtmlEntities(valueMatch ? valueMatch[1] : ''),
          );
        }
      }
      if (!actionUrl.searchParams.has('id')) actionUrl.searchParams.set('id', fileId);
      if (!actionUrl.searchParams.has('export')) actionUrl.searchParams.set('export', 'download');
      if (!actionUrl.searchParams.has('confirm')) actionUrl.searchParams.set('confirm', 't');
      return actionUrl.toString();
    }

    // 2. Fallback anchor link containing confirm= / uuid=
    const hrefMatch = html.match(
      /href=["'](https:\/\/(?:drive\.usercontent\.google\.com\/download|drive\.google\.com\/uc)[^"']+)["']/i,
    );
    if (hrefMatch) {
      const urlStr = decodeHtmlEntities(hrefMatch[1]);
      if (isAllowedGoogleHost(urlStr)) return urlStr;
    }

    // 3. Fallback uuid token extracted from HTML
    const uuidMatch = html.match(/name=["']uuid["'][^>]*value=["']([a-zA-Z0-9_-]{8,})["']/i)
      || html.match(/["']uuid["']\s*[:=]\s*["']([a-zA-Z0-9_-]{8,})["']/i);
    if (uuidMatch) {
      const url = new URL('https://drive.usercontent.google.com/download');
      url.searchParams.set('id', fileId);
      url.searchParams.set('export', 'download');
      url.searchParams.set('confirm', 't');
      url.searchParams.set('uuid', uuidMatch[1]);
      return url.toString();
    }

    // 4. Legacy confirm= token link inside HTML
    const legacyConfirmMatch = html.match(/confirm=([a-zA-Z0-9_-]{1,24})/i);
    if (legacyConfirmMatch && legacyConfirmMatch[1].toLowerCase() !== 't') {
      const url = new URL('https://drive.google.com/uc');
      url.searchParams.set('export', 'download');
      url.searchParams.set('id', fileId);
      url.searchParams.set('confirm', legacyConfirmMatch[1]);
      return url.toString();
    }

    return null;
  }

  async function resolveGoogleDriveDownload(
    fileId: string,
    opts?: { forceRefresh?: boolean; resourceKey?: string | null },
  ): Promise<({ ok: true } & CachedDriveSource) | DriveResolveError> {
    const rk = opts?.resourceKey || null;
    const cacheKey = rk ? `${fileId}:${rk}` : fileId;
    const cached = driveSourceCache.get(cacheKey);
    if (!opts?.forceRefresh && cached && Date.now() - cached.resolvedAt < DRIVE_CACHE_TTL_MS) {
      return { ok: true, ...cached };
    }

    const rkSuffix = rk ? `&resourcekey=${encodeURIComponent(rk)}` : '';
    const entryUrls = [
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t&authuser=0${rkSuffix}`,
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t${rkSuffix}`,
      `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}${rkSuffix}`,
      `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}${rkSuffix}`,
    ];

    let sawQuota = false;
    let sawPrivateRedirect = false;
    let sawPrivateHtml = false;
    const fallbackCookieJar = new Map<string, string>();

    for (const startUrl of entryUrls) {
      const cookieJar = new Map<string, string>();
      try {
        const first = await followGoogleDriveRequest(startUrl, cookieJar);
        if (!first) continue;

        if (first.finalUrl.includes('accounts.google.com')) {
          sawPrivateRedirect = true;
          continue;
        }

        const firstCt = (first.response.headers.get('content-type') || '').toLowerCase();
        if (first.response.ok && firstCt && !firstCt.includes('text/html')) {
          const fileName = extractFilenameFromDisposition(first.response.headers.get('content-disposition')) || `${fileId}.mp4`;
          const entry: CachedDriveSource = {
            url: first.finalUrl,
            cookieHeader: serializeCookies(cookieJar),
            contentType: inferVideoMime(firstCt, fileName),
            fileName,
            contentLength: first.response.headers.get('content-length'),
            resolvedAt: Date.now(),
          };
          void first.response.body?.cancel().catch(() => undefined);
          driveSourceCache.set(cacheKey, entry);
          return { ok: true, ...entry };
        }

        if (firstCt.includes('text/html')) {
          const html = await readBoundedText(first.response);
          for (const [k, v] of cookieJar.entries()) fallbackCookieJar.set(k, v);
          if (isRealDriveQuotaHtml(html)) {
            sawQuota = true;
            break;
          }
          const confirmUrl = extractDriveConfirmUrl(html, first.finalUrl, fileId);
          if (confirmUrl) {
            const finalConfirmUrl = rk && !confirmUrl.includes('resourcekey=')
              ? `${confirmUrl}${confirmUrl.includes('?') ? '&' : '?'}resourcekey=${encodeURIComponent(rk)}`
              : confirmUrl;
            const second = await followGoogleDriveRequest(finalConfirmUrl, cookieJar);
            if (!second) continue;
            for (const [k, v] of cookieJar.entries()) fallbackCookieJar.set(k, v);
            if (second.finalUrl.includes('accounts.google.com')) {
              sawPrivateRedirect = true;
              continue;
            }
            const secondCt = (second.response.headers.get('content-type') || '').toLowerCase();
            if (second.response.ok && secondCt && !secondCt.includes('text/html')) {
              const fileName =
                extractFilenameFromDisposition(second.response.headers.get('content-disposition')) || `${fileId}.mp4`;
              const entry: CachedDriveSource = {
                url: second.finalUrl,
                cookieHeader: serializeCookies(cookieJar),
                contentType: inferVideoMime(secondCt, fileName),
                fileName,
                contentLength: second.response.headers.get('content-length'),
                resolvedAt: Date.now(),
              };
              void second.response.body?.cancel().catch(() => undefined);
              driveSourceCache.set(cacheKey, entry);
              return { ok: true, ...entry };
            }
            if (secondCt.includes('text/html')) {
              const secondHtml = await readBoundedText(second.response);
              if (isRealDriveQuotaHtml(secondHtml)) {
                sawQuota = true;
                break;
              }
              if (isRealDrivePrivateHtml(secondHtml)) {
                sawPrivateHtml = true;
              }
            } else {
              void second.response.body?.cancel().catch(() => undefined);
            }
          } else if (isRealDrivePrivateHtml(html)) {
            sawPrivateHtml = true;
          }
        } else {
          void first.response.body?.cancel().catch(() => undefined);
        }
      } catch {
        // try next candidate
      }
    }

    // Always try Google Drive's streaming player (get_video_info + /view) even when the
    // download endpoint hits quota, since Drive maintains separate quotas for streaming vs download.
    const viaInfo = await tryResolveDriveViaGetVideoInfo(fileId, rk, fallbackCookieJar);
    if (viaInfo) {
      driveSourceCache.set(cacheKey, viaInfo);
      return viaInfo;
    }

    if (sawQuota) {
      return {
        ok: false,
        code: 'quota',
        status: 429,
        message:
          'Google Drive temporarily hit the download limit for this file. Open it in Drive → ⋮ → Make a copy, share the copy as Anyone with the link, and paste that new link — or upload the video directly.',
      };
    }
    if (sawPrivateRedirect || sawPrivateHtml) {
      return {
        ok: false,
        code: 'private',
        status: 403,
        message:
          'Google Drive blocked access to this file (it asked to sign in). Double-check Share → General access → "Anyone with the link" (Viewer), or copy the exact share link including resourcekey.',
      };
    }
    return {
      ok: false,
      code: 'unavailable',
      status: 403,
      message:
        'Google Drive did not return a direct playable stream for this file. Try making a copy or uploading the video directly inside Together.',
    };
  }

  const authDriveMetaCache = new Map<string, { value: { ok: true } & CachedDriveSource; expiresAt: number }>();

  async function resolveGoogleDriveSourceWithToken(
    fileId: string,
    accessToken: string,
  ): Promise<({ ok: true } & CachedDriveSource) | DriveResolveError> {
    const authHeader = `Bearer ${accessToken}`;
    const tokenHash = crypto.createHash('sha256').update(accessToken).digest('hex').slice(0, 16);
    const cacheKey = `${fileId}:${tokenHash}`;
    const cached = authDriveMetaCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    try {
      const metaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,mimeType,size&supportsAllDrives=true`;
      const metaResp = await fetch(metaUrl, {
        method: 'GET',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
        },
      });
      if (metaResp.status === 401) {
        authDriveMetaCache.delete(cacheKey);
        return {
          ok: false,
          code: 'drive_auth_expired',
          status: 401,
          message: 'Your Google Drive connection expired. Tap Connect Google Drive to sign in again.',
        };
      }
      if (metaResp.status === 404) {
        return {
          ok: false,
          code: 'unavailable',
          status: 404,
          message: 'This Google Drive file was not found or your Google account does not have access to it.',
        };
      }
      if (metaResp.status === 429) {
        return {
          ok: false,
          code: 'quota',
          status: 429,
          message: 'Google Drive temporarily hit the download limit for this file even on your account. Make a copy in Drive or upload the video directly.',
        };
      }
      if (metaResp.status === 403) {
        const body = (await metaResp.json().catch(() => null)) as {
          error?: { errors?: Array<{ reason?: string }>; message?: string };
        } | null;
        const reasons = (body?.error?.errors || []).map((e) => (e.reason || '').toLowerCase());
        const isNotConfigured = reasons.some((r) => r.includes('accessnotconfigured'));
        if (isNotConfigured) {
          return {
            ok: false,
            code: 'unavailable',
            status: 403,
            message:
              'Google Drive API is not enabled yet on your Firebase project (rocket-87c6a). Enable Google Drive API in Google Cloud Console and tap Retry.',
          };
        }
        const isQuota = reasons.some((r) =>
          r.includes('quota') || r.includes('ratelimit') || r.includes('limit'),
        );
        if (isQuota) {
          return {
            ok: false,
            code: 'quota',
            status: 429,
            message: 'Google Drive temporarily hit the download limit for this file even on your account. Make a copy in Drive or upload the video directly.',
          };
        }
        return {
          ok: false,
          code: 'private',
          status: 403,
          message: 'Your connected Google account does not have permission to view this Drive file. Ask the owner to share it or switch accounts.',
        };
      }
      if (!metaResp.ok) {
        return {
          ok: false,
          code: 'unavailable',
          status: metaResp.status || 502,
          message: 'Google Drive could not read this file metadata. Try reconnecting Google Drive or retrying.',
        };
      }
      const meta = (await metaResp.json().catch(() => ({}))) as {
        name?: string;
        mimeType?: string;
        size?: string;
      };
      const value: { ok: true } & CachedDriveSource = {
        ok: true,
        url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`,
        cookieHeader: '',
        authHeader,
        contentType: meta.mimeType || 'video/mp4',
        fileName: meta.name || `${fileId}.mp4`,
        contentLength: typeof meta.size === 'string' ? meta.size : null,
        resolvedAt: Date.now(),
      };
      if (authDriveMetaCache.size >= 200) {
        const oldestKey = authDriveMetaCache.keys().next().value;
        if (oldestKey) authDriveMetaCache.delete(oldestKey);
      }
      authDriveMetaCache.set(cacheKey, { value, expiresAt: Date.now() + 3 * 60 * 1000 });
      return value;
    } catch {
      return {
        ok: false,
        code: 'unavailable',
        status: 502,
        message: 'Could not reach Google Drive API with your account. Check your connection and try again.',
      };
    }
  }

  async function followAuthenticatedDriveRequest(
    startUrl: string,
    authHeader: string,
    extraHeaders?: Record<string, string>,
  ): Promise<{ response: Response; finalUrl: string } | null> {
    let currentUrl = startUrl;
    for (let hop = 0; hop < 6; hop++) {
      let allowed = false;
      try {
        const parsed = new URL(currentUrl);
        if (parsed.protocol === 'https:') {
          const host = parsed.hostname.toLowerCase();
          allowed =
            (hop === 0 && host === 'www.googleapis.com' && parsed.pathname.startsWith('/drive/v3/files/')) ||
            isAllowedGoogleHost(currentUrl);
        }
      } catch {
        allowed = false;
      }
      if (!allowed) return null;

      const headers: Record<string, string> = {
        'User-Agent': DRIVE_UA,
        Accept: '*/*',
        ...(extraHeaders || {}),
      };
      // Only attach the Google Bearer token to www.googleapis.com Drive API requests.
      try {
        if (new URL(currentUrl).hostname.toLowerCase() === 'www.googleapis.com') {
          headers.Authorization = authHeader;
        }
      } catch {
        return null;
      }

      const resp = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
      });
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        void resp.body?.cancel().catch(() => undefined);
        if (!location) return null;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      return { response: resp, finalUrl: currentUrl };
    }
    return null;
  }

  interface MediaBridgeEntry {
    url: string;
    isDrive: boolean;
    cookieHeader?: string;
    authHeader?: string;
    cachedDirectUrl?: string;
    cachedDirectExpiresAt?: number;
    lastStatus?: number;
    lastError?: string;
    createdAt: number;
  }

  interface MediaBridgeHandle {
    url: string;
    getLastStatus: () => number | undefined;
    getLastError: () => string | undefined;
    dispose: () => void;
  }

  const mediaBridgeEntries = new Map<string, MediaBridgeEntry>();
  // Short-lived cache of redirected Google Drive CDN URLs so seeks and audio
  // language switches jump straight to the CDN byte range without re-redirecting.
  const driveCdnUrlCache = new Map<string, { url: string; expiresAt: number }>();
  // Short-lived RAM cache of the first 512KB (container header) of Drive files
  // so ffmpeg seeks & language switches skip the repeated bytes=0- Google round-trip.
  const DRIVE_HEADER_CACHE_BYTES = 512 * 1024;
  const DRIVE_HEADER_CACHE_MAX_FILES = 16;
  const driveHeaderCache = new Map<
    string,
    { data: Buffer; totalSize: number; contentType: string; expiresAt: number }
  >();
  let mediaBridgeServer: http.Server | null = null;
  let mediaBridgePort: number | null = null;
  let mediaBridgeStartPromise: Promise<number> | null = null;

  async function followValidatedPublicRequest(
    startUrl: string,
    extraHeaders?: Record<string, string>,
  ): Promise<{ response: Response; finalUrl: string } | null> {
    let currentUrl = startUrl;
    for (let hop = 0; hop < 6; hop++) {
      const safeUrl = await validatePublicMediaUrl(currentUrl);
      if (!safeUrl) return null;
      const resp = await fetch(safeUrl, {
        method: 'GET',
        headers: {
          'User-Agent': DRIVE_UA,
          Accept: '*/*',
          ...(extraHeaders || {}),
        },
        redirect: 'manual',
      });
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        void resp.body?.cancel().catch(() => undefined);
        if (!location) return null;
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }
      return { response: resp, finalUrl: safeUrl };
    }
    return null;
  }

  async function ensureMediaBridgeServer(): Promise<number> {
    if (mediaBridgePort !== null && mediaBridgeServer?.listening) {
      return mediaBridgePort;
    }
    if (mediaBridgeStartPromise) return mediaBridgeStartPromise;

    mediaBridgeStartPromise = new Promise<number>((resolve, reject) => {
      const srv = http.createServer(async (req, res) => {
        const remote = req.socket.remoteAddress || '';
        if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        const token = String(req.url || '').split('?')[0].replace(/^\/+/, '');
        const entry = mediaBridgeEntries.get(token);
        if (!entry) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }

        const extraHeaders: Record<string, string> = {
          'User-Agent': DRIVE_UA,
          Accept: '*/*',
        };
        if (entry.isDrive && !entry.authHeader) {
          extraHeaders.Referer = 'https://drive.google.com/';
        }
        if (entry.cookieHeader) {
          extraHeaders.Cookie = entry.cookieHeader;
        }
        const reqRange = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range)
          ? req.headers.range
          : '';
        if (reqRange) {
          extraHeaders.Range = reqRange;
        }

        const cdnCacheKey = `${entry.url}:${crypto.createHash('sha256').update(entry.authHeader || entry.cookieHeader || '').digest('hex').slice(0, 12)}`;
        const rangeMatch = reqRange ? reqRange.match(/^bytes=(\d*)-(\d*)$/) : null;
        const rangeStart = rangeMatch && rangeMatch[1] ? Number(rangeMatch[1]) : 0;
        const rangeEnd = rangeMatch && rangeMatch[2] ? Number(rangeMatch[2]) : null;
        const isZeroStartReq = req.method === 'GET' && rangeStart === 0;

        if (entry.isDrive && isZeroStartReq) {
          const cachedHeader = driveHeaderCache.get(cdnCacheKey);
          if (cachedHeader && cachedHeader.expiresAt > Date.now() && cachedHeader.data.length > 0) {
            const sliceEnd =
              rangeEnd !== null
                ? Math.min(rangeEnd, cachedHeader.data.length - 1)
                : cachedHeader.data.length - 1;
            const body = cachedHeader.data.subarray(0, sliceEnd + 1);
            req.socket.setNoDelay(true);
            res.statusCode = 206;
            if (cachedHeader.contentType) res.setHeader('Content-Type', cachedHeader.contentType);
            res.setHeader('Content-Range', `bytes 0-${sliceEnd}/${cachedHeader.totalSize}`);
            res.setHeader('Content-Length', String(body.length));
            res.setHeader('Accept-Ranges', 'bytes');
            res.end(body);
            return;
          }
        }

        let upstreamResp: Response | null = null;
        try {
          let followed: { response: Response; finalUrl: string } | null = null;
          const sharedCached = driveCdnUrlCache.get(cdnCacheKey);
          const candidateDirectUrl =
            entry.cachedDirectUrl && entry.cachedDirectExpiresAt && entry.cachedDirectExpiresAt > Date.now()
              ? entry.cachedDirectUrl
              : sharedCached && sharedCached.expiresAt > Date.now()
                ? sharedCached.url
                : undefined;

          if (candidateDirectUrl) {
            try {
              const directResp = await fetch(candidateDirectUrl, {
                method: 'GET',
                headers: extraHeaders,
                redirect: 'manual',
              });
              if (directResp.ok || directResp.status === 416) {
                followed = { response: directResp, finalUrl: candidateDirectUrl };
              } else {
                void directResp.body?.cancel().catch(() => undefined);
                entry.cachedDirectUrl = undefined;
                entry.cachedDirectExpiresAt = undefined;
                driveCdnUrlCache.delete(cdnCacheKey);
              }
            } catch {
              entry.cachedDirectUrl = undefined;
              entry.cachedDirectExpiresAt = undefined;
              driveCdnUrlCache.delete(cdnCacheKey);
            }
          }

          if (!followed) {
            if (entry.isDrive && entry.authHeader) {
              followed = await followAuthenticatedDriveRequest(entry.url, entry.authHeader, extraHeaders);
            } else if (entry.isDrive) {
              const jar = new Map<string, string>();
              if (entry.cookieHeader) {
                for (const part of entry.cookieHeader.split(';')) {
                  const eq = part.indexOf('=');
                  if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
                }
              }
              followed = await followGoogleDriveRequest(entry.url, jar, extraHeaders);
            } else {
              followed = await followValidatedPublicRequest(entry.url, extraHeaders);
            }
            // Share redirected signed CDN URL across seeks and language switches (2 min TTL)
            if (followed && followed.finalUrl && followed.finalUrl !== entry.url && isAllowedGoogleHost(followed.finalUrl)) {
              const exp = Date.now() + 2 * 60 * 1000;
              entry.cachedDirectUrl = followed.finalUrl;
              entry.cachedDirectExpiresAt = exp;
              if (driveCdnUrlCache.size >= 200) {
                const oldestKey = driveCdnUrlCache.keys().next().value;
                if (oldestKey) driveCdnUrlCache.delete(oldestKey);
              }
              driveCdnUrlCache.set(cdnCacheKey, { url: followed.finalUrl, expiresAt: exp });
            }
          }

          if (!followed) {
            entry.lastStatus = 502;
            entry.lastError = 'Could not reach the remote video URL.';
            res.statusCode = 502;
            res.end('Bad gateway');
            return;
          }

          upstreamResp = followed.response;
          const status = upstreamResp.status;
          const ct = (upstreamResp.headers.get('content-type') || '').toLowerCase();

          if (status === 416) {
            const contentRange = upstreamResp.headers.get('content-range');
            if (contentRange) res.setHeader('Content-Range', contentRange);
            res.statusCode = 416;
            void upstreamResp.body?.cancel().catch(() => undefined);
            res.end();
            return;
          }

          if (!upstreamResp.ok) {
            entry.lastStatus = status;
            entry.lastError = `Upstream HTTP ${status}`;
            void upstreamResp.body?.cancel().catch(() => undefined);
            res.statusCode = status;
            res.end(`Upstream HTTP ${status}`);
            return;
          }

          if (ct.includes('text/html') || ct.includes('application/json')) {
            entry.lastStatus = 422;
            entry.lastError = `Google Drive returned ${ct} instead of video bytes`;
            void upstreamResp.body?.cancel().catch(() => undefined);
            res.statusCode = 422;
            res.end('Invalid media content type');
            return;
          }

          req.socket.setNoDelay(true);
          res.statusCode = status === 206 ? 206 : 200;
          if (ct) res.setHeader('Content-Type', ct);
          const contentLength = upstreamResp.headers.get('content-length');
          if (contentLength) res.setHeader('Content-Length', contentLength);
          const contentRange = upstreamResp.headers.get('content-range');
          if (contentRange) res.setHeader('Content-Range', contentRange);
          res.setHeader('Accept-Ranges', 'bytes');
          res.flushHeaders();

          if (req.method === 'HEAD' || !upstreamResp.body) {
            void upstreamResp.body?.cancel().catch(() => undefined);
            res.end();
            return;
          }

          const nodeStream = Readable.fromWeb(upstreamResp.body as unknown as NodeWebReadableStream<Uint8Array>, {
            highWaterMark: 1024 * 1024,
          });
          // Quietly cache the first 512KB of Drive files on the initial byte-0 read
          // so subsequent seeks & language switches read the container header from RAM.
          let cacheChunks: Buffer[] | null = null;
          let cacheBytes = 0;
          let cacheTotalSize = 0;
          if (entry.isDrive && isZeroStartReq && !driveHeaderCache.has(cdnCacheKey)) {
            if (contentRange) {
              const totalMatch = contentRange.match(/\/(\d+)\s*$/);
              if (totalMatch) cacheTotalSize = Number(totalMatch[1]) || 0;
            } else if (contentLength) {
              cacheTotalSize = Number(contentLength) || 0;
            }
            if (cacheTotalSize >= 64 * 1024) {
              cacheChunks = [];
            }
          }
          const finalizeHeaderCache = () => {
            if (!cacheChunks || cacheBytes < 64 * 1024) return;
            const combined = Buffer.concat(cacheChunks);
            const slice = combined.length > DRIVE_HEADER_CACHE_BYTES
              ? combined.subarray(0, DRIVE_HEADER_CACHE_BYTES)
              : combined;
            if (driveHeaderCache.size >= DRIVE_HEADER_CACHE_MAX_FILES) {
              const oldest = driveHeaderCache.keys().next().value;
              if (oldest) driveHeaderCache.delete(oldest);
            }
            driveHeaderCache.set(cdnCacheKey, {
              data: slice,
              totalSize: cacheTotalSize,
              contentType: ct,
              expiresAt: Date.now() + 5 * 60 * 1000,
            });
            cacheChunks = null;
          };
          if (cacheChunks) {
            nodeStream.on('data', (chunk: Buffer | Uint8Array) => {
              if (!cacheChunks) return;
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              const remaining = DRIVE_HEADER_CACHE_BYTES - cacheBytes;
              if (remaining > 0) {
                const take = buf.length > remaining ? buf.subarray(0, remaining) : buf;
                cacheChunks.push(Buffer.from(take));
                cacheBytes += take.length;
              }
              if (cacheBytes >= DRIVE_HEADER_CACHE_BYTES) {
                finalizeHeaderCache();
              }
            });
            nodeStream.once('end', finalizeHeaderCache);
            nodeStream.once('close', finalizeHeaderCache);
          }
          const abortUpstream = () => {
            if (!nodeStream.destroyed) nodeStream.destroy();
          };
          req.once('close', abortUpstream);
          res.once('close', abortUpstream);
          nodeStream.on('error', () => {
            cacheChunks = null;
            if (!res.writableEnded) res.destroy();
          });
          nodeStream.pipe(res);
        } catch (err) {
          entry.lastStatus = 502;
          entry.lastError = err instanceof Error ? err.message : 'Upstream fetch error';
          if (upstreamResp?.body) void upstreamResp.body.cancel().catch(() => undefined);
          if (!res.headersSent) {
            res.statusCode = 502;
            res.end('Upstream fetch error');
          } else if (!res.writableEnded) {
            res.destroy();
          }
        }
      });

      srv.on('error', (err) => {
        mediaBridgeStartPromise = null;
        reject(err);
      });

      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (!addr || typeof addr === 'string') {
          mediaBridgeStartPromise = null;
          reject(new Error('Failed to bind internal media bridge'));
          return;
        }
        mediaBridgeServer = srv;
        mediaBridgePort = addr.port;
        resolve(addr.port);
      });
    });

    return mediaBridgeStartPromise;
  }

  async function createInternalMediaBridgeIfRemote(
    inputPathOrUrl: string,
    opts: { isDrive: boolean; cookieHeader?: string; authHeader?: string },
  ): Promise<MediaBridgeHandle | null> {
    if (!/^https?:\/\//i.test(inputPathOrUrl)) return null;

    // Sweep stale entries defensively
    const now = Date.now();
    if (mediaBridgeEntries.size > 200) {
      for (const [k, v] of mediaBridgeEntries) {
        if (now - v.createdAt > 6 * 60 * 60 * 1000) {
          mediaBridgeEntries.delete(k);
        }
      }
    }

    const port = await ensureMediaBridgeServer();
    const token = crypto.randomBytes(24).toString('hex');
    const entry: MediaBridgeEntry = {
      url: inputPathOrUrl,
      isDrive: opts.isDrive,
      cookieHeader: opts.cookieHeader,
      authHeader: opts.authHeader,
      createdAt: now,
    };
    mediaBridgeEntries.set(token, entry);
    return {
      url: `http://127.0.0.1:${port}/${token}`,
      getLastStatus: () => entry.lastStatus,
      getLastError: () => entry.lastError,
      dispose: () => {
        mediaBridgeEntries.delete(token);
      },
    };
  }

  function buildFfmpegHeaderArg(
    cookieHeader: string,
    isDrive: boolean,
    authHeader?: string,
  ): string | null {
    if (!isDrive && !authHeader) return null;
    const lines = [
      `User-Agent: ${DRIVE_UA}`,
    ];
    if (isDrive && !authHeader) {
      lines.push('Referer: https://drive.google.com/');
    }
    if (authHeader) {
      const safeAuth = authHeader.replace(/[\r\n]/g, '');
      if (safeAuth) lines.push(`Authorization: ${safeAuth}`);
    }
    if (cookieHeader) {
      const safeCookie = cookieHeader.replace(/[\r\n]/g, '');
      if (safeCookie) lines.push(`Cookie: ${safeCookie}`);
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  function parseFfmpegProbeStderr(
    stderrText: string,
    opts: { sourceKind: 'drive' | 'local' | 'remote'; fileName: string },
  ): MediaTracksInfo {
    const inputMatch = stderrText.match(/^\s*Input #0,\s*([^,\r\n]+(?:,[^,\r\n]+)*?),\s*from\s+/m);
    if (!inputMatch) {
      throw new Error('ffmpeg probe found no input container');
    }
    const container = String(inputMatch[1] || '').trim().toLowerCase();

    let duration = 0;
    const durMatch = stderrText.match(/^\s*Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/m);
    if (durMatch) {
      const hrs = Number(durMatch[1] || 0);
      const mins = Number(durMatch[2] || 0);
      const secs = Number(durMatch[3] || 0);
      const total = hrs * 3600 + mins * 60 + secs;
      if (Number.isFinite(total) && total > 0) duration = total;
    }

    let videoCodec = '';
    let videoPixFmt = '';
    const audioTracks: MediaAudioTrack[] = [];
    const subtitleTracks: MediaSubtitleTrack[] = [];

    interface RawStreamMeta {
      kind: 'video' | 'audio' | 'subtitle';
      codec: string;
      lang: string;
      title: string;
      channels: number;
      isDefault: boolean;
    }
    const rawStreams: RawStreamMeta[] = [];
    let currentStream: RawStreamMeta | null = null;

    for (const line of stderrText.split(/\r?\n/)) {
      const streamMatch = line.match(
        /^\s*Stream #0:\d+(?:\[[^\]]*\])?(?:\(([^)]+)\))?:\s*(Video|Audio|Subtitle):\s*(.+)$/i,
      );
      if (streamMatch) {
        const langRaw = String(streamMatch[1] || '').trim();
        const kind = streamMatch[2].toLowerCase() as 'video' | 'audio' | 'subtitle';
        const rest = streamMatch[3].trim();
        const parts = rest.split(',').map((p) => p.trim());
        const codecMatch = (parts[0] || '').match(/^([a-z0-9_+-]+)/i);
        const codec = codecMatch ? codecMatch[1].toLowerCase() : '';
        const isDefault = /\(default\)/i.test(rest);

        if (kind === 'video') {
          if (!videoCodec) {
            videoCodec = codec;
            for (const p of parts.slice(1)) {
              const pixMatch = p.match(/\b(yuv[a-z0-9_]+|nv12|p010[a-z0-9]*|rgb[a-z0-9_]*|gbrp[a-z0-9_]*)\b/i);
              if (pixMatch) {
                videoPixFmt = pixMatch[1].toLowerCase();
                break;
              }
            }
          }
          currentStream = { kind, codec, lang: langRaw, title: '', channels: 0, isDefault };
        } else {
          let channels = 2;
          if (kind === 'audio') {
            for (const p of parts.slice(1)) {
              if (/\bmono\b|\b1\s*channels?\b/i.test(p)) {
                channels = 1;
                break;
              }
              if (/\bstereo\b|\b2\s*channels?\b/i.test(p)) {
                channels = 2;
                break;
              }
              const chMatch = p.match(/\b(5\.1|6\.1|7\.1)\b/i);
              if (chMatch) {
                channels = chMatch[1] === '7.1' ? 8 : chMatch[1] === '6.1' ? 7 : 6;
                break;
              }
              const numChMatch = p.match(/\b(\d+)\s*channels?\b/i);
              if (numChMatch) {
                channels = Number(numChMatch[1]) || 2;
                break;
              }
            }
          }
          currentStream = { kind, codec, lang: langRaw, title: '', channels, isDefault };
          rawStreams.push(currentStream);
        }
        continue;
      }

      if (/^\s*(Input|Output) #|^\s*At least one output/i.test(line)) {
        currentStream = null;
        continue;
      }

      if (currentStream) {
        const metaMatch = line.match(/^\s{4,}(title|language)\s*:\s*(.+)$/i);
        if (metaMatch) {
          const key = metaMatch[1].toLowerCase();
          const val = metaMatch[2].trim();
          if (key === 'title' && !currentStream.title) {
            currentStream.title = val;
          } else if (key === 'language' && !currentStream.lang) {
            currentStream.lang = val;
          }
        }
      }
    }

    for (const s of rawStreams) {
      const langLabel = formatLanguageLabel(s.lang);
      const baseName = s.title && langLabel && !s.title.toLowerCase().includes(langLabel.toLowerCase())
        ? `${langLabel} · ${s.title}`
        : s.title || langLabel || (s.kind === 'audio' ? `Audio ${audioTracks.length + 1}` : `Subtitle ${subtitleTracks.length + 1}`);
      if (s.kind === 'audio') {
        const chTag = s.channels >= 6 ? '5.1' : s.channels === 1 ? 'Mono' : 'Stereo';
        audioTracks.push({
          audioIndex: audioTracks.length,
          language: s.lang || 'und',
          title: s.title,
          codec: s.codec,
          channels: s.channels,
          label: `${baseName} (${s.codec.toUpperCase()} ${chTag})`,
          isDefault: s.isDefault,
        });
      } else if (s.kind === 'subtitle') {
        subtitleTracks.push({
          subIndex: subtitleTracks.length,
          language: s.lang || 'und',
          title: s.title,
          codec: s.codec,
          label: baseName,
          isTextBased: TEXT_SUBTITLE_CODECS.has(s.codec),
          isDefault: s.isDefault,
        });
      }
    }

    const defaultAudio = audioTracks.find((a) => a.isDefault) || audioTracks[0];
    const isMatroskaOrAvi =
      container.includes('matroska') || container.includes('avi') || container.includes('mpegts') || container.includes('flv');
    const badVideo = Boolean(videoCodec && !BROWSER_VIDEO_CODECS.has(videoCodec)) || videoPixFmt.includes('10');
    const badAudio = Boolean(defaultAudio && defaultAudio.codec && !BROWSER_AUDIO_CODECS.has(defaultAudio.codec));
    const needsRemux = isMatroskaOrAvi || badVideo || badAudio;

    return {
      ok: true,
      sourceKind: opts.sourceKind,
      fileName: opts.fileName,
      duration,
      videoCodec,
      videoPixFmt,
      container,
      needsRemux: isBinaryAvailable('ffmpeg') ? needsRemux : false,
      ffmpegAvailable: isBinaryAvailable('ffmpeg'),
      audioTracks,
      subtitleTracks,
      cachedAt: Date.now(),
    };
  }

  async function probeMediaTracks(
    cacheKey: string,
    inputPathOrUrl: string,
    opts: {
      sourceKind: 'drive' | 'local' | 'remote';
      fileName: string;
      cookieHeader?: string;
      authHeader?: string;
    },
  ): Promise<MediaTracksInfo> {
    const cached = mediaTracksCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < PROBE_CACHE_TTL_MS) {
      return cached;
    }

    const bridge = await createInternalMediaBridgeIfRemote(inputPathOrUrl, {
      isDrive: opts.sourceKind === 'drive',
      cookieHeader: opts.cookieHeader,
      authHeader: opts.authHeader,
    });
    const effectiveInput = bridge ? bridge.url : inputPathOrUrl;
    const headerArg = bridge
      ? null
      : buildFfmpegHeaderArg(
          opts.cookieHeader || '',
          opts.sourceKind === 'drive',
          opts.authHeader,
        );

    try {
      const ffprobePath = resolveBinaryPath('ffprobe');
      if (!ffprobePath) {
        const ffmpegPath = resolveBinaryPath('ffmpeg');
        if (!ffmpegPath) {
          throw new Error('ffmpeg/ffprobe binary unavailable');
        }
        const ffArgs: string[] = [
          '-hide_banner',
          '-probesize', '600000',
          '-analyzeduration', '600000',
        ];
        if (headerArg) ffArgs.push('-headers', headerArg);
        ffArgs.push('-i', effectiveInput);
        const stderrText = await new Promise<string>((resolve, reject) => {
          const proc = spawn(ffmpegPath, ffArgs, { shell: false });
          const chunks: Buffer[] = [];
          let total = 0;
          const timer = setTimeout(() => {
            proc.kill('SIGKILL');
            reject(new Error('ffmpeg probe timeout'));
          }, 20_000);
          proc.stderr.on('data', (chunk: Buffer) => {
            if (total < 512 * 1024) {
              chunks.push(chunk);
              total += chunk.length;
            }
          });
          proc.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          proc.on('close', () => {
            clearTimeout(timer);
            const text = Buffer.concat(chunks).toString('utf8');
            if (!/Input #0,/i.test(text)) {
              reject(new Error('ffmpeg probe failed'));
              return;
            }
            resolve(text);
          });
        });
        const info = parseFfmpegProbeStderr(stderrText, opts);
        mediaTracksCache.set(cacheKey, info);
        return info;
      }

      const args: string[] = ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format'];
      if (headerArg) {
        args.push('-headers', headerArg);
      }
      args.push('-i', effectiveInput);

      const jsonText = await new Promise<string>((resolve, reject) => {
        const proc = spawn(ffprobePath, args, { shell: false });
        const chunks: Buffer[] = [];
        let total = 0;
        const timer = setTimeout(() => {
          proc.kill('SIGKILL');
          reject(new Error('ffprobe timeout'));
        }, 20_000);

        proc.stdout.on('data', (chunk: Buffer) => {
          if (total < 1024 * 1024) {
            chunks.push(chunk);
            total += chunk.length;
          }
        });
        proc.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        proc.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0 || total === 0) {
            reject(new Error(`ffprobe exited with code ${code}`));
            return;
          }
          resolve(Buffer.concat(chunks).toString('utf8'));
        });
      });

      const parsed = JSON.parse(jsonText) as {
      format?: { format_name?: string; duration?: string };
      streams?: Array<{
        index?: number;
        codec_type?: string;
        codec_name?: string;
        pix_fmt?: string;
        channels?: number;
        tags?: Record<string, string>;
        disposition?: { default?: number };
      }>;
    };

    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const container = String(parsed.format?.format_name || '').toLowerCase();
    const durationRaw = Number(parsed.format?.duration || 0);
    const duration = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0;

    let videoCodec = '';
    let videoPixFmt = '';
    const audioTracks: MediaAudioTrack[] = [];
    const subtitleTracks: MediaSubtitleTrack[] = [];

    for (const s of streams) {
      const ctype = String(s.codec_type || '').toLowerCase();
      const codec = String(s.codec_name || '').toLowerCase();
      const tags = s.tags || {};
      const lang = String(tags.language || tags.LANGUAGE || '').trim();
      const title = String(tags.title || tags.TITLE || '').trim();
      const isDefault = Boolean(s.disposition?.default);

      if (ctype === 'video' && !videoCodec) {
        videoCodec = codec;
        videoPixFmt = String(s.pix_fmt || '').toLowerCase();
      } else if (ctype === 'audio') {
        const audioIndex = audioTracks.length;
        const langLabel = formatLanguageLabel(lang);
        const channels = typeof s.channels === 'number' ? s.channels : 2;
        const chTag = channels >= 6 ? '5.1' : channels === 1 ? 'Mono' : 'Stereo';
        const baseName = title && langLabel && !title.toLowerCase().includes(langLabel.toLowerCase())
          ? `${langLabel} · ${title}`
          : title || langLabel || `Audio ${audioIndex + 1}`;
        audioTracks.push({
          audioIndex,
          language: lang || 'und',
          title,
          codec,
          channels,
          label: `${baseName} (${codec.toUpperCase()} ${chTag})`,
          isDefault,
        });
      } else if (ctype === 'subtitle') {
        const subIndex = subtitleTracks.length;
        const langLabel = formatLanguageLabel(lang);
        const baseName = title && langLabel && !title.toLowerCase().includes(langLabel.toLowerCase())
          ? `${langLabel} · ${title}`
          : title || langLabel || `Subtitle ${subIndex + 1}`;
        subtitleTracks.push({
          subIndex,
          language: lang || 'und',
          title,
          codec,
          label: baseName,
          isTextBased: TEXT_SUBTITLE_CODECS.has(codec),
          isDefault,
        });
      }
    }

    const defaultAudio = audioTracks.find((a) => a.isDefault) || audioTracks[0];
    const isMatroskaOrAvi =
      container.includes('matroska') || container.includes('avi') || container.includes('mpegts') || container.includes('flv');
    const badVideo = Boolean(videoCodec && !BROWSER_VIDEO_CODECS.has(videoCodec)) || videoPixFmt.includes('10');
    const badAudio = Boolean(defaultAudio && defaultAudio.codec && !BROWSER_AUDIO_CODECS.has(defaultAudio.codec));
    const needsRemux = isMatroskaOrAvi || badVideo || badAudio;

    const info: MediaTracksInfo = {
      ok: true,
      sourceKind: opts.sourceKind,
      fileName: opts.fileName,
      duration,
      videoCodec,
      videoPixFmt,
      container,
      needsRemux: isBinaryAvailable('ffmpeg') ? needsRemux : false,
      ffmpegAvailable: isBinaryAvailable('ffmpeg'),
      audioTracks,
      subtitleTracks,
      cachedAt: Date.now(),
    };
      mediaTracksCache.set(cacheKey, info);
      return info;
    } finally {
      bridge?.dispose();
    }
  }

  function classifyFfmpegError(
    stderrText: string,
    timedOut: boolean,
    upstreamStatus?: number,
    upstreamError?: string,
    exitSignal?: NodeJS.Signals | null,
  ): { status: number; code: string; message: string } {
    const lower = `${stderrText}\n${upstreamError || ''}`.toLowerCase();
    if (timedOut) {
      return {
        status: 504,
        code: 'timeout',
        message: 'Timed out while starting the video stream from Google Drive. Tap Retry or try uploading the video directly.',
      };
    }
    if (upstreamStatus === 401 || lower.includes('401') || lower.includes('unauthorized') || lower.includes('invalid credentials')) {
      return {
        status: 401,
        code: 'drive_auth_expired',
        message: 'Your Google Drive connection expired. Tap Connect Google Drive to sign in again.',
      };
    }
    if (upstreamStatus === 429 || lower.includes('429') || lower.includes('too many requests') || lower.includes('quota')) {
      return {
        status: 429,
        code: 'quota',
        message: 'Google Drive temporarily hit the download limit for this file. Make a copy in your Google Drive or upload the video directly.',
      };
    }
    if (upstreamStatus === 403 || lower.includes('403') || lower.includes('forbidden')) {
      return {
        status: 403,
        code: 'private',
        message: 'Google Drive rejected access to this video stream (HTTP 403). Double-check sharing is "Anyone with the link — Viewer" or make a copy.',
      };
    }
    if (upstreamStatus === 404 || lower.includes('404') || lower.includes('not found')) {
      return {
        status: 404,
        code: 'unavailable',
        message: 'The Google Drive video file could not be found (HTTP 404). Verify the link is valid.',
      };
    }
    if (upstreamStatus === 422 || lower.includes('invalid data found') || lower.includes('moov atom not found')) {
      return {
        status: 422,
        code: 'decode',
        message: 'Google Drive did not return a valid playable video file (it may be a web page, unsupported codec, or corrupted file).',
      };
    }
    const detail = stderrText.trim().split(/\r?\n/).filter(Boolean).pop() || upstreamError || (exitSignal ? `signal ${exitSignal}` : '');
    return {
      status: 502,
      code: 'unavailable',
      message: detail
        ? `Could not transcode this video stream: ${detail.slice(0, 140)}`
        : 'Could not start the video stream. Try retrying or uploading the video directly.',
    };
  }

  function streamWithFfmpeg(
    req: express.Request,
    res: express.Response,
    inputPathOrUrl: string,
    opts: {
      isDrive: boolean;
      cookieHeader?: string;
      authHeader?: string;
      audioIndex: number;
      startSec: number;
      videoCodec?: string;
      videoPixFmt?: string;
      forceTranscode?: boolean;
      quality?: '480p' | '720p';
      onFailBeforeHeaders?: (stderrText: string, timedOut: boolean) => boolean;
    },
  ) {
    const canCopyVideo =
      !opts.forceTranscode &&
      opts.videoCodec === 'h264' &&
      (!opts.videoPixFmt || opts.videoPixFmt === 'yuv420p');

    const ffmpegPath = resolveBinaryPath('ffmpeg');
    if (!ffmpegPath) {
      if (!res.headersSent) {
        res.status(501).json({
          errorCode: 'remux_unavailable',
          error: 'Live video transcoding (ffmpeg) is not installed on this server. Try an MP4 (H.264/AAC) video or Screen Share.',
        });
      }
      return;
    }

    let clientAborted = false;
    const onEarlyClose = () => {
      if (!res.writableEnded) clientAborted = true;
    };
    res.on('close', onEarlyClose);

    void createInternalMediaBridgeIfRemote(inputPathOrUrl, {
      isDrive: opts.isDrive,
      cookieHeader: opts.cookieHeader,
      authHeader: opts.authHeader,
    })
      .then((bridge) => {
        res.off('close', onEarlyClose);
        if (clientAborted || res.writableEnded) {
          bridge?.dispose();
          return;
        }

        const effectiveInput = bridge ? bridge.url : inputPathOrUrl;
        const probeSize = opts.videoCodec ? '500000' : '1200000';
        const args: string[] = [
          '-hide_banner',
          '-loglevel', 'error',
          '-threads', '0',
          '-probesize', probeSize,
          '-analyzeduration', probeSize,
          '-fflags', '+fastseek+genpts',
        ];
        if (opts.startSec > 0.5) {
          if (canCopyVideo) {
            args.push('-noaccurate_seek');
          }
          args.push('-ss', opts.startSec.toFixed(2));
        }
        args.push('-i', effectiveInput);
        args.push('-map', '0:v:0');
        args.push('-map', `0:a:${opts.audioIndex}?`);
        const is720 = opts.quality === '720p';
        if (canCopyVideo) {
          args.push('-c:v', 'copy');
        } else {
          args.push(
            '-vf', is720 ? "scale='min(1280,iw)':-2:flags=fast_bilinear" : "scale='min(854,iw)':-2:flags=fast_bilinear",
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-tune', 'zerolatency',
            '-threads', '0',
            '-crf', is720 ? '26' : '28',
            '-maxrate', is720 ? '1800k' : '1000k',
            '-bufsize', is720 ? '3600k' : '2000k',
            '-profile:v', 'main',
            '-pix_fmt', 'yuv420p',
            '-g', '48',
            '-keyint_min', '48',
            '-sc_threshold', '0',
          );
        }
        args.push(
          '-c:a', 'aac',
          '-b:a', is720 ? '128k' : '96k',
          '-ac', '2',
          '-max_muxing_queue_size', '1024',
          '-avoid_negative_ts', 'make_zero',
          '-movflags', 'empty_moov+default_base_moof',
          '-frag_duration', canCopyVideo ? '1000000' : '500000',
          '-flush_packets', '1',
          '-f', 'mp4', 'pipe:1',
        );

        const proc = spawn(ffmpegPath, args, { shell: false });
        let killed = false;
        let headersCommitted = false;
        let timedOut = false;
        let handledFailure = false;
        let stderrBuf = '';

        const cleanup = () => {
          if (!killed) {
            killed = true;
            proc.kill('SIGKILL');
          }
          bridge?.dispose();
        };

        const startupTimer = setTimeout(() => {
          if (!headersCommitted && !handledFailure) {
            timedOut = true;
            cleanup();
          }
        }, 25_000);

        const onResClose = () => {
          if (!res.writableEnded) {
            clientAborted = true;
            clearTimeout(startupTimer);
            cleanup();
          }
        };
        res.on('close', onResClose);

        proc.stderr.on('data', (chunk: Buffer) => {
          if (stderrBuf.length < 4096) {
            stderrBuf += chunk.toString('utf8');
          }
        });

        const onFirstChunk = (chunk: Buffer) => {
          if (clientAborted || res.writableEnded) {
            cleanup();
            return;
          }
          if (!headersCommitted) {
            headersCommitted = true;
            clearTimeout(startupTimer);
            res.socket?.setNoDelay(true);
            res.status(200);
            res.setHeader('Content-Type', 'video/mp4');
            res.setHeader('Accept-Ranges', 'none');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Accel-Buffering', 'no');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            res.flushHeaders();
          }
          if (!res.write(chunk)) {
            proc.stdout.pause();
            res.once('drain', () => proc.stdout.resume());
          }
        };

        proc.stdout.on('data', onFirstChunk);
        proc.stdout.on('end', () => {
          if (headersCommitted && !res.writableEnded) {
            res.end();
          }
        });

        proc.on('error', (err: NodeJS.ErrnoException) => {
          clearTimeout(startupTimer);
          res.off('close', onResClose);
          cleanup();
          if (handledFailure || clientAborted) return;
          handledFailure = true;
          if (err?.code === 'ENOENT') {
            binaryPathCache.set('ffmpeg', null);
          }
          if (!res.headersSent) {
            res.status(err?.code === 'ENOENT' ? 501 : 500).json({
              errorCode: err?.code === 'ENOENT' ? 'remux_unavailable' : 'unavailable',
              error:
                err?.code === 'ENOENT'
                  ? 'Live video transcoding (ffmpeg) is not installed on this server. Try an MP4 (H.264/AAC) video or Screen Share.'
                  : 'Video transcode engine failed to start.',
            });
          } else if (!res.writableEnded) {
            res.end();
          }
        });

        proc.on('close', (_code, signal) => {
          clearTimeout(startupTimer);
          res.off('close', onResClose);
          bridge?.dispose();
          if (handledFailure || clientAborted) return;
          if (!headersCommitted) {
            handledFailure = true;
            if (opts.onFailBeforeHeaders && opts.onFailBeforeHeaders(stderrBuf, timedOut)) {
              return;
            }
            if (!res.headersSent) {
              const info = classifyFfmpegError(
                stderrBuf,
                timedOut,
                bridge?.getLastStatus(),
                bridge?.getLastError(),
                signal,
              );
              res.status(info.status).json({ errorCode: info.code, error: info.message });
            }
          } else if (!res.writableEnded) {
            res.end();
          }
        });
      })
      .catch(() => {
        res.off('close', onEarlyClose);
        if (!clientAborted && !res.headersSent && !res.writableEnded) {
          res.status(502).json({
            errorCode: 'unavailable',
            error: 'Could not initialize the video streaming bridge. Tap Retry.',
          });
        }
      });
  }

  function convertSrtToVtt(raw: string): string {
    const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (/^WEBVTT/i.test(normalized)) {
      return `${normalized}\n`;
    }
    // Convert SRT timestamps (00:00:01,500 --> 00:00:04,200) to WebVTT (.500)
    const converted = normalized.replace(
      /(\d{2}:\d{2}:\d{2}),(\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}),(\d{3})/g,
      '$1.$2.$3',
    );
    return `WEBVTT\n\n${converted}\n`;
  }

  function rememberSubtitleVtt(key: string, vtt: string) {
    if (subtitleVttCache.size >= SUBTITLE_CACHE_MAX) {
      const oldest = subtitleVttCache.keys().next().value;
      if (oldest) subtitleVttCache.delete(oldest);
    }
    subtitleVttCache.set(key, vtt);
  }

  async function resolveInputForTrackEndpoint(
    sourceType: string,
    mediaUrl: string,
    req?: express.Request,
    ticketOverride?: string,
  ): Promise<
    | {
        ok: true;
        cacheKey: string;
        input: string;
        sourceKind: 'drive' | 'local' | 'remote';
        fileName: string;
        cookieHeader: string;
        authHeader?: string;
      }
    | { ok: false; status: number; code: string; message: string }
  > {
    if (sourceType === 'drive') {
      const fileId = extractGoogleDriveFileIdFromAny(mediaUrl);
      if (!fileId || !/^[a-zA-Z0-9_-]{15,80}$/.test(fileId)) {
        return { ok: false, status: 400, code: 'invalid', message: 'Invalid Google Drive file ID.' };
      }
      const tokenCheck = req
        ? getDriveTokenFromRequest(req, fileId, ticketOverride)
        : { token: null, ticketInvalid: false };
      if (tokenCheck.ticketInvalid) {
        return {
          ok: false,
          status: 401,
          code: 'drive_auth_expired',
          message: 'Your Google Drive streaming session expired. Tap Retry or reconnect Google Drive.',
        };
      }
      if (tokenCheck.token) {
        const resolved = await resolveGoogleDriveSourceWithToken(fileId, tokenCheck.token);
        if (!resolved.ok) {
          return { ok: false, status: resolved.status, code: resolved.code, message: resolved.message };
        }
        return {
          ok: true,
          cacheKey: `drive:${fileId}`,
          input: resolved.url,
          sourceKind: 'drive',
          fileName: resolved.fileName,
          cookieHeader: '',
          authHeader: resolved.authHeader,
        };
      }
      const resourceKey = extractGoogleDriveResourceKey(mediaUrl);
      const resolved = await resolveGoogleDriveDownload(fileId, { resourceKey });
      if (!resolved.ok) {
        return { ok: false, status: resolved.status, code: resolved.code, message: resolved.message };
      }
      return {
        ok: true,
        cacheKey: `drive:${fileId}`,
        input: resolved.url,
        sourceKind: 'drive',
        fileName: resolved.fileName,
        cookieHeader: resolved.cookieHeader,
      };
    }

    if (sourceType === 'local_file' || mediaUrl.startsWith('/api/together/media/')) {
      const prefix = '/api/together/media/';
      const idx = mediaUrl.indexOf(prefix);
      const filename = idx >= 0 ? mediaUrl.slice(idx + prefix.length).split('?')[0] : '';
      if (!/^[a-f0-9-]+\.(mp4|webm|ogg|mov|mkv)$/.test(filename)) {
        return { ok: false, status: 400, code: 'invalid', message: 'Invalid local media file.' };
      }
      const filePath = path.resolve(MEDIA_DIR, filename);
      if (!filePath.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(filePath)) {
        return { ok: false, status: 404, code: 'not_found', message: 'Uploaded video file not found.' };
      }
      return {
        ok: true,
        cacheKey: `local:${filename}`,
        input: filePath,
        sourceKind: 'local',
        fileName: filename,
        cookieHeader: '',
      };
    }

    const safeUrl = await validatePublicMediaUrl(mediaUrl);
    if (!safeUrl) {
      return { ok: false, status: 400, code: 'invalid', message: 'Unsupported or private video URL.' };
    }
    return {
      ok: true,
      cacheKey: `remote:${crypto.createHash('sha256').update(safeUrl).digest('hex').slice(0, 24)}`,
      input: safeUrl,
      sourceKind: 'remote',
      fileName: path.basename(new URL(safeUrl).pathname) || 'video.mp4',
      cookieHeader: '',
    };
  }

  // Inspect audio language tracks, subtitle tracks, duration, and browser codec compatibility
  app.get('/api/together/media-tracks', async (req, res) => {
    const sourceType = String(req.query.sourceType || '').trim();
    const mediaUrl = String(req.query.mediaUrl || '').trim();
    if (!sourceType || !mediaUrl) {
      res.status(400).json({ ok: false, errorCode: 'invalid', error: 'sourceType and mediaUrl are required.' });
      return;
    }

    const target = await resolveInputForTrackEndpoint(sourceType, mediaUrl, req);
    if (!target.ok) {
      res.status(target.status).json({ ok: false, errorCode: target.code, error: target.message });
      return;
    }

    const ffmpegOk = isBinaryAvailable('ffmpeg');
    if (!ffmpegOk && !isBinaryAvailable('ffprobe')) {
      res.json({
        ok: true,
        sourceKind: target.sourceKind,
        fileName: target.fileName,
        duration: 0,
        videoCodec: '',
        videoPixFmt: '',
        container: '',
        needsRemux: false,
        ffmpegAvailable: ffmpegOk,
        audioTracks: [],
        subtitleTracks: [],
        cachedAt: Date.now(),
      });
      return;
    }

    try {
      const info = await probeMediaTracks(target.cacheKey, target.input, {
        sourceKind: target.sourceKind,
        fileName: target.fileName,
        cookieHeader: target.cookieHeader,
        authHeader: target.authHeader,
      });
      res.json({
        ...info,
        needsRemux: ffmpegOk ? info.needsRemux : false,
        ffmpegAvailable: ffmpegOk,
      });
    } catch {
      res.json({
        ok: true,
        sourceKind: target.sourceKind,
        fileName: target.fileName,
        duration: 0,
        videoCodec: '',
        videoPixFmt: '',
        container: '',
        needsRemux: ffmpegOk && target.fileName.toLowerCase().endsWith('.mkv'),
        ffmpegAvailable: ffmpegOk,
        audioTracks: [],
        subtitleTracks: [],
        cachedAt: Date.now(),
      });
    }
  });

  // Extract an embedded subtitle track as WebVTT for crisp cross-browser CC rendering
  app.get('/api/together/subtitle-track', async (req, res) => {
    const sourceType = String(req.query.sourceType || '').trim();
    const mediaUrl = String(req.query.mediaUrl || '').trim();
    const subIndex = Number(req.query.subIndex);
    if (!sourceType || !mediaUrl || !Number.isInteger(subIndex) || subIndex < 0 || subIndex > 31) {
      res.status(400).json({ error: 'Invalid subtitle track request.' });
      return;
    }

    const target = await resolveInputForTrackEndpoint(sourceType, mediaUrl, req);
    if (!target.ok) {
      res.status(target.status).json({ error: target.message });
      return;
    }

    const cacheKey = `${target.cacheKey}:sub:${subIndex}`;
    const cachedVtt = subtitleVttCache.get(cacheKey);
    if (cachedVtt) {
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(cachedVtt);
      return;
    }

    const ffmpegPath = resolveBinaryPath('ffmpeg');
    if (!ffmpegPath) {
      res.status(501).json({ error: 'Subtitle extraction is unavailable on this server.' });
      return;
    }

    let bridge: MediaBridgeHandle | null = null;
    try {
      bridge = await createInternalMediaBridgeIfRemote(target.input, {
        isDrive: target.sourceKind === 'drive',
        cookieHeader: target.cookieHeader,
        authHeader: target.authHeader,
      });
    } catch {
      res.status(502).json({ error: 'Could not open subtitle stream.' });
      return;
    }

    const args: string[] = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      bridge ? bridge.url : target.input,
      '-map',
      `0:s:${subIndex}`,
      '-f',
      'webvtt',
      'pipe:1',
    ];

    const proc = spawn(ffmpegPath, args, { shell: false });
    const chunks: Buffer[] = [];
    let total = 0;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGKILL');
    }, 45_000);

    req.on('close', () => {
      proc.kill('SIGKILL');
      bridge?.dispose();
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      if (total < 2 * 1024 * 1024) {
        chunks.push(chunk);
        total += chunk.length;
      }
    });
    proc.on('error', () => {
      clearTimeout(timer);
      bridge?.dispose();
      if (!res.headersSent) res.status(500).json({ error: 'Subtitle extraction failed.' });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      bridge?.dispose();
      if (res.writableEnded) return;
      if (timedOut || code !== 0 || total === 0) {
        res.status(422).json({ error: 'Could not extract this subtitle track. Try loading an .srt/.vtt file.' });
        return;
      }
      const vtt = Buffer.concat(chunks).toString('utf8');
      rememberSubtitleVtt(cacheKey, vtt);
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(vtt);
    });
  });

  // Upload a custom .srt / .vtt subtitle file (converted to WebVTT cleanly on server)
  app.post(
    '/api/together/subtitles/upload',
    requireAuth,
    express.raw({ type: '*/*', limit: '2mb' }),
    (req: AuthenticatedRequest, res) => {
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Empty subtitle file.' });
        return;
      }
      const id = crypto.randomUUID();
      const targetPath = path.resolve(SUBTITLES_DIR, `${id}.vtt`);
      if (!targetPath.startsWith(SUBTITLES_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid subtitle destination.' });
        return;
      }
      const vtt = convertSrtToVtt(body.toString('utf8'));
      const rawName = sanitizeAttachmentFilename(String(req.headers['x-file-name'] || 'subtitles.vtt'));
      fs.writeFile(targetPath, vtt, 'utf8', (err) => {
        if (err) {
          res.status(500).json({ error: 'Could not save subtitle file.' });
          return;
        }
        res.json({
          id,
          label: rawName.replace(/\.(srt|vtt)$/i, '').slice(0, 60) || 'Custom Subtitles',
          url: `/api/together/subtitles/${id}.vtt`,
        });
      });
    },
  );

  app.get('/api/together/subtitles/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-f0-9-]{36}\.vtt$/.test(filename)) {
      res.status(400).json({ error: 'Invalid subtitle identifier.' });
      return;
    }
    const targetPath = path.resolve(SUBTITLES_DIR, filename);
    if (!targetPath.startsWith(SUBTITLES_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Subtitle file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    fs.createReadStream(targetPath).pipe(res);
  });

  // Remux / audio-switch streaming for local uploaded videos (MKV, multi-audio, EAC3, etc.)
  app.get('/api/together/media-stream/:filename', async (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-f0-9-]+\.(mp4|webm|ogg|mov|mkv)$/.test(filename)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }
    const filePath = path.resolve(MEDIA_DIR, filename);
    if (!filePath.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }
    const audioIdxRaw = Number(req.query.audio ?? 0);
    const audioIndex = Number.isInteger(audioIdxRaw) && audioIdxRaw >= 0 && audioIdxRaw <= 31 ? audioIdxRaw : 0;
    const startRaw = Number(req.query.start ?? 0);
    const startSec = Number.isFinite(startRaw) && startRaw > 0 ? Math.min(86_400, startRaw) : 0;
    if (!isBinaryAvailable('ffmpeg')) {
      res.status(501).json({
        errorCode: 'remux_unavailable',
        error: 'Live video transcoding (ffmpeg) is not installed on this server. Try an MP4 (H.264/AAC) video or Screen Share.',
      });
      return;
    }
    const forceTranscode = req.query.transcode === '1';
    let cachedInfo = mediaTracksCache.get(`local:${filename}`);
    if (!cachedInfo && !forceTranscode) {
      try {
        cachedInfo = await probeMediaTracks(`local:${filename}`, filePath, {
          sourceKind: 'local',
          fileName: filename,
        });
      } catch {
        // Fall through to safe libx264 transcode
      }
    }
    const quality: '480p' | '720p' = req.query.quality === '720p' ? '720p' : '480p';
    streamWithFfmpeg(req, res, filePath, {
      isDrive: false,
      audioIndex,
      startSec,
      videoCodec: cachedInfo?.videoCodec,
      videoPixFmt: cachedInfo?.videoPixFmt,
      forceTranscode,
      quality,
    });
  });

  // ── Short-Segment HLS Live Transcoding (2s chunks, 480p Fast / 720p HD) ──
  const HLS_ROOT_DIR = path.join(os.tmpdir(), 'rocket-hls');
  const HLS_MAX_SESSIONS = 4;
  const HLS_IDLE_TTL_MS = 65_000;
  try {
    fs.rmSync(HLS_ROOT_DIR, { recursive: true, force: true });
    fs.mkdirSync(HLS_ROOT_DIR, { recursive: true });
  } catch {
    // ignore startup cleanup error
  }

  interface HlsSession {
    id: string;
    dir: string;
    playlistPath: string;
    proc: ReturnType<typeof spawn> | null;
    bridge: MediaBridgeHandle | null;
    quality: '480p' | '720p';
    mode: 'copy' | 'transcode';
    createdAt: number;
    lastAccessAt: number;
    exited: boolean;
    exitCode: number | null;
    exitSignal: NodeJS.Signals | null;
    stderrBuf: string;
    ready: boolean;
  }

  const hlsSessions = new Map<string, HlsSession>();

  const destroyHlsSession = (id: string) => {
    const s = hlsSessions.get(id);
    if (!s) return;
    hlsSessions.delete(id);
    if (s.proc && !s.exited) {
      try {
        s.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    s.bridge?.dispose();
    s.bridge = null;
    try {
      fs.rmSync(s.dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  setInterval(() => {
    const now = Date.now();
    for (const [id, s] of hlsSessions) {
      if (now - s.lastAccessAt > HLS_IDLE_TTL_MS || (s.exited && now - s.lastAccessAt > 25_000)) {
        destroyHlsSession(id);
      }
    }
  }, 15_000).unref();

  app.post('/api/together/hls/start', async (req, res) => {
    const ffmpegPath = resolveBinaryPath('ffmpeg');
    if (!ffmpegPath) {
      res.status(501).json({
        ok: false,
        errorCode: 'remux_unavailable',
        error: 'Live video transcoding (ffmpeg) is not installed on this server.',
      });
      return;
    }

    const body = (req.body || {}) as {
      sourceType?: string;
      mediaUrl?: string;
      ticket?: string;
      audioIndex?: number;
      startSec?: number;
      quality?: string;
      forceTranscode?: boolean;
      replaceSessionId?: string;
    };

    const sourceType = String(body.sourceType || '').trim();
    const mediaUrl = String(body.mediaUrl || '').trim();
    if (!sourceType || !mediaUrl) {
      res.status(400).json({ ok: false, errorCode: 'invalid', error: 'sourceType and mediaUrl are required.' });
      return;
    }

    if (typeof body.replaceSessionId === 'string' && /^[a-f0-9-]{36}$/.test(body.replaceSessionId)) {
      destroyHlsSession(body.replaceSessionId);
    }

    const ticketOverride = typeof body.ticket === 'string' && body.ticket.trim() ? body.ticket.trim() : undefined;
    const target = await resolveInputForTrackEndpoint(sourceType, mediaUrl, req, ticketOverride);
    if (!target.ok) {
      res.status(target.status).json({ ok: false, errorCode: target.code, error: target.message });
      return;
    }

    const audioRaw = Number(body.audioIndex ?? 0);
    const audioIndex = Number.isInteger(audioRaw) && audioRaw >= 0 && audioRaw <= 31 ? audioRaw : 0;
    const startRaw = Number(body.startSec ?? 0);
    const startSec = Number.isFinite(startRaw) && startRaw > 0 ? Math.min(86_400, startRaw) : 0;
    const quality: '480p' | '720p' = body.quality === '720p' ? '720p' : '480p';
    const forceTranscode = Boolean(body.forceTranscode);

    let cachedInfo = mediaTracksCache.get(target.cacheKey);
    if (!cachedInfo && !forceTranscode) {
      try {
        cachedInfo = await probeMediaTracks(target.cacheKey, target.input, {
          sourceKind: target.sourceKind,
          fileName: target.fileName,
          cookieHeader: target.cookieHeader,
          authHeader: target.authHeader,
        });
      } catch {
        // Fall through to safe libx264 transcode
      }
    }

    // For HLS we always copy only when the source is 8-bit H.264 AND user didn't pick 480p Fast on a heavy transcode
    const canCopyVideo =
      !forceTranscode &&
      cachedInfo?.videoCodec === 'h264' &&
      (!cachedInfo?.videoPixFmt || cachedInfo.videoPixFmt === 'yuv420p') &&
      quality === '720p';

    while (hlsSessions.size >= HLS_MAX_SESSIONS) {
      let oldestId: string | null = null;
      let oldestTs = Infinity;
      for (const [id, s] of hlsSessions) {
        if (s.lastAccessAt < oldestTs) {
          oldestTs = s.lastAccessAt;
          oldestId = id;
        }
      }
      if (oldestId) destroyHlsSession(oldestId);
      else break;
    }

    let bridge: MediaBridgeHandle | null = null;
    try {
      bridge = await createInternalMediaBridgeIfRemote(target.input, {
        isDrive: target.sourceKind === 'drive',
        cookieHeader: target.cookieHeader,
        authHeader: target.authHeader,
      });
    } catch {
      res.status(502).json({ ok: false, errorCode: 'unavailable', error: 'Could not initialize video stream.' });
      return;
    }

    const sessionId = crypto.randomUUID();
    const dir = path.join(HLS_ROOT_DIR, sessionId);
    fs.mkdirSync(dir, { recursive: true });
    const playlistPath = path.join(dir, 'index.m3u8');
    const segmentPattern = path.join(dir, 'seg_%05d.ts');

    const effectiveInput = bridge ? bridge.url : target.input;
    const probeSize = cachedInfo?.videoCodec ? '500000' : '1200000';
    const is720 = quality === '720p';
    const args: string[] = [
      '-hide_banner',
      '-loglevel', 'error',
      '-threads', '0',
      '-probesize', probeSize,
      '-analyzeduration', probeSize,
      '-fflags', '+fastseek+genpts',
    ];
    if (startSec > 0.5) {
      if (canCopyVideo) args.push('-noaccurate_seek');
      args.push('-ss', startSec.toFixed(2));
    }
    args.push('-i', effectiveInput);
    args.push('-map', '0:v:0');
    args.push('-map', `0:a:${audioIndex}?`);
    if (canCopyVideo) {
      args.push('-c:v', 'copy');
    } else {
      args.push(
        '-vf', is720 ? "scale='min(1280,iw)':-2:flags=fast_bilinear" : "scale='min(854,iw)':-2:flags=fast_bilinear",
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-threads', '0',
        '-crf', is720 ? '26' : '28',
        '-maxrate', is720 ? '1800k' : '1000k',
        '-bufsize', is720 ? '3600k' : '2000k',
        '-profile:v', 'main',
        '-pix_fmt', 'yuv420p',
        '-g', '48',
        '-keyint_min', '48',
        '-sc_threshold', '0',
      );
    }
    args.push(
      '-c:a', 'aac',
      '-b:a', is720 ? '128k' : '96k',
      '-ac', '2',
      '-max_muxing_queue_size', '1024',
      '-avoid_negative_ts', 'make_zero',
      '-f', 'hls',
      '-hls_time', '2',
      '-hls_init_time', '1',
      '-hls_list_size', '45',
      '-hls_flags', 'delete_segments+independent_segments+temp_file',
      '-hls_segment_filename', segmentPattern,
      playlistPath,
    );

    const session: HlsSession = {
      id: sessionId,
      dir,
      playlistPath,
      proc: null,
      bridge,
      quality,
      mode: canCopyVideo ? 'copy' : 'transcode',
      createdAt: Date.now(),
      lastAccessAt: Date.now(),
      exited: false,
      exitCode: null,
      exitSignal: null,
      stderrBuf: '',
      ready: false,
    };

    const proc = spawn(ffmpegPath, args, { shell: false });
    session.proc = proc;
    hlsSessions.set(sessionId, session);

    proc.stderr.on('data', (chunk: Buffer) => {
      if (session.stderrBuf.length < 4096) {
        session.stderrBuf += chunk.toString('utf8');
      }
    });
    proc.on('error', (err) => {
      session.exited = true;
      session.stderrBuf += `\n${err.message}`;
      session.bridge?.dispose();
      session.bridge = null;
    });
    proc.on('close', (code, signal) => {
      session.exited = true;
      session.exitCode = code;
      session.exitSignal = signal;
      session.bridge?.dispose();
      session.bridge = null;
    });

    res.json({
      ok: true,
      sessionId,
      playlistUrl: `/api/together/hls/${sessionId}/playlist.m3u8`,
      quality,
      mode: session.mode,
    });
  });

  app.get('/api/together/hls/:sessionId/playlist.m3u8', async (req, res) => {
    const sessionId = String(req.params.sessionId || '').trim();
    if (!/^[a-f0-9-]{36}$/.test(sessionId)) {
      res.status(400).send('Invalid session ID');
      return;
    }
    const session = hlsSessions.get(sessionId);
    if (!session) {
      res.status(404).json({ errorCode: 'session_expired', error: 'Stream session expired. Tap Retry.' });
      return;
    }
    session.lastAccessAt = Date.now();

    // Wait up to 22s for the very first playlist + segment to be written atomically
    if (!session.ready) {
      const deadline = Date.now() + 22_000;
      let aborted = false;
      const onClose = () => {
        if (!res.writableEnded) aborted = true;
      };
      req.once('close', onClose);
      while (!aborted && Date.now() < deadline) {
        if (fs.existsSync(session.playlistPath)) {
          try {
            const text = fs.readFileSync(session.playlistPath, 'utf8');
            if (text.includes('seg_')) {
              session.ready = true;
              break;
            }
          } catch {
            // retry shortly
          }
        }
        if (session.exited) break;
        await new Promise((r) => setTimeout(r, 80));
      }
      req.off('close', onClose);
      if (aborted || res.writableEnded) return;
    }

    if (!session.ready || !fs.existsSync(session.playlistPath)) {
      const info = classifyFfmpegError(
        session.stderrBuf,
        !session.exited,
        session.bridge?.getLastStatus(),
        session.bridge?.getLastError(),
        session.exitSignal,
      );
      destroyHlsSession(sessionId);
      res.status(info.status).json({ errorCode: info.code, error: info.message });
      return;
    }

    try {
      const text = fs.readFileSync(session.playlistPath, 'utf8');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.send(text);
    } catch {
      res.status(404).end();
    }
  });

  app.get('/api/together/hls/:sessionId/:segment', (req, res) => {
    const sessionId = String(req.params.sessionId || '').trim();
    const segment = String(req.params.segment || '').trim();
    if (!/^[a-f0-9-]{36}$/.test(sessionId) || !/^seg_\d{5}\.ts$/.test(segment)) {
      res.status(400).end();
      return;
    }
    const session = hlsSessions.get(sessionId);
    if (!session) {
      res.status(404).end();
      return;
    }
    session.lastAccessAt = Date.now();
    const segPath = path.resolve(session.dir, segment);
    if (!segPath.startsWith(session.dir + path.sep) || !fs.existsSync(segPath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const stream = fs.createReadStream(segPath);
    stream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    stream.pipe(res);
  });

  app.post('/api/together/hls/:sessionId/stop', (req, res) => {
    const sessionId = String(req.params.sessionId || '').trim();
    if (/^[a-f0-9-]{36}$/.test(sessionId)) {
      destroyHlsSession(sessionId);
    }
    res.json({ ok: true });
  });

  // Smart Google Drive streaming proxy: bypasses virus-scan HTML pages, handles cookies,
  // supports HTTP Range for direct MP4/WebM AND live fragmented-MP4 remux + audio language switching!
  app.get('/api/together/drive-stream/:fileId', async (req, res) => {
    const fileId = String(req.params.fileId || '').trim();
    if (!/^[a-zA-Z0-9_-]{15,80}$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    const wantsRemux = req.query.remux === '1' || req.query.audio !== undefined;
    const audioIdxRaw = Number(req.query.audio ?? 0);
    const audioIndex = Number.isInteger(audioIdxRaw) && audioIdxRaw >= 0 && audioIdxRaw <= 31 ? audioIdxRaw : 0;
    const startRaw = Number(req.query.start ?? 0);
    const startSec = Number.isFinite(startRaw) && startRaw > 0 ? Math.min(86_400, startRaw) : 0;

    const originalUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const resourceKey = originalUrl ? extractGoogleDriveResourceKey(originalUrl) : null;
    const driveCacheKey = resourceKey ? `${fileId}:${resourceKey}` : fileId;

    const tokenCheck = getDriveTokenFromRequest(req, fileId);
    if (tokenCheck.ticketInvalid) {
      res.status(401).json({
        errorCode: 'drive_auth_expired',
        error: 'Your Google Drive streaming session expired. Tap Retry or reconnect Google Drive.',
      });
      return;
    }

    const usingDriveAuth = Boolean(tokenCheck.token);
    let resolved = tokenCheck.token
      ? await resolveGoogleDriveSourceWithToken(fileId, tokenCheck.token)
      : await resolveGoogleDriveDownload(fileId, { resourceKey });
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.message, errorCode: resolved.code });
      return;
    }

    if (wantsRemux && isBinaryAvailable('ffmpeg')) {
      const forceTranscode = req.query.transcode === '1';
      let cachedInfo = mediaTracksCache.get(`drive:${fileId}`);
      if (!cachedInfo && !forceTranscode) {
        try {
          cachedInfo = await probeMediaTracks(`drive:${fileId}`, resolved.url, {
            sourceKind: 'drive',
            fileName: resolved.fileName,
            cookieHeader: resolved.cookieHeader,
            authHeader: resolved.authHeader,
          });
        } catch {
          // Fall through to safe libx264 transcode
        }
      }
      const quality: '480p' | '720p' = req.query.quality === '720p' ? '720p' : '480p';
      streamWithFfmpeg(req, res, resolved.url, {
        isDrive: true,
        cookieHeader: resolved.cookieHeader,
        authHeader: resolved.authHeader,
        audioIndex,
        startSec,
        videoCodec: cachedInfo?.videoCodec,
        videoPixFmt: cachedInfo?.videoPixFmt,
        forceTranscode,
        quality,
        onFailBeforeHeaders: usingDriveAuth
          ? undefined
          : (stderrText) => {
              const lower = stderrText.toLowerCase();
              if (lower.includes('429') || lower.includes('quota')) return false;
              driveSourceCache.delete(driveCacheKey);
              void resolveGoogleDriveDownload(fileId, { forceRefresh: true, resourceKey })
                .then((refreshed) => {
                  if (res.writableEnded || res.headersSent) return;
                  if (!refreshed.ok) {
                    res.status(refreshed.status).json({ error: refreshed.message, errorCode: refreshed.code });
                    return;
                  }
                  streamWithFfmpeg(req, res, refreshed.url, {
                    isDrive: true,
                    cookieHeader: refreshed.cookieHeader,
                    audioIndex,
                    startSec,
                    videoCodec: cachedInfo?.videoCodec,
                    videoPixFmt: cachedInfo?.videoPixFmt,
                    quality,
                  });
                })
                .catch(() => {
                  if (!res.headersSent && !res.writableEnded) {
                    res.status(502).json({
                      errorCode: 'unavailable',
                      error: 'Could not refresh the Google Drive video stream. Tap Retry or upload the video directly.',
                    });
                  }
                });
              return true;
            },
      });
      return;
    }

    const upstreamHeaders: Record<string, string> = {
      'User-Agent': DRIVE_UA,
      Accept: '*/*',
    };
    if (!usingDriveAuth) {
      upstreamHeaders.Referer = 'https://drive.google.com/';
    }
    if (resolved.cookieHeader) upstreamHeaders.Cookie = resolved.cookieHeader;
    if (typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range)) {
      upstreamHeaders.Range = req.headers.range;
    }

    let upstream: Response | null = null;
    let lastUpstreamStatus = 0;
    let lastUpstreamWasHtml = false;
    const maxAttempts = usingDriveAuth ? 1 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const followed = resolved.authHeader
          ? await followAuthenticatedDriveRequest(resolved.url, resolved.authHeader, upstreamHeaders)
          : await (() => {
              const jar = new Map<string, string>();
              if (resolved.cookieHeader) {
                for (const part of resolved.cookieHeader.split(';')) {
                  const eq = part.indexOf('=');
                  if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
                }
              }
              return followGoogleDriveRequest(resolved.url, jar, upstreamHeaders);
            })();
        if (followed) {
          lastUpstreamStatus = followed.response.status;
          const ct = (followed.response.headers.get('content-type') || '').toLowerCase();
          lastUpstreamWasHtml = ct.includes('text/html');
          if (followed.response.status === 416) {
            void followed.response.body?.cancel().catch(() => undefined);
            const contentRange = followed.response.headers.get('content-range');
            if (contentRange) res.setHeader('Content-Range', contentRange);
            res.status(416).end();
            return;
          }
          if (followed.response.ok && ct && !lastUpstreamWasHtml) {
            upstream = followed.response;
            break;
          }
          void followed.response.body?.cancel().catch(() => undefined);
        }
      } catch {
        // retry fresh resolution below for anonymous streams
      }
      if (!usingDriveAuth && attempt === 0) {
        driveSourceCache.delete(driveCacheKey);
        const refreshed = await resolveGoogleDriveDownload(fileId, { forceRefresh: true, resourceKey });
        if (!refreshed.ok) {
          res.status(refreshed.status).json({ error: refreshed.message, errorCode: refreshed.code });
          return;
        }
        resolved = refreshed;
        if (resolved.cookieHeader) upstreamHeaders.Cookie = resolved.cookieHeader;
        else delete upstreamHeaders.Cookie;
      }
    }

    if (!upstream || !upstream.body) {
      if (lastUpstreamStatus === 401 && usingDriveAuth) {
        res.status(401).json({
          errorCode: 'drive_auth_expired',
          error: 'Your Google Drive connection expired. Tap Connect Google Drive to sign in again.',
        });
        return;
      }
      res.status(lastUpstreamStatus === 429 ? 429 : 403).json({
        errorCode: lastUpstreamStatus === 429 ? 'quota' : 'unavailable',
        error:
          lastUpstreamStatus === 429
            ? 'Google Drive temporarily hit the download limit for this file. Make a copy in your Google Drive or upload the video directly.'
            : lastUpstreamWasHtml
              ? 'Google Drive returned a verification page instead of video bytes. Make a copy in your Drive or upload the video directly.'
              : 'Could not stream this Google Drive video right now. Verify sharing is "Anyone with the link — Viewer" and try again.',
      });
      return;
    }

    const statusCode = upstream.status === 206 ? 206 : 200;
    const rawCt = upstream.headers.get('content-type') || resolved.contentType || 'video/mp4';
    const fileName = extractFilenameFromDisposition(upstream.headers.get('content-disposition')) || resolved.fileName;
    res.socket?.setNoDelay(true);
    res.status(statusCode);
    res.setHeader('Content-Type', inferVideoMime(rawCt, fileName));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    res.flushHeaders();

    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream<Uint8Array>, {
      highWaterMark: 1024 * 1024,
    });
    const abort = () => {
      if (!nodeStream.destroyed) nodeStream.destroy();
    };
    req.once('close', abort);
    res.once('close', abort);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    nodeStream.on('end', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  });

  // Upload any chat attachment or post image up to 50MB
  app.post(
    '/api/chats/upload',
    requireAuth,
    express.raw({ type: '*/*', limit: '50mb' }),
    async (req: AuthenticatedRequest, res) => {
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

      // Upload permanently to Cloudinary when configured (25 GB free tier, CDN video/image streaming)
      if (getCloudinaryConfig()) {
        try {
          const uploaded = await uploadBufferToCloudinary(body, {
            originalName,
            mimeType,
            kind,
          });
          const resolvedKind: 'image' | 'video' | 'audio' | 'file' =
            kind !== 'file'
              ? kind
              : uploaded.resourceType === 'image'
                ? 'image'
                : uploaded.resourceType === 'video'
                  ? 'video'
                  : 'file';
          res.json({
            id,
            name: originalName,
            mimeType,
            size: body.length,
            kind: resolvedKind,
            provider: 'cloudinary',
            url: uploaded.secureUrl,
            downloadUrl: uploaded.downloadUrl,
          });
          return;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Cloudinary upload failed.';
          res.status(502).json({
            error: `Cloud upload failed: ${message}`,
          });
          return;
        }
      }

      // Fallback before Cloudinary secrets are configured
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
          provider: 'local',
          url: `/api/chats/files/${id}`,
          downloadUrl: `/api/chats/files/${id}?download=1`,
        });
      });
    },
  );

  // Serve chat attachment safely: inline preview only for safe raster/video/audio, forced attachment download for all other files
  // ==================== EMAIL OTP & UNIFIED USERNAME/GOOGLE AUTH ====================
  app.post('/api/auth/otp/send', async (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawUsername = typeof req.body?.username === 'string' ? normalizeHandle(req.body.username) : '';

    if (!isValidRealEmail(rawEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (rawUsername && !/^[a-z0-9_.]{3,24}$/.test(rawUsername)) {
      res.status(400).json({ error: 'Username must be 3–24 characters using lowercase letters, numbers, _ or .' });
      return;
    }
    if (!isEmailOtpConfigured()) {
      res.status(503).json({
        code: 'EMAIL_OTP_NOT_CONFIGURED',
        error:
          'Email OTP delivery is not configured yet. Add RESEND_API_KEY or SMTP_USER + SMTP_PASS in Settings → Secrets, then republish.',
      });
      return;
    }

    const ip = getClientIp(req);
    if (!checkRateBucket(otpIpTimestamps, ip, 12, OTP_RATE_WINDOW_MS)) {
      res.status(429).json({ error: 'Too many code requests. Please wait a few minutes and try again.' });
      return;
    }

    const now = Date.now();
    const existing = pendingEmailOtps.get(rawEmail);
    if (existing && now - existing.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
      res.status(429).json({ error: `Please wait ${waitSec}s before requesting a new code.`, waitSec });
      return;
    }
    const recentSends = (existing?.sendTimestamps || []).filter((t) => now - t < OTP_RATE_WINDOW_MS);
    if (recentSends.length >= 5) {
      res.status(429).json({ error: 'Too many codes sent to this email. Please try again in 15 minutes.' });
      return;
    }

    if (rawUsername && (await isUsernameTakenOnFirestore(rawUsername))) {
      res.status(409).json({ error: `@${rawUsername} is already taken. Try a different username.` });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    try {
      await sendVerificationOtpEmail(rawEmail, code);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'EMAIL_OTP_NOT_CONFIGURED') {
        res.status(503).json({
          code: 'EMAIL_OTP_NOT_CONFIGURED',
          error:
            'Email OTP delivery is not configured yet. Add RESEND_API_KEY or SMTP_USER + SMTP_PASS in Settings → Secrets, then republish.',
        });
        return;
      }
      console.error('[Rocket Auth OTP] Failed to send email:', msg);
      res.status(502).json({ error: msg || 'Could not send verification email. Please check your email address and try again.' });
      return;
    }

    recentSends.push(now);
    pendingEmailOtps.set(rawEmail, {
      email: rawEmail,
      codeHash: hashOtpCode(rawEmail, code),
      expiresAt: now + OTP_TTL_MS,
      attempts: 0,
      lastSentAt: now,
      sendTimestamps: recentSends,
    });

    res.json({ ok: true, resendCooldownSec: Math.round(OTP_RESEND_COOLDOWN_MS / 1000) });
  });

  app.post('/api/auth/otp/verify', (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawCode = typeof req.body?.code === 'string' ? req.body.code.replace(/\D/g, '').slice(0, 6) : '';

    if (!isValidRealEmail(rawEmail) || rawCode.length !== 6) {
      res.status(400).json({ error: 'Enter the 6-digit verification code sent to your email.' });
      return;
    }

    const record = pendingEmailOtps.get(rawEmail);
    if (!record) {
      res.status(400).json({ error: 'No active code found for this email. Tap Resend code to get a new one.' });
      return;
    }
    if (Date.now() > record.expiresAt) {
      pendingEmailOtps.delete(rawEmail);
      res.status(400).json({ error: 'That code expired. Tap Resend code to get a fresh one.' });
      return;
    }
    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      pendingEmailOtps.delete(rawEmail);
      res.status(429).json({ error: 'Too many wrong attempts. Tap Resend code to request a new code.' });
      return;
    }

    record.attempts += 1;
    const expectedHash = hashOtpCode(rawEmail, rawCode);
    if (!safeHexEqual(record.codeHash, expectedHash)) {
      const remaining = Math.max(0, OTP_MAX_ATTEMPTS - record.attempts);
      if (remaining === 0) pendingEmailOtps.delete(rawEmail);
      res.status(400).json({
        error:
          remaining > 0
            ? `Incorrect code. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} left.`
            : 'Too many wrong attempts. Tap Resend code to request a new code.',
      });
      return;
    }

    // Single-use OTP: consume immediately
    pendingEmailOtps.delete(rawEmail);
    const emailVerifyToken = signEmailVerifyToken(rawEmail);
    res.json({ ok: true, emailVerifyToken });
  });

  app.post('/api/auth/register-username', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid || '';
    const email = (req.authUser?.email || '').trim().toLowerCase();
    const usernameLower = normalizeHandle(typeof req.body?.username === 'string' ? req.body.username : '');
    const previousUsernameLower = normalizeHandle(
      typeof req.body?.previousUsername === 'string' ? req.body.previousUsername : '',
    );
    const emailVerifyToken = typeof req.body?.emailVerifyToken === 'string' ? req.body.emailVerifyToken : '';

    if (!uid || !email || !isValidRealEmail(email)) {
      res.status(400).json({ error: 'A real signed-in email is required.' });
      return;
    }
    if (!/^[a-z0-9_.]{3,24}$/.test(usernameLower)) {
      res.status(400).json({ error: 'Invalid username format.' });
      return;
    }

    const existing = await lookupAuthIndex(usernameLower);
    if (existing && existing.uid !== uid) {
      res.status(409).json({ error: `@${usernameLower} is already linked to another account.` });
      return;
    }

    await persistAuthIndexEntry(
      { uid, email, usernameLower, updatedAt: Date.now() },
      previousUsernameLower || undefined,
    );

    let emailVerified = false;
    if (emailVerifyToken && verifyEmailVerifyToken(emailVerifyToken, email)) {
      await markFirebaseEmailVerified(uid);
      emailVerified = true;
    }

    res.json({ ok: true, emailVerified });
  });

  app.post('/api/auth/signin-username', async (req, res) => {
    const usernameLower = normalizeHandle(typeof req.body?.username === 'string' ? req.body.username : '');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[a-z0-9_.]{3,24}$/.test(usernameLower) || !password) {
      res.status(400).json({ error: 'Enter both your username and password.' });
      return;
    }

    const ip = getClientIp(req);
    if (
      !checkRateBucket(signinRateBuckets, `ip:${ip}`, 20, SIGNIN_RATE_WINDOW_MS) ||
      !checkRateBucket(signinRateBuckets, `u:${usernameLower}`, 10, SIGNIN_RATE_WINDOW_MS)
    ) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
      return;
    }

    const entry = await lookupAuthIndex(usernameLower);
    if (entry?.email && (await verifyFirebasePassword(entry.email, password))) {
      res.json({ ok: true, email: entry.email });
      return;
    }

    // Legacy fallback for pre-email accounts created as <username>@users.rocket.app
    const legacyEmail = `${usernameLower}@users.rocket.app`;
    if (await verifyFirebasePassword(legacyEmail, password)) {
      res.json({ ok: true, email: legacyEmail });
      return;
    }

    res.status(401).json({ error: 'Invalid username or password. Double-check your details or sign in with Google.' });
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const rawIdentifier =
      typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    if (!rawIdentifier || rawIdentifier.length > 254) {
      res.status(400).json({ error: 'Enter your registered email address or username.' });
      return;
    }

    const ip = getClientIp(req);
    const normalizedId = rawIdentifier.toLowerCase();
    if (
      !checkRateBucket(signinRateBuckets, `fp_ip:${ip}`, 8, SIGNIN_RATE_WINDOW_MS) ||
      !checkRateBucket(signinRateBuckets, `fp_id:${normalizedId}`, 4, SIGNIN_RATE_WINDOW_MS)
    ) {
      res.status(429).json({
        error: 'Too many password reset requests. Please wait a few minutes and try again.',
      });
      return;
    }

    const neutralResponse = {
      ok: true,
      message:
        'If an account matches that email or username, we sent a password reset link. Check your inbox and spam folder.',
    };

    if (!FIREBASE_API_KEY) {
      res.status(503).json({ error: 'Password reset service is temporarily unavailable.' });
      return;
    }

    let targetEmail = '';
    if (normalizedId.includes('@')) {
      if (isValidRealEmail(normalizedId)) {
        targetEmail = normalizedId;
      }
    } else {
      const handle = normalizeHandle(normalizedId);
      if (/^[a-z0-9_.]{3,24}$/.test(handle)) {
        const entry = await lookupAuthIndex(handle);
        if (entry?.email && isValidRealEmail(entry.email)) {
          targetEmail = entry.email.trim().toLowerCase();
        }
      }
    }

    if (!targetEmail) {
      res.json(neutralResponse);
      return;
    }

    try {
      await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestType: 'PASSWORD_RESET',
            email: targetEmail,
          }),
        },
      );
    } catch {
      // Return neutral response so we never leak account existence or internal errors
    }

    res.json(neutralResponse);
  });

  // Push notification registration & message alert relay
  app.get('/api/push/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid || '';
    if (uid) await hydratePushTokensFromFirestore(uid, true);
    res.json({
      enabled: Boolean(FCM_ACCOUNT),
      registeredDevices: getPushTokenCountForUid(uid),
      hideContent: isPushContentHiddenForUser(uid),
    });
  });

  app.post('/api/push/preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const hideContent = Boolean(req.body?.hideContent);
    if (hideContent) {
      userPushHideContent.set(uid, true);
    } else {
      userPushHideContent.delete(uid);
    }
    persistPushPrefs();
    res.json({ ok: true, hideContent });
  });

  // ==================== APP LOCK STATUS & ADMIN RESET ROUTES ====================
  app.get('/api/app-lock/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid || '';
    if (!uid) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const remote = await fetchAppLockStateFromFirestore(uid);
    const rec = remote || appLockStates.get(uid) || null;
    res.json({
      ok: true,
      enabled: rec ? rec.enabled : false,
      pinLength: rec ? rec.pinLength : 4,
      resetVersion: rec ? rec.resetVersion : 0,
      adminResetAt: rec ? rec.adminResetAt : 0,
      resetRequested: rec ? rec.resetRequested : false,
      accountLocked: rec ? Boolean(rec.accountLocked) : false,
      accountLockedReason: rec?.accountLockedReason || '',
      adminEmail: PUBLIC_CONTACT_EMAIL,
    });
  });

  app.post('/api/app-lock/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid || '';
    if (!uid) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const existing = (await fetchAppLockStateFromFirestore(uid)) || appLockStates.get(uid);
    const enabled = Boolean(req.body?.enabled);
    const pinLength: 4 | 6 = req.body?.pinLength === 6 ? 6 : 4;
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 80)
        : existing?.displayName || req.authUser?.name || 'Member';
    const username =
      typeof req.body?.username === 'string' && req.body.username.trim()
        ? req.body.username.trim().replace(/^@+/, '').slice(0, 32)
        : existing?.username || '';
    const email = req.authUser?.email || existing?.email || '';

    const next: AppLockStateRecord = {
      uid,
      email,
      displayName,
      username,
      enabled,
      pinLength,
      resetVersion: existing?.resetVersion || 0,
      adminResetAt: existing?.adminResetAt || 0,
      resetRequested: enabled ? existing?.resetRequested || false : false,
      resetRequestedAt: enabled ? existing?.resetRequestedAt || 0 : 0,
      accountLocked: Boolean(existing?.accountLocked),
      accountLockedReason: existing?.accountLockedReason || '',
      accountLockedAt: existing?.accountLockedAt || 0,
      updatedAt: Date.now(),
    };
    await persistAppLockStateRecord(next);
    res.json({
      ok: true,
      enabled: next.enabled,
      pinLength: next.pinLength,
      resetVersion: next.resetVersion,
      adminResetAt: next.adminResetAt,
    });
  });

  app.post('/api/app-lock/request-reset', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid || '';
    if (!uid) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const existing = (await fetchAppLockStateFromFirestore(uid)) || appLockStates.get(uid);
    const now = Date.now();
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 80)
        : existing?.displayName || req.authUser?.name || 'Member';
    const username =
      typeof req.body?.username === 'string' && req.body.username.trim()
        ? req.body.username.trim().replace(/^@+/, '').slice(0, 32)
        : existing?.username || '';
    const next: AppLockStateRecord = {
      uid,
      email: req.authUser?.email || existing?.email || '',
      displayName,
      username,
      enabled: true,
      pinLength: existing?.pinLength === 6 ? 6 : 4,
      resetVersion: existing?.resetVersion || 0,
      adminResetAt: existing?.adminResetAt || 0,
      resetRequested: true,
      resetRequestedAt: now,
      accountLocked: Boolean(existing?.accountLocked),
      accountLockedReason: existing?.accountLockedReason || '',
      accountLockedAt: existing?.accountLockedAt || 0,
      updatedAt: now,
    };
    await persistAppLockStateRecord(next);
    res.json({
      ok: true,
      resetRequested: true,
      adminEmail: 'rocketapp.contact@gmail.com',
    });
  });

  app.get('/api/admin/app-locks', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!isAdminAuthUser(req.authUser)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    await loadAllAppLockStatesFromFirestore();
    const items = Array.from(appLockStates.values())
      .filter((rec) => rec.enabled || rec.resetRequested || rec.adminResetAt > 0)
      .sort((a, b) => {
        if (a.resetRequested !== b.resetRequested) return a.resetRequested ? -1 : 1;
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      })
      .map((rec) => ({
        uid: rec.uid,
        displayName: rec.displayName || 'Member',
        username: rec.username || '',
        email: rec.email || '',
        enabled: rec.enabled,
        pinLength: rec.pinLength,
        resetRequested: rec.resetRequested,
        resetRequestedAt: rec.resetRequestedAt,
        adminResetAt: rec.adminResetAt,
        updatedAt: rec.updatedAt,
      }));
    res.json({ ok: true, items });
  });

  app.post('/api/admin/app-locks/reset', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!isAdminAuthUser(req.authUser)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const targetUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    if (!targetUid) {
      res.status(400).json({ error: 'Target user ID is required.' });
      return;
    }
    const existing = (await fetchAppLockStateFromFirestore(targetUid)) || appLockStates.get(targetUid);
    if (!existing) {
      res.status(404).json({ error: 'No App Lock record found for this user.' });
      return;
    }
    const now = Date.now();
    const next: AppLockStateRecord = {
      ...existing,
      enabled: false,
      resetRequested: false,
      resetRequestedAt: 0,
      resetVersion: (existing.resetVersion || 0) + 1,
      adminResetAt: now,
      updatedAt: now,
    };
    await persistAppLockStateRecord(next);
    res.json({ ok: true, uid: targetUid, resetVersion: next.resetVersion, adminResetAt: now });
  });

  // ==================== ADMIN OPTIONS: USERS LIST, RESET PASS, LOCK, DELETE ====================
  app.get('/api/admin/users', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!isAdminAuthUser(req.authUser)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    if (!FCM_ACCOUNT) {
      res.status(503).json({ error: 'Server Firebase Admin credentials are not configured.' });
      return;
    }
    await loadAllAppLockStatesFromFirestore();
    const [authUsers, profilesMap] = await Promise.all([
      fetchAllFirebaseAuthUsers(),
      fetchFirestoreUsersProfileMap(),
    ]);

    const seen = new Set<string>();
    const users = authUsers
      .filter((u) => typeof u.localId === 'string' && u.localId.length > 0)
      .map((u) => {
        const uid = u.localId as string;
        seen.add(uid);
        const profile = profilesMap.get(uid);
        const lockRec = appLockStates.get(uid);
        const email = (u.email || lockRec?.email || '').trim();
        const providers = (u.providerUserInfo || [])
          .map((p) => (p.providerId || '').trim())
          .filter(Boolean);
        const disabled = Boolean(u.disabled || lockRec?.accountLocked);
        return {
          uid,
          email,
          displayName: profile?.displayName || u.displayName || lockRec?.displayName || 'Member',
          username: (profile?.username || lockRec?.username || '').replace(/^@+/, ''),
          photoUrl: profile?.photoUrl || u.photoUrl || '',
          disabled,
          disabledReason: lockRec?.accountLockedReason || '',
          disabledAt: lockRec?.accountLockedAt || 0,
          isAdmin: isAdminEmailString(email),
          hasPasswordProvider: providers.includes('password'),
          providers,
          appLockEnabled: Boolean(lockRec?.enabled),
          pinLength: (lockRec?.pinLength === 6 ? 6 : 4) as 4 | 6,
          resetRequested: Boolean(lockRec?.resetRequested),
          createdAt: Number(u.createdAt) || 0,
          lastLoginAt: Number(u.lastLoginAt) || 0,
        };
      })
      .sort((a, b) => {
        if (a.isAdmin !== b.isAdmin) return a.isAdmin ? 1 : -1;
        if (a.disabled !== b.disabled) return a.disabled ? -1 : 1;
        if (a.resetRequested !== b.resetRequested) return a.resetRequested ? -1 : 1;
        return (a.displayName || a.email).localeCompare(b.displayName || b.email);
      });

    // Also include any orphaned Firestore profile docs if Auth listing was partial
    for (const [uid, profile] of profilesMap.entries()) {
      if (seen.has(uid)) continue;
      const lockRec = appLockStates.get(uid);
      const email = (lockRec?.email || '').trim();
      users.push({
        uid,
        email,
        displayName: profile.displayName || lockRec?.displayName || 'Member',
        username: (profile.username || lockRec?.username || '').replace(/^@+/, ''),
        photoUrl: profile.photoUrl || '',
        disabled: Boolean(lockRec?.accountLocked),
        disabledReason: lockRec?.accountLockedReason || '',
        disabledAt: lockRec?.accountLockedAt || 0,
        isAdmin: isAdminEmailString(email),
        hasPasswordProvider: false,
        providers: [],
        appLockEnabled: Boolean(lockRec?.enabled),
        pinLength: (lockRec?.pinLength === 6 ? 6 : 4) as 4 | 6,
        resetRequested: Boolean(lockRec?.resetRequested),
        createdAt: 0,
        lastLoginAt: 0,
      });
    }

    res.json({ ok: true, users });
  });

  app.post('/api/admin/users/reset-password', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!isAdminAuthUser(req.authUser)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const targetUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    if (!targetUid || !/^[a-zA-Z0-9:_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Valid target user ID is required.' });
      return;
    }
    if (!FIREBASE_API_KEY) {
      res.status(503).json({ error: 'Firebase API key is not configured on the server.' });
      return;
    }
    const targetUser = await lookupFirebaseAuthUserByUid(targetUid);
    const targetEmail = (targetUser?.email || '').trim();
    if (!targetEmail || targetEmail.endsWith('@users.rocket.app')) {
      res.status(400).json({
        error: 'This user does not have a real email address linked for password reset.',
      });
      return;
    }
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestType: 'PASSWORD_RESET',
            email: targetEmail,
          }),
        },
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!resp.ok) {
        const msg = data.error?.message || 'Could not send password reset email.';
        res.status(400).json({ error: msg });
        return;
      }
      res.json({
        ok: true,
        email: targetEmail,
        message: `Password reset link sent to ${targetEmail}.`,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach Firebase to send password reset email.' });
    }
  });

  app.post('/api/admin/users/update-email', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!isAdminAuthUser(req.authUser)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const targetUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    const nextEmail =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!targetUid || !/^[a-zA-Z0-9:_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Valid target user ID is required.' });
      return;
    }
    if (!nextEmail || !isValidRealEmail(nextEmail)) {
      res.status(400).json({ error: 'Please enter a valid real email address (e.g. name@gmail.com).' });
      return;
    }
    if (isAdminEmailString(nextEmail)) {
      res.status(400).json({ error: 'That email is reserved for the admin account.' });
      return;
    }
    if (targetUid === req.authUser?.uid) {
      res.status(400).json({ error: 'You cannot change your own admin email from this panel.' });
      return;
    }
    if (!FCM_ACCOUNT) {
      res.status(503).json({ error: 'Server Firebase Admin credentials are not configured.' });
      return;
    }
    const targetUser = await lookupFirebaseAuthUserByUid(targetUid);
    if (!targetUser) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (isAdminEmailString(targetUser.email)) {
      res.status(400).json({ error: 'Admin accounts cannot be modified here.' });
      return;
    }
    const accessToken = await getIdentityAccessToken();
    if (!accessToken) {
      res.status(503).json({ error: 'Could not obtain Firebase Admin access token.' });
      return;
    }

    try {
      // Prevent hijacking or colliding with an email already belonging to another user
      const checkResp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
          FCM_ACCOUNT.projectId,
        )}/accounts:lookup`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email: [nextEmail] }),
        },
      );
      if (checkResp.ok) {
        const checkData = (await checkResp.json().catch(() => ({}))) as {
          users?: Array<{ localId?: string }>;
        };
        const conflict = (checkData.users || []).find((u) => u.localId && u.localId !== targetUid);
        if (conflict) {
          res.status(409).json({
            error: 'That email address is already linked to another Rocket account.',
          });
          return;
        }
      }

      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
          FCM_ACCOUNT.projectId,
        )}/accounts:update`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            localId: targetUid,
            email: nextEmail,
            emailVerified: true,
          }),
        },
      );
      const body = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!resp.ok) {
        const rawErr = body.error?.message || 'Failed to update user email.';
        if (rawErr.includes('EMAIL_EXISTS')) {
          res.status(409).json({
            error: 'That email address is already linked to another Rocket account.',
          });
          return;
        }
        res.status(400).json({ error: rawErr });
        return;
      }

      // Sync username -> email index and appLockStates metadata so username login and Forgot Password work immediately
      const existingLock =
        (await fetchAppLockStateFromFirestore(targetUid)) || appLockStates.get(targetUid);
      let usernameLower = normalizeHandle(existingLock?.username || '');
      if (!usernameLower) {
        const profiles = await fetchFirestoreUsersProfileMap();
        const prof = profiles.get(targetUid);
        usernameLower = normalizeHandle(prof?.username || '');
      }
      const now = Date.now();
      if (usernameLower && /^[a-z0-9_.]{3,24}$/.test(usernameLower)) {
        await persistAuthIndexEntry({
          uid: targetUid,
          email: nextEmail,
          usernameLower,
          updatedAt: now,
        });
      }
      if (existingLock) {
        await persistAppLockStateRecord({
          ...existingLock,
          email: nextEmail,
          username: usernameLower || existingLock.username,
          updatedAt: now,
        });
      }

      res.json({
        ok: true,
        uid: targetUid,
        email: nextEmail,
        username: usernameLower,
        message: `Email updated to ${nextEmail}. They can now sign in with Google or reset their password.`,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach Firebase Auth to update email.' });
    }
  });

  app.post('/api/admin/users/set-locked', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!isAdminAuthUser(req.authUser)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const targetUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    const locked = Boolean(req.body?.locked);
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';
    if (!targetUid || !/^[a-zA-Z0-9:_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Valid target user ID is required.' });
      return;
    }
    if (targetUid === req.authUser?.uid) {
      res.status(400).json({ error: 'You cannot lock your own admin account.' });
      return;
    }
    if (!FCM_ACCOUNT) {
      res.status(503).json({ error: 'Server Firebase Admin credentials are not configured.' });
      return;
    }
    const targetUser = await lookupFirebaseAuthUserByUid(targetUid);
    if (!targetUser) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (isAdminEmailString(targetUser.email)) {
      res.status(400).json({ error: 'Admin accounts cannot be locked.' });
      return;
    }
    const accessToken = await getIdentityAccessToken();
    if (!accessToken) {
      res.status(503).json({ error: 'Could not obtain Firebase Admin access token.' });
      return;
    }
    try {
      const updatePayload: Record<string, unknown> = {
        localId: targetUid,
        disableUser: locked,
      };
      if (locked) {
        updatePayload.validSince = String(Math.floor(Date.now() / 1000));
      }
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
          FCM_ACCOUNT.projectId,
        )}/accounts:update`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(updatePayload),
        },
      );
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
        res.status(502).json({
          error: errBody.error?.message || 'Failed to update Firebase account lock status.',
        });
        return;
      }

      const existing = (await fetchAppLockStateFromFirestore(targetUid)) || appLockStates.get(targetUid);
      const now = Date.now();
      const nextRec: AppLockStateRecord = {
        uid: targetUid,
        email: targetUser.email || existing?.email || '',
        displayName: existing?.displayName || targetUser.displayName || 'Member',
        username: existing?.username || '',
        enabled: Boolean(existing?.enabled),
        pinLength: existing?.pinLength === 6 ? 6 : 4,
        resetVersion: existing?.resetVersion || 0,
        adminResetAt: existing?.adminResetAt || 0,
        resetRequested: Boolean(existing?.resetRequested),
        resetRequestedAt: existing?.resetRequestedAt || 0,
        accountLocked: locked,
        accountLockedReason: locked ? reason : '',
        accountLockedAt: locked ? now : 0,
        updatedAt: now,
      };
      await persistAppLockStateRecord(nextRec);
      res.json({ ok: true, uid: targetUid, disabled: locked });
    } catch {
      res.status(502).json({ error: 'Could not reach Firebase Auth to update account lock.' });
    }
  });

  app.post('/api/admin/users/delete', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!isAdminAuthUser(req.authUser)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const targetUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    if (!targetUid || !/^[a-zA-Z0-9:_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Valid target user ID is required.' });
      return;
    }
    if (targetUid === req.authUser?.uid) {
      res.status(400).json({ error: 'You cannot delete your own admin account.' });
      return;
    }
    if (!FCM_ACCOUNT) {
      res.status(503).json({ error: 'Server Firebase Admin credentials are not configured.' });
      return;
    }
    const targetUser = await lookupFirebaseAuthUserByUid(targetUid);
    if (targetUser && isAdminEmailString(targetUser.email)) {
      res.status(400).json({ error: 'Admin accounts cannot be deleted.' });
      return;
    }
    const accessToken = await getIdentityAccessToken();
    if (!accessToken) {
      res.status(503).json({ error: 'Could not obtain Firebase Admin access token.' });
      return;
    }

    // Grab username before deleting profile so authIndex can be released cleanly
    let usernameLower = '';
    const lockRec = appLockStates.get(targetUid);
    if (lockRec?.username) usernameLower = lockRec.username.trim().toLowerCase().replace(/^@+/, '');
    if (!usernameLower) {
      const profiles = await fetchFirestoreUsersProfileMap();
      const prof = profiles.get(targetUid);
      if (prof?.username) usernameLower = prof.username.trim().toLowerCase().replace(/^@+/, '');
    }

    // Delete from Firebase Authentication first (if account still exists in Auth)
    if (targetUser) {
      try {
        const resp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
            FCM_ACCOUNT.projectId,
          )}/accounts:delete`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ localId: targetUid }),
          },
        );
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
          res.status(502).json({
            error: errBody.error?.message || 'Failed to delete user from Firebase Auth.',
          });
          return;
        }
      } catch {
        res.status(502).json({ error: 'Could not reach Firebase Auth to delete account.' });
        return;
      }
    }

    // Delete user's Firestore records & local caches
    const deleteTasks: Array<Promise<void>> = [
      deleteFirestoreDocument('users', targetUid),
      deleteFirestoreDocument('privacyLists', targetUid),
      deleteFirestoreDocument('appLockStates', targetUid),
    ];
    if (usernameLower) {
      const idxEntry = authIndexByUsername.get(usernameLower);
      if (!idxEntry || idxEntry.uid === targetUid) {
        authIndexByUsername.delete(usernameLower);
        persistAuthIndex();
        deleteTasks.push(deleteFirestoreDocument('authIndex', usernameLower));
      }
    }
    for (const [k, v] of Array.from(authIndexByUsername.entries())) {
      if (v.uid === targetUid) {
        authIndexByUsername.delete(k);
        persistAuthIndex();
        deleteTasks.push(deleteFirestoreDocument('authIndex', k));
      }
    }
    await Promise.all(deleteTasks);

    appLockStates.delete(targetUid);
    lockedUserUids.delete(targetUid);
    persistAppLockStates();

    if (pushTokensByUid.has(targetUid)) {
      pushTokensByUid.delete(targetUid);
      persistPushTokens();
    }

    res.json({ ok: true, uid: targetUid });
  });

  app.post('/api/push/register', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const rawPlatform = typeof req.body?.platform === 'string' ? req.body.platform : 'android';
    const platform: 'android' | 'ios' | 'web' =
      rawPlatform === 'ios' ? 'ios' : rawPlatform === 'web' ? 'web' : 'android';

    if (!/^[A-Za-z0-9_-]{4,160}$/.test(deviceId) || !token || token.length > 4096) {
      res.status(400).json({ error: 'Invalid device push token payload.' });
      return;
    }
    upsertPushToken(uid, deviceId, token, platform);
    void mirrorPushTokenToFirestore(uid, { deviceId, token, platform, updatedAt: Date.now() });
    res.json({
      ok: true,
      enabled: Boolean(FCM_ACCOUNT),
      registeredDevices: getPushTokenCountForUid(uid),
    });
  });

  app.post('/api/push/unregister', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    if (deviceId) removePushDevice(uid, deviceId);
    res.json({ ok: true });
  });

  app.post('/api/push/message', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const chatId = typeof req.body?.chatId === 'string' ? req.body.chatId.trim().slice(0, 180) : '';
    const isGroup = Boolean(req.body?.isGroup);
    const senderName =
      typeof req.body?.senderName === 'string' && req.body.senderName.trim()
        ? req.body.senderName.trim().slice(0, 60)
        : req.authUser?.name || 'Rocket Friend';
    const chatTitle =
      typeof req.body?.chatTitle === 'string' ? req.body.chatTitle.trim().slice(0, 80) : '';
    const preview =
      typeof req.body?.preview === 'string' && req.body.preview.trim()
        ? req.body.preview.trim().slice(0, 180)
        : 'New message';
    const rawRecipients: unknown[] = Array.isArray(req.body?.recipientIds)
      ? req.body.recipientIds
      : [];
    const recipientIds: string[] = rawRecipients
      .filter(
        (r: unknown): r is string =>
          typeof r === 'string' && r.trim().length > 0 && r.trim() !== uid,
      )
      .map((r: string) => r.trim())
      .slice(0, 30);

    if (!chatId || recipientIds.length === 0) {
      res.json({ ok: true, sent: 0 });
      return;
    }

    // Only skip recipients that are actively viewing this exact chat in the foreground right now.
    // Recipients on Home/Together/Profile/other chats still receive the push (handled cleanly in-app
    // without duplicate shade banners when foreground, or as a heads-up notification when closed/locked).
    const pushTargets = recipientIds.filter(
      (targetUid: string) =>
        !getAuthenticatedClientsByUid(targetUid).some(
          (c) =>
            isClientActivelyForeground(c) &&
            c.activeChatId === chatId &&
            c.activeChatIsGroup === isGroup,
        ),
    );
    if (pushTargets.length === 0 || !FCM_ACCOUNT) {
      res.json({ ok: true, sent: 0, enabled: Boolean(FCM_ACCOUNT) });
      return;
    }

    const visibleTargets = pushTargets.filter((t) => !isPushContentHiddenForUser(t));
    const hiddenTargets = pushTargets.filter((t) => isPushContentHiddenForUser(t));
    const title = isGroup && chatTitle ? `${chatTitle}` : senderName;
    const body = isGroup && chatTitle ? `${senderName}: ${preview}` : preview;
    let sent = 0;
    if (visibleTargets.length > 0) {
      sent += await sendFcmToUsers(visibleTargets, {
        title,
        body,
        channelId: 'messages',
        tag: `chat_${chatId}`,
        priority: 'HIGH',
        ttlSec: 86_400,
        data: {
          type: 'chat',
          chatId,
          isGroup: isGroup ? '1' : '0',
          senderUid: uid,
          senderName,
          chatTitle,
          preview,
        },
      });
    }
    if (hiddenTargets.length > 0) {
      sent += await sendFcmToUsers(hiddenTargets, {
        title: 'Rocket',
        body: 'Content hidden',
        channelId: 'messages',
        tag: `chat_${chatId}`,
        priority: 'HIGH',
        ttlSec: 86_400,
        isPrivate: true,
        data: {
          type: 'chat',
          chatId,
          isGroup: isGroup ? '1' : '0',
          hidden: '1',
        },
      });
    }
    res.json({ ok: true, sent, enabled: true });
  });

  app.post('/api/push/call', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const callId = typeof req.body?.callId === 'string' ? req.body.callId.trim().slice(0, 120) : '';
    const calleeUid = typeof req.body?.calleeUid === 'string' ? req.body.calleeUid.trim().slice(0, 128) : '';
    const kind: DirectCallKind = req.body?.kind === 'video' ? 'video' : 'voice';
    const callerName =
      typeof req.body?.callerName === 'string' && req.body.callerName.trim()
        ? req.body.callerName.trim().slice(0, 60)
        : req.authUser?.name || 'Friend';
    const callerPhotoUrl =
      typeof req.body?.callerPhotoUrl === 'string' && req.body.callerPhotoUrl.startsWith('https://')
        ? req.body.callerPhotoUrl.slice(0, 2000)
        : '';

    if (!callId || !calleeUid || calleeUid === uid || !FCM_ACCOUNT) {
      res.json({ ok: true, sent: 0, enabled: Boolean(FCM_ACCOUNT) });
      return;
    }
    const calleeHasForeground = getAuthenticatedClientsByUid(calleeUid).some((c) =>
      isClientActivelyForeground(c),
    );
    if (calleeHasForeground) {
      res.json({ ok: true, sent: 0, enabled: true });
      return;
    }

    const declineSig = signCallDeclineToken(callId, calleeUid);
    const hideCall = isPushContentHiddenForUser(calleeUid);
    const sent = await sendFcmToUsers([calleeUid], {
      title: hideCall ? 'Rocket' : callerName,
      body: hideCall ? 'Content hidden' : `Incoming ${kind === 'video' ? 'video' : 'voice'} call...`,
      channelId: 'calls',
      tag: callId,
      priority: 'HIGH',
      ttlSec: 45,
      dataOnly: true,
      data: {
        type: 'call',
        callId,
        kind,
        callerUid: uid,
        calleeUid,
        callerName: hideCall ? 'Rocket' : callerName,
        callerPhotoUrl: hideCall ? '' : callerPhotoUrl,
        declineSig,
        ...(hideCall ? { hidden: '1' } : {}),
      },
    });
    res.json({ ok: true, sent, enabled: true });
  });

  app.post('/api/push/call-decline', (req, res) => {
    const callId = typeof req.body?.callId === 'string' ? req.body.callId.trim().slice(0, 120) : '';
    const calleeUid = typeof req.body?.uid === 'string' ? req.body.uid.trim().slice(0, 128) : '';
    const sig = typeof req.body?.sig === 'string' ? req.body.sig.trim().slice(0, 64) : '';
    if (!verifyCallDeclineToken(callId, calleeUid, sig)) {
      res.status(403).json({ error: 'Invalid call decline signature.' });
      return;
    }
    const call = directCalls.get(callId);
    if (call && call.calleeUid === calleeUid && call.status === 'ringing') {
      endDirectCall(call, 'Call declined', true, 'declined');
    }
    res.json({ ok: true });
  });

  app.post('/api/push/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUser?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!FCM_ACCOUNT) {
      res.json({ ok: false, sent: 0, enabled: false, reason: 'fcm_not_configured' });
      return;
    }
    const devices = await hydratePushTokensFromFirestore(uid, true);
    if (devices.length === 0) {
      res.json({ ok: false, sent: 0, enabled: true, registeredDevices: 0, reason: 'no_device_token' });
      return;
    }
    const rawDelay = typeof req.body?.delayMs === 'number' ? req.body.delayMs : 0;
    const delayMs = Math.max(0, Math.min(5000, Math.round(rawDelay)));
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const sent = await sendFcmToUsers([uid], {
      title: 'Rocket Notifications Ready',
      body: 'Closed-app message and call alerts are working on this phone!',
      channelId: 'messages',
      tag: `test_${Date.now()}`,
      priority: 'HIGH',
      ttlSec: 300,
      data: {
        type: 'test',
      },
    });
    res.json({
      ok: sent > 0,
      sent,
      enabled: true,
      registeredDevices: devices.length,
    });
  });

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

  // ==================== YOUTUBE DISCOVERY & SHORTS PROXY ====================
  interface YouTubeVideoDTO {
    videoId: string;
    title: string;
    channelId: string;
    channelTitle: string;
    thumbnailUrl: string;
    durationSec: number;
    durationLabel: string;
    viewCountLabel: string;
    publishedAt: string;
    isShort: boolean;
  }

  interface YouTubeCacheEntry {
    expiresAt: number;
    items: YouTubeVideoDTO[];
  }

  const YOUTUBE_CATEGORY_IDS: Record<string, string | undefined> = {
    trending: undefined,
    music: '10',
    gaming: '20',
    sports: '17',
    comedy: '23',
    movies: '1',
    tech: '28',
  };
  const YOUTUBE_ALLOWED_REGIONS = new Set(['IN', 'US', 'GB']);
  const YOUTUBE_ALLOWED_LANGUAGES: Record<string, string> = {
    any: '',
    en: 'English',
    hi: 'Hindi',
    te: 'Telugu',
    ta: 'Tamil',
    kn: 'Kannada',
    ml: 'Malayalam',
    es: 'Spanish',
  };
  const YOUTUBE_TOPIC_QUERIES: Record<string, string> = {
    cricket: 'cricket highlights',
    gaming: 'gaming gameplay',
    tech: 'tech gadgets review',
    movies: 'movie trailer cinema',
    comedy: 'standup comedy funny',
    music: 'official music video song',
    anime: 'anime edits moments',
    fitness: 'workout fitness gym',
    cars: 'supercars bikes review',
    food: 'street food recipe',
    travel: 'travel vlog adventure',
    science: 'science space facts',
    memes: 'trending funny memes',
    podcasts: 'podcast clips interview',
    finance: 'personal finance investing',
    news: 'breaking news explained',
  };
  const CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{20,24}$/;
  const youtubeCache = new Map<string, YouTubeCacheEntry>();
  const youtubeSearchRateBuckets = new Map<string, number[]>();
  const youtubeForYouRateBuckets = new Map<string, number[]>();
  const YOUTUBE_CACHE_MAX_ENTRIES = 500;

  const getYouTubeApiKey = (): string => (process.env.YOUTUBE_API_KEY || '').trim();

  const readYouTubeCache = (key: string): YouTubeVideoDTO[] | null => {
    const hit = youtubeCache.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      youtubeCache.delete(key);
      return null;
    }
    return hit.items;
  };

  const writeYouTubeCache = (key: string, items: YouTubeVideoDTO[], ttlMs: number): void => {
    if (youtubeCache.size >= YOUTUBE_CACHE_MAX_ENTRIES) {
      const oldestKey = youtubeCache.keys().next().value;
      if (oldestKey) youtubeCache.delete(oldestKey);
    }
    youtubeCache.set(key, { expiresAt: Date.now() + ttlMs, items });
  };

  const parseIsoDurationSeconds = (raw: string | undefined): number => {
    if (!raw) return 0;
    const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(raw.trim());
    if (!m) return 0;
    return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  };

  const formatDurationLabel = (sec: number): string => {
    if (!Number.isFinite(sec) || sec <= 0) return '0:00';
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const formatCompactViewCount = (raw: string | undefined): string => {
    const n = Number(raw || 0);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B views`;
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M views`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K views`;
    return `${n} views`;
  };

  const mapRawYouTubeVideo = (item: {
    id?: string;
    snippet?: {
      title?: string;
      channelId?: string;
      channelTitle?: string;
      publishedAt?: string;
      thumbnails?: {
        maxres?: { url?: string };
        standard?: { url?: string };
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    contentDetails?: { duration?: string };
    statistics?: { viewCount?: string };
    status?: { embeddable?: boolean; privacyStatus?: string };
  }): YouTubeVideoDTO | null => {
    const videoId = typeof item.id === 'string' ? item.id.trim() : '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
    if (item.status && (item.status.embeddable === false || item.status.privacyStatus === 'private')) {
      return null;
    }
    const rawChannelId = typeof item.snippet?.channelId === 'string' ? item.snippet.channelId.trim() : '';
    const channelId = CHANNEL_ID_RE.test(rawChannelId) ? rawChannelId : '';
    const thumbs = item.snippet?.thumbnails;
    const thumbnailUrl =
      thumbs?.high?.url ||
      thumbs?.medium?.url ||
      thumbs?.standard?.url ||
      thumbs?.default?.url ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const title = String(item.snippet?.title || 'Untitled video').trim().slice(0, 140);
    const durationSec = parseIsoDurationSeconds(item.contentDetails?.duration);
    const isShort = (durationSec > 0 && durationSec <= 65) || /#shorts?\b/i.test(title);
    return {
      videoId,
      title,
      channelId,
      channelTitle: String(item.snippet?.channelTitle || 'YouTube').trim().slice(0, 80),
      thumbnailUrl,
      durationSec,
      durationLabel: durationSec > 0 ? formatDurationLabel(durationSec) : 'LIVE',
      viewCountLabel: formatCompactViewCount(item.statistics?.viewCount),
      publishedAt: String(item.snippet?.publishedAt || ''),
      isShort,
    };
  };

  const parseYouTubeApiError = async (resp: Response): Promise<{ status: number; message: string }> => {
    const body = (await resp.json().catch(() => ({}))) as {
      error?: { message?: string; errors?: Array<{ reason?: string }> };
    };
    const reason = body.error?.errors?.[0]?.reason || '';
    if (resp.status === 403 && reason === 'quotaExceeded') {
      return {
        status: 429,
        message: 'Daily YouTube feed limit reached. It resets automatically tomorrow — you can still paste any YouTube link to Watch Together.',
      };
    }
    if (resp.status === 400 || resp.status === 403) {
      return {
        status: 502,
        message: 'YouTube API rejected the request. Double-check that YouTube Data API v3 is enabled for YOUTUBE_API_KEY.',
      };
    }
    return { status: 502, message: 'Could not load YouTube videos right now. Please try again.' };
  };

  const enrichYouTubeVideosByIds = async (apiKey: string, ids: string[]): Promise<YouTubeVideoDTO[]> => {
    const cleanIds = ids.filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)).slice(0, 30);
    if (cleanIds.length === 0) return [];
    const params = new URLSearchParams({
      part: 'snippet,contentDetails,statistics,status',
      id: cleanIds.join(','),
      maxResults: String(cleanIds.length),
      key: apiKey,
    });
    const resp = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params.toString()}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      const apiErr = await parseYouTubeApiError(resp);
      throw apiErr;
    }
    const data = (await resp.json()) as { items?: Parameters<typeof mapRawYouTubeVideo>[0][] };
    const byId = new Map<string, YouTubeVideoDTO>();
    for (const raw of data.items || []) {
      const dto = mapRawYouTubeVideo(raw);
      if (dto) byId.set(dto.videoId, dto);
    }
    // Preserve search order
    const ordered: YouTubeVideoDTO[] = [];
    for (const id of cleanIds) {
      const item = byId.get(id);
      if (item) ordered.push(item);
    }
    return ordered;
  };

  const normalizeYouTubeLang = (raw: unknown): string => {
    const code = String(raw || 'any').trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(YOUTUBE_ALLOWED_LANGUAGES, code) ? code : 'any';
  };

  const parseChannelIdList = (raw: unknown, maxCount: number): string[] => {
    if (!raw) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of String(raw).split(',')) {
      const id = part.trim();
      if (CHANNEL_ID_RE.test(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
        if (out.length >= maxCount) break;
      }
    }
    return out;
  };

  const fetchChannelUploadsByIds = async (
    apiKey: string,
    channelIds: string[],
    perChannelLimit = 5,
  ): Promise<YouTubeVideoDTO[]> => {
    const cleanChannels = channelIds.filter((id) => CHANNEL_ID_RE.test(id)).slice(0, 12);
    if (cleanChannels.length === 0) return [];
    const results: YouTubeVideoDTO[] = [];
    const uncachedChannels: string[] = [];
    for (const chId of cleanChannels) {
      const hit = readYouTubeCache(`chan:${chId}`);
      if (hit) {
        results.push(...hit.slice(0, perChannelLimit));
      } else {
        uncachedChannels.push(chId);
      }
    }

    if (uncachedChannels.length > 0) {
      const videoIdsToEnrich: string[] = [];
      const playlistResults = await Promise.allSettled(
        uncachedChannels.map(async (chId) => {
          const uploadsPlaylistId = `UU${chId.slice(2)}`;
          const params = new URLSearchParams({
            part: 'contentDetails',
            playlistId: uploadsPlaylistId,
            maxResults: String(Math.min(10, Math.max(perChannelLimit, 6))),
            key: apiKey,
          });
          const resp = await fetch(
            `https://www.googleapis.com/youtube/v3/playlistItems?${params.toString()}`,
            { signal: AbortSignal.timeout(8_000) },
          );
          if (!resp.ok) {
            if (resp.status === 404) return { chId, ids: [] as string[] };
            throw await parseYouTubeApiError(resp);
          }
          const data = (await resp.json()) as {
            items?: Array<{ contentDetails?: { videoId?: string } }>;
          };
          const ids = (data.items || [])
            .map((it) => String(it.contentDetails?.videoId || '').trim())
            .filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id));
          return { chId, ids };
        }),
      );

      const idsByChannel = new Map<string, string[]>();
      let firstError: { status: number; message: string } | null = null;
      for (const settled of playlistResults) {
        if (settled.status === 'fulfilled') {
          idsByChannel.set(settled.value.chId, settled.value.ids);
          videoIdsToEnrich.push(...settled.value.ids);
        } else if (!firstError && settled.reason && typeof settled.reason === 'object' && 'status' in settled.reason) {
          firstError = settled.reason as { status: number; message: string };
        }
      }

      if (videoIdsToEnrich.length > 0) {
        const uniqueIds = Array.from(new Set(videoIdsToEnrich));
        const enrichedAll: YouTubeVideoDTO[] = [];
        for (let i = 0; i < uniqueIds.length; i += 30) {
          const batch = await enrichYouTubeVideosByIds(apiKey, uniqueIds.slice(i, i + 30));
          enrichedAll.push(...batch);
        }
        const byVid = new Map<string, YouTubeVideoDTO>();
        for (const v of enrichedAll) byVid.set(v.videoId, v);
        for (const [chId, ids] of idsByChannel.entries()) {
          const channelVids = ids
            .map((id) => byVid.get(id))
            .filter((v): v is YouTubeVideoDTO => Boolean(v));
          writeYouTubeCache(`chan:${chId}`, channelVids, 45 * 60 * 1000);
          results.push(...channelVids.slice(0, perChannelLimit));
        }
      } else if (firstError && results.length === 0) {
        throw firstError;
      }
    }

    const dedup = new Map<string, YouTubeVideoDTO>();
    for (const v of results) {
      if (!dedup.has(v.videoId)) dedup.set(v.videoId, v);
    }
    return Array.from(dedup.values()).sort(
      (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0),
    );
  };

  const fetchTopicVideos = async (
    apiKey: string,
    topicId: string,
    region: string,
    lang: string,
    mode: 'all' | 'shorts',
  ): Promise<YouTubeVideoDTO[]> => {
    const cacheKey = `topic:${region}:${lang}:${mode}:${topicId}`;
    const hit = readYouTubeCache(cacheKey);
    if (hit) return hit;

    const baseQuery = YOUTUBE_TOPIC_QUERIES[topicId] || topicId;
    const langWord = YOUTUBE_ALLOWED_LANGUAGES[lang] || '';
    const qParts = [baseQuery];
    if (langWord && lang !== 'en') qParts.push(langWord);
    if (mode === 'shorts') qParts.push('#shorts');

    const searchParams = new URLSearchParams({
      part: 'id',
      type: 'video',
      q: qParts.join(' '),
      videoEmbeddable: 'true',
      safeSearch: 'moderate',
      order: 'viewCount',
      publishedAfter: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      regionCode: region,
      maxResults: '12',
      key: apiKey,
    });
    if (lang !== 'any') searchParams.set('relevanceLanguage', lang);
    if (mode === 'shorts') searchParams.set('videoDuration', 'short');

    const searchResp = await fetch(
      `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!searchResp.ok) {
      throw await parseYouTubeApiError(searchResp);
    }
    const searchData = (await searchResp.json()) as {
      items?: Array<{ id?: { videoId?: string } }>;
    };
    const ids = (searchData.items || [])
      .map((it) => it.id?.videoId || '')
      .filter(Boolean);
    let items = await enrichYouTubeVideosByIds(apiKey, ids);
    if (mode === 'shorts') {
      items = items.filter((v) => v.durationSec > 0 && v.durationSec <= 185);
    }
    writeYouTubeCache(cacheKey, items, 2 * 60 * 60 * 1000);
    return items;
  };

  app.get('/api/youtube/feed', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rawCat = String(req.query.category || 'shorts').trim().toLowerCase();
    const category =
      rawCat === 'shorts' || rawCat in YOUTUBE_CATEGORY_IDS ? rawCat : 'shorts';
    const rawRegion = String(req.query.region || 'IN').trim().toUpperCase();
    const region = YOUTUBE_ALLOWED_REGIONS.has(rawRegion) ? rawRegion : 'IN';
    const lang = normalizeYouTubeLang(req.query.lang);

    const apiKey = getYouTubeApiKey();
    if (!apiKey) {
      res.json({
        configured: false,
        category,
        region,
        lang,
        cached: false,
        items: [],
        message:
          'YouTube Discovery needs YOUTUBE_API_KEY configured on the server. Once added, fresh Shorts and trending videos will load here automatically.',
      });
      return;
    }

    const cacheKey = `feed:${region}:${lang}:${category}`;
    const cached = readYouTubeCache(cacheKey);
    if (cached) {
      res.json({ configured: true, category, region, lang, cached: true, items: cached });
      return;
    }

    try {
      let items: YouTubeVideoDTO[] = [];
      if (category === 'shorts') {
        const langWord = YOUTUBE_ALLOWED_LANGUAGES[lang] || '';
        const q = langWord && lang !== 'en' ? `${langWord} #shorts` : '#shorts';
        const searchParams = new URLSearchParams({
          part: 'id',
          type: 'video',
          q,
          videoDuration: 'short',
          videoEmbeddable: 'true',
          safeSearch: 'moderate',
          order: 'viewCount',
          publishedAfter: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(),
          regionCode: region,
          maxResults: '25',
          key: apiKey,
        });
        if (lang !== 'any') searchParams.set('relevanceLanguage', lang);
        const searchResp = await fetch(
          `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`,
          { signal: AbortSignal.timeout(10_000) },
        );
        if (!searchResp.ok) {
          const apiErr = await parseYouTubeApiError(searchResp);
          res.status(apiErr.status).json({ error: apiErr.message });
          return;
        }
        const searchData = (await searchResp.json()) as {
          items?: Array<{ id?: { videoId?: string } }>;
        };
        const ids = (searchData.items || [])
          .map((it) => it.id?.videoId || '')
          .filter(Boolean);
        items = (await enrichYouTubeVideosByIds(apiKey, ids)).filter(
          (v) => v.durationSec > 0 && v.durationSec <= 185,
        );
        writeYouTubeCache(cacheKey, items, 60 * 60 * 1000);
      } else {
        const videoParams = new URLSearchParams({
          part: 'snippet,contentDetails,statistics,status',
          chart: 'mostPopular',
          regionCode: region,
          maxResults: '25',
          key: apiKey,
        });
        const catId = YOUTUBE_CATEGORY_IDS[category];
        if (catId) videoParams.set('videoCategoryId', catId);
        const resp = await fetch(
          `https://www.googleapis.com/youtube/v3/videos?${videoParams.toString()}`,
          { signal: AbortSignal.timeout(10_000) },
        );
        if (!resp.ok) {
          const apiErr = await parseYouTubeApiError(resp);
          res.status(apiErr.status).json({ error: apiErr.message });
          return;
        }
        const data = (await resp.json()) as {
          items?: Parameters<typeof mapRawYouTubeVideo>[0][];
        };
        items = (data.items || [])
          .map((raw) => mapRawYouTubeVideo(raw))
          .filter((v): v is YouTubeVideoDTO => Boolean(v));
        writeYouTubeCache(cacheKey, items, 30 * 60 * 1000);
      }

      res.json({ configured: true, category, region, lang, cached: false, items });
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      res.status(502).json({ error: 'Could not reach YouTube right now. Please try again.' });
    }
  });

  app.get('/api/youtube/for-you', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rawRegion = String(req.query.region || 'IN').trim().toUpperCase();
    const region = YOUTUBE_ALLOWED_REGIONS.has(rawRegion) ? rawRegion : 'IN';
    const lang = normalizeYouTubeLang(req.query.lang);
    const mode: 'all' | 'shorts' = String(req.query.mode || 'all').trim().toLowerCase() === 'shorts'
      ? 'shorts'
      : 'all';

    const rawTopics = String(req.query.topics || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((t) => Object.prototype.hasOwnProperty.call(YOUTUBE_TOPIC_QUERIES, t));
    const uniqueTopics = Array.from(new Set(rawTopics)).slice(0, 4);
    const channels = parseChannelIdList(req.query.channels, 4);

    const apiKey = getYouTubeApiKey();
    if (!apiKey) {
      res.json({
        configured: false,
        region,
        lang,
        mode,
        cached: false,
        items: [],
        message:
          'YouTube Discovery needs YOUTUBE_API_KEY configured on the server. Once added, your personalized For You feed will load here automatically.',
      });
      return;
    }

    const activeTopics = uniqueTopics.length > 0 ? uniqueTopics : ['trending', 'comedy', 'music'];
    const cacheKey = `foryou:${region}:${lang}:${mode}:${activeTopics.slice().sort().join(',')}:${channels.slice().sort().join(',')}`;
    const cached = readYouTubeCache(cacheKey);
    if (cached) {
      res.json({ configured: true, region, lang, mode, cached: true, items: cached });
      return;
    }

    const uid = req.authUser?.uid || getClientIp(req);
    const hasUncachedTopic = activeTopics.some((t) =>
      Object.prototype.hasOwnProperty.call(YOUTUBE_TOPIC_QUERIES, t)
        ? !readYouTubeCache(`topic:${region}:${lang}:${mode}:${t}`)
        : false,
    );
    if (hasUncachedTopic && !checkRateBucket(youtubeForYouRateBuckets, `yt_fy:${uid}`, 20, 10 * 60 * 1000)) {
      res.status(429).json({
        error: 'Feed is refreshing too quickly. Please wait a minute and try again.',
      });
      return;
    }

    try {
      const buckets: YouTubeVideoDTO[][] = [];
      let allFromCache = true;

      if (channels.length > 0) {
        const chVids = await fetchChannelUploadsByIds(apiKey, channels, 3).catch(() => []);
        const filteredCh = mode === 'shorts'
          ? chVids.filter((v) => v.durationSec > 0 && v.durationSec <= 185)
          : chVids;
        if (filteredCh.length > 0) buckets.push(filteredCh);
      }

      const validTopicIds = activeTopics.filter((t) =>
        Object.prototype.hasOwnProperty.call(YOUTUBE_TOPIC_QUERIES, t),
      );
      if (validTopicIds.length > 0) {
        const settled = await Promise.allSettled(
          validTopicIds.map(async (topicId) => {
            if (!readYouTubeCache(`topic:${region}:${lang}:${mode}:${topicId}`)) {
              allFromCache = false;
            }
            return fetchTopicVideos(apiKey, topicId, region, lang, mode);
          }),
        );
        let firstErr: { status: number; message: string } | null = null;
        for (const r of settled) {
          if (r.status === 'fulfilled' && r.value.length > 0) {
            buckets.push(r.value);
          } else if (r.status === 'rejected' && !firstErr && r.reason && typeof r.reason === 'object' && 'status' in r.reason) {
            firstErr = r.reason as { status: number; message: string };
          }
        }
        if (buckets.length === 0 && firstErr) {
          res.status(firstErr.status).json({ error: firstErr.message });
          return;
        }
      }

      // Interleave round-robin across followed creators & chosen topics for balanced discovery
      const seen = new Set<string>();
      const merged: YouTubeVideoDTO[] = [];
      const maxLen = buckets.reduce((acc, b) => Math.max(acc, b.length), 0);
      for (let i = 0; i < maxLen && merged.length < 28; i++) {
        for (const bucket of buckets) {
          const v = bucket[i];
          if (v && !seen.has(v.videoId)) {
            seen.add(v.videoId);
            merged.push(v);
            if (merged.length >= 28) break;
          }
        }
      }

      writeYouTubeCache(cacheKey, merged, 30 * 60 * 1000);
      res.json({ configured: true, region, lang, mode, cached: allFromCache, items: merged });
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      res.status(502).json({ error: 'Could not build your feed right now. Please try again.' });
    }
  });

  app.get('/api/youtube/following', requireAuth, async (req: AuthenticatedRequest, res) => {
    const mode: 'all' | 'shorts' = String(req.query.mode || 'all').trim().toLowerCase() === 'shorts'
      ? 'shorts'
      : 'all';
    const channels = parseChannelIdList(req.query.channels, 12);

    const apiKey = getYouTubeApiKey();
    if (!apiKey) {
      res.json({
        configured: false,
        mode,
        cached: false,
        items: [],
        message:
          'YouTube Discovery needs YOUTUBE_API_KEY configured on the server before loading followed channels.',
      });
      return;
    }

    if (channels.length === 0) {
      res.json({ configured: true, mode, cached: true, items: [] });
      return;
    }

    try {
      const allCached = channels.every((c) => Boolean(readYouTubeCache(`chan:${c}`)));
      let items = await fetchChannelUploadsByIds(apiKey, channels, 5);
      if (mode === 'shorts') {
        items = items.filter((v) => v.durationSec > 0 && v.durationSec <= 185);
      }
      res.json({ configured: true, mode, cached: allCached, items: items.slice(0, 30) });
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      res.status(502).json({ error: 'Could not load followed channels right now.' });
    }
  });

  app.get('/api/youtube/search', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rawQuery = String(req.query.q || '').trim().slice(0, 80);
    const shortsOnly = String(req.query.shorts || '0') === '1';
    const rawRegion = String(req.query.region || 'IN').trim().toUpperCase();
    const region = YOUTUBE_ALLOWED_REGIONS.has(rawRegion) ? rawRegion : 'IN';
    const lang = normalizeYouTubeLang(req.query.lang);

    if (!rawQuery) {
      res.status(400).json({ error: 'Enter a search term.' });
      return;
    }

    const apiKey = getYouTubeApiKey();
    if (!apiKey) {
      res.json({
        configured: false,
        query: rawQuery,
        shortsOnly,
        region,
        lang,
        cached: false,
        items: [],
        message:
          'YouTube Discovery needs YOUTUBE_API_KEY configured on the server before searching.',
      });
      return;
    }

    const cacheKey = `search:${region}:${lang}:${shortsOnly ? 's' : 'v'}:${rawQuery.toLowerCase()}`;
    const cached = readYouTubeCache(cacheKey);
    if (cached) {
      res.json({ configured: true, query: rawQuery, shortsOnly, region, lang, cached: true, items: cached });
      return;
    }

    const uid = req.authUser?.uid || getClientIp(req);
    if (!checkRateBucket(youtubeSearchRateBuckets, `yt_s:${uid}`, 12, 5 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many searches in a short time. Please wait a couple of minutes.',
      });
      return;
    }

    try {
      const langWord = YOUTUBE_ALLOWED_LANGUAGES[lang] || '';
      const qParts = [rawQuery];
      if (langWord && lang !== 'en' && !rawQuery.toLowerCase().includes(langWord.toLowerCase())) {
        qParts.push(langWord);
      }
      if (shortsOnly) qParts.push('#shorts');

      const searchParams = new URLSearchParams({
        part: 'id',
        type: 'video',
        q: qParts.join(' '),
        videoEmbeddable: 'true',
        safeSearch: 'moderate',
        regionCode: region,
        maxResults: '18',
        key: apiKey,
      });
      if (lang !== 'any') searchParams.set('relevanceLanguage', lang);
      if (shortsOnly) searchParams.set('videoDuration', 'short');

      const searchResp = await fetch(
        `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`,
        { signal: AbortSignal.timeout(10_000) },
      );
      if (!searchResp.ok) {
        const apiErr = await parseYouTubeApiError(searchResp);
        res.status(apiErr.status).json({ error: apiErr.message });
        return;
      }
      const searchData = (await searchResp.json()) as {
        items?: Array<{ id?: { videoId?: string } }>;
      };
      const ids = (searchData.items || [])
        .map((it) => it.id?.videoId || '')
        .filter(Boolean);
      const items = await enrichYouTubeVideosByIds(apiKey, ids);
      writeYouTubeCache(cacheKey, items, 2 * 60 * 60 * 1000);
      res.json({ configured: true, query: rawQuery, shortsOnly, region, lang, cached: false, items });
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      res.status(502).json({ error: 'Search failed right now. Please try again.' });
    }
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

  // Public Privacy Policy endpoint for Google OAuth verification & user transparency
  app.get('/privacy', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Privacy Policy — Rocket</title>
  <meta name="description" content="Rocket Privacy Policy explaining how we collect, use, store, protect, and delete your data, including Google Sign-In and Google Drive read-only access for Together Party.">
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Inter, sans-serif; background: #080A11; color: #E2E8F0; line-height: 1.65; margin: 0; padding: 0; }
    .topbar { border-bottom: 1px solid #1E2538; background: #0B0F1A; }
    .topbar-inner { max-width: 860px; margin: 0 auto; padding: 16px 20px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .brand { color: #FFFFFF; font-weight: 800; font-size: 17px; text-decoration: none; letter-spacing: -0.02em; display: inline-flex; align-items: center; gap: 8px; }
    .brand-dot { width: 10px; height: 10px; border-radius: 999px; background: #7052FF; display: inline-block; }
    nav { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; }
    nav a { color: #94A3B8; text-decoration: none; font-weight: 600; }
    nav a:hover, nav a.active { color: #FFFFFF; }
    .wrap { max-width: 860px; margin: 0 auto; padding: 32px 20px 64px; }
    .container { background: #0E121E; padding: 36px 32px; border-radius: 20px; border: 1px solid #1E2538; }
    h1 { color: #FFFFFF; font-size: 28px; margin: 8px 0 6px; letter-spacing: -0.02em; }
    .meta { color: #94A3B8; font-size: 13px; margin: 0 0 24px; }
    h2 { color: #C4B5FD; font-size: 18px; margin: 28px 0 10px; padding-top: 14px; border-top: 1px solid #1B2234; }
    h3 { color: #F1F5F9; font-size: 15px; margin: 16px 0 6px; }
    p, li { color: #CBD5E1; font-size: 14.5px; }
    ul { padding-left: 20px; margin: 8px 0 14px; }
    li { margin-bottom: 6px; }
    a { color: #93C5FD; }
    code { background: #161C2E; border: 1px solid #252E47; padding: 2px 6px; border-radius: 6px; font-size: 12.5px; color: #E2E8F0; word-break: break-all; }
    .badge { display: inline-block; background: rgba(112, 82, 255, 0.16); color: #C4B5FD; border: 1px solid rgba(112, 82, 255, 0.4); padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; }
    .callout { background: #121728; border: 1px solid #283252; border-left: 3px solid #7052FF; border-radius: 10px; padding: 14px 16px; margin: 14px 0; }
    .callout p { margin: 0; color: #E2E8F0; }
    .footer { max-width: 860px; margin: 0 auto; padding: 0 20px 40px; text-align: center; color: #64748B; font-size: 12.5px; }
    .footer a { color: #94A3B8; text-decoration: none; margin: 0 8px; }
    .footer a:hover { color: #FFFFFF; }
    @media (max-width: 600px) { .container { padding: 24px 18px; } h1 { font-size: 24px; } }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/"><span class="brand-dot"></span>Rocket</a>
      <nav aria-label="Site navigation">
        <a href="/">Home</a>
        <a href="/privacy" class="active">Privacy Policy</a>
        <a href="/terms">Terms of Service</a>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <article class="container">
      <div class="badge">Rocket App · Privacy &amp; Data Protection</div>
      <h1>Privacy Policy</h1>
      <p class="meta">Effective Date: December 26, 2026 &nbsp;·&nbsp; Last Updated: December 26, 2026</p>

      <p>Welcome to <strong>Rocket</strong> ("Rocket", "we", "our", or "us"). Rocket is a social communication platform that lets users share posts and stories, exchange direct and group messages, place real-time audio and video calls, and watch videos together in synchronized watch parties ("Together Party"). This Privacy Policy explains clearly what information we collect, how we use and protect it, how we handle Google user data, and the choices and rights you have over your personal information.</p>

      <h2>1. Information We Collect</h2>
      <p>We collect only the information necessary to operate, secure, and improve Rocket:</p>
      <h3>a. Account &amp; Profile Information</h3>
      <ul>
        <li>Display name, chosen username (handle), email address, email verification status, and account privacy setting (public or private).</li>
        <li>Profile photo (either uploaded by you or provided by Google Sign-In when you choose to sign in with Google).</li>
        <li>Authentication credentials managed securely through Firebase Authentication (passwords are never stored in plain text).</li>
      </ul>
      <h3>b. User-Generated Content &amp; Social Graph</h3>
      <ul>
        <li>Posts, captions, stories, comments, likes, bookmarks, and media files (images or videos) you intentionally upload and share.</li>
        <li>Friend lists, friend requests, follow relationships, and blocked-user lists.</li>
        <li>Direct messages, group chat messages, reactions, shared attachments, and Together Party room chat messages.</li>
      </ul>
      <h3>c. Real-Time Calling &amp; Watch Party Metadata</h3>
      <ul>
        <li>Temporary call signaling data (WebRTC session descriptions, ICE candidates, call status, and mute/camera-off indicators) used solely to connect audio and video calls and keep watch parties synchronized between participants.</li>
        <li>Audio and video media streams in calls are transmitted directly between devices or via encrypted transport and are <strong>not recorded</strong> by Rocket.</li>
      </ul>
      <h3>d. Security, Support &amp; Technical Information</h3>
      <ul>
        <li>Optional App Lock settings (stored as salted hashes / account lock flags) if you enable App Lock on your device.</li>
        <li>Push notification device tokens (so you can receive message and call notifications when enabled).</li>
        <li>Limited security and anti-abuse logs such as IP-based rate-limit counters (for login, OTP verification, and password reset requests), account suspension/lock status, and essential error diagnostics.</li>
      </ul>

      <h2>2. How We Use Your Information</h2>
      <p>We use the information described above strictly to:</p>
      <ul>
        <li>Create, authenticate, and manage your Rocket account (including sending email verification codes and password reset links you request).</li>
        <li>Deliver core app features: social feed, stories, friend connections, real-time messaging, audio/video calling, notifications, and Together Party watch sessions.</li>
        <li>Stream video files you explicitly select from your Google Drive inside a Together Party room.</li>
        <li>Protect users and enforce safety by preventing spam, abuse, unauthorized access, and account hijacking.</li>
        <li>Respond to support, privacy, and data-deletion requests sent to <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a>.</li>
      </ul>
      <p>We <strong>do not</strong> sell your personal data, display third-party behavioral ads, or use your private messages or Google Drive files to train artificial intelligence or machine learning models.</p>

      <h2>3. Google API Services &amp; Google User Data (Limited Use)</h2>
      <p>Rocket integrates with Google Sign-In and the Google Drive API only when you choose to use those features:</p>
      <ul>
        <li><strong>Google Sign-In scopes (<code>openid</code>, <code>email</code>, <code>profile</code>):</strong> Used strictly to verify your identity, create or sign into your Rocket account, and populate your initial display name, verified email address, and profile avatar.</li>
        <li><strong>Google Drive read-only scope (<code>https://www.googleapis.com/auth/drive.readonly</code>):</strong> Requested only when you connect Google Drive inside Rocket's <strong>Together Party</strong> feature to browse or stream a video file you explicitly choose.</li>
      </ul>
      <h3>How Google Drive Data Is Handled</h3>
      <ul>
        <li><strong>Read-only access:</strong> Rocket can only read file metadata and stream content for the video you select. Rocket cannot edit, move, upload, share, or delete any file in your Google Drive.</li>
        <li><strong>In-memory OAuth tokens only:</strong> Google Drive OAuth access tokens are handled solely in temporary server/session memory while an active stream is running and are <strong>never written to disk, Cloud Firestore, or any persistent database</strong>.</li>
        <li><strong>No unauthorized sharing or retention:</strong> We do not download copies of your Drive files for permanent storage, do not share Drive contents with third parties, and discard streaming tokens when the watch session ends or expires.</li>
        <li><strong>Revoking Google access:</strong> You may revoke Rocket's access to your Google account at any time by visiting your <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account Third-Party Permissions</a> page.</li>
      </ul>
      <div class="callout">
        <p><strong>Google API Limited Use Disclosure:</strong> Rocket's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
      </div>

      <h2>4. Data Sharing &amp; Third-Party Service Providers</h2>
      <p>We do not sell, rent, or trade your personal information. We share limited data only with trusted infrastructure providers required to run Rocket:</p>
      <ul>
        <li><strong>Google Firebase (Authentication, Cloud Firestore, Cloud Messaging):</strong> Provides account authentication, encrypted cloud database storage, and push notification delivery.</li>
        <li><strong>Google Drive API &amp; YouTube:</strong> Used only when you actively choose to stream a Drive video or play an embedded YouTube video in Together Party. Their respective privacy policies govern content hosted on their platforms.</li>
        <li><strong>Email Delivery Infrastructure:</strong> Used strictly to deliver one-time verification codes (OTP) and password reset links requested by you or your account administrator.</li>
        <li><strong>Legal &amp; Safety Obligations:</strong> We may disclose information if required by applicable law, court order, or when reasonably necessary to prevent harm, fraud, or security threats.</li>
      </ul>

      <h2>5. Data Storage, Security &amp; Encryption</h2>
      <ul>
        <li>All communications between Rocket apps, web browsers, and backend servers are encrypted in transit using HTTPS/TLS.</li>
        <li>Real-time audio and video calls use encrypted WebRTC transport.</li>
        <li>Database access is protected by Firebase Security Rules and server-side authentication verification so users can only read and modify data they are authorized to access.</li>
        <li>Administrative controls (such as password reset dispatch, suspicious-account locking, and permanent account deletion) are strictly restricted to verified authorized administrators.</li>
      </ul>

      <h2>6. Data Retention &amp; Deletion</h2>
      <ul>
        <li><strong>Active accounts:</strong> We retain your profile, posts, messages, and friendships for as long as your account remains active so the app functions properly.</li>
        <li><strong>Google Drive session tokens:</strong> Retained only in memory during the active streaming session and discarded immediately when you disconnect, leave the party, or the token expires.</li>
        <li><strong>Rate-limit &amp; temporary OTP records:</strong> Automatically expire after a short window (minutes to hours).</li>
        <li><strong>Account &amp; data deletion:</strong> You may request permanent deletion of your account and associated personal data at any time by emailing <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a> from your registered email address (or via an administrator). Verified deletion requests permanently remove your authentication record, profile data, and index entries within 30 days, except where limited retention is required by law.</li>
      </ul>

      <h2>7. Your Privacy Rights &amp; Controls</h2>
      <p>Depending on where you live, you have the right to:</p>
      <ul>
        <li><strong>Access &amp; update:</strong> View and edit your profile name, username, avatar, and privacy mode (Public or Private) inside the app.</li>
        <li><strong>Control connections:</strong> Approve or decline friend requests and block other users at any time.</li>
        <li><strong>Delete data:</strong> Delete posts, stories, or request permanent account deletion.</li>
        <li><strong>Revoke permissions:</strong> Disconnect Google Drive or revoke Google Sign-In permissions anytime from your Google Account settings or disable camera, microphone, and notification permissions in your device settings.</li>
      </ul>

      <h2>8. Cookies &amp; Local Browser Storage</h2>
      <p>Rocket uses essential browser/device storage (such as Firebase authentication persistence, theme preferences, audio sensitivity settings, and optional local App Lock preferences) strictly to keep the app working smoothly. We do not use third-party advertising cookies or cross-site tracking pixels.</p>

      <h2>9. Children's Privacy</h2>
      <p>Rocket is not directed to children under the age of 13 (or the minimum age required by local law). We do not knowingly collect personal information from children. If you believe a child has provided us with personal data, please contact <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a> and we will promptly investigate and delete the account.</p>

      <h2>10. Changes to This Privacy Policy</h2>
      <p>We may update this Privacy Policy periodically as Rocket adds new features or as legal requirements evolve. When we make updates, we will revise the "Last Updated" date at the top of this page. Continued use of Rocket after changes are posted indicates your acceptance of the updated policy.</p>

      <h2>11. Contact Us</h2>
      <p>If you have any questions, privacy concerns, Google data inquiries, or deletion requests, please contact the Rocket team at:</p>
      <p><strong>Email:</strong> <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a></p>
    </article>
  </main>

  <footer class="footer">
    <a href="/">Home</a> ·
    <a href="/privacy">Privacy Policy</a> ·
    <a href="/terms">Terms of Service</a> ·
    <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a>
    <p style="margin-top:10px;">© 2026 Rocket App. All rights reserved.</p>
  </footer>
</body>
</html>`);
  });

  // Public Terms of Service endpoint for Google OAuth verification
  app.get('/terms', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Terms of Service — Rocket</title>
  <meta name="description" content="Terms of Service governing your use of Rocket, including accounts, content guidelines, real-time calls, and Google Drive Together Party integration.">
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Inter, sans-serif; background: #080A11; color: #E2E8F0; line-height: 1.65; margin: 0; padding: 0; }
    .topbar { border-bottom: 1px solid #1E2538; background: #0B0F1A; }
    .topbar-inner { max-width: 860px; margin: 0 auto; padding: 16px 20px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .brand { color: #FFFFFF; font-weight: 800; font-size: 17px; text-decoration: none; letter-spacing: -0.02em; display: inline-flex; align-items: center; gap: 8px; }
    .brand-dot { width: 10px; height: 10px; border-radius: 999px; background: #7052FF; display: inline-block; }
    nav { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; }
    nav a { color: #94A3B8; text-decoration: none; font-weight: 600; }
    nav a:hover, nav a.active { color: #FFFFFF; }
    .wrap { max-width: 860px; margin: 0 auto; padding: 32px 20px 64px; }
    .container { background: #0E121E; padding: 36px 32px; border-radius: 20px; border: 1px solid #1E2538; }
    h1 { color: #FFFFFF; font-size: 28px; margin: 8px 0 6px; letter-spacing: -0.02em; }
    .meta { color: #94A3B8; font-size: 13px; margin: 0 0 24px; }
    h2 { color: #C4B5FD; font-size: 18px; margin: 28px 0 10px; padding-top: 14px; border-top: 1px solid #1B2234; }
    p, li { color: #CBD5E1; font-size: 14.5px; }
    ul { padding-left: 20px; margin: 8px 0 14px; }
    li { margin-bottom: 6px; }
    a { color: #93C5FD; }
    .badge { display: inline-block; background: rgba(112, 82, 255, 0.16); color: #C4B5FD; border: 1px solid rgba(112, 82, 255, 0.4); padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; }
    .footer { max-width: 860px; margin: 0 auto; padding: 0 20px 40px; text-align: center; color: #64748B; font-size: 12.5px; }
    .footer a { color: #94A3B8; text-decoration: none; margin: 0 8px; }
    .footer a:hover { color: #FFFFFF; }
    @media (max-width: 600px) { .container { padding: 24px 18px; } h1 { font-size: 24px; } }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/"><span class="brand-dot"></span>Rocket</a>
      <nav aria-label="Site navigation">
        <a href="/">Home</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/terms" class="active">Terms of Service</a>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <article class="container">
      <div class="badge">Rocket App · Terms &amp; Conditions</div>
      <h1>Terms of Service</h1>
      <p class="meta">Effective Date: December 26, 2026 &nbsp;·&nbsp; Last Updated: December 26, 2026</p>

      <h2>1. Acceptance of Terms</h2>
      <p>By creating an account or accessing Rocket on the web or through the Rocket mobile app, you agree to these Terms of Service and our <a href="/privacy">Privacy Policy</a>. If you do not agree, please do not use Rocket.</p>

      <h2>2. Eligibility &amp; Accounts</h2>
      <ul>
        <li>You must be at least 13 years old (or the minimum legal age in your country) to use Rocket.</li>
        <li>You are responsible for maintaining the confidentiality of your account credentials and for all activity under your account.</li>
        <li>You agree to provide accurate registration information, including a valid email address for account verification and password recovery.</li>
      </ul>

      <h2>3. User Conduct &amp; Content</h2>
      <p>You retain ownership of the content you post and share on Rocket. By using the service, you agree not to:</p>
      <ul>
        <li>Upload, stream, or share illegal content, malware, spam, or material that violates another party's copyright or intellectual property rights.</li>
        <li>Harass, impersonate, threaten, or compromise the privacy or safety of other users.</li>
        <li>Attempt to bypass security controls, scrape private user data, or disrupt Rocket's servers or real-time calling infrastructure.</li>
      </ul>

      <h2>4. Third-Party Services &amp; Google Drive</h2>
      <p>Rocket offers optional integrations with third-party services including Google Sign-In, Google Drive (read-only streaming inside Together Party), and YouTube. Your use of those services is governed by their respective terms and privacy policies. Rocket only streams videos you are authorized to access and explicitly select.</p>

      <h2>5. Account Suspension &amp; Termination</h2>
      <p>We reserve the right to temporarily lock or permanently terminate accounts that violate these Terms, exhibit suspicious activity, or jeopardize the safety of other users. If you believe your account was locked in error, please contact <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a>.</p>

      <h2>6. Availability &amp; Disclaimer</h2>
      <p>Rocket is provided on an "as is" and "as available" basis. While we strive to keep messaging, calling, and watch parties reliable and secure, we cannot guarantee uninterrupted service at all times.</p>

      <h2>7. Changes to These Terms</h2>
      <p>We may update these Terms from time to time. Updated terms take effect when posted on this page with an updated "Last Updated" date.</p>

      <h2>8. Contact Us</h2>
      <p>For questions regarding these Terms of Service or account inquiries, reach us at <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a>.</p>
    </article>
  </main>

  <footer class="footer">
    <a href="/">Home</a> ·
    <a href="/privacy">Privacy Policy</a> ·
    <a href="/terms">Terms of Service</a> ·
    <a href="mailto:rocketapp.contact@gmail.com">rocketapp.contact@gmail.com</a>
    <p style="margin-top:10px;">© 2026 Rocket App. All rights reserved.</p>
  </footer>
</body>
</html>`);
  });

  // Serve Android Digital Asset Links explicitly (express.static ignores dotfiles by default)
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'dist', '.well-known', 'assetlinks.json'),
      path.resolve(process.cwd(), 'public', '.well-known', 'assetlinks.json'),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      res.status(404).json({ error: 'assetlinks.json not found.' });
      return;
    }
    res
      .status(200)
      .setHeader('Content-Type', 'application/json; charset=utf-8')
      .setHeader('Cache-Control', 'public, max-age=3600')
      .sendFile(found, { dotfiles: 'allow' });
  });

  // Mount Vite middleware in dev or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    // If a browser previously registered a PWA Service Worker on this dev URL,
    // SPA fallback would return HTML for /sw.js and trap the stale SW forever.
    // Serve a kill-switch script in dev so stale SWs immediately wipe caches and unregister.
    app.get(['/sw.js', '/dev-sw.js'], (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript; charset=utf-8');
      res.send(`
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .catch(() => undefined)
      .then(() => self.registration.unregister())
  );
});
`);
    });
    app.get('/registerSW.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript; charset=utf-8');
      res.send('/* Service worker disabled in dev preview */\n');
    });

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
      server: { middlewareMode: true, hmr: false, ws: false },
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
      gameId: null,
      authenticated: false,
      isAlive: true,
      isForeground: true,
      lastForegroundPingAt: Date.now(),
      activeChatId: null,
      activeChatIsGroup: false,
    };
    clients.set(socketId, client);

    sendJson(ws, {
      type: 'connected',
      socketId,
      serverTime: Date.now(),
    });

    ws.on('pong', () => {
      client.isAlive = true;
      // Do NOT refresh lastForegroundPingAt on low-level WS pongs: backgrounded/locked
      // Android WebViews keep answering pings, which previously caused closed-app FCM drops.
    });

    ws.on('message', async (raw) => {
      try {
      client.isAlive = true;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof data.type === 'string' ? data.type : '';

      if (type === 'ping') {
        sendJson(ws, { type: 'pong', serverTime: Date.now() });
        return;
      }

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
          rooms: getSortedRoomSummaries(verified.uid),
          serverTime: Date.now(),
        });
        sendJson(ws, {
          type: 'games:list',
          games: getGameRoomSummaries(),
          serverTime: Date.now(),
        });

        // Reattach active outgoing/accepted calls and replay ringing incoming calls after wake-up or reconnect
        reattachDirectCallsForClient(client);
        return;
      }

      if (type === 'app:visibility') {
        client.isForeground = Boolean(data.visible);
        client.lastForegroundPingAt = client.isForeground ? Date.now() : 0;
        if (client.isForeground) {
          if (typeof data.activeChatId === 'string' && data.activeChatId.trim()) {
            client.activeChatId = data.activeChatId.trim().slice(0, 180);
            client.activeChatIsGroup = Boolean(data.activeChatIsGroup);
          } else if ('activeChatId' in data) {
            client.activeChatId = null;
            client.activeChatIsGroup = false;
          }
        } else {
          client.activeChatId = null;
          client.activeChatIsGroup = false;
        }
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
        clearPendingRoomLeave(room.id, client.uid);
        client.roomId = room.id;
        room.emptySince = null;
        room.lastActivityAt = now;

        // If user entered by exact code or joined, grant them visibility to rejoin this private room
        if (room.hostUid !== client.uid && !room.invitedUids.includes(client.uid)) {
          room.invitedUids = Array.from(new Set([...room.invitedUids, client.uid])).slice(0, 60);
        }

        const existingBySocket = room.participants.find((p) => p.socketId === client.socketId);
        const existingByUid = room.participants.find((p) => p.uid === client.uid);
        const isOriginalHost = room.hostUid === client.uid;

        if (existingBySocket) {
          existingBySocket.displayName = client.displayName;
          existingBySocket.username = client.username;
          existingBySocket.isHost = isOriginalHost;
        } else if (existingByUid) {
          // Silent reconnect / socket swap: keep participant in-place without fake left/joined spam
          existingByUid.socketId = client.socketId;
          existingByUid.displayName = client.displayName;
          existingByUid.username = client.username;
          existingByUid.isHost = isOriginalHost;
        } else {
          // Ensure host flag strictly matches original room creator
          for (const p of room.participants) {
            p.isHost = p.uid === room.hostUid;
          }
          room.participants.push({
            socketId: client.socketId,
            uid: client.uid,
            displayName: client.displayName,
            username: client.username,
            isHost: isOriginalHost,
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

      if (type === 'room:clear_media') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room || !canControlRoom(room, client)) return;

        const prevUrl = room.mediaUrl;
        const now = Date.now();
        room.mediaUrl = '';
        room.mediaTitle = 'No video selected';
        room.lastActivityAt = now;
        room.playback = {
          isPlaying: false,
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
          text: 'removed the current video',
          createdAt: now,
        });
        if (prevUrl) {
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

        let replyTo: LiveChatReplyPreview | null = null;
        if (data.replyTo && typeof data.replyTo === 'object') {
          const rawId = typeof (data.replyTo as { messageId?: unknown }).messageId === 'string'
            ? (data.replyTo as { messageId: string }).messageId
            : '';
          const target = rawId ? room.messages.find((m) => m.id === rawId && m.type === 'text') : undefined;
          if (target) {
            replyTo = {
              messageId: target.id,
              senderUid: target.senderUid,
              senderName: target.senderName,
              text: (target.text || '').slice(0, 140),
            };
          }
        }

        const now = Date.now();
        room.lastActivityAt = now;
        setRoomTypingState(roomId, client.uid, client.displayName, client.socketId, false);
        const msg: RoomMessage = {
          id: `msg-${now}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'text',
          text,
          ...(replyTo ? { replyTo } : {}),
          reactions: {},
          createdAt: now,
        };
        appendRoomMessage(room, msg);
        schedulePersistRooms();
        broadcastToRoom(roomId, { type: 'room:message', roomId, message: msg });
        return;
      }

      if (type === 'room:react_message') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const messageId = typeof data.messageId === 'string' ? data.messageId : '';
        const emoji = typeof data.emoji === 'string' ? data.emoji.trim() : '';
        if (!roomId || !messageId || !ALLOWED_CHAT_REACTIONS.has(emoji)) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;
        const target = room.messages.find((m) => m.id === messageId && m.type === 'text');
        if (!target) return;

        const nextReactions: Record<string, string> = { ...(target.reactions || {}) };
        if (nextReactions[client.uid] === emoji) {
          delete nextReactions[client.uid];
        } else {
          nextReactions[client.uid] = emoji;
        }
        target.reactions = nextReactions;
        room.lastActivityAt = Date.now();
        schedulePersistRooms();
        broadcastToRoom(roomId, { type: 'room:message_updated', roomId, message: target });
        return;
      }

      if (type === 'room:typing') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;
        setRoomTypingState(roomId, client.uid, client.displayName, client.socketId, Boolean(data.isTyping));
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
        broadcastRoomsList();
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
        return;
      }

      // ==================== MINI-GAMES WS HANDLERS ====================
      if (type === 'game:create') {
        if (games.size >= 100) {
          sendJson(ws, { type: 'error', message: 'Too many active games right now. Try again shortly.' });
          return;
        }
        const rawType = typeof data.gameType === 'string' ? data.gameType : 'tictactoe';
        if (!VALID_GAME_TYPES.has(rawType)) {
          sendJson(ws, { type: 'error', message: 'Unsupported game type.' });
          return;
        }
        const gameType = rawType as GameType;
        removeClientFromCurrentGame(client);

        const now = Date.now();
        const gameId = `game-${crypto.randomUUID().slice(0, 8)}`;
        const code = generateGameCode();
        const title =
          typeof data.title === 'string' && data.title.trim()
            ? data.title.trim().slice(0, 60)
            : `${GAME_DEFAULT_TITLES[gameType]}`;
        const invitedUids = Array.isArray(data.invitedUids)
          ? data.invitedUids
              .filter((u): u is string => typeof u === 'string' && Boolean(u.trim()))
              .slice(0, 20)
          : [];

        const game: ServerGameRoom = {
          id: gameId,
          code,
          gameType,
          title,
          hostUid: client.uid,
          hostName: client.displayName,
          status: 'waiting',
          players: [
            {
              socketId: client.socketId,
              uid: client.uid,
              displayName: client.displayName,
              username: client.username,
              seat: 0,
            },
          ],
          scores: [0, 0],
          startingSeat: 0,
          invitedUids: [],
          messages: [
            {
              id: `gsys-${now}-${crypto.randomBytes(3).toString('hex')}`,
              senderUid: client.uid,
              senderName: client.displayName,
              type: 'system',
              text: `started ${GAME_DEFAULT_TITLES[gameType]}`,
              createdAt: now,
            },
          ],
          createdAt: now,
          lastActivityAt: now,
          emptySince: null,
        };
        initGameRoundState(game);
        games.set(gameId, game);
        client.gameId = gameId;

        if (invitedUids.length > 0) {
          sendGameInvites(game, client.displayName, invitedUids);
        }

        sendJson(ws, {
          type: 'game:created',
          game: serializeGameForClient(game, client.socketId),
          serverTime: Date.now(),
        });
        broadcastGamesList();
        return;
      }

      if (type === 'game:join') {
        const gameIdParam = typeof data.gameId === 'string' ? data.gameId : '';
        const codeParam = typeof data.code === 'string' ? data.code.trim().toUpperCase() : '';
        let game = gameIdParam ? games.get(gameIdParam) : undefined;
        if (!game && codeParam) {
          game = Array.from(games.values()).find((g) => g.code.toUpperCase() === codeParam);
        }
        if (!game) {
          sendJson(ws, { type: 'error', message: 'Game room not found. Check the code and try again.' });
          return;
        }

        if (client.gameId && client.gameId !== game.id) {
          removeClientFromCurrentGame(client);
        }
        client.gameId = game.id;
        game.emptySince = null;
        game.lastActivityAt = Date.now();

        const existingPlayer = game.players.find((p) => p.socketId === client.socketId);
        if (!existingPlayer) {
          // Assign first open player seat (0 or 1), otherwise join as spectator (-1)
          const takenSeats = new Set(game.players.map((p) => p.seat));
          const seat: 0 | 1 | -1 = !takenSeats.has(0) ? 0 : !takenSeats.has(1) ? 1 : -1;
          game.players.push({
            socketId: client.socketId,
            uid: client.uid,
            displayName: client.displayName,
            username: client.username,
            seat,
          });
          appendGameMessage(game, {
            id: `gsys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            senderUid: client.uid,
            senderName: client.displayName,
            type: 'system',
            text: seat === -1 ? 'joined to watch' : 'joined the match',
            createdAt: Date.now(),
          });
          const seatedCount = game.players.filter((p) => p.seat === 0 || p.seat === 1).length;
          if (seatedCount >= 2 && game.status === 'waiting') {
            game.status = 'playing';
          }
        }

        broadcastGameState(game.id);
        broadcastGamesList();
        return;
      }

      if (type === 'game:leave') {
        const oldGameId = client.gameId;
        removeClientFromCurrentGame(client);
        sendJson(ws, { type: 'game:left', gameId: oldGameId });
        return;
      }

      if (type === 'game:delete') {
        const gameId = typeof data.gameId === 'string' && data.gameId ? data.gameId : client.gameId;
        if (!gameId) return;
        const game = games.get(gameId);
        if (!game) {
          sendJson(ws, { type: 'game:left', gameId });
          broadcastGamesList();
          return;
        }
        if (game.hostUid !== client.uid) {
          sendJson(ws, { type: 'error', message: 'Only the host can delete this game room.' });
          return;
        }
        for (const p of game.players) {
          const c = clients.get(p.socketId);
          if (c) {
            if (c.gameId === gameId) c.gameId = null;
            sendJson(c.ws, {
              type: 'game:left',
              gameId,
              reason:
                c.socketId === client.socketId
                  ? 'Game room deleted.'
                  : `${client.displayName} deleted the game room.`,
            });
          }
        }
        for (const c of clients.values()) {
          if (c.gameId === gameId) {
            c.gameId = null;
            sendJson(c.ws, {
              type: 'game:left',
              gameId,
              reason: `${client.displayName} deleted the game room.`,
            });
          }
        }
        games.delete(gameId);
        if (client.gameId === gameId) {
          client.gameId = null;
        }
        if (!game.players.some((p) => p.socketId === client.socketId)) {
          sendJson(ws, { type: 'game:left', gameId, reason: 'Game room deleted.' });
        }
        broadcastGamesList();
        return;
      }

      if (type === 'game:move') {
        const gameId = typeof data.gameId === 'string' ? data.gameId : client.gameId;
        if (!gameId) return;
        const game = games.get(gameId);
        if (!game) return;
        const player = game.players.find((p) => p.socketId === client.socketId);
        if (!player || (player.seat !== 0 && player.seat !== 1)) {
          sendJson(ws, { type: 'error', message: 'You are spectating this match.' });
          return;
        }
        const seat = player.seat;
        const seatedCount = game.players.filter((p) => p.seat === 0 || p.seat === 1).length;
        if (seatedCount < 2) {
          sendJson(ws, { type: 'error', message: 'Waiting for your opponent to join.' });
          return;
        }
        game.lastActivityAt = Date.now();

        if (game.gameType === 'tictactoe' && game.tictactoe) {
          const ttt = game.tictactoe;
          if (ttt.winnerSeat !== null) return;
          if (ttt.turnSeat !== seat) {
            sendJson(ws, { type: 'error', message: "Wait — it's your opponent's turn." });
            return;
          }
          const idx = typeof data.cell === 'number' ? Math.floor(data.cell) : -1;
          if (idx < 0 || idx > 8 || ttt.board[idx] !== null) return;
          ttt.board[idx] = seat;
          const res = checkTicTacToeWinner(ttt.board);
          if (res.winnerSeat !== null) {
            ttt.winnerSeat = res.winnerSeat;
            ttt.winLine = res.winLine;
            game.status = 'finished';
            if (res.winnerSeat === 0 || res.winnerSeat === 1) {
              game.scores[res.winnerSeat] += 1;
            }
          } else {
            ttt.turnSeat = seat === 0 ? 1 : 0;
          }
          broadcastGameState(gameId);
          broadcastGamesList();
          return;
        }

        if (game.gameType === 'connect4' && game.connect4) {
          const c4 = game.connect4;
          if (c4.winnerSeat !== null) return;
          if (c4.turnSeat !== seat) {
            sendJson(ws, { type: 'error', message: "Wait — it's your opponent's turn." });
            return;
          }
          const col = typeof data.col === 'number' ? Math.floor(data.col) : -1;
          if (col < 0 || col > 6) return;
          let targetCell = -1;
          for (let r = 5; r >= 0; r--) {
            if (c4.board[r * 7 + col] === null) {
              targetCell = r * 7 + col;
              break;
            }
          }
          if (targetCell === -1) return;
          c4.board[targetCell] = seat;
          c4.lastCell = targetCell;
          const res = checkConnect4Winner(c4.board);
          if (res.winnerSeat !== null) {
            c4.winnerSeat = res.winnerSeat;
            c4.winCells = res.winCells;
            game.status = 'finished';
            if (res.winnerSeat === 0 || res.winnerSeat === 1) {
              game.scores[res.winnerSeat] += 1;
            }
          } else {
            c4.turnSeat = seat === 0 ? 1 : 0;
          }
          broadcastGameState(gameId);
          broadcastGamesList();
          return;
        }

        if (game.gameType === 'rps' && game.rps) {
          const rps = game.rps;
          if (rps.winnerSeat !== null) return;
          const move = typeof data.move === 'string' ? data.move : '';
          if (!VALID_RPS_MOVES.has(move)) return;
          if (rps.pending[seat] !== null) return;
          rps.pending[seat] = move as RpsMove;

          if (rps.pending[0] !== null && rps.pending[1] !== null) {
            const p0Move = rps.pending[0];
            const p1Move = rps.pending[1];
            const roundWinner = resolveRpsWinner(p0Move, p1Move);
            const record: RpsRoundRecord = {
              round: rps.round,
              p0Move,
              p1Move,
              winnerSeat: roundWinner,
            };
            rps.lastRound = record;
            rps.history.push(record);
            if (rps.history.length > 15) rps.history = rps.history.slice(-15);
            rps.pending = [null, null];
            rps.round += 1;
            if (roundWinner === 0 || roundWinner === 1) {
              game.scores[roundWinner] += 1;
              if (game.scores[roundWinner] >= rps.firstTo) {
                rps.winnerSeat = roundWinner;
                game.status = 'finished';
              }
            }
          }
          broadcastGameState(gameId);
          broadcastGamesList();
          return;
        }

        if (game.gameType === 'wordguess' && game.wordguess) {
          const wg = game.wordguess;
          if (wg.phase === 'setting') {
            if (seat !== wg.setterSeat) return;
            if (data.random === true) {
              const pick = WORD_GUESS_BANK[Math.floor(Math.random() * WORD_GUESS_BANK.length)];
              wg.secretWord = pick.word;
              wg.hint = pick.hint;
              wg.phase = 'guessing';
              wg.guessedLetters = [];
              wg.wrongCount = 0;
              broadcastGameState(gameId);
              return;
            }
            const rawWord = typeof data.word === 'string' ? data.word.trim().toUpperCase() : '';
            if (!/^[A-Z]{3,14}$/.test(rawWord)) {
              sendJson(ws, { type: 'error', message: 'Enter a word of 3–14 letters (A–Z only).' });
              return;
            }
            const hint = typeof data.hint === 'string' ? data.hint.trim().slice(0, 80) : '';
            wg.secretWord = rawWord;
            wg.hint = hint;
            wg.phase = 'guessing';
            wg.guessedLetters = [];
            wg.wrongCount = 0;
            broadcastGameState(gameId);
            return;
          }
          if (wg.phase === 'guessing') {
            if (seat === wg.setterSeat) return;
            const letter = typeof data.letter === 'string' ? data.letter.trim().toUpperCase() : '';
            if (!/^[A-Z]$/.test(letter)) return;
            if (wg.guessedLetters.includes(letter)) return;
            wg.guessedLetters.push(letter);
            if (!wg.secretWord.includes(letter)) {
              wg.wrongCount += 1;
            }
            const masked = buildMaskedWord(wg.secretWord, wg.guessedLetters);
            if (!masked.includes('_')) {
              wg.phase = 'won';
              wg.winnerSeat = seat;
              game.scores[seat] += 1;
              game.status = 'finished';
            } else if (wg.wrongCount >= wg.maxWrong) {
              wg.phase = 'lost';
              wg.winnerSeat = wg.setterSeat;
              game.scores[wg.setterSeat] += 1;
              game.status = 'finished';
            }
            broadcastGameState(gameId);
            broadcastGamesList();
            return;
          }
        }
        return;
      }

      if (type === 'game:rematch') {
        const gameId = typeof data.gameId === 'string' ? data.gameId : client.gameId;
        if (!gameId) return;
        const game = games.get(gameId);
        if (!game) return;
        const player = game.players.find((p) => p.socketId === client.socketId);
        if (!player || (player.seat !== 0 && player.seat !== 1)) return;

        game.startingSeat = game.startingSeat === 0 ? 1 : 0;
        if (game.gameType === 'rps') {
          // Best-of-5 match restarts cleanly; keep running match wins only on full rematch
          game.scores = [0, 0];
        }
        initGameRoundState(game);
        game.lastActivityAt = Date.now();
        appendGameMessage(game, {
          id: `gsys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'system',
          text: 'started a rematch',
          createdAt: Date.now(),
        });
        broadcastGameState(gameId);
        broadcastGamesList();
        return;
      }

      if (type === 'game:chat') {
        const gameId = typeof data.gameId === 'string' ? data.gameId : client.gameId;
        const text = typeof data.text === 'string' ? data.text.trim().slice(0, 300) : '';
        if (!gameId || !text) return;
        const game = games.get(gameId);
        if (!game) return;
        if (!game.players.some((p) => p.socketId === client.socketId)) return;

        let replyTo: LiveChatReplyPreview | null = null;
        if (data.replyTo && typeof data.replyTo === 'object') {
          const rawId = typeof (data.replyTo as { messageId?: unknown }).messageId === 'string'
            ? (data.replyTo as { messageId: string }).messageId
            : '';
          const target = rawId ? game.messages.find((m) => m.id === rawId && m.type === 'text') : undefined;
          if (target) {
            replyTo = {
              messageId: target.id,
              senderUid: target.senderUid,
              senderName: target.senderName,
              text: (target.text || '').slice(0, 140),
            };
          }
        }

        const now = Date.now();
        game.lastActivityAt = now;
        setGameTypingState(gameId, client.uid, client.displayName, client.socketId, false);
        appendGameMessage(game, {
          id: `gmsg-${now}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'text',
          text,
          ...(replyTo ? { replyTo } : {}),
          reactions: {},
          createdAt: now,
        });
        broadcastGameState(gameId);
        return;
      }

      if (type === 'game:react_message') {
        const gameId = typeof data.gameId === 'string' ? data.gameId : client.gameId;
        const messageId = typeof data.messageId === 'string' ? data.messageId : '';
        const emoji = typeof data.emoji === 'string' ? data.emoji.trim() : '';
        if (!gameId || !messageId || !ALLOWED_CHAT_REACTIONS.has(emoji)) return;
        const game = games.get(gameId);
        if (!game || !game.players.some((p) => p.socketId === client.socketId)) return;
        const target = game.messages.find((m) => m.id === messageId && m.type === 'text');
        if (!target) return;

        const nextReactions: Record<string, string> = { ...(target.reactions || {}) };
        if (nextReactions[client.uid] === emoji) {
          delete nextReactions[client.uid];
        } else {
          nextReactions[client.uid] = emoji;
        }
        target.reactions = nextReactions;
        game.lastActivityAt = Date.now();
        for (const p of game.players) {
          const c = clients.get(p.socketId);
          if (c && c.authenticated) {
            sendJson(c.ws, { type: 'game:message_updated', gameId, message: target });
          }
        }
        return;
      }

      if (type === 'game:typing') {
        const gameId = typeof data.gameId === 'string' ? data.gameId : client.gameId;
        if (!gameId) return;
        const game = games.get(gameId);
        if (!game || !game.players.some((p) => p.socketId === client.socketId)) return;
        setGameTypingState(gameId, client.uid, client.displayName, client.socketId, Boolean(data.isTyping));
        return;
      }

      if (type === 'game:invite') {
        const gameId = typeof data.gameId === 'string' ? data.gameId : client.gameId;
        const targetUids = Array.isArray(data.targetUids)
          ? data.targetUids.filter((u): u is string => typeof u === 'string').slice(0, 20)
          : [];
        if (!gameId || targetUids.length === 0) return;
        const game = games.get(gameId);
        if (!game) return;
        sendGameInvites(game, client.displayName, targetUids);
        return;
      }

      // ==================== 1-ON-1 DIRECT VOICE / VIDEO CALLS ====================
      if (type === 'call:start') {
        const calleeUid = typeof data.calleeUid === 'string' ? data.calleeUid.trim() : '';
        const calleeName =
          typeof data.calleeName === 'string' && data.calleeName.trim()
            ? data.calleeName.trim().slice(0, 80)
            : 'Friend';
        const kind: DirectCallKind = data.kind === 'video' ? 'video' : 'voice';

        if (!calleeUid || calleeUid === client.uid) {
          sendJson(ws, { type: 'call:ended', callId: '', reason: 'Cannot call this user.' });
          return;
        }
        if (findActiveCallForUid(client.uid)) {
          sendJson(ws, { type: 'error', message: 'You are already on another call.' });
          return;
        }
        if (findActiveCallForUid(calleeUid)) {
          sendJson(ws, {
            type: 'call:ended',
            callId: `missed-${crypto.randomUUID().slice(0, 10)}`,
            reason: `${calleeName} is busy on another call.`,
            kind,
            callerUid: client.uid,
            calleeUid,
            outcome: 'missed',
            answeredAt: null,
            endedAt: Date.now(),
            durationSec: 0,
            logOwnerUid: client.uid,
          });
          return;
        }
        const calleeSockets = getAuthenticatedClientsByUid(calleeUid);
        const calleeHasForeground = calleeSockets.some((c) => isClientActivelyForeground(c));
        if (!calleeHasForeground && getPushTokenCountForUid(calleeUid) === 0) {
          await hydratePushTokensFromFirestore(calleeUid);
        }
        const calleePushCount = getPushTokenCountForUid(calleeUid);

        const callId = `call-${crypto.randomUUID().slice(0, 12)}`;
        const callerPhotoUrl =
          typeof data.callerPhotoUrl === 'string' && data.callerPhotoUrl.startsWith('https://')
            ? data.callerPhotoUrl.slice(0, 2000)
            : null;
        const peerPhotoUrl =
          typeof data.calleePhotoUrl === 'string' && data.calleePhotoUrl.startsWith('https://')
            ? data.calleePhotoUrl.slice(0, 2000)
            : null;

        const call: DirectCallServerState = {
          id: callId,
          kind,
          callerUid: client.uid,
          callerName: client.displayName,
          callerPhotoUrl,
          callerSocketId: client.socketId,
          calleeUid,
          calleeName,
          calleeSocketId: null,
          status: 'ringing',
          createdAt: Date.now(),
          acceptedAt: null,
          ringTimer: null,
        };
        call.ringTimer = setTimeout(() => {
          const active = directCalls.get(callId);
          if (active && active.status === 'ringing') {
            endDirectCall(active, 'No answer', true, 'missed');
          }
        }, 45000);
        directCalls.set(callId, call);

        const delivery: 'ringing' | 'notifying' | 'waiting' = calleeHasForeground
          ? 'ringing'
          : calleePushCount > 0 && FCM_ACCOUNT
            ? 'notifying'
            : calleeSockets.length > 0
              ? 'ringing'
              : 'waiting';

        sendJson(ws, {
          type: 'call:outgoing',
          callId,
          kind,
          peerUid: calleeUid,
          peerName: calleeName,
          peerPhotoUrl,
          startedAt: call.createdAt,
          delivery,
        });

        for (const target of calleeSockets) {
          sendJson(target.ws, {
            type: 'call:incoming',
            callId,
            kind,
            peerUid: client.uid,
            peerName: client.displayName,
            peerPhotoUrl: callerPhotoUrl,
            startedAt: call.createdAt,
          });
        }

        // Wake up callee's closed/backgrounded Android phone with data-only high-priority FCM push
        // so RocketMessagingService shows native Answer/Decline actions + continuous ringtone & vibration
        if (!calleeHasForeground && FCM_ACCOUNT && calleePushCount > 0) {
          const declineSig = signCallDeclineToken(callId, calleeUid);
          const hideCall = isPushContentHiddenForUser(calleeUid);
          void sendFcmToUsers([calleeUid], {
            title: hideCall ? 'Rocket' : client.displayName,
            body: hideCall ? 'Content hidden' : `Incoming ${kind === 'video' ? 'video' : 'voice'} call...`,
            channelId: 'calls',
            tag: callId,
            priority: 'HIGH',
            ttlSec: 45,
            dataOnly: true,
            data: {
              type: 'call',
              callId,
              kind,
              callerUid: client.uid,
              calleeUid,
              callerName: hideCall ? 'Rocket' : client.displayName,
              callerPhotoUrl: hideCall ? '' : callerPhotoUrl || '',
              declineSig,
              ...(hideCall ? { hidden: '1' } : {}),
            },
          });
        }
        return;
      }

      if (type === 'call:accept') {
        const callId = typeof data.callId === 'string' ? data.callId : '';
        const call = directCalls.get(callId);
        if (!call || call.calleeUid !== client.uid || call.status !== 'ringing') {
          sendJson(ws, { type: 'call:ended', callId, reason: 'Call is no longer available.' });
          return;
        }
        if (call.ringTimer) {
          clearTimeout(call.ringTimer);
          call.ringTimer = null;
        }
        call.status = 'accepted';
        call.calleeSocketId = client.socketId;
        call.acceptedAt = Date.now();

        let callerClient = clients.get(call.callerSocketId);
        if (!callerClient || !callerClient.authenticated) {
          const fallbackCaller = getAuthenticatedClientsByUid(call.callerUid)[0];
          if (fallbackCaller) {
            callerClient = fallbackCaller;
            call.callerSocketId = fallbackCaller.socketId;
          }
        }
        if (!callerClient || !callerClient.authenticated) {
          endDirectCall(call, 'Caller disconnected');
          return;
        }

        // Tell caller & accepting callee tab to start WebRTC negotiation
        sendJson(callerClient.ws, {
          type: 'call:accepted',
          callId: call.id,
          kind: call.kind,
          acceptedAt: call.acceptedAt,
        });
        sendJson(ws, {
          type: 'call:accepted',
          callId: call.id,
          kind: call.kind,
          acceptedAt: call.acceptedAt,
        });

        // Dismiss ringing banner on any other open tabs of the callee
        for (const other of getAuthenticatedClientsByUid(call.calleeUid)) {
          if (other.socketId !== client.socketId) {
            sendJson(other.ws, { type: 'call:dismiss', callId: call.id });
          }
        }
        return;
      }

      if (type === 'call:decline') {
        const callId = typeof data.callId === 'string' ? data.callId : '';
        const call = directCalls.get(callId);
        if (!call || call.calleeUid !== client.uid) return;
        endDirectCall(call, 'Call declined', true, 'declined');
        return;
      }

      if (type === 'call:end') {
        const callId = typeof data.callId === 'string' ? data.callId : '';
        const call = directCalls.get(callId);
        if (!call) {
          sendJson(ws, { type: 'call:ended', callId, reason: 'Call ended' });
          return;
        }
        if (call.callerUid !== client.uid && call.calleeUid !== client.uid) return;
        endDirectCall(
          call,
          call.status === 'ringing' ? 'Call cancelled' : 'Call ended',
          true,
          call.status === 'ringing' ? 'cancelled' : 'completed',
        );
        return;
      }

      if (type === 'call:signal') {
        const callId = typeof data.callId === 'string' ? data.callId : '';
        const signalType = typeof data.signalType === 'string' ? data.signalType : '';
        if (!callId || !VALID_DIRECT_CALL_SIGNALS.has(signalType)) return;
        const call = directCalls.get(callId);
        if (!call || call.status !== 'accepted') return;

        let targetUid: string | null = null;
        let storedTargetSocketId: string | null = null;
        if (client.uid === call.callerUid) {
          call.callerSocketId = client.socketId;
          targetUid = call.calleeUid;
          storedTargetSocketId = call.calleeSocketId;
        } else if (client.uid === call.calleeUid) {
          call.calleeSocketId = client.socketId;
          targetUid = call.callerUid;
          storedTargetSocketId = call.callerSocketId;
        } else {
          return;
        }

        let targetClient = storedTargetSocketId ? clients.get(storedTargetSocketId) : undefined;
        if (!targetClient || !targetClient.authenticated) {
          targetClient = getAuthenticatedClientsByUid(targetUid)[0];
          if (targetClient) {
            if (targetUid === call.calleeUid) call.calleeSocketId = targetClient.socketId;
            else call.callerSocketId = targetClient.socketId;
          }
        }
        if (!targetClient || !targetClient.authenticated) return;
        sendJson(targetClient.ws, {
          type: 'call:signal',
          callId: call.id,
          signalType,
          payload: data.payload,
        });
        return;
      }
      } catch (err) {
        console.error('[Rocket WS] Message handler error:', err instanceof Error ? err.message : err);
        sendJson(ws, { type: 'error', message: 'Something went wrong in Rocket Together.' });
      }
    });

    ws.on('close', () => {
      scheduleClientLeaveFromCurrentRoom(client);
      removeClientFromCurrentGame(client);
      cleanupDirectCallsForSocket(client);
      clients.delete(socketId);
    });
  });

  httpServer.listen(PORT, HOST, () => {
    const ffmpegBin = resolveBinary('ffmpeg');
    const ffprobeBin = resolveBinary('ffprobe');
    console.log(`[Rocket] Server listening on http://${HOST}:${PORT}`);
    console.log(
      `[Rocket Media] ffmpeg=${ffmpegBin ? ffmpegBin.source : 'missing'} ffprobe=${ffprobeBin ? ffprobeBin.source : 'missing'}`,
    );
  });
}

void startServer();
