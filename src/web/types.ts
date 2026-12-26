export type TabId = 'home' | 'together' | 'create' | 'chats' | 'profile';

export type WatchSourceType =
  | 'youtube'
  | 'video_url'
  | 'local_file'
  | 'screen_share'
  | 'drive'
  | 'netflix'
  | 'prime'
  | 'hotstar';

export type ControllerMode = 'host_only' | 'everyone';
export type StoryTier = 'friends' | 'closeFriends';
export type StoryTheme = 'classic' | 'modern' | 'neon' | 'mono';

export type AccountPrivacy = 'public' | 'private';

export interface UserProfile {
  uid: string;
  displayName: string;
  username: string;
  email: string;
  bio: string;
  photoUrl?: string | null;
  online?: boolean;
  lastSeen?: number | null;
  accountPrivacy?: AccountPrivacy;
}

export interface PostComment {
  commentId: string;
  authorUid: string;
  text: string;
  createdAt: number;
}

export interface Post {
  postId: string;
  authorUid: string;
  text: string;
  imageUrl: string | null;
  createdAt: number;
  likeCount: number;
  likedByViewer: boolean;
  comments: PostComment[];
}

export function isVideoPostUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/[#&]rocket_video(?:[&#]|$)/i.test(trimmed)) return true;
  if (/\/video\/upload\//i.test(trimmed)) return true;
  const cleanPath = trimmed.split('#')[0].split('?')[0].toLowerCase();
  return /\.(mp4|mov|webm|mkv|m4v|ogv|ogg|3gp)$/i.test(cleanPath);
}

export function tagVideoPostUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || isVideoPostUrl(trimmed)) return trimmed;
  return trimmed.includes('#') ? `${trimmed}&rocket_video` : `${trimmed}#rocket_video`;
}

export interface Story {
  id: string;
  authorUid: string;
  type: 'text' | 'image' | 'video';
  tier: StoryTier;
  text: string | null;
  mediaUrl: string | null;
  theme: StoryTheme;
  createdAt: number;
  viewedByMe?: boolean;
}

export interface StoryViewer {
  viewerUid: string;
  viewedAt: number;
}

export type ReplyTargetType = 'text' | 'image' | 'video' | 'audio' | 'file';

export interface ReplyPreview {
  messageId: string;
  senderName: string;
  text: string;
  senderId?: string;
  type?: ReplyTargetType;
}

export interface WatchInviteMeta {
  roomId: string;
  code: string;
  title: string;
  sourceType: WatchSourceType;
}

export type ChatAttachmentKind = 'image' | 'video' | 'audio' | 'file';

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: ChatAttachmentKind;
  url: string;
  downloadUrl: string;
  isVoiceNote?: boolean;
  durationSec?: number;
  waveform?: number[];
}

export type CallLogOutcome = 'completed' | 'missed' | 'declined' | 'cancelled';

export interface CallLogMeta {
  kind: DirectCallKind;
  outcome: CallLogOutcome;
  durationSec: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  text: string;
  imageUrl?: string | null;
  attachment?: ChatAttachment | null;
  watchInvite?: WatchInviteMeta | null;
  callLog?: CallLogMeta | null;
  createdAt: number;
  deliveredAt?: number | null;
  seenAt?: number | null;
  replyTo?: ReplyPreview | null;
  reactions?: Record<string, string>;
  editedAt?: number | null;
  deleted?: boolean;
}

export interface Conversation {
  id: string;
  otherUid: string;
  messages: ChatMessage[];
  lastMessage: string;
  lastMessageAt: number;
  lastSenderUid?: string;
  lastMessageDelivered?: boolean;
  lastMessageSeen?: boolean;
  unreadCount: number;
}

export interface GroupChat {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
  adminId: string;
  messages: ChatMessage[];
  lastMessage: string;
  lastMessageAt: number;
  lastSenderUid?: string;
  unreadCount?: number;
}

export interface ChatPref {
  pinned?: boolean;
  muted?: boolean;
  archived?: boolean;
  deleted?: boolean;
}

export interface RoomParticipant {
  socketId: string;
  uid: string;
  displayName: string;
  username: string;
  isHost: boolean;
  isSharingScreen: boolean;
  isMicOn: boolean;
  joinedAt: number;
}

export interface WatchPlaybackState {
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
  updatedAt: number;
  updatedBy: string;
}

