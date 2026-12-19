import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile as updateFirebaseAuthProfile,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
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
import {
  AccountPrivacy,
  ChatAttachment,
  ChatMessage,
  ChatPref,
  Conversation,
  formatPlaybackTime,
  GroupChat,
  Post,
  PostComment,
  ReplyPreview,
  Story,
  StoryTheme,
  StoryTier,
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

interface PrivateInfoState {
  email: string;
  theme: 'dark' | 'light';
  saveMediaToDevice: boolean;
  savedPostIds: string[];
  closeFriendIds: string[];
  viewedStoryIds: string[];
  chatPrefs: Record<string, ChatPref>;
}

interface FriendshipDoc {
  id: string;
  participants: string[];
  requesterUid: string;
  recipientUid: string;
  status: 'pending' | 'accepted';
}

interface RawPostDoc {
  postId: string;
  authorUid: string;
  text: string;
  imageUrl: string | null;
  likeCount: number;
  createdAt: number;
}

interface RawConversationDoc {
  id: string;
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
  lastMessage: string;
  lastMessageAt: number;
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

const DEFAULT_PRIVATE_INFO: PrivateInfoState = {
  email: '',
  theme: 'dark',
  saveMediaToDevice: false,
  savedPostIds: [],
  closeFriendIds: [],
  viewedStoryIds: [],
  chatPrefs: {},
};

function tsToMillis(val: unknown): number {
  if (!val) return Date.now();
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'object' && val !== null && 'toMillis' in val && typeof (val as { toMillis: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

function makeFriendshipId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('__');
}

function makeConversationId(uidA: string, uidB: string): string {
  return `dm_${[uidA, uidB].sort().join('__')}`;
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

function mapChatMessageDoc(id: string, data: Record<string, unknown>): ChatMessage {
  return {
    id: typeof data.id === 'string' ? data.id : id,
    senderId: typeof data.senderId === 'string' ? data.senderId : '',
    text: typeof data.text === 'string' ? data.text : '',
    imageUrl: typeof data.imageUrl === 'string' && data.imageUrl ? data.imageUrl : null,
    attachment: (data.attachment as ChatAttachment | null | undefined) ?? null,
    watchInvite: (data.watchInvite as WatchInviteMeta | null | undefined) ?? null,
    replyTo: (data.replyTo as ReplyPreview | null | undefined) ?? null,
    reactions:
      data.reactions && typeof data.reactions === 'object'
        ? (data.reactions as Record<string, string>)
        : {},
    deleted: Boolean(data.deleted),
    createdAt: tsToMillis(data.createdAt),
  };
}

interface RocketContextValue {
  authReady: boolean;
  signedIn: boolean;
  needsProfileSetup: boolean;
  pendingAuthUser: PendingAuthUser | null;
  theme: 'dark' | 'light';
  saveMediaToDevice: boolean;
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
  chatPrefs: Record<string, ChatPref>;
  watchRooms: WatchRoom[];
  toastMessage: string | null;
  showToast: (msg: string) => void;
  setActiveChatTarget: (target: { id: string; isGroup: boolean } | null) => void;
  setTheme: (theme: 'dark' | 'light') => void;
  setSaveMediaToDevice: (enabled: boolean) => void;
  saveMediaFileToDevice: (url: string, filename: string) => void;
  setAccountPrivacy: (privacy: AccountPrivacy) => void;
  signInWithCredentials: (identifier: string, password: string) => Promise<void>;
  signUpWithCredentials: (input: {
    displayName: string;
    username: string;
    password: string;
    accountPrivacy: AccountPrivacy;
  }) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  completeProfileSetup: (input: {
    displayName: string;
    username: string;
    accountPrivacy: AccountPrivacy;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  updateProfile: (displayName: string, username: string, bio: string) => Promise<void>;
  createPost: (text: string, imageUrl: string | null) => void;
  deletePost: (postId: string) => void;
  toggleLikePost: (postId: string) => void;
  addComment: (postId: string, text: string) => void;
  toggleSavePost: (postId: string) => void;
  createStory: (text: string, theme: StoryTheme, tier: StoryTier, mediaUrl?: string | null) => void;
  markStoryViewed: (storyId: string) => void;
  sendDirectMessage: (
    conversationId: string,
    text: string,
    options?: {
      imageUrl?: string | null;
      attachment?: ChatAttachment | null;
      replyTo?: ReplyPreview | null;
      watchInvite?: WatchInviteMeta | null;
    },
  ) => void;
  reactToMessage: (chatId: string, isGroup: boolean, messageId: string, emoji: string) => void;
  deleteMessage: (chatId: string, isGroup: boolean, messageId: string) => void;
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
  const [currentUser, setCurrentUser] = useState<UserProfile>(EMPTY_USER);
  const [privateInfo, setPrivateInfo] = useState<PrivateInfoState>(() => {
    const savedTheme =
      typeof localStorage !== 'undefined' && localStorage.getItem('rocket_theme') === 'light'
        ? 'light'
        : 'dark';
    return { ...DEFAULT_PRIVATE_INFO, theme: savedTheme };
  });

  const [users, setUsers] = useState<Record<string, UserProfile>>({});
  const [friendships, setFriendships] = useState<FriendshipDoc[]>([]);
  const [rawPosts, setRawPosts] = useState<RawPostDoc[]>([]);
  const [likedPostIds, setLikedPostIds] = useState<Record<string, boolean>>({});
  const [commentsByPost, setCommentsByPost] = useState<Record<string, PostComment[]>>({});
  const [rawStories, setRawStories] = useState<Story[]>([]);
  const [rawConversations, setRawConversations] = useState<RawConversationDoc[]>([]);
  const [rawGroups, setRawGroups] = useState<RawGroupDoc[]>([]);
  const [messagesByChat, setMessagesByChat] = useState<Record<string, ChatMessage[]>>({});
  const [activeChatTarget, setActiveChatTarget] = useState<{ id: string; isGroup: boolean } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const loadedPostMetaRef = useRef<Set<string>>(new Set());
  const autoSavedMsgIdsRef = useRef<Set<string>>(new Set());
  const saveMediaToDeviceRef = useRef<boolean>(false);
  const signedInUid = firebaseUser && !needsProfileSetup && currentUser.uid ? currentUser.uid : null;

  useEffect(() => {
    saveMediaToDeviceRef.current = privateInfo.saveMediaToDevice;
  }, [privateInfo.saveMediaToDevice]);

  useEffect(() => {
    const root = document.documentElement;
    if (privateInfo.theme === 'light') {
      root.classList.add('light');
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
      root.classList.remove('light');
    }
    try {
      localStorage.setItem('rocket_theme', privateInfo.theme);
    } catch {
      // ignore storage errors
    }
  }, [privateInfo.theme]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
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

  // Persist helper for owner-only private info document
  const persistPrivateInfo = async (uid: string, next: PrivateInfoState) => {
    const path = `users/${uid}/private/info`;
    try {
      await setDoc(doc(db, 'users', uid, 'private', 'info'), {
        uid,
        email: next.email.slice(0, 254),
        theme: next.theme,
        saveMediaToDevice: Boolean(next.saveMediaToDevice),
        savedPostIds: next.savedPostIds.slice(0, 200),
        closeFriendIds: next.closeFriendIds.slice(0, 200),
        viewedStoryIds: next.viewedStoryIds.slice(0, 200),
        chatPrefs: next.chatPrefs,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  };

  // 1. Auth Readiness Gate
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setFirebaseUser(null);
        setNeedsProfileSetup(false);
        setCurrentUser(EMPTY_USER);
        setUsers({});
        setFriendships([]);
        setRawPosts([]);
        setLikedPostIds({});
        setCommentsByPost({});
        setRawStories([]);
        setRawConversations([]);
        setRawGroups([]);
        setMessagesByChat({});
        setActiveChatTarget(null);
        loadedPostMetaRef.current.clear();
        setAuthReady(true);
        return;
      }

      setFirebaseUser(fbUser);
      const userDocPath = `users/${fbUser.uid}`;
      try {
        const snap = await getDoc(doc(db, 'users', fbUser.uid));
        if (!snap.exists()) {
          setCurrentUser(EMPTY_USER);
          setNeedsProfileSetup(true);
          setAuthReady(true);
          return;
        }
        const data = snap.data();
        const profile: UserProfile = {
          uid: fbUser.uid,
          displayName: String(data.displayName || fbUser.displayName || 'Rocket User'),
          username: String(data.username || ''),
          email: fbUser.email || '',
          bio: String(data.bio || ''),
          photoUrl: typeof data.photoUrl === 'string' && data.photoUrl ? data.photoUrl : null,
          online: true,
          accountPrivacy: data.accountPrivacy === 'private' ? 'private' : 'public',
        };
        setCurrentUser(profile);
        setNeedsProfileSetup(false);
        setAuthReady(true);

        // Mark online presence
        void updateDoc(doc(db, 'users', fbUser.uid), {
          online: true,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      } catch (error) {
        setAuthReady(true);
        handleFirestoreError(error, OperationType.GET, userDocPath);
      }
    });
    return unsubscribe;
  }, []);

  // 2. Live Firestore subscriptions once signed in & profile exists
  useEffect(() => {
    if (!authReady || !signedInUid) return;

    const uid = signedInUid;
    const unsubs: Array<() => void> = [];

    // Own private info (theme, saveMediaToDevice, savedPostIds, closeFriendIds, viewedStoryIds, chatPrefs)
    const privatePath = `users/${uid}/private/info`;
    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'private', 'info'),
        (snap) => {
          if (!snap.exists()) return;
          const d = snap.data();
          setPrivateInfo({
            email: typeof d.email === 'string' ? d.email : firebaseUser?.email || '',
            theme: d.theme === 'light' ? 'light' : 'dark',
            saveMediaToDevice: Boolean(d.saveMediaToDevice),
            savedPostIds: Array.isArray(d.savedPostIds) ? (d.savedPostIds as string[]) : [],
            closeFriendIds: Array.isArray(d.closeFriendIds) ? (d.closeFriendIds as string[]) : [],
            viewedStoryIds: Array.isArray(d.viewedStoryIds) ? (d.viewedStoryIds as string[]) : [],
            chatPrefs:
              d.chatPrefs && typeof d.chatPrefs === 'object'
                ? (d.chatPrefs as Record<string, ChatPref>)
                : {},
          });
        },
        (error) => handleFirestoreError(error, OperationType.GET, privatePath),
      ),
    );

    // Public user profiles directory (bounded with limit & rule-aligned filter)
    const usersQuery = query(
      collection(db, 'users'),
      where('accountPrivacy', 'in', ['public', 'private']),
      limit(100),
    );
    unsubs.push(
      onSnapshot(
        usersQuery,
        (snap) => {
          const map: Record<string, UserProfile> = {};
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const profile: UserProfile = {
              uid: docSnap.id,
              displayName: String(d.displayName || 'Rocket User'),
              username: String(d.username || ''),
              email: docSnap.id === uid ? firebaseUser?.email || '' : '',
              bio: String(d.bio || ''),
              photoUrl: typeof d.photoUrl === 'string' && d.photoUrl ? d.photoUrl : null,
              online: Boolean(d.online),
              accountPrivacy: d.accountPrivacy === 'private' ? 'private' : 'public',
            };
            map[docSnap.id] = profile;
          });
          setUsers(map);
          if (map[uid]) {
            setCurrentUser(map[uid]);
          }
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'users'),
      ),
    );

    // Friendships involving current user
    const friendshipsQuery = query(
      collection(db, 'friendships'),
      where('participants', 'array-contains', uid),
      limit(100),
    );
    unsubs.push(
      onSnapshot(
        friendshipsQuery,
        (snap) => {
          const list: FriendshipDoc[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            list.push({
              id: docSnap.id,
              participants: Array.isArray(d.participants) ? (d.participants as string[]) : [],
              requesterUid: String(d.requesterUid || ''),
              recipientUid: String(d.recipientUid || ''),
              status: d.status === 'accepted' ? 'accepted' : 'pending',
            });
          });
          setFriendships(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'friendships'),
      ),
    );

    // Posts feed (bounded with rule-aligned filter, sorted client-side to avoid composite index requirement)
    const postsQuery = query(
      collection(db, 'posts'),
      where('visibility', 'in', ['public', 'friends']),
      limit(50),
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
              likeCount: typeof d.likeCount === 'number' ? d.likeCount : 0,
              createdAt: tsToMillis(d.createdAt),
            });
          });
          list.sort((a, b) => b.createdAt - a.createdAt);
          setRawPosts(list);

          // One-time load of like status & comments for newly discovered posts
          for (const p of list) {
            if (loadedPostMetaRef.current.has(p.postId)) continue;
            loadedPostMetaRef.current.add(p.postId);

            void getDoc(doc(db, 'posts', p.postId, 'likes', uid))
              .then((likeSnap) => {
                setLikedPostIds((prev) => ({ ...prev, [p.postId]: likeSnap.exists() }));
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
        (error) => handleFirestoreError(error, OperationType.LIST, 'posts'),
      ),
    );

    // Stories (bounded with rule-aligned filter, filtered to active 24h and sorted client-side)
    const storiesQuery = query(
      collection(db, 'stories'),
      where('tier', 'in', ['friends', 'closeFriends']),
      limit(60),
    );
    unsubs.push(
      onSnapshot(
        storiesQuery,
        (snap) => {
          const cutoff = Date.now() - 24 * 60 * 60 * 1000;
          const list: Story[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const createdAt = tsToMillis(d.createdAt);
            if (createdAt < cutoff) return;
            list.push({
              id: docSnap.id,
              authorUid: String(d.authorUid || ''),
              type: d.type === 'image' ? 'image' : 'text',
              tier: d.tier === 'closeFriends' ? 'closeFriends' : 'friends',
              text: typeof d.text === 'string' && d.text ? d.text : null,
              mediaUrl: typeof d.mediaUrl === 'string' && d.mediaUrl ? d.mediaUrl : null,
              theme: (['classic', 'modern', 'neon', 'mono'].includes(String(d.theme))
                ? String(d.theme)
                : 'neon') as StoryTheme,
              createdAt,
            });
          });
          list.sort((a, b) => b.createdAt - a.createdAt);
          setRawStories(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'stories'),
      ),
    );

    // 1-on-1 Conversations involving current user
    const convsQuery = query(
      collection(db, 'conversations'),
      where('participants', 'array-contains', uid),
      limit(50),
    );
    unsubs.push(
      onSnapshot(
        convsQuery,
        (snap) => {
          const list: RawConversationDoc[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const participants = Array.isArray(d.participants) ? (d.participants as string[]) : [];
            const otherUid = participants.find((p) => p !== uid) || '';
            if (!otherUid) return;
            list.push({
              id: docSnap.id,
              otherUid,
              lastMessage: String(d.lastMessage || ''),
              lastMessageAt: tsToMillis(d.lastMessageAt),
              lastSenderUid: String(d.lastSenderUid || ''),
            });
          });
          list.sort((a, b) => b.lastMessageAt - a.lastMessageAt);
          setRawConversations(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'conversations'),
      ),
    );

    // Group chats involving current user
    const groupsQuery = query(
      collection(db, 'groups'),
      where('memberIds', 'array-contains', uid),
      limit(50),
    );
    unsubs.push(
      onSnapshot(
        groupsQuery,
        (snap) => {
          const list: RawGroupDoc[] = [];
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            list.push({
              id: docSnap.id,
              name: String(d.name || 'Orbit Group'),
              description: String(d.description || ''),
              memberIds: Array.isArray(d.memberIds) ? (d.memberIds as string[]) : [],
              adminId: String(d.adminId || ''),
              lastMessage: String(d.lastMessage || ''),
              lastMessageAt: tsToMillis(d.lastMessageAt),
            });
          });
          list.sort((a, b) => b.lastMessageAt - a.lastMessageAt);
          setRawGroups(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'groups'),
      ),
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, signedInUid, firebaseUser?.email]);

  // 3. Live messages listener for the currently open chat
  const activeChatId = activeChatTarget?.id ?? null;
  const activeChatIsGroup = activeChatTarget?.isGroup ?? false;

  useEffect(() => {
    if (!authReady || !signedInUid || !activeChatId) return;
    const parentCol = activeChatIsGroup ? 'groups' : 'conversations';
    const chatKey = `${activeChatIsGroup ? 'g' : 'd'}:${activeChatId}`;
    const msgsPath = `${parentCol}/${activeChatId}/messages`;
    let initialLoadDone = false;

    const msgsQuery = query(
      collection(db, parentCol, activeChatId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100),
    );

    const unsubscribe = onSnapshot(
      msgsQuery,
      (snap) => {
        const list: ChatMessage[] = [];
        snap.forEach((docSnap) => {
          list.push(mapChatMessageDoc(docSnap.id, docSnap.data()));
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

        setMessagesByChat((prev) => ({ ...prev, [chatKey]: list }));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, msgsPath),
    );

    return unsubscribe;
  }, [authReady, signedInUid, activeChatId, activeChatIsGroup]);

  // Derived friend relationships
  const { friendIds, incomingRequestIds, outgoingRequestIds } = useMemo(() => {
    const friends: string[] = [];
    const incoming: string[] = [];
    const outgoing: string[] = [];
    if (!signedInUid) {
      return { friendIds: friends, incomingRequestIds: incoming, outgoingRequestIds: outgoing };
    }
    for (const f of friendships) {
      const other = f.participants.find((p) => p !== signedInUid);
      if (!other) continue;
      if (f.status === 'accepted') {
        friends.push(other);
      } else if (f.recipientUid === signedInUid) {
        incoming.push(other);
      } else if (f.requesterUid === signedInUid) {
        outgoing.push(other);
      }
    }
    return { friendIds: friends, incomingRequestIds: incoming, outgoingRequestIds: outgoing };
  }, [friendships, signedInUid]);

  // Merged posts with likes & comments
  const posts = useMemo<Post[]>(
    () =>
      rawPosts.map((p) => ({
        ...p,
        likedByViewer: Boolean(likedPostIds[p.postId]),
        comments: commentsByPost[p.postId] || [],
      })),
    [rawPosts, likedPostIds, commentsByPost],
  );

  // Merged stories with viewed status
  const stories = useMemo<Story[]>(() => {
    const viewedSet = new Set(privateInfo.viewedStoryIds);
    return rawStories.map((s) => ({
      ...s,
      viewedByMe: viewedSet.has(s.id),
    }));
  }, [rawStories, privateInfo.viewedStoryIds]);

  // Merged conversations with live messages
  const conversations = useMemo<Conversation[]>(
    () =>
      rawConversations.map((c) => ({
        id: c.id,
        otherUid: c.otherUid,
        lastMessage: c.lastMessage,
        lastMessageAt: c.lastMessageAt,
        unreadCount: 0,
        messages: messagesByChat[`d:${c.id}`] || [],
      })),
    [rawConversations, messagesByChat],
  );

  // Merged groups with live messages
  const groups = useMemo<GroupChat[]>(
    () =>
      rawGroups.map((g) => ({
        ...g,
        messages: messagesByChat[`g:${g.id}`] || [],
      })),
    [rawGroups, messagesByChat],
  );

  const pendingAuthUser = useMemo<PendingAuthUser | null>(() => {
    if (!firebaseUser) return null;
    return {
      uid: firebaseUser.uid,
      email: firebaseUser.email || '',
      displayName: firebaseUser.displayName || '',
      photoUrl: firebaseUser.photoURL || '',
    };
  }, [firebaseUser]);

  // Helper to atomically claim username + create user profile + private info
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

    const unameRef = doc(db, 'usernames', cleanUsername);
    const unameSnap = await getDoc(unameRef);
    if (unameSnap.exists() && unameSnap.data().uid !== fbUser.uid) {
      throw new Error(`@${cleanUsername} is already taken. Try another username.`);
    }

    const cleanName = input.displayName.trim().slice(0, 60) || cleanUsername;
    const photoUrl = (fbUser.photoURL || '').slice(0, 1000);
    const email = (fbUser.email || '').slice(0, 254);

    const batch = writeBatch(db);
    if (!unameSnap.exists()) {
      batch.set(unameRef, {
        uid: fbUser.uid,
        createdAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'users', fbUser.uid), {
      uid: fbUser.uid,
      displayName: cleanName,
      username: cleanUsername,
      bio: '',
      photoUrl,
      online: true,
      accountPrivacy: input.accountPrivacy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', fbUser.uid, 'private', 'info'), {
      uid: fbUser.uid,
      email,
      theme: privateInfo.theme,
      saveMediaToDevice: false,
      savedPostIds: [],
      closeFriendIds: [],
      viewedStoryIds: [],
      chatPrefs: {},
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    await updateFirebaseAuthProfile(fbUser, { displayName: cleanName }).catch(() => undefined);

    setCurrentUser({
      uid: fbUser.uid,
      displayName: cleanName,
      username: cleanUsername,
      email,
      bio: '',
      photoUrl: photoUrl || null,
      online: true,
      accountPrivacy: input.accountPrivacy,
    });
    setNeedsProfileSetup(false);
  };

  const value = useMemo<RocketContextValue>(
    () => ({
      authReady,
      signedIn: Boolean(signedInUid),
      needsProfileSetup,
      pendingAuthUser,
      theme: privateInfo.theme,
      saveMediaToDevice: privateInfo.saveMediaToDevice,
      currentUser,
      users,
      friendIds,
      incomingRequestIds,
      outgoingRequestIds,
      closeFriendIds: privateInfo.closeFriendIds,
      savedPostIds: privateInfo.savedPostIds,
      posts,
      stories,
      conversations,
      groups,
      chatPrefs: privateInfo.chatPrefs,
      watchRooms: [],
      toastMessage,
      showToast,
      setActiveChatTarget,

      setTheme: (theme) => {
        const next: PrivateInfoState = { ...privateInfo, theme };
        setPrivateInfo(next);
        if (signedInUid) void persistPrivateInfo(signedInUid, next);
      },

      setSaveMediaToDevice: (enabled) => {
        const next: PrivateInfoState = { ...privateInfo, saveMediaToDevice: enabled };
        setPrivateInfo(next);
        if (signedInUid) void persistPrivateInfo(signedInUid, next);
        showToast(
          enabled
            ? 'Auto-save media enabled (excludes voice notes)'
            : 'Auto-save media off — tap Save file in chat to download',
        );
      },

      saveMediaFileToDevice: (url, filename) => {
        triggerDeviceDownload(url, filename);
        showToast(`Saving "${filename}" to device`);
      },

      setAccountPrivacy: (privacy) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        setCurrentUser((prev) => ({ ...prev, accountPrivacy: privacy }));
        void (async () => {
          try {
            await updateDoc(doc(db, 'users', uid), {
              accountPrivacy: privacy,
              updatedAt: serverTimestamp(),
            });
            if (privacy === 'public' && incomingRequestIds.length > 0) {
              const batch = writeBatch(db);
              for (const requesterUid of incomingRequestIds) {
                const fid = makeFriendshipId(uid, requesterUid);
                batch.update(doc(db, 'friendships', fid), {
                  status: 'accepted',
                  updatedAt: serverTimestamp(),
                });
              }
              await batch.commit();
              showToast(
                `Account is now Public · ${incomingRequestIds.length} pending ${
                  incomingRequestIds.length === 1 ? 'request' : 'requests'
                } added`,
              );
            } else if (privacy === 'public') {
              showToast('Account is now Public — anyone can add you directly');
            } else {
              showToast('Account is now Private — new friends need your approval');
            }
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
          }
        })();
      },

      signInWithCredentials: async (identifier, password) => {
        const clean = identifier.trim();
        const email = clean.includes('@') ? clean.toLowerCase() : usernameToAuthEmail(clean);
        await signInWithEmailAndPassword(auth, email, password);
      },

      signUpWithCredentials: async ({ displayName, username, password, accountPrivacy }) => {
        const cleanUsername = normalizeUsername(username);
        if (!isValidUsernameFormat(cleanUsername)) {
          throw new Error('Username must be 3–24 characters using lowercase letters, numbers, _ or .');
        }
        const authEmail = usernameToAuthEmail(cleanUsername);
        const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
        try {
          await createUserDocuments(cred.user, {
            displayName,
            username: cleanUsername,
            accountPrivacy,
          });
        } catch (err) {
          // Roll back auth user if username reservation failed
          await deleteUser(cred.user).catch(() => undefined);
          throw err;
        }
      },

      signInWithGoogle: async () => {
        await signInWithPopup(auth, googleProvider);
      },

      completeProfileSetup: async ({ displayName, username, accountPrivacy }) => {
        if (!firebaseUser) throw new Error('Not signed in.');
        await createUserDocuments(firebaseUser, { displayName, username, accountPrivacy });
      },

      signOut: async () => {
        if (signedInUid) {
          await updateDoc(doc(db, 'users', signedInUid), {
            online: false,
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
        await firebaseSignOut(auth);
      },

      updateProfile: async (displayName, username, bio) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const cleanName = displayName.trim().slice(0, 60) || currentUser.displayName;
        const cleanBio = bio.trim().slice(0, 150);
        const cleanHandle = normalizeUsername(username);
        const targetHandle = isValidUsernameFormat(cleanHandle) ? cleanHandle : currentUser.username;

        try {
          if (targetHandle !== currentUser.username) {
            const nextRef = doc(db, 'usernames', targetHandle);
            const snap = await getDoc(nextRef);
            if (snap.exists() && snap.data().uid !== uid) {
              showToast(`@${targetHandle} is already taken`);
              return;
            }
            const batch = writeBatch(db);
            batch.set(nextRef, { uid, createdAt: serverTimestamp() });
            batch.update(doc(db, 'users', uid), {
              displayName: cleanName,
              username: targetHandle,
              bio: cleanBio,
              updatedAt: serverTimestamp(),
            });
            if (currentUser.username && isValidUsernameFormat(currentUser.username)) {
              batch.delete(doc(db, 'usernames', currentUser.username));
            }
            await batch.commit();
          } else {
            await updateDoc(doc(db, 'users', uid), {
              displayName: cleanName,
              bio: cleanBio,
              updatedAt: serverTimestamp(),
            });
          }
          showToast('Profile updated');
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
        }
      },

      createPost: (text, imageUrl) => {
        if (!signedInUid) return;
        const cleanText = text.trim().slice(0, 2000);
        const cleanImageUrl = (imageUrl || '').trim().slice(0, 2000);
        if (!cleanText && !cleanImageUrl) return;
        const postId = makeDocId('post');
        const visibility = currentUser.accountPrivacy === 'private' ? 'friends' : 'public';
        void setDoc(doc(db, 'posts', postId), {
          postId,
          authorUid: signedInUid,
          text: cleanText,
          imageUrl: cleanImageUrl,
          visibility,
          likeCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
          .then(() => showToast('Published to your orbit'))
          .catch((error) => handleFirestoreError(error, OperationType.CREATE, `posts/${postId}`));
      },

      deletePost: (postId) => {
        if (!signedInUid) return;
        void deleteDoc(doc(db, 'posts', postId))
          .then(() => showToast('Post deleted'))
          .catch((error) => handleFirestoreError(error, OperationType.DELETE, `posts/${postId}`));
      },

      toggleLikePost: (postId) => {
        if (!signedInUid) return;
        const uid = signedInUid;
        const alreadyLiked = Boolean(likedPostIds[postId]);
        setLikedPostIds((prev) => ({ ...prev, [postId]: !alreadyLiked }));

        const batch = writeBatch(db);
        const likeRef = doc(db, 'posts', postId, 'likes', uid);
        const postRef = doc(db, 'posts', postId);
        if (alreadyLiked) {
          batch.delete(likeRef);
          batch.update(postRef, { likeCount: increment(-1), updatedAt: serverTimestamp() });
        } else {
          batch.set(likeRef, { uid, createdAt: serverTimestamp() });
          batch.update(postRef, { likeCount: increment(1), updatedAt: serverTimestamp() });
        }
        void batch.commit().catch((error) => {
          setLikedPostIds((prev) => ({ ...prev, [postId]: alreadyLiked }));
          handleFirestoreError(error, OperationType.UPDATE, `posts/${postId}`);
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
          commentId,
          authorUid: signedInUid,
          text: clean,
          createdAt: serverTimestamp(),
        }).catch((error) =>
          handleFirestoreError(error, OperationType.CREATE, `posts/${postId}/comments/${commentId}`),
        );
      },

      toggleSavePost: (postId) => {
        if (!signedInUid) return;
        const exists = privateInfo.savedPostIds.includes(postId);
        const nextSaved = exists
          ? privateInfo.savedPostIds.filter((id) => id !== postId)
          : [postId, ...privateInfo.savedPostIds].slice(0, 200);
        const next: PrivateInfoState = { ...privateInfo, savedPostIds: nextSaved };
        setPrivateInfo(next);
        void persistPrivateInfo(signedInUid, next);
      },

      createStory: (text, theme, tier, mediaUrl = null) => {
        if (!signedInUid) return;
        const cleanText = text.trim().slice(0, 400);
        const cleanMedia = (mediaUrl || '').trim().slice(0, 2000);
        if (!cleanText && !cleanMedia) return;
        const id = makeDocId('story');
        void setDoc(doc(db, 'stories', id), {
          id,
          authorUid: signedInUid,
          type: cleanMedia ? 'image' : 'text',
          tier,
          text: cleanText,
          mediaUrl: cleanMedia,
          theme,
          createdAt: serverTimestamp(),
        })
          .then(() => showToast('Story added to your orbit'))
          .catch((error) => handleFirestoreError(error, OperationType.CREATE, `stories/${id}`));
      },

      markStoryViewed: (storyId) => {
        if (!signedInUid) return;
        if (privateInfo.viewedStoryIds.includes(storyId)) return;
        const nextViewed = [storyId, ...privateInfo.viewedStoryIds].slice(0, 200);
        const next: PrivateInfoState = { ...privateInfo, viewedStoryIds: nextViewed };
        setPrivateInfo(next);
        void persistPrivateInfo(signedInUid, next);
      },

      openOrCreateConversation: (otherUid) => {
        if (!signedInUid) return '';
        const convId = makeConversationId(signedInUid, otherUid);
        const existing = rawConversations.find((c) => c.id === convId);

        if (privateInfo.chatPrefs[convId]?.deleted || privateInfo.chatPrefs[convId]?.archived) {
          const nextPrefs = {
            ...privateInfo.chatPrefs,
            [convId]: { ...(privateInfo.chatPrefs[convId] || {}), deleted: false, archived: false },
          };
          const next = { ...privateInfo, chatPrefs: nextPrefs };
          setPrivateInfo(next);
          void persistPrivateInfo(signedInUid, next);
        }

        if (!existing) {
          const participants = [signedInUid, otherUid].sort();
          void getDoc(doc(db, 'conversations', convId))
            .then((snap) => {
              if (snap.exists()) return;
              return setDoc(doc(db, 'conversations', convId), {
                id: convId,
                participants,
                lastMessage: '',
                lastSenderUid: signedInUid,
                lastMessageAt: serverTimestamp(),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            })
            .catch((error) =>
              handleFirestoreError(error, OperationType.CREATE, `conversations/${convId}`),
            );
        }

        return convId;
      },

      sendDirectMessage: (conversationId, text, options) => {
        if (!signedInUid) return;
        const clean = text.trim().slice(0, 2000);
        const att = options?.attachment ?? null;
        const imgUrl = (options?.imageUrl || '').trim().slice(0, 2000);
        if (!clean && !imgUrl && !att && !options?.watchInvite) return;

        const msgId = makeDocId('msg');
        const previewFallback = att
          ? att.isVoiceNote
            ? `🎤 Voice message (${formatPlaybackTime(att.durationSec || 0)})`
            : att.kind === 'image'
              ? `📷 ${att.name}`
              : att.kind === 'video'
                ? `🎥 ${att.name}`
                : att.kind === 'audio'
                  ? `🎵 ${att.name}`
                  : `📎 ${att.name}`
          : options?.watchInvite
            ? `🎬 Watch Party: ${options.watchInvite.title}`
            : '📷 Photo';
        const preview = (clean || previewFallback).slice(0, 500);

        void (async () => {
          try {
            // Ensure parent conversation exists before writing subcollection message (Master Gate)
            const convRef = doc(db, 'conversations', conversationId);
            const convSnap = await getDoc(convRef);
            if (!convSnap.exists()) {
              const parts = conversationId.replace(/^dm_/, '').split('__');
              if (parts.length === 2) {
                await setDoc(convRef, {
                  id: conversationId,
                  participants: parts.sort(),
                  lastMessage: preview,
                  lastSenderUid: signedInUid,
                  lastMessageAt: serverTimestamp(),
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            }

            await setDoc(doc(db, 'conversations', conversationId, 'messages', msgId), {
              id: msgId,
              senderId: signedInUid,
              text: clean,
              imageUrl: imgUrl,
              attachment: att,
              watchInvite: options?.watchInvite ?? null,
              replyTo: options?.replyTo ?? null,
              deleted: false,
              reactions: {},
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });

            await updateDoc(convRef, {
              lastMessage: preview,
              lastSenderUid: signedInUid,
              lastMessageAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(
              error,
              OperationType.CREATE,
              `conversations/${conversationId}/messages/${msgId}`,
            );
          }
        })();

        maybeAutoSaveChatMedia(att, imgUrl || null);
      },

      createGroup: (name, description, memberIds) => {
        if (!signedInUid) return '';
        const groupId = makeDocId('group');
        const cleanName = name.trim().slice(0, 80);
        const cleanDesc = description.trim().slice(0, 240);
        const members = Array.from(new Set([signedInUid, ...memberIds])).slice(0, 50);

        void (async () => {
          try {
            await setDoc(doc(db, 'groups', groupId), {
              id: groupId,
              name: cleanName,
              description: cleanDesc,
              adminId: signedInUid,
              memberIds: members,
              lastMessage: `Created group "${cleanName}"`.slice(0, 500),
              lastMessageAt: serverTimestamp(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            const initMsgId = makeDocId('gm');
            await setDoc(doc(db, 'groups', groupId, 'messages', initMsgId), {
              id: initMsgId,
              senderId: signedInUid,
              text: `Created group "${cleanName}"`,
              imageUrl: '',
              attachment: null,
              watchInvite: null,
              replyTo: null,
              deleted: false,
              reactions: {},
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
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
        const clean = text.trim().slice(0, 2000);
        const att = options?.attachment ?? null;
        const imgUrl = (options?.imageUrl || '').trim().slice(0, 2000);
        if (!clean && !imgUrl && !att && !options?.watchInvite) return;

        const msgId = makeDocId('gm');
        const previewFallback = att
          ? att.isVoiceNote
            ? `🎤 Voice message (${formatPlaybackTime(att.durationSec || 0)})`
            : att.kind === 'image'
              ? `📷 ${att.name}`
              : att.kind === 'video'
                ? `🎥 ${att.name}`
                : att.kind === 'audio'
                  ? `🎵 ${att.name}`
                  : `📎 ${att.name}`
          : options?.watchInvite
            ? `🎬 Watch Party: ${options.watchInvite.title}`
            : '📷 Photo';
        const firstName = currentUser.displayName.split(' ')[0] || currentUser.username;
        const preview = `${firstName}: ${clean || previewFallback}`.slice(0, 500);

        void (async () => {
          try {
            await setDoc(doc(db, 'groups', groupId, 'messages', msgId), {
              id: msgId,
              senderId: signedInUid,
              text: clean,
              imageUrl: imgUrl,
              attachment: att,
              watchInvite: options?.watchInvite ?? null,
              replyTo: options?.replyTo ?? null,
              deleted: false,
              reactions: {},
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            await updateDoc(doc(db, 'groups', groupId), {
              lastMessage: preview,
              lastMessageAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(
              error,
              OperationType.CREATE,
              `groups/${groupId}/messages/${msgId}`,
            );
          }
        })();

        maybeAutoSaveChatMedia(att, imgUrl || null);
      },

      reactToMessage: (chatId, isGroup, messageId, emoji) => {
        if (!signedInUid) return;
        const chatKey = `${isGroup ? 'g' : 'd'}:${chatId}`;
        const list = messagesByChat[chatKey] || [];
        const target = list.find((m) => m.id === messageId);
        if (!target) return;

        const nextReactions = { ...(target.reactions || {}) };
        if (nextReactions[signedInUid] === emoji) {
          delete nextReactions[signedInUid];
        } else {
          nextReactions[signedInUid] = emoji;
        }

        const parentCol = isGroup ? 'groups' : 'conversations';
        void updateDoc(doc(db, parentCol, chatId, 'messages', messageId), {
          reactions: nextReactions,
          updatedAt: serverTimestamp(),
        }).catch((error) =>
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `${parentCol}/${chatId}/messages/${messageId}`,
          ),
        );
      },

      deleteMessage: (chatId, isGroup, messageId) => {
        if (!signedInUid) return;
        const parentCol = isGroup ? 'groups' : 'conversations';
        void updateDoc(doc(db, parentCol, chatId, 'messages', messageId), {
          deleted: true,
          text: 'This message was deleted',
          imageUrl: '',
          attachment: null,
          updatedAt: serverTimestamp(),
        }).catch((error) =>
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `${parentCol}/${chatId}/messages/${messageId}`,
          ),
        );
      },

      updateChatPref: (chatId, patch) => {
        if (!signedInUid) return;
        const nextPrefs = {
          ...privateInfo.chatPrefs,
          [chatId]: { ...(privateInfo.chatPrefs[chatId] || {}), ...patch },
        };
        const next: PrivateInfoState = { ...privateInfo, chatPrefs: nextPrefs };
        setPrivateInfo(next);
        void persistPrivateInfo(signedInUid, next);
      },

      acceptFriendRequest: (otherUid) => {
        if (!signedInUid) return;
        const fid = makeFriendshipId(signedInUid, otherUid);
        void updateDoc(doc(db, 'friendships', fid), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        })
          .then(() => showToast('Friend request accepted'))
          .catch((error) =>
            handleFirestoreError(error, OperationType.UPDATE, `friendships/${fid}`),
          );
      },

      declineFriendRequest: (otherUid) => {
        if (!signedInUid) return;
        const fid = makeFriendshipId(signedInUid, otherUid);
        void deleteDoc(doc(db, 'friendships', fid))
          .then(() => showToast('Friend request declined'))
          .catch((error) =>
            handleFirestoreError(error, OperationType.DELETE, `friendships/${fid}`),
          );
      },

      addFriend: (targetUid) => {
        if (!signedInUid || targetUid === signedInUid) return;
        const target = users[targetUid];
        const fid = makeFriendshipId(signedInUid, targetUid);

        // If target already sent us an incoming request, accept it directly
        if (incomingRequestIds.includes(targetUid)) {
          void updateDoc(doc(db, 'friendships', fid), {
            status: 'accepted',
            updatedAt: serverTimestamp(),
          })
            .then(() =>
              showToast(
                target
                  ? `You and ${target.displayName} are now friends!`
                  : 'Friend request accepted',
              ),
            )
            .catch((error) =>
              handleFirestoreError(error, OperationType.UPDATE, `friendships/${fid}`),
            );
          return;
        }

        const isTargetPrivate = target?.accountPrivacy === 'private';
        const status: 'pending' | 'accepted' = isTargetPrivate ? 'pending' : 'accepted';

        void setDoc(doc(db, 'friendships', fid), {
          id: fid,
          participants: [signedInUid, targetUid].sort(),
          requesterUid: signedInUid,
          recipientUid: targetUid,
          status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
          .then(() => {
            if (isTargetPrivate) {
              showToast(`Friend request sent to ${target?.displayName || 'user'}`);
            } else {
              showToast(
                target ? `You and ${target.displayName} are now friends!` : 'Added to your orbit',
              );
            }
          })
          .catch((error) =>
            handleFirestoreError(error, OperationType.CREATE, `friendships/${fid}`),
          );
      },

      cancelFriendRequest: (otherUid) => {
        if (!signedInUid) return;
        const fid = makeFriendshipId(signedInUid, otherUid);
        void deleteDoc(doc(db, 'friendships', fid))
          .then(() => showToast('Friend request cancelled'))
          .catch((error) =>
            handleFirestoreError(error, OperationType.DELETE, `friendships/${fid}`),
          );
      },

      removeFriend: (otherUid) => {
        if (!signedInUid) return;
        const fid = makeFriendshipId(signedInUid, otherUid);
        void deleteDoc(doc(db, 'friendships', fid))
          .then(() => {
            if (privateInfo.closeFriendIds.includes(otherUid)) {
              const next: PrivateInfoState = {
                ...privateInfo,
                closeFriendIds: privateInfo.closeFriendIds.filter((id) => id !== otherUid),
              };
              setPrivateInfo(next);
              void persistPrivateInfo(signedInUid, next);
            }
            showToast('Removed from friends');
          })
          .catch((error) =>
            handleFirestoreError(error, OperationType.DELETE, `friendships/${fid}`),
          );
      },

      toggleCloseFriend: (otherUid) => {
        if (!signedInUid) return;
        const exists = privateInfo.closeFriendIds.includes(otherUid);
        const nextClose = exists
          ? privateInfo.closeFriendIds.filter((id) => id !== otherUid)
          : [...privateInfo.closeFriendIds, otherUid].slice(0, 200);
        const next: PrivateInfoState = { ...privateInfo, closeFriendIds: nextClose };
        setPrivateInfo(next);
        void persistPrivateInfo(signedInUid, next);
      },
    }),
    [
      authReady,
      signedInUid,
      needsProfileSetup,
      pendingAuthUser,
      privateInfo,
      currentUser,
      users,
      friendIds,
      incomingRequestIds,
      outgoingRequestIds,
      posts,
      stories,
      conversations,
      groups,
      toastMessage,
      firebaseUser,
      likedPostIds,
      rawConversations,
      messagesByChat,
    ],
  );

  return <RocketContext.Provider value={value}>{children}</RocketContext.Provider>;
}

export function useRocket() {
  const ctx = useContext(RocketContext);
  if (!ctx) throw new Error('useRocket must be used inside RocketProvider');
  return ctx;
}
