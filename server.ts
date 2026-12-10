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
  isPersistentDemo?: boolean;
}

interface ConnectedClient {
  socketId: string;
  ws: WebSocket;
  uid: string;
  displayName: string;
  username: string;
  roomId: string | null;
}

const PORT = 3000;
const HOST = '0.0.0.0';
const MEDIA_DIR = path.resolve(os.tmpdir(), 'rocket-together-media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
const CHAT_FILES_DIR = path.resolve(os.tmpdir(), 'rocket-chat-files');
fs.mkdirSync(CHAT_FILES_DIR, { recursive: true });

interface StoredChatFileMeta {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'video' | 'audio' | 'file';
}

const chatFileRegistry = new Map<string, StoredChatFileMeta>();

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

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return out;
}

function computeAuthoritativeTime(playback: PlaybackState, nowMs = Date.now()): number {
  if (!playback.isPlaying) return Math.max(0, playback.currentTime);
  const elapsedSec = Math.max(0, (nowMs - playback.updatedAt) / 1000);
  return Math.max(0, playback.currentTime + elapsedSec * playback.playbackRate);
}

const rooms = new Map<string, WatchRoomServerState>();
const clients = new Map<string, ConnectedClient>();

function seedDefaultRooms() {
  const now = Date.now();
  const lofiRoom: WatchRoomServerState = {
    id: 'room-orbit-lofi',
    code: 'ORBIT1',
    title: 'Late Night Orbit Beats',
    hostUid: 'user-ananya',
    hostName: 'Ananya Sharma',
    sourceType: 'youtube',
    mediaUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    mediaTitle: 'Lofi Hip Hop Radio',
    controllerMode: 'everyone',
    playback: {
      isPlaying: true,
      currentTime: 0,
      playbackRate: 1,
      updatedAt: now,
      updatedBy: 'user-ananya',
    },
    queue: [
      {
        id: 'q-space',
        title: 'Earth From Space 4K',
        sourceType: 'youtube',
        mediaUrl: 'https://www.youtube.com/watch?v=86YLFOog4GM',
        addedByUid: 'user-dev',
        addedByName: 'Dev Patel',
      },
    ],
    participants: [],
    invitedUids: ['user-me', 'user-dev', 'user-maya'],
    messages: [
      {
        id: 'wm-seed-1',
        senderUid: 'user-ananya',
        senderName: 'Ananya Sharma',
        type: 'system',
        text: 'started the YouTube watch party',
        createdAt: now - 12 * 60_000,
      },
      {
        id: 'wm-seed-2',
        senderUid: 'user-dev',
        senderName: 'Dev Patel',
        type: 'text',
        text: 'Anyone can queue tracks or control playback in this room!',
        createdAt: now - 5 * 60_000,
      },
    ],
    createdAt: now - 15 * 60_000,
    isPersistentDemo: true,
  };

  const cinemaRoom: WatchRoomServerState = {
    id: 'room-orbit-cinema',
    code: 'MOVIE2',
    title: 'Orbit Open Cinema — Big Buck Bunny',
    hostUid: 'user-dev',
    hostName: 'Dev Patel',
    sourceType: 'video_url',
    mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    mediaTitle: 'Big Buck Bunny (HD)',
    controllerMode: 'everyone',
    playback: {
      isPlaying: false,
      currentTime: 0,
      playbackRate: 1,
      updatedAt: now,
      updatedBy: 'user-dev',
    },
    queue: [
      {
        id: 'q-sintel',
        title: 'Sintel Open Movie',
        sourceType: 'video_url',
        mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
        addedByUid: 'user-ananya',
        addedByName: 'Ananya Sharma',
      },
      {
        id: 'q-tears',
        title: 'Tears of Steel',
        sourceType: 'video_url',
        mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
        addedByUid: 'user-maya',
        addedByName: 'Maya Lin',
      },
    ],
    participants: [],
    invitedUids: ['user-me', 'user-ananya'],
    messages: [
      {
        id: 'wm-seed-3',
        senderUid: 'user-dev',
        senderName: 'Dev Patel',
        type: 'system',
        text: 'opened Orbit Open Cinema — press Play to sync with everyone',
        createdAt: now - 8 * 60_000,
      },
    ],
    createdAt: now - 10 * 60_000,
    isPersistentDemo: true,
  };

  rooms.set(lofiRoom.id, lofiRoom);
  rooms.set(cinemaRoom.id, cinemaRoom);
}

seedDefaultRooms();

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
    ...room,
    playback: {
      ...room.playback,
      currentTime: computeAuthoritativeTime(room.playback, now),
      updatedAt: now,
    },
  };
}

