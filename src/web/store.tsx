import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updatePassword,
  updateProfile as updateFirebaseAuthProfile,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isValidUsernameFormat,
  normalizeUsername,
  OperationType,
  usernameToAuthEmail,
} from './firebase';
import { apiUrl, resolveMediaUrl } from './config';
import { disconnectGoogleDrive } from './drive-oauth';
import {
  clearNativeChatNotification,
  getHideNotificationContentLocal,
  notifyServerOfMessage,
  showWebNotification,
  syncHideNotificationContentPref,
  unregisterPushNotifications,
} from './push';
import { playMessageNotificationChime } from './call-audio';
import { deleteUploadedMedia, registerUploadedMedia } from './media-upload';
import type { InAppMessageNotification } from './components/MessageNotificationBanner';
import {
  AccountPrivacy,
  CallLogMeta,
  CallLogOutcome,
  ChatAttachment,
  ChatMessage,
  ChatPref,
  Conversation,
  formatCallLogMessageText,
  formatPlaybackTime,
  GroupChat,
  isVideoPostUrl,
  parseCallLogMessageText,
  Post,
  PostComment,
  ReplyPreview,
  Story,
  StoryTheme,
  StoryTier,
  StoryViewer,
  tagVideoPostUrl,
  UserProfile,
  WatchInviteMeta,
  WatchRoom,
} from './types';

interface PendingAuthUser {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
}

interface LocalPrefs {
  theme: 'dark' | 'light';
  saveMediaToDevice: boolean;
  hideNotificationContent: boolean;
  savedPostIds: string[];
  viewedStoryIds: string[];
  deletedChatIds: string[];
  deletedMessageIds: string[];
  lastReadAtByChat: Record<string, number>;
}

interface UserFriendDoc {
  id: string;
  ownerId: string;
  friendId: string;
  requestId: string;
}

interface FriendRequestDoc {
  id: string;
  senderId: string;
  recipientId: string;
  status: 'pending' | 'accepted' | 'declined';
}

interface RawPostDoc {
  postId: string;
  authorUid: string;
  text: string;
  imageUrl: string | null;
  createdAt: number;
}

interface RawConversationDoc {
  id: string;
  participantA: string;
  participantB: string;
  otherUid: string;
  lastMessage: string;
  lastMessageAt: number;
  lastSenderUid: string;
}

interface RawGroupDoc {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
  adminId: string;
  adminIds: string[];
  lastMessage: string;
  lastMessageAt: number;
  lastSenderUid: string;
}

const EMPTY_USER: UserProfile = {
  uid: '',
  displayName: '',
  username: '',
  email: '',
  bio: '',
  photoUrl: null,
  online: false,
  accountPrivacy: 'public',
};

const DEFAULT_LOCAL_PREFS: LocalPrefs = {
  theme: 'dark',
  saveMediaToDevice: false,
  hideNotificationContent: false,
  savedPostIds: [],
  viewedStoryIds: [],
  deletedChatIds: [],
  deletedMessageIds: [],
  lastReadAtByChat: {},
};

const ALLOWED_REACTION_EMOJIS = new Set(['❤️', '👍', '😂', '😮', '😢', '🔥']);
const ALLOWED_PROFILE_PHOTO_RE =
  /^(https:\/\/res\.cloudinary\.com\/cmpoe94k\/image\/upload\/[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*|https:\/\/rocket-media-api\.kkowshikreddy19\.workers\.dev\/media\/profile\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+)$/;
const PRESENCE_HEARTBEAT_MS = 35_000;
const PRESENCE_ONLINE_TTL_MS = 90_000;

interface PresenceEntry {
  state: 'online' | 'offline';
  lastSeen: number;
}

const ALLOWED_STORY_MEDIA_RE =
  /^(https:\/\/res\.cloudinary\.com\/cmpoe94k\/(image|video)\/upload\/.*|https:\/\/rocket-media-api\.kkowshikreddy19\.workers\.dev\/media\/.*|https:\/\/[^/]+\/api\/chats\/files\/[a-f0-9-]{36}(\?.*)?|\/api\/chats\/files\/[a-f0-9-]{36}(\?.*)?)$/;

function tsToMillis(val: unknown): number {
  if (!val) return 0;
  if (val instanceof Timestamp) return val.toMillis();
  if (
    typeof val === 'object' &&
    val !== null &&
    'toMillis' in val &&
    typeof (val as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return 0;
}

function makeSortedPairId(uidA: string, uidB: string): string {
  return uidA < uidB ? `${uidA}_${uidB}` : `${uidB}_${uidA}`;
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

function toHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https:\/\/\S+$/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && typeof window !== 'undefined') {
    const abs = new URL(trimmed, window.location.origin).href;
    if (/^https:\/\/\S+$/i.test(abs)) return abs;
  }
  return null;
}

function inferAttachmentKind(mimeType: string, name: string): ChatAttachment['kind'] {
  const m = mimeType.toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(name)) return 'image';
  if (/\.(mp4|mov|webm|mkv)$/i.test(name)) return 'video';
  if (/\.(mp3|wav|m4a|ogg|aac)$/i.test(name)) return 'audio';
  return 'file';
}

function loadLocalPrefs(uid: string | null): LocalPrefs {
  if (typeof localStorage === 'undefined') return DEFAULT_LOCAL_PREFS;
  const savedTheme = localStorage.getItem('rocket_theme') === 'light' ? 'light' : 'dark';
  const savedHideNotif = getHideNotificationContentLocal();
  if (!uid) return { ...DEFAULT_LOCAL_PREFS, theme: savedTheme, hideNotificationContent: savedHideNotif };
  try {
    const raw = localStorage.getItem(`rocket_prefs_${uid}`);
    if (!raw) return { ...DEFAULT_LOCAL_PREFS, theme: savedTheme, hideNotificationContent: savedHideNotif };
    const parsed = JSON.parse(raw) as Partial<LocalPrefs>;
    return {
      theme: parsed.theme === 'light' ? 'light' : savedTheme,
      saveMediaToDevice: Boolean(parsed.saveMediaToDevice),
      hideNotificationContent:
        typeof parsed.hideNotificationContent === 'boolean'
          ? parsed.hideNotificationContent
          : savedHideNotif,
      savedPostIds: Array.isArray(parsed.savedPostIds) ? parsed.savedPostIds.slice(0, 200) : [],
      viewedStoryIds: Array.isArray(parsed.viewedStoryIds) ? parsed.viewedStoryIds.slice(0, 200) : [],
      deletedChatIds: Array.isArray(parsed.deletedChatIds) ? parsed.deletedChatIds.slice(0, 200) : [],
      deletedMessageIds: Array.isArray(parsed.deletedMessageIds)
        ? parsed.deletedMessageIds.slice(-1000)
        : [],
      lastReadAtByChat:
        parsed.lastReadAtByChat && typeof parsed.lastReadAtByChat === 'object'
          ? (parsed.lastReadAtByChat as Record<string, number>)
          : {},
    };
  } catch {
    return { ...DEFAULT_LOCAL_PREFS, theme: savedTheme, hideNotificationContent: savedHideNotif };
  }
}

function saveLocalPrefs(uid: string, prefs: LocalPrefs) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`rocket_prefs_${uid}`, JSON.stringify(prefs));
    localStorage.setItem('rocket_theme', prefs.theme);
  } catch {
    // ignore storage errors
  }
}

function mapStoryDoc(id: string, data: Record<string, unknown>, viewedSet: Set<string>): Story {
  const type: Story['type'] =
    data.type === 'video' ? 'video' : data.type === 'image' ? 'image' : 'text';
  const rawTheme = String(data.backgroundColor || data.theme || 'neon');
  const theme = (['classic', 'modern', 'neon', 'mono'].includes(rawTheme)
    ? rawTheme
    : 'neon') as StoryTheme;
  const tier: StoryTier = data.tier === 'closeFriends' ? 'closeFriends' : 'friends';
  return {
    id,
    authorUid: String(data.authorUid || ''),
    type,
    tier,
    text: typeof data.text === 'string' && data.text ? data.text : null,
    mediaUrl: typeof data.mediaUrl === 'string' && data.mediaUrl ? data.mediaUrl : null,
    theme,
    createdAt: tsToMillis(data.createdAt) || Date.now(),
    viewedByMe: viewedSet.has(id),
  };
}

function mapChatMessageDoc(id: string, data: Record<string, unknown>): ChatMessage {
  const isDeleted = Boolean(data.deletedAt) || Boolean(data.deleted);

  if (typeof data.callId === 'string' && data.callId) {
    const kind = data.callType === 'video' ? 'video' : 'voice';
    const rawOutcome = typeof data.callOutcome === 'string' ? data.callOutcome : 'completed';
    const outcome: CallLogOutcome =
      rawOutcome === 'declined'
        ? 'declined'
        : rawOutcome === 'cancelled'
          ? 'cancelled'
          : rawOutcome === 'missed'
            ? 'missed'
            : 'completed';
    const answeredMs = tsToMillis(data.callAnsweredAt);
    const endedMs = tsToMillis(data.callEndedAt);
    const durationSec =
      outcome === 'completed' && answeredMs > 0 && endedMs >= answeredMs
        ? Math.max(1, Math.round((endedMs - answeredMs) / 1000))
        : 0;
    const callLog: CallLogMeta = { kind, outcome, durationSec };
    return {
      id,
      senderId: typeof data.callerId === 'string' ? data.callerId : '',
      text: formatCallLogMessageText(callLog),
      imageUrl: null,
      attachment: null,
      watchInvite: null,
      callLog,
      replyTo: null,
      reactions: {},
      deleted: false,
      createdAt: tsToMillis(data.createdAt) || endedMs,
    };
  }

  let attachment: ChatAttachment | null = null;
  if (!isDeleted) {
    if (typeof data.fileUrl === 'string' && data.fileUrl) {
      const name = typeof data.fileName === 'string' && data.fileName ? data.fileName : 'File';
      const mimeType =
        typeof data.fileMimeType === 'string' && data.fileMimeType
          ? data.fileMimeType
          : 'application/octet-stream';
      attachment = {
        id: `att_${id}`,
        url: data.fileUrl,
        downloadUrl: data.fileUrl,
        name,
        size: typeof data.fileSize === 'number' ? data.fileSize : 0,
        mimeType,
        kind: inferAttachmentKind(mimeType, name),
      };
    } else if (typeof data.videoUrl === 'string' && data.videoUrl) {
      attachment = {
        id: `vid_${id}`,
        url: data.videoUrl,
        downloadUrl: data.videoUrl,
        name: 'Video',
        size: 0,
        mimeType: 'video/mp4',
        kind: 'video',
      };
    } else if (typeof data.audioUrl === 'string' && data.audioUrl) {
      const durationMs = typeof data.audioDurationMs === 'number' ? data.audioDurationMs : 0;
      attachment = {
        id: `aud_${id}`,
        url: data.audioUrl,
        downloadUrl: data.audioUrl,
        name: 'Voice message',
        size: 0,
        mimeType: typeof data.audioMimeType === 'string' ? data.audioMimeType : 'audio/mp4',
        kind: 'audio',
        isVoiceNote: true,
        durationSec: Math.max(1, Math.round(durationMs / 1000)),
      };
    } else if (data.attachment && typeof data.attachment === 'object') {
      attachment = data.attachment as ChatAttachment;
    }
  }

  let replyTo: ReplyPreview | null = null;
  if (typeof data.replyToMessageId === 'string' && data.replyToMessageId) {
    const rawRt = typeof data.replyToType === 'string' ? data.replyToType : 'text';
    const replyType: ReplyPreview['type'] =
      rawRt === 'image' || rawRt === 'video' || rawRt === 'audio' || rawRt === 'file' ? rawRt : 'text';
    replyTo = {
      messageId: data.replyToMessageId,
      senderName: '',
      senderId: typeof data.replyToSenderId === 'string' ? data.replyToSenderId : undefined,
      type: replyType,
      text: typeof data.replyToText === 'string' ? data.replyToText : '',
    };
  } else if (data.replyTo && typeof data.replyTo === 'object') {
    replyTo = data.replyTo as ReplyPreview;
  }

  const rawText = typeof data.text === 'string' ? data.text : '';
  const hasLocation = data.locationType === 'current' || data.locationType === 'live';
  const text = isDeleted
    ? 'This message was deleted'
    : data.viewOnce === true && !rawText
      ? 'View Once media'
      : hasLocation && !rawText
        ? data.locationType === 'live'
          ? '📍 Live location'
          : '📍 Location'
        : rawText;

  const callLog = !isDeleted && !attachment && !data.imageUrl ? parseCallLogMessageText(text) : null;

  return {
    id,
    senderId: typeof data.senderId === 'string' ? data.senderId : '',
    text,
    imageUrl: !isDeleted && typeof data.imageUrl === 'string' && data.imageUrl ? data.imageUrl : null,
    attachment,
    watchInvite: (data.watchInvite as WatchInviteMeta | null | undefined) ?? null,
    callLog,
    replyTo,
    reactions:
      data.reactions && typeof data.reactions === 'object'
        ? (data.reactions as Record<string, string>)
        : {},
    editedAt: tsToMillis(data.editedAt) || null,
    deleted: isDeleted,
    createdAt: tsToMillis(data.createdAt),
    deliveredAt: tsToMillis(data.deliveredAt) || null,
    seenAt: tsToMillis(data.seenAt) || null,
    viewOnce: data.viewOnce === true,
    viewedAt: tsToMillis(data.viewedAt) || null,
  };
}