export interface WatchQueueItem {
  id: string;
  title: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  addedByUid: string;
  addedByName: string;
}

export interface LiveChatReplyPreview {
  messageId: string;
  senderUid: string;
  senderName: string;
  text: string;
}

export interface WatchRoomMessage {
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

export interface ServerWatchRoomSummary {
  id: string;
  code: string;
  title: string;
  hostUid: string;
  hostName: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  mediaTitle: string;
  controllerMode: ControllerMode;
  isPlaying: boolean;
  participantCount: number;
  participants: RoomParticipant[];
  invitedUids: string[];
  queueCount: number;
  createdAt: number;
}

export interface ServerWatchRoom {
  id: string;
  code: string;
  title: string;
  hostUid: string;
  hostName: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  mediaTitle: string;
  controllerMode: ControllerMode;
  playback: WatchPlaybackState;
  queue: WatchQueueItem[];
  participants: RoomParticipant[];
  invitedUids: string[];
  messages: WatchRoomMessage[];
  createdAt: number;
}

export interface IncomingWatchInvite {
  id: string;
  roomId: string;
  code: string;
  title: string;
  hostName: string;
  sourceType: WatchSourceType;
}

export type GameType = 'tictactoe' | 'connect4' | 'rps' | 'wordguess';
export type RpsMove = 'rock' | 'paper' | 'scissors';

export interface GamePlayer {
  socketId: string;
  uid: string;
  displayName: string;
  username: string;
  seat: 0 | 1 | -1;
}

export interface GameChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  type: 'text' | 'system';
  text: string;
  replyTo?: LiveChatReplyPreview | null;
  reactions?: Record<string, string>;
  createdAt: number;
}

export interface RpsRoundRecord {
  round: number;
  p0Move: RpsMove;
  p1Move: RpsMove;
  winnerSeat: 0 | 1 | 'draw';
}

export interface GameRoomSummary {
  id: string;
  code: string;
  gameType: GameType;
  title: string;
  hostUid: string;
  hostName: string;
  status: 'waiting' | 'playing' | 'finished';
  playerCount: number;
  seatedCount: number;
  scores: [number, number];
  invitedUids?: string[];
  createdAt: number;
}

export interface TicTacToeState {
  board: Array<0 | 1 | null>;
  turnSeat: 0 | 1;
  winnerSeat: 0 | 1 | 'draw' | null;
  winLine: number[] | null;
}

export interface Connect4State {
  // 6 rows x 7 cols = 42 cells, row-major (row 0 = top, row 5 = bottom)
  board: Array<0 | 1 | null>;
  turnSeat: 0 | 1;
  winnerSeat: 0 | 1 | 'draw' | null;
  winCells: number[] | null;
  lastCell: number | null;
}

export interface RpsState {
  round: number;
  firstTo: number;
  myLockedMove: RpsMove | null;
  p0Locked: boolean;
  p1Locked: boolean;
  lastRound: RpsRoundRecord | null;
  history: RpsRoundRecord[];
  winnerSeat: 0 | 1 | null;
}

export interface WordGuessState {
  setterSeat: 0 | 1;
  phase: 'setting' | 'guessing' | 'won' | 'lost';
  maskedWord: string;
  wordLength: number;
  hint: string;
  guessedLetters: string[];
  wrongCount: number;
  maxWrong: number;
  revealedWord: string | null;
  winnerSeat: 0 | 1 | null;
}

export interface GameState {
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
  tictactoe?: TicTacToeState;
  connect4?: Connect4State;
  rps?: RpsState;
  wordguess?: WordGuessState;
  createdAt: number;
}

export interface IncomingGameInvite {
  id: string;
  gameId: string;
  code: string;
  gameType: GameType;
  title: string;
  hostName: string;
}

export type DirectCallKind = 'voice' | 'video';
export type DirectCallStatus = 'outgoing' | 'incoming' | 'connecting' | 'connected';

export type DirectCallDelivery = 'ringing' | 'notifying' | 'waiting';
export type DirectCallTransport = 'ws' | 'firestore';

export interface ActiveDirectCall {
  callId: string;
  kind: DirectCallKind;
  status: DirectCallStatus;
  peerUid: string;
  peerName: string;
  peerPhotoUrl: string | null;
  isCaller: boolean;
  startedAt: number;
  connectedAt: number | null;
  delivery?: DirectCallDelivery;
  transport?: DirectCallTransport;
}