function sendJson(ws: WebSocket, data: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcastRoomsList() {
  const list = Array.from(rooms.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(serializeRoomSummary);
  const payload = { type: 'rooms:list', rooms: list, serverTime: Date.now() };
  for (const client of clients.values()) {
    sendJson(client.ws, payload);
  }
}

function broadcastToRoom(roomId: string, data: unknown, excludeSocketId?: string) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const p of room.participants) {
    if (excludeSocketId && p.socketId === excludeSocketId) continue;
    const client = clients.get(p.socketId);
    if (client) sendJson(client.ws, data);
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
  return room.hostUid === client.uid || room.participants.some((p) => p.socketId === client.socketId && p.isHost);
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

  appendRoomMessage(room, {
    id: `sys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    senderUid: client.uid,
    senderName: client.displayName,
    type: 'system',
    text: 'left the watch party',
    createdAt: Date.now(),
  });

  if (room.participants.length > 0 && !room.participants.some((p) => p.isHost)) {
    room.participants[0].isHost = true;
    room.hostUid = room.participants[0].uid;
    room.hostName = room.participants[0].displayName;
  }

  broadcastRoomState(oldRoomId);
  broadcastRoomsList();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Upload local video for synchronized streaming to all friends in a watch room
  app.post(
    '/api/together/upload',
    express.raw({
      type: ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'],
      limit: '80mb',
    }),
    (req, res) => {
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

  app.get('/api/together/rooms', (_req, res) => {
    const list = Array.from(rooms.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(serializeRoomSummary);
    res.json({ rooms: list, serverTime: Date.now() });
  });

  // Upload any chat attachment (PDF, DOCX, ZIP, audio, video, image, code, etc.) up to 50MB
  app.post(
    '/api/chats/upload',
    express.raw({ type: '*/*', limit: '50mb' }),
    (req, res) => {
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
        };
        chatFileRegistry.set(id, meta);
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

  // Mount Vite middleware in dev or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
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

  wss.on('connection', (ws) => {
    const socketId = crypto.randomUUID();
    const client: ConnectedClient = {
      socketId,
      ws,
      uid: `guest-${socketId.slice(0, 6)}`,
      displayName: 'Orbit Guest',
      username: `guest_${socketId.slice(0, 4)}`,
      roomId: null,
    };
    clients.set(socketId, client);

    sendJson(ws, {
      type: 'connected',
      socketId,
      serverTime: Date.now(),
      rooms: Array.from(rooms.values())
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(serializeRoomSummary),
    });

    ws.on('message', (raw) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof data.type === 'string' ? data.type : '';

      if (type === 'auth:hello') {
        if (typeof data.uid === 'string' && data.uid.trim()) {
          client.uid = data.uid.trim().slice(0, 64);
        }
        if (typeof data.displayName === 'string' && data.displayName.trim()) {
          client.displayName = data.displayName.trim().slice(0, 60);
        }
        if (typeof data.username === 'string' && data.username.trim()) {
          client.username = data.username.trim().slice(0, 40);
        }
        sendJson(ws, {
          type: 'rooms:list',
          rooms: Array.from(rooms.values())
            .sort((a, b) => b.createdAt - a.createdAt)
            .map(serializeRoomSummary),
          serverTime: Date.now(),
        });
        return;
      }

      if (type === 'room:create') {
        if (rooms.size >= 100) {
          sendJson(ws, { type: 'error', message: 'Too many active watch parties right now. Please try again shortly.' });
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
          ? data.invitedUids.filter((u): u is string => typeof u === 'string').slice(0, 30)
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
        };

        rooms.set(roomId, room);
        client.roomId = roomId;

        sendJson(ws, {
          type: 'room:created',
          room: serializeRoomFull(room),
          serverTime: Date.now(),
        });
        broadcastRoomsList();

        // Notify connected invited friends in real time
        if (invitedUids.length > 0) {
          for (const target of clients.values()) {
            if (target.socketId !== client.socketId && invitedUids.includes(target.uid)) {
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
          sendJson(ws, { type: 'error', message: 'Watch party not found. Check the room code and try again.' });
          return;
        }

        if (client.roomId && client.roomId !== room.id) {
          removeClientFromCurrentRoom(client);
        }

        client.roomId = room.id;
        const alreadyIn = room.participants.find((p) => p.socketId === client.socketId);
        if (!alreadyIn) {
          const isHost = room.participants.length === 0 || room.hostUid === client.uid;
          if (isHost && room.participants.length === 0 && !room.isPersistentDemo) {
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
            joinedAt: Date.now(),
          });
          appendRoomMessage(room, {
            id: `sys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            senderUid: client.uid,
            senderName: client.displayName,
            type: 'system',
            text: 'joined the watch party',
            createdAt: Date.now(),
          });
        }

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
        const isHost = room.hostUid === client.uid || room.participants.some((p) => p.socketId === client.socketId && p.isHost);
        if (!isHost || room.isPersistentDemo) {
          removeClientFromCurrentRoom(client);
          return;
        }
        broadcastToRoom(roomId, { type: 'room:ended', roomId, reason: `${client.displayName} ended the watch party.` });
        for (const p of room.participants) {
          const c = clients.get(p.socketId);
          if (c && c.roomId === roomId) c.roomId = null;
        }
        rooms.delete(roomId);
        // Clean up any local uploaded media owned only by the ended room
        if (room.mediaUrl.startsWith('/api/together/media/')) {
          const filename = room.mediaUrl.slice('/api/together/media/'.length);
          const stillUsed = Array.from(rooms.values()).some((r) => r.mediaUrl === room.mediaUrl);
          if (!stillUsed && /^[a-f0-9-]+\.(mp4|webm|ogg|mov)$/.test(filename)) {
            const targetPath = path.resolve(MEDIA_DIR, filename);
            if (targetPath.startsWith(MEDIA_DIR + path.sep)) {
              fs.unlink(targetPath, () => undefined);
            }
          }
        }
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
            typeof data.playbackRate === 'number' && data.playbackRate >= 0.5 && data.playbackRate <= 2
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
        const isHost = room.hostUid === client.uid || room.participants.some((p) => p.socketId === client.socketId && p.isHost);
        if (!isHost) {
          sendJson(ws, { type: 'error', message: 'Only the host can change room controls.' });
          return;
        }
        if (data.controllerMode === 'host_only' || data.controllerMode === 'everyone') {
          room.controllerMode = data.controllerMode;
          appendRoomMessage(room, {
            id: `sys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            senderUid: client.uid,
            senderName: client.displayName,
            type: 'system',
            text:
              room.controllerMode === 'everyone'
                ? 'enabled playback controls for everyone'
                : 'restricted playback controls to host only',
            createdAt: Date.now(),
          });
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

        room.sourceType = sourceType;
        room.mediaUrl = mediaUrl;
        room.mediaTitle = mediaTitle;
        room.playback = {
          isPlaying: sourceType !== 'screen_share',
          currentTime: 0,
          playbackRate: 1,
          updatedAt: Date.now(),
          updatedBy: client.uid,
        };
        appendRoomMessage(room, {
          id: `sys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'system',
          text: `switched playback to "${mediaTitle}"`,
          createdAt: Date.now(),
        });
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

        room.queue.push({
          id: `q-${crypto.randomUUID().slice(0, 8)}`,
          title,
          sourceType,
          mediaUrl,
          addedByUid: client.uid,
          addedByName: client.displayName,
        });
        appendRoomMessage(room, {
          id: `sys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'system',
          text: `added "${title}" to the queue`,
          createdAt: Date.now(),
        });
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
        const [item] = room.queue.splice(idx, 1);
        room.sourceType = item.sourceType;
        room.mediaUrl = item.mediaUrl;
        room.mediaTitle = item.title;
        room.playback = {
          isPlaying: true,
          currentTime: 0,
          playbackRate: 1,
          updatedAt: Date.now(),
          updatedBy: client.uid,
        };
        appendRoomMessage(room, {
          id: `sys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'system',
          text: `started playing "${item.title}"`,
          createdAt: Date.now(),
        });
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
        room.queue = room.queue.filter((q) => q.id !== itemId);
        broadcastRoomState(roomId);
        return;
      }

      if (type === 'room:chat') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const text = typeof data.text === 'string' ? data.text.trim().slice(0, 500) : '';
        if (!roomId || !text) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;

        const msg: RoomMessage = {
          id: `msg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'text',
          text,
          createdAt: Date.now(),
        };
        appendRoomMessage(room, msg);
        broadcastToRoom(roomId, { type: 'room:message', roomId, message: msg });
        return;
      }

      if (type === 'room:reaction') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const reaction = typeof data.reaction === 'string' ? data.reaction.trim().slice(0, 8) : '';
        if (!roomId || !reaction) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;

        const msg: RoomMessage = {
          id: `rx-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          senderUid: client.uid,
          senderName: client.displayName,
          type: 'reaction',
          reaction,
          createdAt: Date.now(),
        };
        appendRoomMessage(room, msg);
        broadcastToRoom(roomId, { type: 'room:reaction', roomId, message: msg });
        return;
      }

      if (type === 'room:invite') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const targetUids = Array.isArray(data.targetUids)
          ? data.targetUids.filter((u): u is string => typeof u === 'string').slice(0, 20)
          : [];
        if (!roomId || targetUids.length === 0) return;
        const room = rooms.get(roomId);
        if (!room || !room.participants.some((p) => p.socketId === client.socketId)) return;

        room.invitedUids = Array.from(new Set([...room.invitedUids, ...targetUids]));
        for (const target of clients.values()) {
          if (target.socketId !== client.socketId && targetUids.includes(target.uid)) {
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
        broadcastRoomState(roomId);
        return;
      }

      if (type === 'webrtc:signal') {
        const roomId = typeof data.roomId === 'string' ? data.roomId : client.roomId;
        const targetSocketId = typeof data.targetSocketId === 'string' ? data.targetSocketId : '';
        if (!roomId || !targetSocketId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const senderInRoom = room.participants.some((p) => p.socketId === client.socketId);
        const targetInRoom = room.participants.some((p) => p.socketId === targetSocketId);
        if (!senderInRoom || !targetInRoom) return;

        const targetClient = clients.get(targetSocketId);
        if (!targetClient) return;
        sendJson(targetClient.ws, {
          type: 'webrtc:signal',
          roomId,
          fromSocketId: client.socketId,
          fromUid: client.uid,
          fromName: client.displayName,
          signalType: data.signalType,
          kind: data.kind === 'audio' ? 'audio' : 'screen',
          payload: data.payload,
        });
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
