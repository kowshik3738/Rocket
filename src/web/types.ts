export type TabId = 'home' | 'together' | 'create' | 'chats' | 'profile';

export type WatchSourceType =
  | 'youtube'
  | 'netflix'
  | 'prime'
  | 'hotstar'
  | 'drive'
  | 'local_file'
  | 'video_url';

export type ControllerMode = 'host_only' | 'everyone';
export type StoryTier = 'friends' | 'closeFriends';
export type StoryTheme = 'classic' | 'modern' | 'neon' | 'mono';

export interface UserProfile {
  uid: string;
  displayName: string;
  username: string;
  email: string;
  bio: string;
  photoUrl?: string | null;
  online?: boolean;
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

export interface Story {
  id: string;
  authorUid: string;
  type: 'text' | 'image';
  tier: StoryTier;
  text: string | null;
  mediaUrl: string | null;
  theme: StoryTheme;
  createdAt: number;
  viewedByMe?: boolean;
}

export interface ReplyPreview {
  messageId: string;
  senderName: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  text: string;
  imageUrl?: string | null;
  createdAt: number;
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
}

export interface ChatPref {
  pinned?: boolean;
  muted?: boolean;
  archived?: boolean;
  deleted?: boolean;
}

export interface WatchRoomMessage {
  id: string;
  senderUid: string;
  senderName: string;
  type: 'text' | 'reaction' | 'system';
  text?: string;
  reaction?: string;
  createdAt: number;
}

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
    description: 'Watch YouTube videos and music streams with synchronized playback.',
    placeholder: 'https://youtube.com/watch?v=... or Video ID',
  },
  netflix: {
    name: 'Netflix',
    badgeColor: '#E50914',
    description: 'Sync controls while each friend watches on their Netflix account.',
    placeholder: 'https://www.netflix.com/watch/...',
    portalUrl: 'https://www.netflix.com',
  },
  prime: {
    name: 'Prime Video',
    badgeColor: '#00A8E1',
    description: 'Watch Amazon Prime movies and series synchronized.',
    placeholder: 'https://www.primevideo.com/detail/...',
    portalUrl: 'https://www.primevideo.com',
  },
  hotstar: {
    name: 'JioHotstar',
    badgeColor: '#1F80E0',
    description: 'Stream live sports and shows together in sync.',
    placeholder: 'https://www.hotstar.com/...',
    portalUrl: 'https://www.hotstar.com',
  },
  drive: {
    name: 'Google Drive',
    badgeColor: '#34A853',
    description: 'Play shared video files directly from Google Drive links.',
    placeholder: 'https://drive.google.com/file/d/...',
  },
  local_file: {
    name: 'Local Video',
    badgeColor: '#7052FF',
    description: 'Pick a video file from your device to play in the watch room.',
    placeholder: 'Select local MP4 / WebM video',
  },
  video_url: {
    name: 'Direct URL',
    badgeColor: '#38BDF8',
    description: 'Stream any direct MP4 or WebM video link with friends.',
    placeholder: 'https://example.com/video.mp4',
  },
};

export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    if (url.hostname.includes('youtu.be')) {
      const id = url.pathname.replace(/^\//, '').split('/')[0];
      return id && id.length >= 6 ? id : null;
    }
    const v = url.searchParams.get('v');
    if (v) return v;
    const embedMatch = url.pathname.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{6,})/);
    if (embedMatch) return embedMatch[1];
  } catch {
    return null;
  }
  return null;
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