export interface GameMeta {
  name: string;
  shortName: string;
  emoji: string;
  accent: string;
  description: string;
}

export const GAME_CONFIG: Record<GameType, GameMeta> = {
  tictactoe: {
    name: 'Tic Tac Toe',
    shortName: 'X & O',
    emoji: '❌',
    accent: '#7052FF',
    description: 'Classic 3×3 showdown — quick rounds with instant rematches.',
  },
  connect4: {
    name: 'Connect 4',
    shortName: '4 in a Row',
    emoji: '🔴',
    accent: '#38BDF8',
    description: 'Drop discs on the 6×7 grid and line up four to win.',
  },
  rps: {
    name: 'Rock Paper Scissors',
    shortName: 'Best of 5',
    emoji: '✊',
    accent: '#FF3E83',
    description: 'Secret simultaneous picks revealed together — first to 3 wins.',
  },
  wordguess: {
    name: 'Word Guess',
    shortName: 'Hangman',
    emoji: '🔤',
    accent: '#10B981',
    description: 'Set a secret word with a hint and let your friend crack it.',
  },
};

export interface WatchRoom {
  id: string;
  title: string;
  hostUid: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  mediaTitle: string;
  controllerMode: ControllerMode;
  isPlaying: boolean;
  currentTime: number;
  participantUids: string[];
  invitedUids: string[];
  createdAt: number;
  messages: WatchRoomMessage[];
}

export interface WatchSourceConfig {
  name: string;
  badgeColor: string;
  description: string;
  placeholder: string;
  portalUrl?: string;
}

export const WATCH_SOURCE_CONFIG: Record<WatchSourceType, WatchSourceConfig> = {
  youtube: {
    name: 'YouTube',
    badgeColor: '#FF0000',
    description: 'Synchronized play, pause, seek & speed for any YouTube video or livestream.',
    placeholder: 'https://youtube.com/watch?v=... or Video ID',
  },
  screen_share: {
    name: 'Share Tab / Screen',
    badgeColor: '#FF3E83',
    description: 'Share your screen or browser tab live with friends via WebRTC (DRM apps may show a black screen).',
    placeholder: 'Live browser tab or screen stream',
  },
  local_file: {
    name: 'Local Video',
    badgeColor: '#7052FF',
    description: 'Upload a video from your device so every friend streams it in sync.',
    placeholder: 'Select MP4 / MKV / WebM / MOV video (up to 80MB)',
  },
  video_url: {
    name: 'Direct Video',
    badgeColor: '#38BDF8',
    description: 'Stream any direct MP4 or WebM link with full synced controls.',
    placeholder: 'https://example.com/movie.mp4',
  },
  netflix: {
    name: 'Netflix',
    badgeColor: '#E50914',
    description: 'DRM-protected: watch along together using the synced countdown timer.',
    placeholder: 'https://www.netflix.com/watch/...',
    portalUrl: 'https://www.netflix.com',
  },
  prime: {
    name: 'Prime Video',
    badgeColor: '#00A8E1',
    description: 'DRM-protected: watch along together using the synced countdown timer.',
    placeholder: 'https://www.primevideo.com/detail/...',
    portalUrl: 'https://www.primevideo.com',
  },
  hotstar: {
    name: 'JioHotstar',
    badgeColor: '#1F80E0',
    description: 'DRM-protected: watch along together using the synced countdown timer.',
    placeholder: 'https://www.hotstar.com/...',
    portalUrl: 'https://www.hotstar.com',
  },
  drive: {
    name: 'Google Drive',
    badgeColor: '#34A853',
    description: 'Play public Google Drive videos ("Anyone with the link — Viewer").',
    placeholder: 'https://drive.google.com/file/d/.../view',
  },
};

export const TOGETHER_QUICK_PICKS: Array<{
  title: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  subtitle: string;
}> = [
  {
    title: 'Lofi Hip Hop Radio',
    sourceType: 'youtube',
    mediaUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    subtitle: 'YouTube Live · Chill Beats',
  },
  {
    title: 'Big Buck Bunny (HD)',
    sourceType: 'video_url',
    mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    subtitle: 'Direct MP4 · Full Synced Seek',
  },
  {
    title: 'Sintel Open Movie',
    sourceType: 'video_url',
    mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
    subtitle: 'Direct MP4 · Fantasy Short',
  },
  {
    title: 'Earth From Space 4K',
    sourceType: 'youtube',
    mediaUrl: 'https://www.youtube.com/watch?v=86YLFOog4GM',
    subtitle: 'YouTube · ISS Live Views',
  },
];