interface RocketContextValue {
  authReady: boolean;
  signedIn: boolean;
  needsProfileSetup: boolean;
  pendingAuthUser: PendingAuthUser | null;
  theme: 'dark' | 'light';
  saveMediaToDevice: boolean;
  hideNotificationContent: boolean;
  currentUser: UserProfile;
  users: Record<string, UserProfile>;
  friendIds: string[];
  incomingRequestIds: string[];
  outgoingRequestIds: string[];
  closeFriendIds: string[];
  savedPostIds: string[];
  posts: Post[];
  stories: Story[];
  conversations: Conversation[];
  groups: GroupChat[];
  totalUnreadChats: number;
  chatPrefs: Record<string, ChatPref>;
  typingByChat: Record<string, boolean>;
  watchRooms: WatchRoom[];
  toastMessage: string | null;
  messageNotification: InAppMessageNotification | null;
  showToast: (msg: string) => void;
  triggerMessageNotification: (input: {
    chatId: string;
    isGroup: boolean;
    senderUid?: string;
    senderName?: string;
    senderPhotoUrl?: string | null;
    chatTitle?: string;
    preview: string;
    hidden?: boolean;
  }) => void;
  dismissMessageNotification: () => void;
  setActiveChatTarget: (target: { id: string; isGroup: boolean } | null) => void;
  setTheme: (theme: 'dark' | 'light') => void;
  setSaveMediaToDevice: (enabled: boolean) => void;
  setHideNotificationContent: (enabled: boolean) => void;
  saveMediaFileToDevice: (url: string, filename: string) => void;
  setAccountPrivacy: (privacy: AccountPrivacy) => void;
  signInWithCredentials: (identifier: string, password: string) => Promise<void>;
  signUpWithCredentials: (input: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    accountPrivacy: AccountPrivacy;
    emailVerifyToken: string;
  }) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  completeProfileSetup: (input: {
    displayName: string;
    username: string;
    password?: string;
    accountPrivacy: AccountPrivacy;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  updateProfile: (
    displayName: string,
    username: string,
    bio: string,
    photoUrl?: string | null,
  ) => Promise<void>;
  createPost: (text: string, mediaUrl: string | null, mediaType?: 'image' | 'video') => void;
  deletePost: (postId: string) => void;
  toggleLikePost: (postId: string) => void;
  addComment: (postId: string, text: string) => void;
  toggleSavePost: (postId: string) => void;
  createStory: (
    text: string,
    theme: StoryTheme,
    tier: StoryTier,
    mediaUrl?: string | null,
    mediaType?: 'image' | 'video',
  ) => void;
  deleteStory: (storyId: string) => void;
  markStoryViewed: (storyId: string) => void;
  subscribeStoryViewers: (
    storyId: string,
    onViewers: (viewers: StoryViewer[]) => void,
    onError?: (err: unknown) => void,
  ) => () => void;
  sendDirectMessage: (
    conversationId: string,
    text: string,
    options?: {
      imageUrl?: string | null;
      attachment?: ChatAttachment | null;
      replyTo?: ReplyPreview | null;
      watchInvite?: WatchInviteMeta | null;
      messageId?: string;
      viewOnce?: boolean;
    },
  ) => void;
  markViewOnceOpened: (conversationId: string, messageId: string, mediaUrl?: string | null) => void;
  reactToMessage: (chatId: string, isGroup: boolean, messageId: string, emoji: string) => void;
  editMessage: (chatId: string, isGroup: boolean, messageId: string, newText: string) => void;
  deleteMessage: (chatId: string, isGroup: boolean, messageId: string) => void;
  deleteMessageForMe: (messageId: string) => void;
  setTyping: (conversationId: string, isTyping: boolean) => void;
  openOrCreateConversation: (otherUid: string) => string;
  createGroup: (name: string, description: string, memberIds: string[]) => string;
  sendGroupMessage: (
    groupId: string,
    text: string,
    options?: {
      imageUrl?: string | null;
      attachment?: ChatAttachment | null;
      replyTo?: ReplyPreview | null;
      watchInvite?: WatchInviteMeta | null;
    },
  ) => void;
  updateChatPref: (chatId: string, patch: Partial<ChatPref>) => void;
  acceptFriendRequest: (uid: string) => void;
  declineFriendRequest: (uid: string) => void;
  addFriend: (uid: string) => void;
  cancelFriendRequest: (uid: string) => void;
  removeFriend: (uid: string) => void;
  toggleCloseFriend: (uid: string) => void;
}

const RocketContext = createContext<RocketContextValue | null>(null);

export function RocketProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [needsProfileSetup, setNeedsProfileSetup] = useState(false);
  const isSigningUpRef = useRef(false);
  const syncedUsernameForUidRef = useRef<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile>(EMPTY_USER);
  const [localPrefs, setLocalPrefs] = useState<LocalPrefs>(() => loadLocalPrefs(null));

  const [rawUsers, setRawUsers] = useState<Record<string, UserProfile>>({});
  const [presenceMap, setPresenceMap] = useState<Record<string, PresenceEntry>>({});
  const [presenceNow, setPresenceNow] = useState<number>(() => Date.now());
  const [closeFriendIds, setCloseFriendIds] = useState<string[]>([]);
  const [hiddenFromIds, setHiddenFromIds] = useState<string[]>([]);
  const [remoteChatPrefs, setRemoteChatPrefs] = useState<Record<string, ChatPref>>({});

  const [userFriends, setUserFriends] = useState<UserFriendDoc[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendRequestDoc[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequestDoc[]>([]);

  const [rawPostsMap, setRawPostsMap] = useState<Record<string, RawPostDoc>>({});
  const [likeCountsByPost, setLikeCountsByPost] = useState<Record<string, number>>({});
  const [likedPostIds, setLikedPostIds] = useState<Record<string, boolean>>({});
  const [commentsByPost, setCommentsByPost] = useState<Record<string, PostComment[]>>({});

  const [ownStories, setOwnStories] = useState<Story[]>([]);
  const [friendStories, setFriendStories] = useState<Story[]>([]);

  const [convsAsA, setConvsAsA] = useState<Record<string, RawConversationDoc>>({});
  const [convsAsB, setConvsAsB] = useState<Record<string, RawConversationDoc>>({});
  const [rawGroups, setRawGroups] = useState<RawGroupDoc[]>([]);
  const [messagesByChat, setMessagesByChat] = useState<Record<string, ChatMessage[]>>({});
  const [pendingMessagesByChat, setPendingMessagesByChat] = useState<Record<string, ChatMessage[]>>({});
  const [unreadCountByChat, setUnreadCountByChat] = useState<Record<string, number>>({});
  const [receiptSummaryByChat, setReceiptSummaryByChat] = useState<
    Record<string, { senderId: string; delivered: boolean; seen: boolean }>
  >({});
  const [activeChatTarget, setActiveChatTarget] = useState<{ id: string; isGroup: boolean } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [messageNotification, setMessageNotification] = useState<InAppMessageNotification | null>(null);

  const loadedPostMetaRef = useRef<Set<string>>(new Set());
  const autoSavedMsgIdsRef = useRef<Set<string>>(new Set());
  const saveMediaToDeviceRef = useRef<boolean>(false);
  const userCreatedAtRef = useRef<Timestamp | null>(null);
  const userPhotoUrlRawRef = useRef<string | null>(null);
  const userUsernameLowerRef = useRef<string>('');
  const viewedStoryIdsRef = useRef<Set<string>>(new Set());
  const markedDeliveredIdsRef = useRef<Set<string>>(new Set());
  const markedSeenIdsRef = useRef<Set<string>>(new Set());
  const checkedConvTimestampRef = useRef<Record<string, number>>({});
  const seenAlertTimestampRef = useRef<Record<string, number>>({});
  const chatAlertHydratedRef = useRef<{ a: boolean; b: boolean; g: boolean }>({
    a: false,
    b: false,
    g: false,
  });
  const chatAlertServerHydratedRef = useRef<{ a: boolean; b: boolean; g: boolean }>({
    a: false,
    b: false,
    g: false,
  });
  const recentNotifKeysRef = useRef<Map<string, number>>(new Map());
  const notifDismissTimerRef = useRef<number | null>(null);
  const activeChatTargetRef = useRef<{ id: string; isGroup: boolean } | null>(null);
  const usersRef = useRef<Record<string, UserProfile>>({});
  const localPrefsRef = useRef<LocalPrefs>(localPrefs);

  const signedInUid = firebaseUser && !needsProfileSetup && currentUser.uid ? currentUser.uid : null;

  useEffect(() => {
    saveMediaToDeviceRef.current = localPrefs.saveMediaToDevice;
    localPrefsRef.current = localPrefs;
  }, [localPrefs]);

  useEffect(() => {
    activeChatTargetRef.current = activeChatTarget;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('rocket-active-chat-change', { detail: activeChatTarget }),
      );
    }
    if (activeChatTarget?.id) {
      clearNativeChatNotification(activeChatTarget.id);
      setMessageNotification((prev) =>
        prev &&
        prev.chatId === activeChatTarget.id &&
        prev.isGroup === activeChatTarget.isGroup
          ? null
          : prev,
      );
    }
  }, [activeChatTarget]);

  useEffect(() => {
    viewedStoryIdsRef.current = new Set(localPrefs.viewedStoryIds);
  }, [localPrefs.viewedStoryIds]);

  useEffect(() => {
    const root = document.documentElement;
    if (localPrefs.theme === 'light') {
      root.classList.add('light');
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
      root.classList.remove('light');
    }
    try {
      localStorage.setItem('rocket_theme', localPrefs.theme);
    } catch {
      // ignore storage errors
    }
  }, [localPrefs.theme]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const dismissMessageNotification = useCallback(() => {
    if (notifDismissTimerRef.current !== null) {
      window.clearTimeout(notifDismissTimerRef.current);
      notifDismissTimerRef.current = null;
    }
    setMessageNotification(null);
  }, []);

  const triggerMessageNotification = useCallback(
    (input: {
      chatId: string;
      isGroup: boolean;
      senderUid?: string;
      senderName?: string;
      senderPhotoUrl?: string | null;
      chatTitle?: string;
      preview: string;
      hidden?: boolean;
    }) => {
      if (!input.chatId) return;
      const isCurrentlyOpen =
        activeChatTargetRef.current?.id === input.chatId &&
        activeChatTargetRef.current.isGroup === input.isGroup &&
        document.visibilityState === 'visible';
      if (isCurrentlyOpen) return;

      const senderUid = input.senderUid || '';
      const senderProfile = senderUid ? usersRef.current[senderUid] : undefined;
      const resolvedName =
        input.senderName?.trim() ||
        senderProfile?.displayName ||
        senderProfile?.username ||
        'New message';
      const resolvedPhoto = input.senderPhotoUrl ?? senderProfile?.photoUrl ?? null;
      const cleanPreview = (input.preview || 'Sent a message').trim().slice(0, 180);
      const hidden = Boolean(input.hidden || getHideNotificationContentLocal());

      // Deduplicate between Firestore snapshot listener and foreground FCM push
      const now = Date.now();
      const dedupeKey = `${input.isGroup ? 'g' : 'd'}:${input.chatId}:${cleanPreview.slice(0, 60)}`;
      const lastShown = recentNotifKeysRef.current.get(dedupeKey) || 0;
      if (now - lastShown < 6000) return;
      recentNotifKeysRef.current.set(dedupeKey, now);
      if (recentNotifKeysRef.current.size > 40) {
        for (const [k, ts] of recentNotifKeysRef.current.entries()) {
          if (now - ts > 15_000) recentNotifKeysRef.current.delete(k);
        }
      }

      if (document.visibilityState !== 'visible') {
        const title =
          hidden
            ? 'Rocket'
            : input.isGroup && input.chatTitle
              ? input.chatTitle
              : resolvedName;
        const body =
          hidden
            ? 'Content hidden'
            : input.isGroup && input.chatTitle
              ? `${resolvedName}: ${cleanPreview}`
              : cleanPreview;
        showWebNotification(title, body, () => {
          window.dispatchEvent(
            new CustomEvent('rocket-chat-action', {
              detail: {
                chatId: input.chatId,
                isGroup: input.isGroup,
                senderUid,
                senderName: resolvedName,
              },
            }),
          );
        });
        return;
      }

      const next: InAppMessageNotification = {
        id: `${input.chatId}_${now}`,
        chatId: input.chatId,
        isGroup: input.isGroup,
        senderUid,
        senderName: resolvedName,
        senderPhotoUrl: resolvedPhoto,
        chatTitle: input.chatTitle,
        preview: cleanPreview,
        hidden,
        createdAt: now,
      };
      setMessageNotification(next);
      playMessageNotificationChime();
      if (notifDismissTimerRef.current !== null) {
        window.clearTimeout(notifDismissTimerRef.current);
      }
      notifDismissTimerRef.current = window.setTimeout(() => {
        setMessageNotification((prev) => (prev?.id === next.id ? null : prev));
        notifDismissTimerRef.current = null;
      }, 4800);
    },
    [],
  );

  const updateLocalPrefs = useCallback((uid: string | null, next: LocalPrefs) => {
    setLocalPrefs(next);
    if (uid) saveLocalPrefs(uid, next);
  }, []);

  const triggerDeviceDownload = (url: string, filename: string) => {
    if (typeof document === 'undefined' || !url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'rocket-file';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const maybeAutoSaveChatMedia = (att: ChatAttachment | null, imageUrl?: string | null) => {
    if (!saveMediaToDeviceRef.current) return;
    if (att) {
      if (att.isVoiceNote) return;
      triggerDeviceDownload(att.downloadUrl || att.url, att.name);
      showToast(`Saved "${att.name}" to device`);
      return;
    }
    if (imageUrl) {
      triggerDeviceDownload(imageUrl, `rocket-photo-${Date.now()}.png`);
      showToast('Saved photo to device');
    }
  };

  const resetAllState = useCallback(() => {
    setRawUsers({});
    setPresenceMap({});
    setCloseFriendIds([]);
    setHiddenFromIds([]);
    setRemoteChatPrefs({});
    setUserFriends([]);
    setIncomingRequests([]);
    setOutgoingRequests([]);
    setRawPostsMap({});
    setLikeCountsByPost({});
    setLikedPostIds({});
    setCommentsByPost({});
    setOwnStories([]);
    setFriendStories([]);
    setConvsAsA({});
    setConvsAsB({});
    setRawGroups([]);
    setMessagesByChat({});
    setUnreadCountByChat({});
    setReceiptSummaryByChat({});
    setActiveChatTarget(null);
    dismissMessageNotification();
    loadedPostMetaRef.current.clear();
    markedDeliveredIdsRef.current.clear();
    markedSeenIdsRef.current.clear();
    checkedConvTimestampRef.current = {};
    seenAlertTimestampRef.current = {};
    recentNotifKeysRef.current.clear();
    chatAlertHydratedRef.current = { a: false, b: false, g: false };
    chatAlertServerHydratedRef.current = { a: false, b: false, g: false };
    userCreatedAtRef.current = null;
    userPhotoUrlRawRef.current = null;
    userUsernameLowerRef.current = '';
  }, [dismissMessageNotification]);

  const subscribeStoryViewers = useCallback(
    (
      storyId: string,
      onViewers: (viewers: StoryViewer[]) => void,
      onError?: (err: unknown) => void,
    ): (() => void) => {
      if (!signedInUid || !storyId) {
        onViewers([]);
        return () => undefined;
      }
      const q = query(
        collection(db, 'stories', storyId, 'viewers'),
        orderBy('viewedAt', 'desc'),
        limit(100),
      );
      return onSnapshot(
        q,
        (snap) => {
          const list: StoryViewer[] = snap.docs.map((d) => {
            const data = d.data();
            const ts = data.viewedAt;
            const viewedAt =
              ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now();
            return {
              viewerUid: typeof data.viewerUid === 'string' ? data.viewerUid : d.id,
              viewedAt,
            };
          });
          onViewers(list);
        },
        (error) => {
          onError?.(error);
          handleFirestoreError(error, OperationType.LIST, `stories/${storyId}/viewers`);
        },
      );
    },
    [signedInUid],
  );

  // 1. Auth Readiness Gate
  useEffect(() => {
    let settled = false;
    const markAuthReady = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(readyTimer);
        setAuthReady(true);
      }
    };
    const readyTimer = window.setTimeout(() => {
      markAuthReady();
    }, 6000);

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setFirebaseUser(null);
        setNeedsProfileSetup(false);
        setCurrentUser(EMPTY_USER);
        resetAllState();
        markAuthReady();
        return;
      }

      setFirebaseUser(fbUser);
      setLocalPrefs(loadLocalPrefs(fbUser.uid));
      const userDocPath = `users/${fbUser.uid}`;
      try {
        const snap = await Promise.race([
          getDoc(doc(db, 'users', fbUser.uid)),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4500)),
        ]);
        if (!snap) {
          // Firestore took too long on startup; unlock the UI cleanly and let live listeners sync.
          const fallbackHandle = normalizeUsername((fbUser.email || '').split('@')[0] || '') || 'user';
          setCurrentUser({
            uid: fbUser.uid,
            displayName: fbUser.displayName || 'Rocket User',
            username: fallbackHandle,
            email: fbUser.email || '',
            bio: '',
            photoUrl: null,
            online: true,
            accountPrivacy: 'private',
          });
          setNeedsProfileSetup(false);
          markAuthReady();
          return;
        }
        if (!snap.exists()) {
          if (isSigningUpRef.current) {
            return;
          }
          setCurrentUser(EMPTY_USER);
          setNeedsProfileSetup(true);
          markAuthReady();
          return;
        }
        const data = snap.data();
        const uname = String(data.username || '');
        userCreatedAtRef.current = data.createdAt instanceof Timestamp ? data.createdAt : null;
        userPhotoUrlRawRef.current = typeof data.photoUrl === 'string' ? data.photoUrl : null;
        userUsernameLowerRef.current = String(data.usernameLower || uname.toLowerCase());

        const profile: UserProfile = {
          uid: fbUser.uid,
          displayName: String(data.displayName || fbUser.displayName || 'Rocket User'),
          username: uname,
          email: fbUser.email || '',
          bio: String(data.bio || ''),
          photoUrl: typeof data.photoUrl === 'string' && data.photoUrl ? data.photoUrl : null,
          online: true,
          accountPrivacy: data.accountPrivacy === 'public' ? 'public' : 'private',
        };
        setCurrentUser(profile);
        setNeedsProfileSetup(false);
        markAuthReady();

        // Keep server username -> email index synced so Google & username/password logins share the same account
        if (
          uname &&
          fbUser.email &&
          !fbUser.email.toLowerCase().endsWith('@users.rocket.app') &&
          syncedUsernameForUidRef.current !== `${fbUser.uid}:${uname.toLowerCase()}`
        ) {
          syncedUsernameForUidRef.current = `${fbUser.uid}:${uname.toLowerCase()}`;
          void fbUser
            .getIdToken()
            .then((idToken) =>
              fetch(apiUrl('/api/auth/register-username'), {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${idToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ username: uname }),
              }),
            )
            .catch(() => undefined);
        }

        // Publish online presence in /userPresence (original Rocket schema)
        void setDoc(doc(db, 'userPresence', fbUser.uid), {
          uid: fbUser.uid,
          state: 'online',
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      } catch (error) {
        markAuthReady();
        try {
          handleFirestoreError(error, OperationType.GET, userDocPath);
        } catch {
          // Allow UI to finish loading instead of hanging on unhandled async rejection
        }
      }
    });
    return () => {
      window.clearTimeout(readyTimer);
      unsubscribe();
    };
  }, [resetAllState]);

  // 2. Live Firestore subscriptions matching the original rocket-87c6a rules
  useEffect(() => {
    if (!authReady || !signedInUid) return;

    const uid = signedInUid;
    const unsubs: Array<() => void> = [];

    // Users directory (original schema allows authenticated read)
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), limit(200)),
        (snap) => {
          const map: Record<string, UserProfile> = {};
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const isMe = docSnap.id === uid;
            if (isMe) {
              userCreatedAtRef.current = d.createdAt instanceof Timestamp ? d.createdAt : userCreatedAtRef.current;
              userPhotoUrlRawRef.current = typeof d.photoUrl === 'string' ? d.photoUrl : null;
              userUsernameLowerRef.current = String(d.usernameLower || String(d.username || '').toLowerCase());
            }
            map[docSnap.id] = {
              uid: docSnap.id,
              displayName: String(d.displayName || 'Rocket User'),
              username: String(d.username || ''),
              email: isMe ? firebaseUser?.email || '' : '',
              bio: String(d.bio || ''),
              photoUrl: typeof d.photoUrl === 'string' && d.photoUrl ? d.photoUrl : null,
              online: false,
              accountPrivacy: d.accountPrivacy === 'public' ? 'public' : 'private',
            };
          });
          setRawUsers(map);
          if (map[uid]) {
            setCurrentUser((prev) => ({
              ...map[uid],
              online: prev.online,
            }));
          }
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'users'),
      ),
    );

    // Presence with real lastSeen timestamp (never blindly trusts stale state='online')
    unsubs.push(
      onSnapshot(
        query(collection(db, 'userPresence'), limit(200)),
        (snap) => {
          const map: Record<string, PresenceEntry> = {};
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const lastSeen = tsToMillis(d.lastSeen) || tsToMillis(d.updatedAt);
            map[docSnap.id] = {
              state: d.state === 'online' ? 'online' : 'offline',
              lastSeen,
            };
          });
          setPresenceMap(map);
          setPresenceNow(Date.now());
        },
        () => undefined,
      ),
    );

    // Privacy lists (close friends & hiddenFrom)
    unsubs.push(
      onSnapshot(
        doc(db, 'privacyLists', uid),
        (snap) => {
          if (!snap.exists()) {
            setCloseFriendIds([]);
            setHiddenFromIds([]);
            return;
          }
          const d = snap.data();
          setCloseFriendIds(Array.isArray(d.closeFriends) ? (d.closeFriends as string[]) : []);
          setHiddenFromIds(Array.isArray(d.hiddenFrom) ? (d.hiddenFrom as string[]) : []);
        },
        () => undefined,
      ),
    );

    // Chat preferences subcollection
    unsubs.push(
      onSnapshot(
        collection(db, 'users', uid, 'chatPreferences'),
        (snap) => {
          const next: Record<string, ChatPref> = {};
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            next[docSnap.id] = {
              pinned: Boolean(d.pinned),
              archived: Boolean(d.archived),
              muted: Boolean(d.muted),
            };
          });
          setRemoteChatPrefs(next);
        },
        () => undefined,
      ),
    );

    // Friends list (original /userFriends collection)
    unsubs.push(
      onSnapshot(
        query(collection(db, 'userFriends'), where('ownerId', '==', uid), limit(200)),
        (snap) => {
          const list: UserFriendDoc[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            if (typeof d.friendId === 'string' && d.friendId) {
              list.push({
                id: docSnap.id,
                ownerId: String(d.ownerId || uid),
                friendId: d.friendId,
                requestId: String(d.requestId || ''),
              });
            }
          });
          setUserFriends(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'userFriends'),
      ),
    );

    // Incoming friend requests
    unsubs.push(
      onSnapshot(
        query(collection(db, 'friendRequests'), where('recipientId', '==', uid), limit(100)),
        (snap) => {
          const list: FriendRequestDoc[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            list.push({
              id: docSnap.id,
              senderId: String(d.senderId || ''),
              recipientId: String(d.recipientId || ''),
              status:
                d.status === 'accepted'
                  ? 'accepted'
                  : d.status === 'declined'
                    ? 'declined'
                    : 'pending',
            });
          });
          setIncomingRequests(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'friendRequests'),
      ),
    );

    // Outgoing friend requests
    unsubs.push(
      onSnapshot(
        query(collection(db, 'friendRequests'), where('senderId', '==', uid), limit(100)),
        (snap) => {
          const list: FriendRequestDoc[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            list.push({
              id: docSnap.id,
              senderId: String(d.senderId || ''),
              recipientId: String(d.recipientId || ''),
              status:
                d.status === 'accepted'
                  ? 'accepted'
                  : d.status === 'declined'
                    ? 'declined'
                    : 'pending',
            });
          });
          setOutgoingRequests(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'friendRequests'),
      ),
    );

    // Own stories
    unsubs.push(
      onSnapshot(
        query(collection(db, 'stories'), where('authorUid', '==', uid), limit(30)),
        (snap) => {
          const now = Date.now();
          const list: Story[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const exp = tsToMillis(d.expiresAt);
            if (exp && exp < now) return;
            list.push(mapStoryDoc(docSnap.id, d, viewedStoryIdsRef.current));
          });
          list.sort((a, b) => b.createdAt - a.createdAt);
          setOwnStories(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'stories'),
      ),
    );

    // Friends' stories via /storyDiscovery
    unsubs.push(
      onSnapshot(
        query(collection(db, 'storyDiscovery'), where('allowedViewers', 'array-contains', uid), limit(60)),
        (snap) => {
          const now = Date.now();
          const ids: string[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const exp = tsToMillis(d.expiresAt);
            if (exp && exp < now) return;
            ids.push(docSnap.id);
          });
          if (ids.length === 0) {
            setFriendStories([]);
            return;
          }
          void Promise.all(
            ids.map(async (sid) => {
              try {
                const sSnap = await getDoc(doc(db, 'stories', sid));
                if (!sSnap.exists()) return null;
                const d = sSnap.data();
                const exp = tsToMillis(d.expiresAt);
                if (exp && exp < Date.now()) return null;
                return mapStoryDoc(sSnap.id, d, viewedStoryIdsRef.current);
              } catch {
                return null;
              }
            }),
          ).then((results) => {
            const valid = results.filter((s): s is Story => s !== null);
            valid.sort((a, b) => b.createdAt - a.createdAt);
            setFriendStories(valid);
          });
        },
        () => undefined,
      ),
    );

    // Track baseline hydration per listener so old/offline messages never trigger a "Now" popup on app open.
    chatAlertHydratedRef.current = { a: false, b: false, g: false };
    chatAlertServerHydratedRef.current = { a: false, b: false, g: false };
    const handleChatSnapshotAlerts = (
      source: 'a' | 'b' | 'g',
      isFromCache: boolean,
      items: Array<{
        id: string;
        isGroup: boolean;
        lastMessage: string;
        lastMessageAt: number;
        lastSenderUid: string;
        chatTitle?: string;
      }>,
    ) => {
      const wasHydrated = chatAlertHydratedRef.current[source];
      const wasServerHydrated = chatAlertServerHydratedRef.current[source];
      const isBaseline = !wasHydrated || (!isFromCache && !wasServerHydrated);

      for (const item of items) {
        if (!item.lastMessageAt) continue;
        const prevAlertTs = seenAlertTimestampRef.current[item.id] || 0;
        if (!isBaseline && item.lastMessageAt > prevAlertTs) {
          const isOpen =
            activeChatTargetRef.current?.id === item.id &&
            activeChatTargetRef.current.isGroup === item.isGroup &&
            document.visibilityState === 'visible';
          const isLastCallLog =
            !item.isGroup &&
            Boolean(item.lastMessage && parseCallLogMessageText(item.lastMessage));
          if (!isOpen && !isLastCallLog && item.lastSenderUid && item.lastSenderUid !== uid) {
            const sender = usersRef.current[item.lastSenderUid];
            triggerMessageNotification({
              chatId: item.id,
              isGroup: item.isGroup,
              senderUid: item.lastSenderUid,
              senderName:
                sender?.displayName || sender?.username || (item.isGroup ? '' : 'New message'),
              senderPhotoUrl: sender?.photoUrl || null,
              chatTitle: item.chatTitle,
              preview:
                item.lastMessage || (item.isGroup ? 'New group message' : 'Sent a message'),
            });
          }
        }
        if (item.lastMessageAt > prevAlertTs) {
          seenAlertTimestampRef.current[item.id] = item.lastMessageAt;
        }
      }

      chatAlertHydratedRef.current[source] = true;
      if (!isFromCache) {
        chatAlertServerHydratedRef.current[source] = true;
      }
    };

    // 1-on-1 Conversations (original schema uses participantA and participantB)
    unsubs.push(
      onSnapshot(
        query(collection(db, 'conversations'), where('participantA', '==', uid), limit(100)),
        (snap) => {
          const map: Record<string, RawConversationDoc> = {};
          const alertItems: Array<{
            id: string;
            isGroup: boolean;
            lastMessage: string;
            lastMessageAt: number;
            lastSenderUid: string;
          }> = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const pA = String(d.participantA || '');
            const pB = String(d.participantB || '');
            const item: RawConversationDoc = {
              id: docSnap.id,
              participantA: pA,
              participantB: pB,
              otherUid: pB || pA,
              lastMessage: typeof d.lastMessage === 'string' ? d.lastMessage : '',
              lastMessageAt: tsToMillis(d.lastMessageAt) || tsToMillis(d.createdAt),
              lastSenderUid: typeof d.lastMessageSenderId === 'string' ? d.lastMessageSenderId : '',
            };
            map[docSnap.id] = item;
            alertItems.push({
              id: item.id,
              isGroup: false,
              lastMessage: item.lastMessage,
              lastMessageAt: item.lastMessageAt,
              lastSenderUid: item.lastSenderUid,
            });
          });
          handleChatSnapshotAlerts('a', snap.metadata.fromCache, alertItems);
          setConvsAsA(map);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'conversations'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'conversations'), where('participantB', '==', uid), limit(100)),
        (snap) => {
          const map: Record<string, RawConversationDoc> = {};
          const alertItems: Array<{
            id: string;
            isGroup: boolean;
            lastMessage: string;
            lastMessageAt: number;
            lastSenderUid: string;
          }> = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const pA = String(d.participantA || '');
            const pB = String(d.participantB || '');
            const item: RawConversationDoc = {
              id: docSnap.id,
              participantA: pA,
              participantB: pB,
              otherUid: pA || pB,
              lastMessage: typeof d.lastMessage === 'string' ? d.lastMessage : '',
              lastMessageAt: tsToMillis(d.lastMessageAt) || tsToMillis(d.createdAt),
              lastSenderUid: typeof d.lastMessageSenderId === 'string' ? d.lastMessageSenderId : '',
            };
            map[docSnap.id] = item;
            alertItems.push({
              id: item.id,
              isGroup: false,
              lastMessage: item.lastMessage,
              lastMessageAt: item.lastMessageAt,
              lastSenderUid: item.lastSenderUid,
            });
          });
          handleChatSnapshotAlerts('b', snap.metadata.fromCache, alertItems);
          setConvsAsB(map);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'conversations'),
      ),
    );

    // Group chats
    unsubs.push(
      onSnapshot(
        query(collection(db, 'groups'), where('memberIds', 'array-contains', uid), limit(50)),
        (snap) => {
          const list: RawGroupDoc[] = [];
          const alertItems: Array<{
            id: string;
            isGroup: boolean;
            lastMessage: string;
            lastMessageAt: number;
            lastSenderUid: string;
            chatTitle?: string;
          }> = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const adminIds = Array.isArray(d.adminIds) ? (d.adminIds as string[]) : [];
            const item: RawGroupDoc = {
              id: docSnap.id,
              name: String(d.name || 'Orbit Group'),
              description: '',
              memberIds: Array.isArray(d.memberIds) ? (d.memberIds as string[]) : [],
              adminId: adminIds[0] || String(d.createdBy || ''),
              adminIds,
              lastMessage: typeof d.lastMessage === 'string' ? d.lastMessage : '',
              lastMessageAt: tsToMillis(d.lastMessageAt) || tsToMillis(d.updatedAt) || tsToMillis(d.createdAt),
              lastSenderUid: typeof d.lastMessageSenderId === 'string' ? d.lastMessageSenderId : '',
            };
            list.push(item);
            alertItems.push({
              id: item.id,
              isGroup: true,
              lastMessage: item.lastMessage,
              lastMessageAt: item.lastMessageAt,
              lastSenderUid: item.lastSenderUid,
              chatTitle: item.name,
            });
          });
          list.sort((a, b) => b.lastMessageAt - a.lastMessageAt);
          handleChatSnapshotAlerts('g', snap.metadata.fromCache, alertItems);
          setRawGroups(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'groups'),
      ),
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, signedInUid, firebaseUser?.email, triggerMessageNotification]);

  // Derived friend relationships
  const friendIds = useMemo(() => {
    const set = new Set<string>();
    for (const uf of userFriends) {
      if (uf.friendId && uf.friendId !== signedInUid) set.add(uf.friendId);
    }
    return Array.from(set);
  }, [userFriends, signedInUid]);

  const friendIdsKey = useMemo(() => friendIds.slice().sort().join(','), [friendIds]);

  const incomingRequestIds = useMemo(
    () => incomingRequests.filter((r) => r.status === 'pending').map((r) => r.senderId),
    [incomingRequests],
  );

  const outgoingRequestIds = useMemo(
    () => outgoingRequests.filter((r) => r.status === 'pending').map((r) => r.recipientId),
    [outgoingRequests],
  );

  // 2b. Posts feed scoped per author (self + accepted friends).
  // Querying one author at a time avoids Firestore's per-query rule-lookup limits
  // and ensures a single blocked, unfriended, or deleted friend never breaks the whole feed.
  useEffect(() => {
    if (!authReady || !signedInUid || auth.currentUser?.uid !== signedInUid) return;
    const uid = signedInUid;
    const friendList = friendIdsKey
      ? Array.from(new Set(friendIdsKey.split(',').filter((id) => id && id !== uid))).slice(0, 50)
      : [];
    const authors = [uid, ...friendList];

    const unsubs: Array<() => void> = [];
    const authorResults = new Map<string, RawPostDoc[]>();

    const syncMerged = () => {
      const next: Record<string, RawPostDoc> = {};
      for (const arr of authorResults.values()) {
        for (const p of arr) next[p.postId] = p;
      }
      setRawPostsMap(next);
    };

    authors.forEach((authorUid) => {
      const isSelf = authorUid === uid;
      const postsQuery = query(
        collection(db, 'posts'),
        where('authorUid', '==', authorUid),
        limit(isSelf ? 50 : 30),
      );
      unsubs.push(
        onSnapshot(
          postsQuery,
          (snap) => {
            const list: RawPostDoc[] = [];
            snap.forEach((docSnap) => {
              const d = docSnap.data();
              list.push({
                postId: docSnap.id,
                authorUid: String(d.authorUid || ''),
                text: String(d.text || ''),
                imageUrl: typeof d.imageUrl === 'string' && d.imageUrl ? d.imageUrl : null,
                createdAt: tsToMillis(d.createdAt),
              });
            });
            authorResults.set(authorUid, list);
            syncMerged();

            for (const p of list) {
              if (loadedPostMetaRef.current.has(p.postId)) continue;
              loadedPostMetaRef.current.add(p.postId);

              void getDocs(collection(db, 'posts', p.postId, 'likes'))
                .then((likesSnap) => {
                  setLikeCountsByPost((prev) => ({ ...prev, [p.postId]: likesSnap.size }));
                  setLikedPostIds((prev) => ({
                    ...prev,
                    [p.postId]: likesSnap.docs.some((ld) => ld.id === uid),
                  }));
                })
                .catch(() => undefined);

              void getDocs(
                query(
                  collection(db, 'posts', p.postId, 'comments'),
                  orderBy('createdAt', 'asc'),
                  limit(30),
                ),
              )
                .then((commentsSnap) => {
                  const comments: PostComment[] = [];
                  commentsSnap.forEach((cDoc) => {
                    const cd = cDoc.data();
                    comments.push({
                      commentId: cDoc.id,
                      authorUid: String(cd.authorUid || ''),
                      text: String(cd.text || ''),
                      createdAt: tsToMillis(cd.createdAt),
                    });
                  });
                  setCommentsByPost((prev) => ({ ...prev, [p.postId]: comments }));
                })
                .catch(() => undefined);
            }
          },
          (error) => {
            // If a friend's posts are blocked/unavailable (e.g. block, unfriend, or deleted account),
            // clear only that friend's entries instead of crashing the whole feed.
            if (!isSelf) {
              authorResults.delete(authorUid);
              syncMerged();
              console.warn(`[Rocket Posts] Skipped posts for ${authorUid}:`, error?.message || error);
              return;
            }
            if (auth.currentUser?.uid !== uid) {
              return;
            }
            handleFirestoreError(error, OperationType.LIST, 'posts');
          },
        ),
      );
    });

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, signedInUid, friendIdsKey]);

  // 3. Live messages listener for the currently open chat
  const activeChatId = activeChatTarget?.id ?? null;
  const activeChatIsGroup = activeChatTarget?.isGroup ?? false;
  const [typingByChat, setTypingByChat] = useState<Record<string, boolean>>({});
  const lastTypingWriteRef = useRef<{ chatId: string; isTyping: boolean; at: number }>({
    chatId: '',
    isTyping: false,
    at: 0,
  });

  // Live typing indicator listener for active DM (conversations/{id}/typing/{otherUid})
  useEffect(() => {
    if (!authReady || !signedInUid || !activeChatId || activeChatIsGroup) {
      return;
    }
    const conv = convsAsA[activeChatId] || convsAsB[activeChatId];
    const parts = activeChatId.split('_');
    const otherUid = conv?.otherUid || parts.find((p) => p !== signedInUid) || '';
    if (!otherUid || otherUid === signedInUid) return;

    let expiryTimer: number | null = null;
    const typingRef = doc(db, 'conversations', activeChatId, 'typing', otherUid);
    const unsub = onSnapshot(
      typingRef,
      (snap) => {
        if (expiryTimer !== null) {
          window.clearTimeout(expiryTimer);
          expiryTimer = null;
        }
        const data = snap.data();
        const isTyping = Boolean(data?.isTyping);
        const updatedMs = tsToMillis(data?.updatedAt) || Date.now();
        const ageMs = Date.now() - updatedMs;
        const fresh = isTyping && ageMs < 8_000;
        setTypingByChat((prev) =>
          prev[activeChatId] === fresh ? prev : { ...prev, [activeChatId]: fresh },
        );
        if (fresh) {
          expiryTimer = window.setTimeout(() => {
            setTypingByChat((prev) =>
              prev[activeChatId] ? { ...prev, [activeChatId]: false } : prev,
            );
          }, Math.max(1000, 8_000 - ageMs));
        }
      },
      () => {
        setTypingByChat((prev) =>
          prev[activeChatId] ? { ...prev, [activeChatId]: false } : prev,
        );
      },
    );

    return () => {
      if (expiryTimer !== null) window.clearTimeout(expiryTimer);
      unsub();
      setTypingByChat((prev) => {
        if (!prev[activeChatId]) return prev;
        const next = { ...prev };
        delete next[activeChatId];
        return next;
      });
    };
  }, [authReady, signedInUid, activeChatId, activeChatIsGroup, convsAsA, convsAsB]);

  const setTyping = useCallback(
    (conversationId: string, isTyping: boolean) => {
      if (!signedInUid || !conversationId) return;
      const now = Date.now();
      const last = lastTypingWriteRef.current;
      // Throttle repeated isTyping: true writes to once every 2.5s
      if (
        isTyping &&
        last.chatId === conversationId &&
        last.isTyping &&
        now - last.at < 2500
      ) {
        return;
      }
      if (!isTyping && last.chatId === conversationId && !last.isTyping) {
        return;
      }
      lastTypingWriteRef.current = { chatId: conversationId, isTyping, at: now };
      void setDoc(doc(db, 'conversations', conversationId, 'typing', signedInUid), {
        uid: signedInUid,
        isTyping: Boolean(isTyping),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    },
    [signedInUid],
  );

  useEffect(() => {
    if (!authReady || !signedInUid || !activeChatId) return;
    const parentCol = activeChatIsGroup ? 'groups' : 'conversations';
    const chatKey = `${activeChatIsGroup ? 'g' : 'd'}:${activeChatId}`;
    const msgsPath = `${parentCol}/${activeChatId}/messages`;
    let initialLoadDone = false;
    let latestSnapshotList: ChatMessage[] = [];

    const msgsQuery = query(
      collection(db, parentCol, activeChatId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(150),
    );

    const unsubscribe = onSnapshot(
      msgsQuery,
      (snap) => {
        const list: ChatMessage[] = [];
        snap.forEach((docSnap) => {
          list.push(
            mapChatMessageDoc(docSnap.id, docSnap.data({ serverTimestamps: 'estimate' })),
          );
        });
        list.sort((a, b) => {
          const ta = a.createdAt > 0 ? a.createdAt : Number.MAX_SAFE_INTEGER;
          const tb = b.createdAt > 0 ? b.createdAt : Number.MAX_SAFE_INTEGER;
          if (ta !== tb) return ta - tb;
          return a.id.localeCompare(b.id);
        });

        if (initialLoadDone && saveMediaToDeviceRef.current) {
          for (const msg of list) {
            if (msg.senderId === signedInUid || msg.deleted) continue;
            if (autoSavedMsgIdsRef.current.has(msg.id)) continue;
            autoSavedMsgIdsRef.current.add(msg.id);
            if (msg.attachment && !msg.attachment.isVoiceNote) {
              triggerDeviceDownload(
                msg.attachment.downloadUrl || msg.attachment.url,
                msg.attachment.name,
              );
              showToast(`Saved "${msg.attachment.name}" to device`);
            } else if (msg.imageUrl) {
              triggerDeviceDownload(msg.imageUrl, `rocket-photo-${msg.id}.png`);
              showToast('Saved photo to device');
            }
          }
        } else {
          for (const msg of list) {
            autoSavedMsgIdsRef.current.add(msg.id);
          }
          initialLoadDone = true;
        }

        latestSnapshotList = list;
        const confirmedIds = new Set(list.map((m) => m.id));
        setMessagesByChat((prev) => ({ ...prev, [chatKey]: list }));
        setPendingMessagesByChat((prev) => {
          const cur = prev[chatKey];
          if (!cur || cur.length === 0) return prev;
          const remaining = cur.filter((m) => !confirmedIds.has(m.id));
          if (remaining.length === cur.length) return prev;
          if (remaining.length === 0) {
            const next = { ...prev };
            delete next[chatKey];
            return next;
          }
          return { ...prev, [chatKey]: remaining };
        });

        // Track receipt state for latest message on this chat (skip call logs so ticks only apply to real messages)
        if (!activeChatIsGroup && list.length > 0) {
          const latestRealMsg = [...list].reverse().find((m) => !m.callLog && !m.deleted);
          if (latestRealMsg) {
            setReceiptSummaryByChat((prev) => ({
              ...prev,
              [activeChatId]: {
                senderId: latestRealMsg.senderId,
                delivered: Boolean(latestRealMsg.deliveredAt || latestRealMsg.seenAt),
                seen: Boolean(latestRealMsg.seenAt),
              },
            }));
          }
        }

        // Automatically mark incoming direct messages delivered & seen (blue ticks!) when viewing the chat.
        // Also stamp seenAt on call log docs so any previously un-stamped call logs clear cleanly.
        const markVisibleReceipts = () => {
          if (activeChatIsGroup) return;
          if (document.visibilityState !== 'visible') return;
          for (const msg of list) {
            if (msg.senderId === signedInUid) continue;
            const needDelivered = !msg.callLog && !msg.deliveredAt && !markedDeliveredIdsRef.current.has(msg.id);
            const needSeen = !msg.seenAt && !markedSeenIdsRef.current.has(msg.id);
            if (!needDelivered && !needSeen) continue;
            if (needDelivered) markedDeliveredIdsRef.current.add(msg.id);
            if (needSeen) markedSeenIdsRef.current.add(msg.id);
            const patch: Record<string, unknown> = {};
            if (needDelivered) patch.deliveredAt = serverTimestamp();
            if (needSeen) patch.seenAt = serverTimestamp();
            void updateDoc(doc(db, 'conversations', activeChatId, 'messages', msg.id), patch).catch(
              () => {
                if (needDelivered) markedDeliveredIdsRef.current.delete(msg.id);
                if (needSeen) markedSeenIdsRef.current.delete(msg.id);
              },
            );
          }
        };

        markVisibleReceipts();
        if (list.length > 0 && document.visibilityState === 'visible') {
          const latestTs = Math.max(Date.now(), list[list.length - 1].createdAt || 0);
          setUnreadCountByChat((prev) => (prev[activeChatId] ? { ...prev, [activeChatId]: 0 } : prev));
          const curPrefs = localPrefsRef.current;
          if ((curPrefs.lastReadAtByChat[activeChatId] || 0) < latestTs) {
            updateLocalPrefs(signedInUid, {
              ...curPrefs,
              lastReadAtByChat: { ...curPrefs.lastReadAtByChat, [activeChatId]: latestTs },
            });
          }
        }
      },
      (error) => handleFirestoreError(error, OperationType.LIST, msgsPath),
    );

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !activeChatIsGroup) {
        setUnreadCountByChat((prev) => (prev[activeChatId] ? { ...prev, [activeChatId]: 0 } : prev));
        const currentList = latestSnapshotList;
        for (const msg of currentList) {
          if (msg.senderId === signedInUid) continue;
          const needDelivered = !msg.callLog && !msg.deliveredAt && !markedDeliveredIdsRef.current.has(msg.id);
          const needSeen = !msg.seenAt && !markedSeenIdsRef.current.has(msg.id);
          if (!needDelivered && !needSeen) continue;
          if (needDelivered) markedDeliveredIdsRef.current.add(msg.id);
          if (needSeen) markedSeenIdsRef.current.add(msg.id);
          const patch: Record<string, unknown> = {};
          if (needDelivered) patch.deliveredAt = serverTimestamp();
          if (needSeen) patch.seenAt = serverTimestamp();
          void updateDoc(doc(db, 'conversations', activeChatId, 'messages', msg.id), patch).catch(
            () => {
              if (needDelivered) markedDeliveredIdsRef.current.delete(msg.id);
              if (needSeen) markedSeenIdsRef.current.delete(msg.id);
            },
          );
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
    };
  }, [authReady, signedInUid, activeChatId, activeChatIsGroup, showToast, updateLocalPrefs]);

  // 3b. Background delivery receipts (double grey ticks ✓✓) and exact unread counts for closed chats
  useEffect(() => {
    if (!authReady || !signedInUid) return;
    const allConvs = { ...convsAsA, ...convsAsB };
    const entries = Object.values(allConvs);

    for (const c of entries) {
      if (!c.lastMessageAt) continue;
      const isOpen =
        activeChatTargetRef.current?.id === c.id &&
        !activeChatTargetRef.current.isGroup &&
        document.visibilityState === 'visible';

      if (checkedConvTimestampRef.current[c.id] === c.lastMessageAt) continue;
      checkedConvTimestampRef.current[c.id] = c.lastMessageAt;

      if (isOpen) {
        setUnreadCountByChat((prev) => (prev[c.id] ? { ...prev, [c.id]: 0 } : prev));
        continue;
      }

      void getDocs(
        query(
          collection(db, 'conversations', c.id, 'messages'),
          orderBy('createdAt', 'desc'),
          limit(25),
        ),
      )
        .then((snap) => {
          if (snap.empty) return;
          let unread = 0;
          let latestRealReceipt: { senderId: string; delivered: boolean; seen: boolean } | null = null;
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const isCallLogDoc =
              Boolean(d.callId) ||
              docSnap.id.startsWith('calllog_') ||
              Boolean(typeof d.text === 'string' && parseCallLogMessageText(d.text));
            if (isCallLogDoc) return;
            if (!latestRealReceipt) {
              latestRealReceipt = {
                senderId: String(d.senderId || ''),
                delivered: Boolean(d.deliveredAt || d.seenAt),
                seen: Boolean(d.seenAt),
              };
            }
            // Check senderId !== signedInUid so older docs missing recipientId still receive delivered ticks & unread counts
            if (d.senderId === signedInUid) return;
            if (!d.seenAt) {
              unread += 1;
            }
            if (!d.deliveredAt && !markedDeliveredIdsRef.current.has(docSnap.id)) {
              markedDeliveredIdsRef.current.add(docSnap.id);
              void updateDoc(doc(db, 'conversations', c.id, 'messages', docSnap.id), {
                deliveredAt: serverTimestamp(),
              }).catch(() => {
                markedDeliveredIdsRef.current.delete(docSnap.id);
              });
            }
          });
          if (latestRealReceipt) {
            setReceiptSummaryByChat((prev) => ({
              ...prev,
              [c.id]: latestRealReceipt!,
            }));
          }
          setUnreadCountByChat((prev) =>
            prev[c.id] === unread ? prev : { ...prev, [c.id]: unread },
          );
        })
        .catch(() => undefined);
    }
  }, [authReady, signedInUid, convsAsA, convsAsB]);

  // Heartbeat current user presence while visible; flip offline immediately when hidden/closing
  useEffect(() => {
    if (!authReady || !signedInUid) return;
    const uid = signedInUid;

    const writePresence = (state: 'online' | 'offline') => {
      void setDoc(
        doc(db, 'userPresence', uid),
        {
          uid,
          state,
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      ).catch(() => undefined);
    };

    const tick = () => {
      setPresenceNow(Date.now());
      if (document.visibilityState === 'visible') {
        writePresence('online');
      }
    };

    writePresence(document.visibilityState === 'visible' ? 'online' : 'offline');
    const interval = window.setInterval(tick, PRESENCE_HEARTBEAT_MS);
    const stalenessTimer = window.setInterval(() => setPresenceNow(Date.now()), 15_000);

    const onVisibility = () => {
      writePresence(document.visibilityState === 'visible' ? 'online' : 'offline');
      setPresenceNow(Date.now());
    };
    const onOffline = () => writePresence('offline');

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onOffline);
    window.addEventListener('beforeunload', onOffline);

    return () => {
      window.clearInterval(interval);
      window.clearInterval(stalenessTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onOffline);
      window.removeEventListener('beforeunload', onOffline);
    };
  }, [authReady, signedInUid]);

  // Users merged with live presence (only expose online/lastSeen for self and friends)
  const users = useMemo<Record<string, UserProfile>>(() => {
    const friendSet = new Set(friendIds);
    const out: Record<string, UserProfile> = {};
    for (const [uid, profile] of Object.entries(rawUsers)) {
      const canSeePresence = uid === signedInUid || friendSet.has(uid);
      if (!canSeePresence) {
        out[uid] = {
          ...profile,
          online: false,
          lastSeen: null,
        };
        continue;
      }
      const entry = presenceMap[uid];
      const lastSeen = entry?.lastSeen || null;
      const isFreshOnline =
        uid === signedInUid
          ? true
          : Boolean(
              entry &&
                entry.state === 'online' &&
                lastSeen &&
                presenceNow - lastSeen < PRESENCE_ONLINE_TTL_MS,
            );
      out[uid] = {
        ...profile,
        online: isFreshOnline,
        lastSeen,
      };
    }
    usersRef.current = out;
    return out;
  }, [rawUsers, presenceMap, presenceNow, signedInUid, friendIds]);

  // Merged chatPrefs (remote /chatPreferences + local deleted state)
  const chatPrefs = useMemo<Record<string, ChatPref>>(() => {
    const merged: Record<string, ChatPref> = { ...remoteChatPrefs };
    for (const id of localPrefs.deletedChatIds) {
      merged[id] = { ...(merged[id] || {}), deleted: true };
    }
    return merged;
  }, [remoteChatPrefs, localPrefs.deletedChatIds]);

  // Merged posts with likes & comments
  const posts = useMemo<Post[]>(() => {
    const list = Object.values(rawPostsMap);
    list.sort((a, b) => b.createdAt - a.createdAt);
    return list.map((p) => ({
      postId: p.postId,
      authorUid: p.authorUid,
      text: p.text,
      imageUrl: p.imageUrl,
      likeCount: likeCountsByPost[p.postId] || 0,
      createdAt: p.createdAt,
      likedByViewer: Boolean(likedPostIds[p.postId]),
      comments: commentsByPost[p.postId] || [],
    }));
  }, [rawPostsMap, likeCountsByPost, likedPostIds, commentsByPost]);

  // Merged stories with viewed status
  const stories = useMemo<Story[]>(() => {
    const viewedSet = new Set(localPrefs.viewedStoryIds);
    const byId = new Map<string, Story>();
    for (const s of [...ownStories, ...friendStories]) {
      byId.set(s.id, { ...s, viewedByMe: viewedSet.has(s.id) });
    }
    return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
  }, [ownStories, friendStories, localPrefs.viewedStoryIds]);

  // Merged conversations with exact unread counts & last message receipt ticks
  const deletedMessageIdSet = useMemo(
    () => new Set(localPrefs.deletedMessageIds || []),
    [localPrefs.deletedMessageIds],
  );

  const conversations = useMemo<Conversation[]>(() => {
    const merged: Record<string, RawConversationDoc> = { ...convsAsA, ...convsAsB };
    return Object.values(merged)
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
      .map((c) => {
        const receipt = receiptSummaryByChat[c.id];
        const chatKey = `d:${c.id}`;
        const serverMsgs = messagesByChat[chatKey] || [];
        const pendingMsgs = pendingMessagesByChat[chatKey] || [];
        const serverIds = new Set(serverMsgs.map((m) => m.id));
        const mergedMsgs =
          pendingMsgs.length > 0
            ? [...serverMsgs, ...pendingMsgs.filter((m) => !serverIds.has(m.id))]
            : serverMsgs;
        const msgs = mergedMsgs.filter((m) => !deletedMessageIdSet.has(m.id));
        const isOpen =
          activeChatTarget?.id === c.id &&
          !activeChatTarget.isGroup;
        const lastRead = localPrefs.lastReadAtByChat[c.id] || 0;
        const isLastCallLog = Boolean(c.lastMessage && parseCallLogMessageText(c.lastMessage));
        const fallbackUnread =
          !isOpen &&
          !isLastCallLog &&
          c.lastSenderUid &&
          c.lastSenderUid !== signedInUid &&
          c.lastMessageAt > lastRead
            ? 1
            : 0;
        const unreadCount = isOpen
          ? 0
          : unreadCountByChat[c.id] !== undefined
            ? unreadCountByChat[c.id]
            : fallbackUnread;
        return {
          id: c.id,
          otherUid: c.otherUid,
          lastMessage: c.lastMessage,
          lastMessageAt: c.lastMessageAt,
          lastSenderUid: c.lastSenderUid,
          lastMessageDelivered: Boolean(receipt?.senderId === signedInUid && receipt.delivered),
          lastMessageSeen: Boolean(receipt?.senderId === signedInUid && receipt.seen),
          unreadCount,
          messages: msgs,
        };
      });
  }, [
    convsAsA,
    convsAsB,
    messagesByChat,
    pendingMessagesByChat,
    deletedMessageIdSet,
    unreadCountByChat,
    receiptSummaryByChat,
    activeChatTarget,
    localPrefs.lastReadAtByChat,
    signedInUid,
  ]);

  // Merged groups with unread counts
  const groups = useMemo<GroupChat[]>(
    () =>
      rawGroups.map((g) => {
        const isOpen = activeChatTarget?.id === g.id && activeChatTarget.isGroup;
        const lastRead = localPrefs.lastReadAtByChat[g.id] || 0;
        const unreadCount =
          !isOpen && g.lastSenderUid && g.lastSenderUid !== signedInUid && g.lastMessageAt > lastRead
            ? 1
            : 0;
        const chatKey = `g:${g.id}`;
        const serverMsgs = messagesByChat[chatKey] || [];
        const pendingMsgs = pendingMessagesByChat[chatKey] || [];
        const serverIds = new Set(serverMsgs.map((m) => m.id));
        const mergedMsgs =
          pendingMsgs.length > 0
            ? [...serverMsgs, ...pendingMsgs.filter((m) => !serverIds.has(m.id))]
            : serverMsgs;
        return {
          id: g.id,
          name: g.name,
          description: g.description,
          memberIds: g.memberIds,
          adminId: g.adminId,
          lastMessage: g.lastMessage,
          lastMessageAt: g.lastMessageAt,
          lastSenderUid: g.lastSenderUid,
          unreadCount,
          messages: mergedMsgs.filter((m) => !deletedMessageIdSet.has(m.id)),
        };
      }),
    [
      rawGroups,
      messagesByChat,
      pendingMessagesByChat,
      deletedMessageIdSet,
      activeChatTarget,
      localPrefs.lastReadAtByChat,
      signedInUid,
    ],
  );

  const totalUnreadChats = useMemo(() => {
    let count = 0;
    for (const c of conversations) {
      if (c.unreadCount > 0 && !chatPrefs[c.id]?.deleted && !chatPrefs[c.id]?.archived) count += 1;
    }
    for (const g of groups) {
      if ((g.unreadCount || 0) > 0 && !chatPrefs[g.id]?.deleted && !chatPrefs[g.id]?.archived) count += 1;
    }
    return count;
  }, [conversations, groups, chatPrefs]);

  const pendingAuthUser = useMemo<PendingAuthUser | null>(() => {
    if (!firebaseUser) return null;
    return {
      uid: firebaseUser.uid,
      email: firebaseUser.email || '',
      displayName: firebaseUser.displayName || '',
      photoUrl: firebaseUser.photoURL || '',
    };
  }, [firebaseUser]);

  // Helper to claim username + create user profile matching original rocket-87c6a rules
  const createUserDocuments = async (
    fbUser: FirebaseUser,
    input: {
      displayName: string;
      username: string;
      accountPrivacy: AccountPrivacy;
    },
  ) => {
    const cleanUsername = normalizeUsername(input.username);
    if (!isValidUsernameFormat(cleanUsername)) {
      throw new Error('Username must be 3–24 characters using lowercase letters, numbers, _ or .');
    }
    const usernameLower = cleanUsername.toLowerCase();

    const unameRef = doc(db, 'usernames', usernameLower);
    const unameSnap = await getDoc(unameRef);
    if (unameSnap.exists() && unameSnap.data().uid !== fbUser.uid) {
      throw new Error(`@${cleanUsername} is already taken. Try another username.`);
    }

    const cleanName = input.displayName.trim().slice(0, 60) || cleanUsername;
    const rawPhoto = fbUser.photoURL || '';
    const allowedPhoto = ALLOWED_PROFILE_PHOTO_RE.test(rawPhoto) ? rawPhoto : null;

    const batch = writeBatch(db);
    if (!unameSnap.exists()) {
      batch.set(unameRef, { uid: fbUser.uid });
    }
    const userPayload: Record<string, unknown> = {
      uid: fbUser.uid,
      displayName: cleanName,
      username: cleanUsername,
      usernameLower,
      bio: '',
      accountPrivacy: input.accountPrivacy === 'public' ? 'public' : 'private',
      createdAt: serverTimestamp(),
    };
    if (allowedPhoto) {
      userPayload.photoUrl = allowedPhoto;
    }
    batch.set(doc(db, 'users', fbUser.uid), userPayload);
    batch.set(doc(db, 'userPresence', fbUser.uid), {
      uid: fbUser.uid,
      state: 'online',
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    await updateFirebaseAuthProfile(fbUser, { displayName: cleanName }).catch(() => undefined);

    userUsernameLowerRef.current = usernameLower;
    userPhotoUrlRawRef.current = allowedPhoto;
    setCurrentUser({
      uid: fbUser.uid,
      displayName: cleanName,
      username: cleanUsername,
      email: fbUser.email || '',
      bio: '',
      photoUrl: allowedPhoto,
      online: true,
      accountPrivacy: input.accountPrivacy === 'public' ? 'public' : 'private',
    });
    setNeedsProfileSetup(false);
  };

  const value = useMemo<RocketContextValue>(
    () => ({
      authReady,
      signedIn: Boolean(signedInUid),
      needsProfileSetup,
      pendingAuthUser,
      theme: localPrefs.theme,
      saveMediaToDevice: localPrefs.saveMediaToDevice,
      hideNotificationContent: localPrefs.hideNotificationContent,
      currentUser,
      users,
      friendIds,
      incomingRequestIds,
      outgoingRequestIds,
      closeFriendIds,
      savedPostIds: localPrefs.savedPostIds,
      posts,
      stories,
      conversations,
      groups,
      totalUnreadChats,
      chatPrefs,
      typingByChat,
      watchRooms: [],
      toastMessage,
      messageNotification,
      showToast,
      triggerMessageNotification,
      dismissMessageNotification,
      setActiveChatTarget,

      setTheme: (theme) => {
        updateLocalPrefs(signedInUid, { ...localPrefs, theme });
      },

      setSaveMediaToDevice: (enabled) => {
        updateLocalPrefs(signedInUid, { ...localPrefs, saveMediaToDevice: enabled });
        showToast(
          enabled
            ? 'Auto-save media enabled (excludes voice notes)'
            : 'Auto-save media off — tap Save file in chat to download',
        );
      },

      setHideNotificationContent: (enabled) => {
        updateLocalPrefs(signedInUid, { ...localPrefs, hideNotificationContent: enabled });
        void syncHideNotificationContentPref(enabled);
        showToast(
          enabled
            ? 'Notifications hidden — alerts will show "Rocket · Content hidden"'
            : 'Notification previews enabled',
        );
      },

      saveMediaFileToDevice: (url, filename) => {
        triggerDeviceDownload(url, filename);
        showToast(`Saving "${filename}" to device`);
      },

      setAccountPrivacy: (privacy) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const next: AccountPrivacy = privacy === 'public' ? 'public' : 'private';
        const prev: AccountPrivacy = currentUser.accountPrivacy === 'public' ? 'public' : 'private';
        if (next === prev) return;
        setCurrentUser((cur) => ({ ...cur, accountPrivacy: next }));
        void updateDoc(doc(db, 'users', uid), { accountPrivacy: next })
          .then(() =>
            showToast(
              next === 'public'
                ? 'Account is now Public — anyone can connect directly and view your posts'
                : 'Account is now Private — friend approval is required',
            ),
          )
          .catch((error) => {
            setCurrentUser((cur) => ({ ...cur, accountPrivacy: prev }));
            handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
          });
      },

      signInWithCredentials: async (identifier, password) => {
        const clean = identifier.trim();
        if (clean.includes('@')) {
          await signInWithEmailAndPassword(auth, clean.toLowerCase(), password);
          return;
        }
        const cleanHandle = normalizeUsername(clean);
        if (!isValidUsernameFormat(cleanHandle)) {
          throw new Error('Enter a valid username or email address.');
        }
        let resolvedEmail: string | null = null;
        try {
          const resp = await fetch(apiUrl('/api/auth/signin-username'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: cleanHandle, password }),
          });
          if (resp.ok) {
            const data = (await resp.json()) as { email?: string };
            if (data.email) resolvedEmail = data.email;
          } else if (resp.status === 401 || resp.status === 429) {
            const errData = (await resp.json().catch(() => ({}))) as { error?: string };
            throw new Error(
              errData.error || 'Invalid username or password. Double-check your details or sign in with Google.',
            );
          }
        } catch (err) {
          if (err instanceof Error && /Invalid username|Too many|Double-check/i.test(err.message)) {
            throw err;
          }
        }
        await signInWithEmailAndPassword(auth, resolvedEmail || usernameToAuthEmail(cleanHandle), password);
      },

      signUpWithCredentials: async ({
        displayName,
        username,
        email,
        password,
        accountPrivacy,
        emailVerifyToken,
      }) => {
        const cleanUsername = normalizeUsername(username);
        const cleanEmail = email.trim().toLowerCase();
        if (!isValidUsernameFormat(cleanUsername)) {
          throw new Error('Username must be 3–24 characters using lowercase letters, numbers, _ or .');
        }
        if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.endsWith('@users.rocket.app')) {
          throw new Error('Please enter a valid email address.');
        }
        if (!emailVerifyToken) {
          throw new Error('Please verify your email with the 6-digit code first.');
        }

        isSigningUpRef.current = true;
        try {
          const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
          try {
            await createUserDocuments(cred.user, {
              displayName,
              username: cleanUsername,
              accountPrivacy,
            });
          } catch (err) {
            await deleteUser(cred.user).catch(() => undefined);
            throw err;
          }
          try {
            const idToken = await cred.user.getIdToken();
            const regRes = await fetch(apiUrl('/api/auth/register-username'), {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${idToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                username: cleanUsername,
                emailVerifyToken,
              }),
            });
            if (regRes.ok) {
              syncedUsernameForUidRef.current = `${cred.user.uid}:${cleanUsername}`;
              await cred.user.getIdToken(true).catch(() => undefined);
            }
          } catch {
            // Non-fatal: sync will retry automatically on next sign-in
          }
        } finally {
          isSigningUpRef.current = false;
        }
      },

      signInWithGoogle: async () => {
        if (Capacitor.isNativePlatform()) {
          const result = await FirebaseAuthentication.signInWithGoogle();
          const idToken = result.credential?.idToken;
          if (!idToken) {
            throw new Error(
              'Google Sign-In could not get a token. Make sure google-services.json and your APK SHA-1 fingerprint are added in Firebase Console.',
            );
          }
          const credential = GoogleAuthProvider.credential(idToken);
          await signInWithCredential(auth, credential);
          return;
        }
        await signInWithPopup(auth, googleProvider);
      },

      completeProfileSetup: async ({ displayName, username, password, accountPrivacy }) => {
        if (!firebaseUser) throw new Error('Not signed in.');
        const cleanUsername = normalizeUsername(username);
        if (!isValidUsernameFormat(cleanUsername)) {
          throw new Error('Username must be 3–24 characters using lowercase letters, numbers, _ or .');
        }
        const unameSnap = await getDoc(doc(db, 'usernames', cleanUsername));
        if (unameSnap.exists() && unameSnap.data().uid !== firebaseUser.uid) {
          throw new Error(`@${cleanUsername} is already taken. Try another username.`);
        }

        if (password) {
          if (password.length < 6) {
            throw new Error('Password must be at least 6 characters.');
          }
          if (!firebaseUser.email) {
            throw new Error('Could not read your Google email to link a password.');
          }
          const emailCred = EmailAuthProvider.credential(firebaseUser.email, password);
          try {
            await linkWithCredential(firebaseUser, emailCred);
          } catch (linkErr) {
            const linkCode =
              typeof linkErr === 'object' && linkErr !== null && 'code' in linkErr
                ? String((linkErr as { code?: unknown }).code)
                : '';
            if (linkCode === 'auth/provider-already-linked') {
              await updatePassword(firebaseUser, password);
            } else {
              throw linkErr;
            }
          }
        }

        await createUserDocuments(firebaseUser, {
          displayName,
          username: cleanUsername,
          accountPrivacy,
        });

        try {
          if (firebaseUser.email && !firebaseUser.email.toLowerCase().endsWith('@users.rocket.app')) {
            const idToken = await firebaseUser.getIdToken(true);
            await fetch(apiUrl('/api/auth/register-username'), {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${idToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ username: cleanUsername }),
            });
            syncedUsernameForUidRef.current = `${firebaseUser.uid}:${cleanUsername}`;
          }
        } catch {
          // non-fatal
        }
      },

      signOut: async () => {
        await disconnectGoogleDrive();
        await unregisterPushNotifications();
        if (signedInUid) {
          await setDoc(doc(db, 'userPresence', signedInUid), {
            uid: signedInUid,
            state: 'offline',
            lastSeen: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
        if (Capacitor.isNativePlatform()) {
          await FirebaseAuthentication.signOut().catch(() => undefined);
        }
        await firebaseSignOut(auth);
      },

      updateProfile: async (displayName, username, bio, photoUrl) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const cleanName = displayName.trim().slice(0, 60) || currentUser.displayName;
        const cleanBio = bio.trim().slice(0, 150);
        const cleanHandle = normalizeUsername(username);
        const targetHandle = isValidUsernameFormat(cleanHandle) ? cleanHandle : currentUser.username;
        const targetLower = targetHandle.toLowerCase();
        const prevLower = userUsernameLowerRef.current || currentUser.username.toLowerCase();

        let nextPhotoUrl: string | null =
          userPhotoUrlRawRef.current && ALLOWED_PROFILE_PHOTO_RE.test(userPhotoUrlRawRef.current)
            ? userPhotoUrlRawRef.current
            : null;
        if (photoUrl === null || photoUrl === '') {
          nextPhotoUrl = null;
        } else if (typeof photoUrl === 'string') {
          const trimmedPhoto = photoUrl.trim();
          if (!ALLOWED_PROFILE_PHOTO_RE.test(trimmedPhoto)) {
            showToast('Profile photo must be uploaded to cloud media storage first.');
            return;
          }
          nextPhotoUrl = trimmedPhoto;
        }

        try {
          const payload: Record<string, unknown> = {
            uid,
            displayName: cleanName,
            username: targetHandle,
            usernameLower: targetLower,
            bio: cleanBio,
            accountPrivacy: currentUser.accountPrivacy === 'public' ? 'public' : 'private',
            createdAt: userCreatedAtRef.current || serverTimestamp(),
          };
          if (nextPhotoUrl) {
            payload.photoUrl = nextPhotoUrl;
          }

          if (targetLower !== prevLower) {
            const nextRef = doc(db, 'usernames', targetLower);
            const snap = await getDoc(nextRef);
            if (snap.exists() && snap.data().uid !== uid) {
              showToast(`@${targetHandle} is already taken`);
              return;
            }
            const batch = writeBatch(db);
            batch.set(nextRef, { uid });
            batch.set(doc(db, 'users', uid), payload);
            if (prevLower) {
              batch.delete(doc(db, 'usernames', prevLower));
            }
            await batch.commit();
            userUsernameLowerRef.current = targetLower;
            if (firebaseUser?.email && !firebaseUser.email.toLowerCase().endsWith('@users.rocket.app')) {
              void firebaseUser
                .getIdToken()
                .then((idToken) =>
                  fetch(apiUrl('/api/auth/register-username'), {
                    method: 'POST',
                    headers: {
                      Authorization: `Bearer ${idToken}`,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      username: targetHandle,
                      previousUsername: prevLower,
                    }),
                  }),
                )
                .catch(() => undefined);
            }
          } else {
            await setDoc(doc(db, 'users', uid), payload);
          }
          const prevPhotoUrl = userPhotoUrlRawRef.current;
          userPhotoUrlRawRef.current = nextPhotoUrl;
          if (photoUrl !== undefined && prevPhotoUrl && prevPhotoUrl !== nextPhotoUrl) {
            void deleteUploadedMedia(prevPhotoUrl, 'deleted');
          }
          if (photoUrl !== undefined && auth.currentUser) {
            void updateFirebaseAuthProfile(auth.currentUser, {
              displayName: cleanName,
              photoURL: nextPhotoUrl || '',
            }).catch(() => undefined);
          }
          showToast(
            photoUrl === null || photoUrl === ''
              ? 'Profile picture removed'
              : 'Profile updated',
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
        }
      },

      createPost: (text, imageUrl, mediaType) => {
        if (!signedInUid) return;
        const cleanText = text.trim().slice(0, 1000);
        const httpsMedia = toHttpsUrl(imageUrl);
        if (!cleanText && !httpsMedia) {
          if (imageUrl) showToast('Post media needs an HTTPS URL.');
          return;
        }
        const storedMediaUrl =
          httpsMedia && (mediaType === 'video' || isVideoPostUrl(httpsMedia))
            ? tagVideoPostUrl(httpsMedia)
            : httpsMedia;
        const postId = makeDocId('post');
        const payload: Record<string, unknown> = {
          authorUid: signedInUid,
          text: cleanText,
          createdAt: serverTimestamp(),
        };
        if (storedMediaUrl) {
          payload.imageUrl = storedMediaUrl;
        }
        void setDoc(doc(db, 'posts', postId), payload)
          .then(() => showToast('Published to your orbit'))
          .catch((error) => handleFirestoreError(error, OperationType.CREATE, `posts/${postId}`));
      },

      deletePost: (postId) => {
        if (!signedInUid) return;
        const targetPost = posts.find((p) => p.postId === postId);
        void deleteDoc(doc(db, 'posts', postId))
          .then(() => {
            if (targetPost?.imageUrl) {
              void deleteUploadedMedia(targetPost.imageUrl, 'deleted');
            }
            showToast('Post deleted');
          })
          .catch((error) => handleFirestoreError(error, OperationType.DELETE, `posts/${postId}`));
      },

      toggleLikePost: (postId) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const alreadyLiked = Boolean(likedPostIds[postId]);
        setLikedPostIds((prev) => ({ ...prev, [postId]: !alreadyLiked }));
        setLikeCountsByPost((prev) => ({
          ...prev,
          [postId]: Math.max(0, (prev[postId] || 0) + (alreadyLiked ? -1 : 1)),
        }));

        const likeRef = doc(db, 'posts', postId, 'likes', uid);
        const op = alreadyLiked
          ? deleteDoc(likeRef)
          : setDoc(likeRef, { userUid: uid, createdAt: serverTimestamp() });
        void op.catch((error) => {
          setLikedPostIds((prev) => ({ ...prev, [postId]: alreadyLiked }));
          setLikeCountsByPost((prev) => ({
            ...prev,
            [postId]: Math.max(0, (prev[postId] || 0) + (alreadyLiked ? 1 : -1)),
          }));
          handleFirestoreError(error, OperationType.WRITE, `posts/${postId}/likes/${uid}`);
        });
      },

      addComment: (postId, text) => {
        if (!signedInUid) return;
        const clean = text.trim().slice(0, 500);
        if (!clean) return;
        const commentId = makeDocId('c');
        const optimistic: PostComment = {
          commentId,
          authorUid: signedInUid,
          text: clean,
          createdAt: Date.now(),
        };
        setCommentsByPost((prev) => ({
          ...prev,
          [postId]: [...(prev[postId] || []), optimistic],
        }));
        void setDoc(doc(db, 'posts', postId, 'comments', commentId), {
          authorUid: signedInUid,
          text: clean,
          createdAt: serverTimestamp(),
        }).catch((error) =>
          handleFirestoreError(error, OperationType.CREATE, `posts/${postId}/comments/${commentId}`),
        );
      },

      toggleSavePost: (postId) => {
        if (!signedInUid) return;
        const exists = localPrefs.savedPostIds.includes(postId);
        const nextSaved = exists
          ? localPrefs.savedPostIds.filter((id) => id !== postId)
          : [postId, ...localPrefs.savedPostIds].slice(0, 200);
        updateLocalPrefs(signedInUid, { ...localPrefs, savedPostIds: nextSaved });
      },

      createStory: (text, theme, tier, mediaUrl = null, mediaType) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const cleanText = text.trim().slice(0, 1000);
        const rawMedia = mediaUrl ? mediaUrl.trim() : null;
        const safeMedia = rawMedia ? toHttpsUrl(resolveMediaUrl(rawMedia)) : null;

        if (rawMedia && (!safeMedia || !ALLOWED_STORY_MEDIA_RE.test(safeMedia))) {
          showToast('Story media must be uploaded from Rocket or a supported HTTPS media URL.');
          return;
        }
        if (!cleanText && !safeMedia) return;

        const id = makeDocId('story');
        const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
        const storyType: 'text' | 'image' | 'video' = safeMedia
          ? mediaType === 'video'
            ? 'video'
            : 'image'
          : 'text';
        const allowedViewers = (
          tier === 'closeFriends' ? closeFriendIds : friendIds
        ).filter((fid) => fid !== uid && !hiddenFromIds.includes(fid)).slice(0, 500);

        const batch = writeBatch(db);
        batch.set(doc(db, 'stories', id), {
          authorUid: uid,
          type: storyType,
          tier,
          selectedIds: null,
          mediaUrl: safeMedia || null,
          text: cleanText || null,
          backgroundColor: safeMedia ? null : theme,
          createdAt: serverTimestamp(),
          expiresAt,
        });
        batch.set(doc(db, 'storyDiscovery', id), {
          authorUid: uid,
          expiresAt,
          allowedViewers,
          tier,
          type: storyType,
        });

        void batch
          .commit()
          .then(() => {
            if (safeMedia) {
              void registerUploadedMedia({ url: safeMedia, category: 'story' });
            }
            showToast(
              tier === 'closeFriends'
                ? 'Shared with Close Friends ★'
                : 'Story added to your orbit',
            );
          })
          .catch((error) => handleFirestoreError(error, OperationType.CREATE, `stories/${id}`));
      },

      deleteStory: (storyId) => {
        if (!signedInUid) return;
        const targetStory = [...ownStories, ...friendStories].find((s) => s.id === storyId);
        void deleteDoc(doc(db, 'stories', storyId))
          .then(() => {
            void deleteDoc(doc(db, 'storyDiscovery', storyId)).catch(() => undefined);
            if (targetStory?.mediaUrl) {
              void deleteUploadedMedia(targetStory.mediaUrl, 'deleted');
            }
            showToast('Story deleted');
          })
          .catch((error) => handleFirestoreError(error, OperationType.DELETE, `stories/${storyId}`));
      },

      markStoryViewed: (storyId) => {
        if (!signedInUid) return;
        if (localPrefs.viewedStoryIds.includes(storyId)) return;
        const nextViewed = [storyId, ...localPrefs.viewedStoryIds].slice(0, 200);
        updateLocalPrefs(signedInUid, { ...localPrefs, viewedStoryIds: nextViewed });

        const targetStory = [...ownStories, ...friendStories].find((s) => s.id === storyId);
        if (targetStory && targetStory.authorUid !== signedInUid) {
          void setDoc(doc(db, 'stories', storyId, 'viewers', signedInUid), {
            viewerUid: signedInUid,
            viewedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
      },

      subscribeStoryViewers,

      openOrCreateConversation: (otherUid) => {
        if (!signedInUid) return '';
        const convId = makeSortedPairId(signedInUid, otherUid);
        const existing = convsAsA[convId] || convsAsB[convId];

        if (localPrefs.deletedChatIds.includes(convId)) {
          updateLocalPrefs(signedInUid, {
            ...localPrefs,
            deletedChatIds: localPrefs.deletedChatIds.filter((id) => id !== convId),
          });
        }
        if (remoteChatPrefs[convId]?.archived) {
          const prefRef = doc(db, 'users', signedInUid, 'chatPreferences', convId);
          void setDoc(
            prefRef,
            {
              chatId: convId,
              chatType: 'direct',
              ownerUid: signedInUid,
              pinned: Boolean(remoteChatPrefs[convId]?.pinned),
              archived: false,
              muted: Boolean(remoteChatPrefs[convId]?.muted),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          ).catch(() => undefined);
        }

        if (!existing) {
          const [participantA, participantB] =
            signedInUid < otherUid ? [signedInUid, otherUid] : [otherUid, signedInUid];
          void getDoc(doc(db, 'conversations', convId))
            .then((snap) => {
              if (snap.exists()) return;
              return setDoc(doc(db, 'conversations', convId), {
                participantA,
                participantB,
                createdAt: serverTimestamp(),
                lastMessage: null,
                lastMessageAt: null,
                lastMessageSenderId: null,
              });
            })
            .catch((error) => {
              showToast('Add each other as friends first to start a chat.');
              handleFirestoreError(error, OperationType.CREATE, `conversations/${convId}`);
            });
        }

        return convId;
      },

      sendDirectMessage: (conversationId, text, options) => {
        if (!signedInUid) return;
        const clean = text.trim().slice(0, 5000);
        const att = options?.attachment ?? null;
        const imgUrl = toHttpsUrl(options?.imageUrl);
        if (!clean && !imgUrl && !att && !options?.watchInvite) return;

        const customId = options?.messageId?.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
        const msgId = customId || makeDocId('msg');
        const conv = convsAsA[conversationId] || convsAsB[conversationId];
        const parts = conversationId.split('_');
        const recipientId =
          conv?.otherUid ||
          parts.find((p) => p !== signedInUid) ||
          signedInUid;

        const fallbackText = options?.watchInvite
          ? `🎬 Watch Party: ${options.watchInvite.title}${options.watchInvite.code ? ` (Code: ${options.watchInvite.code})` : ''}`
          : '';
        const finalText = clean || fallbackText;
        const attUrl = att ? toHttpsUrl(att.url) : null;

        let msgPayload: Record<string, unknown>;
        let preview = finalText;
        const canViewOnce =
          Boolean(options?.viewOnce) &&
          recipientId !== signedInUid &&
          Boolean(
            imgUrl ||
              (att && attUrl && (att.kind === 'image' || att.kind === 'video')),
          );
        const viewOnceMediaUrl = canViewOnce ? (imgUrl || attUrl) : null;
        const viewOnceIsVideo = canViewOnce && !imgUrl && att?.kind === 'video';

        if (canViewOnce && viewOnceMediaUrl) {
          msgPayload = {
            senderId: signedInUid,
            recipientId,
            text: finalText,
            viewOnce: true,
            ...(viewOnceIsVideo
              ? { videoUrl: viewOnceMediaUrl }
              : { imageUrl: viewOnceMediaUrl }),
            createdAt: serverTimestamp(),
          };
          preview = `🔒 View Once ${viewOnceIsVideo ? 'video' : 'photo'}`;
        } else if (imgUrl) {
          msgPayload = {
            senderId: signedInUid,
            recipientId,
            text: finalText,
            imageUrl: imgUrl,
            createdAt: serverTimestamp(),
          };
          preview = finalText || '📷 Photo';
        } else if (att && attUrl) {
          msgPayload = {
            senderId: signedInUid,
            recipientId,
            text: finalText,
            fileUrl: attUrl,
            fileName: att.name || 'file',
            fileSize: Math.max(0, Math.round(att.size || 0)),
            fileMimeType: att.mimeType || 'application/octet-stream',
            createdAt: serverTimestamp(),
          };
          preview =
            finalText ||
            (att.isVoiceNote
              ? `🎤 Voice message (${formatPlaybackTime(att.durationSec || 0)})`
              : `📎 ${att.name}`);
        } else {
          if (!finalText) return;
          msgPayload = {
            senderId: signedInUid,
            recipientId,
            text: finalText,
            createdAt: serverTimestamp(),
          };
          preview = finalText;
        }

        // Attach reply metadata strictly matching deployed Firestore validReplyTarget rules
        const reply = options?.replyTo;
        if (reply?.messageId) {
          const targetMsg = (messagesByChat[`d:${conversationId}`] || []).find(
            (m) => m.id === reply.messageId,
          );
          if (targetMsg && !targetMsg.deleted && !targetMsg.callLog && targetMsg.senderId) {
            let replyType: 'text' | 'image' | 'video' | 'file' | 'audio' = 'text';
            if (targetMsg.imageUrl) replyType = 'image';
            else if (targetMsg.attachment) replyType = 'file';
            else if (reply.type === 'video') replyType = 'video';
            else if (reply.type === 'audio') replyType = 'audio';
            msgPayload.replyToMessageId = targetMsg.id;
            msgPayload.replyToSenderId = targetMsg.senderId;
            msgPayload.replyToType = replyType;
            msgPayload.replyToText = (
              replyType === 'audio' ? 'Voice message' : reply.text || targetMsg.text || ''
            ).slice(0, 500);
          }
        }

        // Clear typing status immediately when sending
        setTyping(conversationId, false);

        const chatKey = `d:${conversationId}`;
        const optimisticReply: ReplyPreview | null =
          typeof msgPayload.replyToMessageId === 'string' && reply
            ? {
                messageId: msgPayload.replyToMessageId,
                senderName: reply.senderName,
                senderId: String(msgPayload.replyToSenderId || ''),
                type: (msgPayload.replyToType as ReplyPreview['type']) || 'text',
                text: String(msgPayload.replyToText || ''),
              }
            : null;
        const optimisticAttachment: ChatAttachment | null = canViewOnce
          ? viewOnceIsVideo && viewOnceMediaUrl
            ? {
                id: `vid_${msgId}`,
                url: viewOnceMediaUrl,
                downloadUrl: viewOnceMediaUrl,
                name: att?.name || 'Video',
                size: att?.size || 0,
                mimeType: att?.mimeType || 'video/mp4',
                kind: 'video',
              }
            : null
          : !imgUrl && att && attUrl
            ? { ...att, url: attUrl, downloadUrl: att.downloadUrl || attUrl }
            : null;
        const optimisticMsg: ChatMessage = {
          id: msgId,
          senderId: signedInUid,
          text: finalText,
          imageUrl: canViewOnce
            ? !viewOnceIsVideo
              ? viewOnceMediaUrl
              : null
            : imgUrl || null,
          attachment: optimisticAttachment,
          watchInvite: options?.watchInvite ?? null,
          callLog: null,
          replyTo: optimisticReply,
          reactions: {},
          editedAt: null,
          deleted: false,
          createdAt: Date.now(),
          deliveredAt: null,
          seenAt: null,
          viewOnce: canViewOnce,
          viewedAt: null,
        };
        setPendingMessagesByChat((prev) => ({
          ...prev,
          [chatKey]: [...(prev[chatKey] || []), optimisticMsg],
        }));

        void (async () => {
          try {
            const convRef = doc(db, 'conversations', conversationId);
            const convSnap = await getDoc(convRef);
            if (!convSnap.exists()) {
              const [participantA, participantB] =
                signedInUid < recipientId ? [signedInUid, recipientId] : [recipientId, signedInUid];
              await setDoc(convRef, {
                participantA,
                participantB,
                createdAt: serverTimestamp(),
                lastMessage: null,
                lastMessageAt: null,
                lastMessageSenderId: null,
              });
            }

            await setDoc(doc(db, 'conversations', conversationId, 'messages', msgId), msgPayload);
            if (canViewOnce && viewOnceMediaUrl) {
              void registerUploadedMedia({
                url: viewOnceMediaUrl,
                category: 'view_once',
                recipientUid: recipientId,
                sizeBytes: att?.size,
              });
            }
            await updateDoc(convRef, {
              lastMessage: preview.slice(0, 5000),
              lastMessageAt: serverTimestamp(),
              lastMessageSenderId: signedInUid,
            });
            notifyServerOfMessage({
              chatId: conversationId,
              isGroup: false,
              recipientIds: [recipientId],
              senderName: currentUser.displayName || currentUser.username || 'Rocket Friend',
              preview,
              isCallLog: Boolean(customId && customId.startsWith('calllog_')),
            });
          } catch (error) {
            setPendingMessagesByChat((prev) => {
              const cur = prev[chatKey];
              if (!cur) return prev;
              const remaining = cur.filter((m) => m.id !== msgId);
              if (remaining.length === 0) {
                const next = { ...prev };
                delete next[chatKey];
                return next;
              }
              return { ...prev, [chatKey]: remaining };
            });
            showToast('Failed to send message. Please try again.');
            handleFirestoreError(
              error,
              OperationType.CREATE,
              `conversations/${conversationId}/messages/${msgId}`,
            );
          }
        })();

        if (!canViewOnce) {
          maybeAutoSaveChatMedia(att, imgUrl);
        }
      },

      markViewOnceOpened: (conversationId, messageId, mediaUrl) => {
        if (!signedInUid || !conversationId || !messageId) return;
        void updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
          viewedAt: serverTimestamp(),
        })
          .then(() => {
            if (mediaUrl) {
              void deleteUploadedMedia(mediaUrl, 'view_once_opened');
            }
          })
          .catch(() => {
            // If already marked viewed, still avoid failing noisily
          });
      },

      createGroup: (name, _description, memberIds) => {
        if (!signedInUid) return '';
        const members = Array.from(new Set([signedInUid, ...memberIds])).slice(0, 30);
        if (members.length < 2) {
          showToast('Pick at least one friend to create a group.');
          return '';
        }
        const groupId = makeDocId('group');
        const cleanName = name.trim().slice(0, 60) || 'Orbit Group';

        void (async () => {
          try {
            await setDoc(doc(db, 'groups', groupId), {
              name: cleanName,
              createdBy: signedInUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              memberIds: members,
              adminIds: [signedInUid],
              lastMessage: null,
              lastMessageAt: null,
              lastMessageSenderId: null,
            });
            showToast(`Created ${cleanName}`);
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, `groups/${groupId}`);
          }
        })();

        return groupId;
      },

      sendGroupMessage: (groupId, text, options) => {
        if (!signedInUid) return;
        const clean = text.trim().slice(0, 5000);
        const att = options?.attachment ?? null;
        const imgUrl = toHttpsUrl(options?.imageUrl);
        if (!clean && !imgUrl && !att && !options?.watchInvite) return;

        const msgId = makeDocId('gm');
        const fallbackText = options?.watchInvite
          ? `🎬 Watch Party: ${options.watchInvite.title}${options.watchInvite.code ? ` (Code: ${options.watchInvite.code})` : ''}`
          : '';
        const finalText = clean || fallbackText;
        const attUrl = att ? toHttpsUrl(att.url) : null;

        let msgPayload: Record<string, unknown>;
        let previewBase = finalText;

        if (imgUrl) {
          msgPayload = {
            senderId: signedInUid,
            text: finalText,
            imageUrl: imgUrl,
            createdAt: serverTimestamp(),
          };
          previewBase = finalText || '📷 Photo';
        } else if (att && attUrl) {
          msgPayload = {
            senderId: signedInUid,
            text: finalText,
            fileUrl: attUrl,
            fileName: att.name || 'file',
            fileSize: Math.max(0, Math.round(att.size || 0)),
            fileMimeType: att.mimeType || 'application/octet-stream',
            createdAt: serverTimestamp(),
          };
          previewBase =
            finalText ||
            (att.isVoiceNote
              ? `🎤 Voice message (${formatPlaybackTime(att.durationSec || 0)})`
              : `📎 ${att.name}`);
        } else {
          if (!finalText) return;
          msgPayload = {
            senderId: signedInUid,
            text: finalText,
            createdAt: serverTimestamp(),
          };
          previewBase = finalText;
        }

        const firstName = currentUser.displayName.split(' ')[0] || currentUser.username;
        const preview = `${firstName}: ${previewBase}`.slice(0, 500);

        const groupChatKey = `g:${groupId}`;
        const optimisticAttachment: ChatAttachment | null =
          !imgUrl && att && attUrl ? { ...att, url: attUrl, downloadUrl: att.downloadUrl || attUrl } : null;
        const optimisticGroupMsg: ChatMessage = {
          id: msgId,
          senderId: signedInUid,
          text: finalText,
          imageUrl: imgUrl || null,
          attachment: optimisticAttachment,
          watchInvite: options?.watchInvite ?? null,
          callLog: null,
          replyTo: null,
          reactions: {},
          editedAt: null,
          deleted: false,
          createdAt: Date.now(),
          deliveredAt: null,
          seenAt: null,
        };
        setPendingMessagesByChat((prev) => ({
          ...prev,
          [groupChatKey]: [...(prev[groupChatKey] || []), optimisticGroupMsg],
        }));

        void (async () => {
          try {
            await setDoc(doc(db, 'groups', groupId, 'messages', msgId), msgPayload);
            await updateDoc(doc(db, 'groups', groupId), {
              lastMessage: preview,
              lastMessageAt: serverTimestamp(),
              lastMessageSenderId: signedInUid,
              updatedAt: serverTimestamp(),
            });
            const grp = rawGroups.find((g) => g.id === groupId);
            if (grp && grp.memberIds.length > 0) {
              notifyServerOfMessage({
                chatId: groupId,
                isGroup: true,
                recipientIds: grp.memberIds.filter((m) => m !== signedInUid),
                senderName: currentUser.displayName || currentUser.username || 'Rocket Friend',
                chatTitle: grp.name,
                preview: previewBase,
              });
            }
          } catch (error) {
            setPendingMessagesByChat((prev) => {
              const cur = prev[groupChatKey];
              if (!cur) return prev;
              const remaining = cur.filter((m) => m.id !== msgId);
              if (remaining.length === 0) {
                const next = { ...prev };
                delete next[groupChatKey];
                return next;
              }
              return { ...prev, [groupChatKey]: remaining };
            });
            showToast('Failed to send message. Please try again.');
            handleFirestoreError(
              error,
              OperationType.CREATE,
              `groups/${groupId}/messages/${msgId}`,
            );
          }
        })();

        maybeAutoSaveChatMedia(att, imgUrl);
      },

      reactToMessage: (chatId, isGroup, messageId, emoji) => {
        if (!signedInUid) return;
        if (isGroup) {
          showToast('Reactions are supported in direct chats.');
          return;
        }
        if (!ALLOWED_REACTION_EMOJIS.has(emoji)) {
          showToast('That reaction emoji is not supported yet.');
          return;
        }
        const chatKey = `d:${chatId}`;
        const list = messagesByChat[chatKey] || [];
        const target = list.find((m) => m.id === messageId);
        if (!target) return;

        const nextReactions = { ...(target.reactions || {}) };
        if (nextReactions[signedInUid] === emoji) {
          delete nextReactions[signedInUid];
        } else {
          nextReactions[signedInUid] = emoji;
        }

        void updateDoc(doc(db, 'conversations', chatId, 'messages', messageId), {
          reactions: nextReactions,
        }).catch((error) =>
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `conversations/${chatId}/messages/${messageId}`,
          ),
        );
      },

      editMessage: (chatId, isGroup, messageId, newText) => {
        if (!signedInUid) return;
        const clean = newText.trim().slice(0, 5000);
        if (!clean) {
          showToast('Message cannot be empty.');
          return;
        }
        if (isGroup) {
          showToast('Editing messages is supported in direct chats.');
          return;
        }
        void updateDoc(doc(db, 'conversations', chatId, 'messages', messageId), {
          text: clean,
          editedAt: serverTimestamp(),
        })
          .then(() => showToast('Message edited'))
          .catch((error) =>
            handleFirestoreError(
              error,
              OperationType.UPDATE,
              `conversations/${chatId}/messages/${messageId}`,
            ),
          );
      },

      deleteMessage: (chatId, isGroup, messageId) => {
        if (!signedInUid) return;
        if (isGroup) {
          showToast('Unsending messages is supported in direct chats. Use "Delete for me" instead.');
          return;
        }
        void updateDoc(doc(db, 'conversations', chatId, 'messages', messageId), {
          deletedAt: serverTimestamp(),
          deletedBy: signedInUid,
        })
          .then(() => showToast('Message unsent'))
          .catch((error) =>
            handleFirestoreError(
              error,
              OperationType.UPDATE,
              `conversations/${chatId}/messages/${messageId}`,
            ),
          );
      },

      deleteMessageForMe: (messageId) => {
        if (!signedInUid || !messageId) return;
        const existing = localPrefs.deletedMessageIds || [];
        if (existing.includes(messageId)) return;
        const nextDeleted = [...existing, messageId].slice(-1000);
        updateLocalPrefs(signedInUid, { ...localPrefs, deletedMessageIds: nextDeleted });
        showToast('Deleted for you');
      },

      setTyping,

      updateChatPref: (chatId, patch) => {
        if (!signedInUid) return;
        if (patch.deleted !== undefined) {
          const nextDeleted = patch.deleted
            ? Array.from(new Set([...localPrefs.deletedChatIds, chatId]))
            : localPrefs.deletedChatIds.filter((id) => id !== chatId);
          updateLocalPrefs(signedInUid, { ...localPrefs, deletedChatIds: nextDeleted });
        }
        const isGroup = rawGroups.some((g) => g.id === chatId);
        const existing = remoteChatPrefs[chatId] || {};
        const payload = {
          chatId,
          chatType: isGroup ? 'group' : 'direct',
          ownerUid: signedInUid,
          pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : Boolean(existing.pinned),
          archived:
            patch.archived !== undefined ? Boolean(patch.archived) : Boolean(existing.archived),
          muted: patch.muted !== undefined ? Boolean(patch.muted) : Boolean(existing.muted),
          updatedAt: serverTimestamp(),
        };
        void setDoc(doc(db, 'users', signedInUid, 'chatPreferences', chatId), payload, {
          merge: true,
        }).catch(() => undefined);
      },

      acceptFriendRequest: (otherUid) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const requestId = `${otherUid}_${uid}`;
        const friendshipId = makeSortedPairId(uid, otherUid);
        const [userA, userB] = uid < otherUid ? [uid, otherUid] : [otherUid, uid];

        const batch = writeBatch(db);
        batch.update(doc(db, 'friendRequests', requestId), {
          status: 'accepted',
          acceptedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'friendships', friendshipId), {
          userA,
          userB,
          requestId,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(db, 'userFriends', `${uid}_${otherUid}`), {
          ownerId: uid,
          friendId: otherUid,
          requestId,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(db, 'userFriends', `${otherUid}_${uid}`), {
          ownerId: otherUid,
          friendId: uid,
          requestId,
          createdAt: serverTimestamp(),
        });

        void batch
          .commit()
          .then(() => showToast('Friend request accepted'))
          .catch((error) =>
            handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${requestId}`),
          );
      },

      declineFriendRequest: (otherUid) => {
        if (!signedInUid) return;
        const requestId = `${otherUid}_${signedInUid}`;
        void updateDoc(doc(db, 'friendRequests', requestId), {
          status: 'declined',
          declinedAt: serverTimestamp(),
        })
          .then(() => showToast('Friend request declined'))
          .catch((error) =>
            handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${requestId}`),
          );
      },

      addFriend: (targetUid) => {
        if (!signedInUid || targetUid === signedInUid) return;
        const uid = signedInUid;
        const target = users[targetUid];

        if (incomingRequestIds.includes(targetUid)) {
          const requestId = `${targetUid}_${uid}`;
          const friendshipId = makeSortedPairId(uid, targetUid);
          const [userA, userB] = uid < targetUid ? [uid, targetUid] : [targetUid, uid];
          const batch = writeBatch(db);
          batch.update(doc(db, 'friendRequests', requestId), {
            status: 'accepted',
            acceptedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'friendships', friendshipId), {
            userA,
            userB,
            requestId,
            createdAt: serverTimestamp(),
          });
          batch.set(doc(db, 'userFriends', `${uid}_${targetUid}`), {
            ownerId: uid,
            friendId: targetUid,
            requestId,
            createdAt: serverTimestamp(),
          });
          batch.set(doc(db, 'userFriends', `${targetUid}_${uid}`), {
            ownerId: targetUid,
            friendId: uid,
            requestId,
            createdAt: serverTimestamp(),
          });
          void batch
            .commit()
            .then(() =>
              showToast(
                target
                  ? `You and ${target.displayName} are now friends!`
                  : 'Friend request accepted',
              ),
            )
            .catch((error) =>
              handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${requestId}`),
            );
          return;
        }

        const requestId = `${uid}_${targetUid}`;
        const existingOut = outgoingRequests.find((r) => r.id === requestId);

        // Public account direct connect (allowed by rocket-87c6a rules when creating fresh)
        if (target?.accountPrivacy === 'public' && !existingOut) {
          const friendshipId = makeSortedPairId(uid, targetUid);
          const [userA, userB] = uid < targetUid ? [uid, targetUid] : [targetUid, uid];
          const batch = writeBatch(db);
          batch.set(doc(db, 'friendRequests', requestId), {
            senderId: uid,
            recipientId: targetUid,
            status: 'accepted',
            createdAt: serverTimestamp(),
            acceptedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'friendships', friendshipId), {
            userA,
            userB,
            requestId,
            createdAt: serverTimestamp(),
          });
          batch.set(doc(db, 'userFriends', `${uid}_${targetUid}`), {
            ownerId: uid,
            friendId: targetUid,
            requestId,
            createdAt: serverTimestamp(),
          });
          batch.set(doc(db, 'userFriends', `${targetUid}_${uid}`), {
            ownerId: targetUid,
            friendId: uid,
            requestId,
            createdAt: serverTimestamp(),
          });
          void batch
            .commit()
            .then(() => showToast(`You and ${target.displayName} are now friends!`))
            .catch((error) =>
              handleFirestoreError(error, OperationType.CREATE, `friendRequests/${requestId}`),
            );
          return;
        }

        const op =
          existingOut?.status === 'declined'
            ? updateDoc(doc(db, 'friendRequests', requestId), {
                status: 'pending',
                declinedAt: deleteField(),
              })
            : setDoc(doc(db, 'friendRequests', requestId), {
                senderId: uid,
                recipientId: targetUid,
                status: 'pending',
                createdAt: serverTimestamp(),
              });

        void op
          .then(() => showToast(`Friend request sent to ${target?.displayName || 'user'}`))
          .catch((error) =>
            handleFirestoreError(error, OperationType.CREATE, `friendRequests/${requestId}`),
          );
      },

      cancelFriendRequest: (otherUid) => {
        if (!signedInUid) return;
        const requestId = `${signedInUid}_${otherUid}`;
        void updateDoc(doc(db, 'friendRequests', requestId), {
          status: 'declined',
          declinedAt: serverTimestamp(),
        })
          .then(() => showToast('Friend request cancelled'))
          .catch((error) =>
            handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${requestId}`),
          );
      },

      removeFriend: (otherUid) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const friendDoc = userFriends.find((f) => f.friendId === otherUid);
        const requestId = friendDoc?.requestId || `${uid}_${otherUid}`;
        const friendshipId = makeSortedPairId(uid, otherUid);

        const batch = writeBatch(db);
        batch.update(doc(db, 'friendRequests', requestId), {
          status: 'declined',
          declinedAt: serverTimestamp(),
          acceptedAt: deleteField(),
        });
        batch.delete(doc(db, 'friendships', friendshipId));
        batch.delete(doc(db, 'userFriends', `${uid}_${otherUid}`));
        batch.delete(doc(db, 'userFriends', `${otherUid}_${uid}`));

        void batch
          .commit()
          .then(() => {
            if (closeFriendIds.includes(otherUid)) {
              const nextClose = closeFriendIds.filter((id) => id !== otherUid);
              setCloseFriendIds(nextClose);
              void setDoc(doc(db, 'privacyLists', uid), {
                ownerUid: uid,
                closeFriends: nextClose,
                hiddenFrom: hiddenFromIds,
                updatedAt: serverTimestamp(),
              }).catch(() => undefined);
            }
            showToast('Removed from friends');
          })
          .catch((error) =>
            handleFirestoreError(error, OperationType.DELETE, `friendships/${friendshipId}`),
          );
      },

      toggleCloseFriend: (otherUid) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const exists = closeFriendIds.includes(otherUid);
        const nextClose = exists
          ? closeFriendIds.filter((id) => id !== otherUid)
          : [...closeFriendIds, otherUid].slice(0, 200);
        setCloseFriendIds(nextClose);
        void setDoc(doc(db, 'privacyLists', uid), {
          ownerUid: uid,
          closeFriends: nextClose,
          hiddenFrom: hiddenFromIds,
          updatedAt: serverTimestamp(),
        }).catch((error) =>
          handleFirestoreError(error, OperationType.WRITE, `privacyLists/${uid}`),
        );
      },
    }),
    [
      authReady,
      signedInUid,
      needsProfileSetup,
      pendingAuthUser,
      localPrefs,
      currentUser,
      users,
      friendIds,
      incomingRequestIds,
      outgoingRequestIds,
      closeFriendIds,
      hiddenFromIds,
      posts,
      stories,
      conversations,
      groups,
      totalUnreadChats,
      chatPrefs,
      typingByChat,
      toastMessage,
      messageNotification,
      showToast,
      triggerMessageNotification,
      dismissMessageNotification,
      updateLocalPrefs,
      setTyping,
      firebaseUser,
      likedPostIds,
      convsAsA,
      convsAsB,
      rawGroups,
      remoteChatPrefs,
      messagesByChat,
      unreadCountByChat,
      receiptSummaryByChat,
      activeChatTarget,
      outgoingRequests,
      userFriends,
      ownStories,
      friendStories,
      subscribeStoryViewers,
    ],
  );

  return <RocketContext.Provider value={value}>{children}</RocketContext.Provider>;
}

export function useRocket() {
  const ctx = useContext(RocketContext);
  if (!ctx) throw new Error('useRocket must be used inside RocketProvider');
  return ctx;
}