export function normalizeSafeUrl(input: string): string {
  let trimmed = input.trim();
  if (!trimmed) return '';
  // Extract first URL if the user pasted share text (e.g. "Watch this https://...")
  const embeddedUrl = trimmed.match(/https?:\/\/[^\s<>'"]+/i);
  if (embeddedUrl) {
    trimmed = embeddedUrl[0].replace(/[),.;!?]+$/, '');
  } else if (!trimmed.startsWith('/') && /^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#]|$)/i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  return trimmed;
}

export function isValidSafeUrl(input: string): boolean {
  const trimmed = normalizeSafeUrl(input);
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/together/media/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function extractGoogleDriveFileId(input: string): string | null {
  const trimmed = normalizeSafeUrl(input);
  if (!isValidSafeUrl(trimmed)) return null;
  const streamMatch = trimmed.match(/\/api\/together\/drive-stream\/([a-zA-Z0-9_-]{15,80})/);
  if (streamMatch) return streamMatch[1];
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,120})/);
  if (fileMatch) return fileMatch[1];
  const openMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{15,120})/);
  if (openMatch) return openMatch[1];
  try {
    const url = new URL(trimmed);
    const id = url.searchParams.get('id');
    if (id && /^[a-zA-Z0-9_-]{10,120}$/.test(id)) {
      return id;
    }
  } catch {
    return null;
  }
  return null;
}

export function extractGoogleDriveEmbedUrl(input: string): string | null {
  const id = extractGoogleDriveFileId(input);
  if (!id) return null;
  return `https://drive.google.com/file/d/${id}/preview`;
}

export function formatPlaybackTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatLastSeen(lastSeenMs?: number | null): string {
  if (!lastSeenMs || !Number.isFinite(lastSeenMs) || lastSeenMs <= 0) {
    return 'Offline';
  }
  const now = new Date();
  const seen = new Date(lastSeenMs);
  const diffMs = Math.max(0, now.getTime() - lastSeenMs);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Last seen just now';
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;

  const timeStr = seen.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const isSameDay =
    now.getFullYear() === seen.getFullYear() &&
    now.getMonth() === seen.getMonth() &&
    now.getDate() === seen.getDate();
  if (isSameDay) return `Last seen today at ${timeStr}`;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    yesterday.getFullYear() === seen.getFullYear() &&
    yesterday.getMonth() === seen.getMonth() &&
    yesterday.getDate() === seen.getDate();
  if (isYesterday) return `Last seen yesterday at ${timeStr}`;

  const dateStr = seen.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `Last seen ${dateStr} at ${timeStr}`;
}

export function formatCallDurationText(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (safe <= 0) return '';
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return mins > 0 ? `${hrs} hr ${mins} min` : `${hrs} hr`;
  }
  if (mins > 0) {
    return secs > 0 ? `${mins} min ${secs} sec` : `${mins} min`;
  }
  return `${secs} sec`;
}

export function formatCallLogMessageText(meta: CallLogMeta): string {
  const icon = meta.kind === 'video' ? '📹' : '📞';
  const kindWord = meta.kind === 'video' ? 'video' : 'voice';
  const KindWord = meta.kind === 'video' ? 'Video' : 'Voice';
  if (meta.outcome === 'missed') return `${icon} Missed ${kindWord} call`;
  if (meta.outcome === 'declined') return `${icon} Declined ${kindWord} call`;
  if (meta.outcome === 'cancelled') return `${icon} Cancelled ${kindWord} call`;
  const dur = formatCallDurationText(meta.durationSec);
  return dur ? `${icon} ${KindWord} call · ${dur}` : `${icon} ${KindWord} call`;
}

function parseDurationLabelToSec(label: string): number {
  let total = 0;
  const hrMatch = label.match(/(\d+)\s*hr/i);
  const minMatch = label.match(/(\d+)\s*min/i);
  const secMatch = label.match(/(\d+)\s*sec/i);
  if (hrMatch) total += Number(hrMatch[1]) * 3600;
  if (minMatch) total += Number(minMatch[1]) * 60;
  if (secMatch) total += Number(secMatch[1]);
  if (total > 0) return total;
  const colonMatch = label.match(/^(?:(\d+):)?(\d+):(\d{2})$/);
  if (colonMatch) {
    return (
      (colonMatch[1] ? Number(colonMatch[1]) * 3600 : 0) +
      Number(colonMatch[2]) * 60 +
      Number(colonMatch[3])
    );
  }
  return 0;
}

export function parseCallLogMessageText(text: string): CallLogMeta | null {
  const clean = text.trim();
  if (!clean.startsWith('📞') && !clean.startsWith('📹')) return null;

  const missedMatch = clean.match(/^(?:📞|📹)\s*Missed\s+(voice|video)\s+call$/i);
  if (missedMatch) {
    return {
      kind: missedMatch[1].toLowerCase() === 'video' ? 'video' : 'voice',
      outcome: 'missed',
      durationSec: 0,
    };
  }
  const declinedMatch = clean.match(/^(?:📞|📹)\s*Declined\s+(voice|video)\s+call$/i);
  if (declinedMatch) {
    return {
      kind: declinedMatch[1].toLowerCase() === 'video' ? 'video' : 'voice',
      outcome: 'declined',
      durationSec: 0,
    };
  }
  const cancelledMatch = clean.match(/^(?:📞|📹)\s*Cancelled\s+(voice|video)\s+call$/i);
  if (cancelledMatch) {
    return {
      kind: cancelledMatch[1].toLowerCase() === 'video' ? 'video' : 'voice',
      outcome: 'cancelled',
      durationSec: 0,
    };
  }
  const completedMatch = clean.match(/^(?:📞|📹)\s*(Voice|Video)\s+call(?:\s*[·•-]\s*(.+))?$/i);
  if (completedMatch) {
    const rest = (completedMatch[2] || '').trim();
    const restLower = rest.toLowerCase();
    if (restLower === 'missed' || restLower === 'no answer') {
      return {
        kind: completedMatch[1].toLowerCase() === 'video' ? 'video' : 'voice',
        outcome: 'missed',
        durationSec: 0,
      };
    }
    if (restLower === 'declined') {
      return {
        kind: completedMatch[1].toLowerCase() === 'video' ? 'video' : 'voice',
        outcome: 'declined',
        durationSec: 0,
      };
    }
    if (restLower === 'cancelled') {
      return {
        kind: completedMatch[1].toLowerCase() === 'video' ? 'video' : 'voice',
        outcome: 'cancelled',
        durationSec: 0,
      };
    }
    return {
      kind: completedMatch[1].toLowerCase() === 'video' ? 'video' : 'voice',
      outcome: 'completed',
      durationSec: rest ? parseDurationLabelToSec(rest) : 0,
    };
  }
  return null;
}

export function extractYouTubeId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;

  const candidate = normalizeSafeUrl(raw);
  try {
    const url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const id = url.pathname.replace(/^\//, '').split('/')[0];
      return id && /^[a-zA-Z0-9_-]{6,}$/.test(id) ? id : null;
    }
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      const v = url.searchParams.get('v') || url.searchParams.get('vi');
      if (v && /^[a-zA-Z0-9_-]{6,}$/.test(v)) return v;
      const pathMatch = url.pathname.match(/\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{6,})/);
      if (pathMatch) return pathMatch[1];
    }
  } catch {
    // Fallback regex for messy mobile share snippets
  }

  const fallback = raw.match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|shorts\/|live\/|v\/))([a-zA-Z0-9_-]{6,15})/i,
  );
  return fallback ? fallback[1] : null;
}

const AVATAR_COLORS = [
  '#7052FF',
  '#38BDF8',
  '#FF3E83',
  '#10B981',
  '#F59E0B',
  '#8B5CF6',
  '#EC4899',
  '#06B6D4',
];

export function getProfileColor(uid: string): string {
  let hash = 0;
  for (let i = 0; i < uid.length; i += 1) {
    hash = uid.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export function getProfileInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'R';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d`;
  return new Date(timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

export function formatChatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  if (isToday) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return date.toLocaleDateString([], { weekday: 'short' });
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function isSameCalendarDay(aMs: number, bMs: number): boolean {
  const a = new Date(aMs);
  const b = new Date(bMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatMessageClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatChatDateDivider(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (isSameCalendarDay(date.getTime(), now.getTime())) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameCalendarDay(date.getTime(), yesterday.getTime())) return 'Yesterday';
  return date.toLocaleDateString([], {
    month: 'long',
    day: 'numeric',
    year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}
