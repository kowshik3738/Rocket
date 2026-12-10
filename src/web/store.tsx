import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  AccountPrivacy,
  ChatAttachment,
  ChatMessage,
  ChatPref,
  ControllerMode,
  Conversation,
  formatPlaybackTime,
  GroupChat,
  Post,
  ReplyPreview,
  Story,
  StoryTheme,
  StoryTier,
  UserProfile,
  WatchInviteMeta,
  WatchRoom,
  WatchSourceType,
} from './types';

const STORAGE_KEY = 'rocket_orbit_web_state_v1';

interface RocketState {
  signedIn: boolean;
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
}

const now = Date.now();
const mins = (m: number) => now - m * 60_000;
const hrs = (h: number) => now - h * 3_600_000;

function createInitialState(): RocketState {
  const me: UserProfile = {
    uid: 'user-me',
    displayName: 'Kowshik Reddy',
    username: 'kowshik',
    email: 'kowshik@rocket.app',
    bio: 'Building Rocket Orbit · Private circles, real-time chats & movie nights.',
    online: true,
    accountPrivacy: 'private',
  };

  const users: Record<string, UserProfile> = {
    [me.uid]: me,
    'user-ananya': {
      uid: 'user-ananya',
      displayName: 'Ananya Sharma',
      username: 'ananya.s',
      email: 'ananya@rocket.app',
      bio: 'Coffee, film photography & late night playlists.',
      online: true,
      accountPrivacy: 'private',
    },
    'user-dev': {
      uid: 'user-dev',
      displayName: 'Dev Patel',
      username: 'devp',
      email: 'dev@rocket.app',
      bio: 'Weekend hiker & sci-fi enthusiast.',
      online: true,
      accountPrivacy: 'public',
    },
    'user-maya': {
      uid: 'user-maya',
      displayName: 'Maya Lin',
      username: 'mayalin',
      email: 'maya@rocket.app',
      bio: 'Design systems, bouldering, and ramen spots.',
      online: false,
      accountPrivacy: 'public',
    },
    'user-rohan': {
      uid: 'user-rohan',
      displayName: 'Rohan Verma',
      username: 'rohan.v',
      email: 'rohan@rocket.app',
      bio: 'Music producer & formula 1 watcher.',
      online: true,
      accountPrivacy: 'public',
    },
    'user-zara': {
      uid: 'user-zara',
      displayName: 'Zara Khan',
      username: 'zarak',
      email: 'zara@rocket.app',
      bio: 'Book club organizer & rooftop stargazer.',
      online: false,
      accountPrivacy: 'private',
    },
    'user-kabir': {
      uid: 'user-kabir',
      displayName: 'Kabir Nair',
      username: 'kabir.n',
      email: 'kabir@rocket.app',
      bio: 'Street photography, espresso shots & indie cinema.',
      online: true,
      accountPrivacy: 'public',
    },
  };

  return {
    signedIn: true,
    theme: 'dark',
    saveMediaToDevice: false,
    currentUser: me,
    users,
    friendIds: ['user-ananya', 'user-dev', 'user-maya'],
    incomingRequestIds: ['user-rohan'],
    outgoingRequestIds: [],
    closeFriendIds: ['user-ananya', 'user-dev'],
    savedPostIds: ['post-2'],
    posts: [
      {
        postId: 'post-1',
        authorUid: 'user-ananya',
        text: 'Golden hour hit differently from the terrace today. Quiet skies and fresh filter coffee before tonight’s watch party.',
        imageUrl: null,
        createdAt: mins(24),
        likeCount: 6,
        likedByViewer: true,
        comments: [
          {
            commentId: 'c-1',
            authorUid: 'user-dev',
            text: 'Count me in for the movie night at 9!',
            createdAt: mins(12),
          },
        ],
      },
      {
        postId: 'post-2',
        authorUid: 'user-dev',
        text: 'Just finished a 12km trail loop before noon. Honestly nothing beats unplugging and catching up only with close friends afterward.',
        imageUrl: null,
        createdAt: hrs(3),
        likeCount: 11,
        likedByViewer: false,
        comments: [],
      },
      {
        postId: 'post-3',
        authorUid: 'user-me',
        text: 'Rocket is now live on the web! Drop into Rocket Together if you want to test synchronized watch rooms.',
        imageUrl: null,
        createdAt: hrs(7),
        likeCount: 9,
        likedByViewer: false,
        comments: [
          {
            commentId: 'c-2',
            authorUid: 'user-maya',
            text: 'Love the deep navy orbit palette on desktop too.',
            createdAt: hrs(5),
          },
        ],
      },
    ],
    stories: [
      {
        id: 'story-1',
        authorUid: 'user-ananya',
        type: 'text',
        tier: 'closeFriends',
        text: 'Who is joining the Interstellar soundtrack listening session tonight? 🌌',
        mediaUrl: null,
        theme: 'neon',
        createdAt: mins(42),
        viewedByMe: false,
      },
      {
        id: 'story-2',
        authorUid: 'user-dev',
        type: 'text',
        tier: 'friends',
        text: 'Summit coffee tastes 10x better at 6:30 AM ☕️⛰️',
        mediaUrl: null,
        theme: 'classic',
        createdAt: hrs(2),
        viewedByMe: false,
      },
      {
        id: 'story-3',
        authorUid: 'user-maya',
        type: 'text',
        tier: 'friends',
        text: 'Sketching new icon concepts for the weekend hackathon ✦',
        mediaUrl: null,
        theme: 'modern',
        createdAt: hrs(4),
        viewedByMe: true,
      },
      {
        id: 'story-4',
        authorUid: 'user-rohan',
        type: 'text',
        tier: 'friends',
        text: 'Mixing a new synthwave beat before F1 qualifying tonight 🎧🏎️',
        mediaUrl: null,
        theme: 'neon',
        createdAt: mins(55),
        viewedByMe: false,
      },
    ],
    conversations: [
      {
        id: 'conv-ananya',
        otherUid: 'user-ananya',
        lastMessage: 'Drop the YouTube link in Together whenever you’re ready!',
        lastMessageAt: mins(8),
        unreadCount: 1,
        messages: [
          {
            id: 'm-1',
            senderId: 'user-ananya',
            text: 'Hey! Are we still on for the watch party tonight?',
            createdAt: mins(35),
          },
          {
            id: 'm-2',
            senderId: 'user-me',
            text: 'Yep! Setting up the room in Rocket Together right now.',
            createdAt: mins(20),
          },
          {
            id: 'm-3',
            senderId: 'user-ananya',
            text: 'Drop the YouTube link in Together whenever you’re ready!',
            createdAt: mins(8),
            reactions: { 'user-me': '🚀' },
          },
        ],
      },
      {
        id: 'conv-dev',
        otherUid: 'user-dev',
        lastMessage: 'See you in the room in 10 mins.',
        lastMessageAt: hrs(1),
        unreadCount: 0,
        messages: [
          {
            id: 'm-4',
            senderId: 'user-dev',
            text: 'Just got back from the hike. Sending photos soon.',
            createdAt: hrs(2),
          },
          {
            id: 'm-5',
            senderId: 'user-dev',
            text: 'See you in the room in 10 mins.',
            createdAt: hrs(1),
          },
        ],
      },
      {
        id: 'conv-maya',
        otherUid: 'user-maya',
        lastMessage: 'The new dark tokens look super crisp.',
        lastMessageAt: hrs(18),
        unreadCount: 0,
        messages: [
          {
            id: 'm-6',
            senderId: 'user-maya',
            text: 'The new dark tokens look super crisp.',
            createdAt: hrs(18),
          },
        ],
      },
    ],
    groups: [
      {
        id: 'group-orbit',
        name: 'Orbit Crew 🚀',
        description: 'Weekend plans, movie nights, and random sparks.',
        memberIds: ['user-me', 'user-ananya', 'user-dev', 'user-maya'],
        adminId: 'user-me',
        lastMessage: 'Dev: Popcorn is ready 🍿',
        lastMessageAt: mins(19),
        messages: [
          {
            id: 'gm-1',
            senderId: 'user-ananya',
            text: 'Vote for tonight: sci-fi documentary or lo-fi chill stream?',
            createdAt: mins(50),
          },
          {
            id: 'gm-2',
            senderId: 'user-dev',
            text: 'Popcorn is ready 🍿',
            createdAt: mins(19),
          },
        ],
      },
    ],
    chatPrefs: {
      'conv-ananya': { pinned: true },
    },
    watchRooms: [
      {
        id: 'room-lofi',
        title: 'Late Night Orbit Beats 🍿',
        hostUid: 'user-ananya',
        sourceType: 'youtube',
        mediaUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
        mediaTitle: 'Lofi Hip Hop Radio',
        controllerMode: 'everyone',
        isPlaying: true,
        currentTime: 0,
        participantUids: ['user-ananya', 'user-dev', 'user-me'],
        invitedUids: ['user-me', 'user-dev'],
        createdAt: mins(15),
        messages: [
          {
            id: 'wm-1',
            senderUid: 'user-ananya',
            senderName: 'Ananya Sharma',
            type: 'system',
            text: 'Started the YouTube watch party',
            createdAt: mins(15),
          },
          {
            id: 'wm-2',
            senderUid: 'user-dev',
            senderName: 'Dev Patel',
            type: 'text',
            text: 'Audio is super clean! Ready when everyone joins.',
            createdAt: mins(6),
          },
        ],
      },
    ],
  };
}

function loadState(): RocketState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as Partial<RocketState>;
    const fallback = createInitialState();
    const existingStories = Array.isArray(parsed.stories) ? parsed.stories : fallback.stories;
    const rohanSeed = fallback.stories.find((s) => s.id === 'story-4');
    const mergedStories =
      rohanSeed && !existingStories.some((s) => s.authorUid === 'user-rohan')
        ? [...existingStories, rohanSeed]
        : existingStories;
    const mergedUsers: Record<string, UserProfile> = { ...fallback.users };
    if (parsed.users) {
      for (const [uid, u] of Object.entries(parsed.users)) {
        mergedUsers[uid] = {
          ...(fallback.users[uid] || {}),
          ...u,
          accountPrivacy: u.accountPrivacy || fallback.users[uid]?.accountPrivacy || 'public',
        };
      }
    }
    const mergedCurrentUser: UserProfile = {
      ...fallback.currentUser,
      ...(parsed.currentUser || {}),
      accountPrivacy: parsed.currentUser?.accountPrivacy || fallback.currentUser.accountPrivacy || 'private',
    };
    mergedUsers[mergedCurrentUser.uid] = mergedCurrentUser;

    return {
      ...fallback,
      ...parsed,
      currentUser: mergedCurrentUser,
      users: mergedUsers,
      outgoingRequestIds: Array.isArray(parsed.outgoingRequestIds) ? parsed.outgoingRequestIds : [],
      stories: mergedStories,
    };
  } catch {
    return createInitialState();
  }
}

interface RocketContextValue extends RocketState {
  toastMessage: string | null;
  showToast: (msg: string) => void;
  setTheme: (theme: 'dark' | 'light') => void;
  setSaveMediaToDevice: (enabled: boolean) => void;
  saveMediaFileToDevice: (url: string, filename: string) => void;
  setAccountPrivacy: (privacy: AccountPrivacy) => void;
  signIn: (emailOrUsername: string, displayName?: string) => void;
  signOut: () => void;
  updateProfile: (displayName: string, username: string, bio: string) => void;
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
  createWatchRoom: (input: {
    title: string;
    sourceType: WatchSourceType;
    mediaUrl: string;
    mediaTitle: string;
    controllerMode: ControllerMode;
    invitedUids: string[];
  }) => string;
  sendWatchRoomMessage: (roomId: string, text: string) => void;
  sendWatchRoomReaction: (roomId: string, reaction: string) => void;
  toggleWatchRoomPlay: (roomId: string) => void;
  leaveWatchRoom: (roomId: string) => void;
  resetDemoData: () => void;
}

const RocketContext = createContext<RocketContextValue | null>(null);

export function RocketProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<RocketState>(loadState);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (state.theme === 'light') {
      root.classList.add('light');
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
      root.classList.remove('light');
    }
  }, [state.theme]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota issues when storing large data URLs
    }
  }, [state]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3000);
  };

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

  const maybeAutoSaveChatMedia = (
    att: ChatAttachment | null,
    imageUrl?: string | null,
  ) => {
    if (!state.saveMediaToDevice) return;
    // Exclude voice notes from automatic saving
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

  const value = useMemo<RocketContextValue>(
    () => ({
      ...state,
      toastMessage,
      showToast,
      setTheme: (theme) => setState((s) => ({ ...s, theme })),
      setSaveMediaToDevice: (enabled) => {
        setState((s) => ({ ...s, saveMediaToDevice: enabled }));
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
        let autoApprovedCount = 0;
        setState((s) => {
          const updatedMe: UserProfile = {
            ...s.currentUser,
            accountPrivacy: privacy,
          };
          const pending = privacy === 'public' ? s.incomingRequestIds : [];
          autoApprovedCount = pending.length;
          return {
            ...s,
            currentUser: updatedMe,
            users: { ...s.users, [updatedMe.uid]: updatedMe },
            incomingRequestIds: privacy === 'public' ? [] : s.incomingRequestIds,
            friendIds:
              privacy === 'public'
                ? Array.from(new Set([...s.friendIds, ...pending]))
                : s.friendIds,
          };
        });
        if (privacy === 'public') {
          showToast(
            autoApprovedCount > 0
              ? `Account is now Public · ${autoApprovedCount} pending ${autoApprovedCount === 1 ? 'request' : 'requests'} added`
              : 'Account is now Public — anyone can add you directly',
          );
        } else {
          showToast('Account is now Private — new friends need your approval');
        }
      },
      signIn: (emailOrUsername, displayName) => {
        const clean = emailOrUsername.trim();
        const username = clean.includes('@') ? clean.split('@')[0] : clean || 'orbit_user';
        const nextName = displayName?.trim() || state.currentUser.displayName || username;
        setState((s) => {
          const updatedMe: UserProfile = {
            ...s.currentUser,
            displayName: nextName,
            username: username.toLowerCase().replace(/[^a-z0-9_.]/g, '') || 'orbit_user',
            email: clean.includes('@') ? clean : s.currentUser.email,
          };
          return {
            ...s,
            signedIn: true,
            currentUser: updatedMe,
            users: { ...s.users, [updatedMe.uid]: updatedMe },
          };
        });
      },
      signOut: () => setState((s) => ({ ...s, signedIn: false })),
      updateProfile: (displayName, username, bio) => {
        setState((s) => {
          const updated: UserProfile = {
            ...s.currentUser,
            displayName: displayName.trim() || s.currentUser.displayName,
            username: username.trim().toLowerCase().replace(/[^a-z0-9_.]/g, '') || s.currentUser.username,
            bio: bio.trim().slice(0, 150),
          };
          return {
            ...s,
            currentUser: updated,
            users: { ...s.users, [updated.uid]: updated },
          };
        });
        showToast('Profile updated');
      },
      createPost: (text, imageUrl) => {
        const cleanText = text.trim();
        if (!cleanText && !imageUrl) return;
        const post: Post = {
          postId: `post-${Date.now()}`,
          authorUid: state.currentUser.uid,
          text: cleanText,
          imageUrl,
          createdAt: Date.now(),
          likeCount: 0,
          likedByViewer: false,
          comments: [],
        };
        setState((s) => ({ ...s, posts: [post, ...s.posts] }));
        showToast('Published to your orbit');
      },
      deletePost: (postId) => {
        setState((s) => ({
          ...s,
          posts: s.posts.filter((p) => p.postId !== postId),
          savedPostIds: s.savedPostIds.filter((id) => id !== postId),
        }));
        showToast('Post deleted');
      },
      toggleLikePost: (postId) => {
        setState((s) => ({
          ...s,
          posts: s.posts.map((p) =>
            p.postId === postId
              ? {
                  ...p,
                  likedByViewer: !p.likedByViewer,
                  likeCount: p.likedByViewer ? Math.max(0, p.likeCount - 1) : p.likeCount + 1,
                }
              : p,
          ),
        }));
      },
      addComment: (postId, text) => {
        const clean = text.trim();
        if (!clean) return;
        setState((s) => ({
          ...s,
          posts: s.posts.map((p) =>
            p.postId === postId
              ? {
                  ...p,
                  comments: [
                    ...p.comments,
                    {
                      commentId: `c-${Date.now()}`,
                      authorUid: s.currentUser.uid,
                      text: clean,
                      createdAt: Date.now(),
                    },
                  ],
                }
              : p,
          ),
        }));
      },
      toggleSavePost: (postId) => {
        setState((s) => {
          const exists = s.savedPostIds.includes(postId);
          return {
            ...s,
            savedPostIds: exists
              ? s.savedPostIds.filter((id) => id !== postId)
              : [postId, ...s.savedPostIds],
          };
        });
      },
      createStory: (text, theme, tier, mediaUrl = null) => {
        const story: Story = {
          id: `story-${Date.now()}`,
          authorUid: state.currentUser.uid,
          type: mediaUrl ? 'image' : 'text',
          tier,
          text: text.trim() || null,
          mediaUrl,
          theme,
          createdAt: Date.now(),
          viewedByMe: false,
        };
        setState((s) => ({ ...s, stories: [story, ...s.stories] }));
        showToast('Story added to your orbit');
      },
      markStoryViewed: (storyId) => {
        setState((s) => ({
          ...s,
          stories: s.stories.map((st) => (st.id === storyId ? { ...st, viewedByMe: true } : st)),
        }));
      },
      sendDirectMessage: (conversationId, text, options) => {
        const clean = text.trim();
        if (!clean && !options?.imageUrl && !options?.attachment && !options?.watchInvite) return;
        const att = options?.attachment ?? null;
        const msg: ChatMessage = {
          id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          senderId: state.currentUser.uid,
          text: clean,
          imageUrl: options?.imageUrl ?? null,
          attachment: att,
          watchInvite: options?.watchInvite ?? null,
          replyTo: options?.replyTo ?? null,
          createdAt: Date.now(),
        };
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
          : '📷 Photo';
        setState((s) => ({
          ...s,
          conversations: s.conversations.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  messages: [...c.messages, msg],
                  lastMessage: clean || previewFallback,
                  lastMessageAt: msg.createdAt,
                  unreadCount: 0,
                }
              : c,
          ),
        }));
        maybeAutoSaveChatMedia(att, options?.imageUrl);
      },
      reactToMessage: (chatId, isGroup, messageId, emoji) => {
        const updater = (messages: ChatMessage[]) =>
          messages.map((m) => {
            if (m.id !== messageId) return m;
            const current = { ...(m.reactions || {}) };
            if (current[state.currentUser.uid] === emoji) {
              delete current[state.currentUser.uid];
            } else {
              current[state.currentUser.uid] = emoji;
            }
            return { ...m, reactions: current };
          });

        setState((s) =>
          isGroup
            ? {
                ...s,
                groups: s.groups.map((g) => (g.id === chatId ? { ...g, messages: updater(g.messages) } : g)),
              }
            : {
                ...s,
                conversations: s.conversations.map((c) =>
                  c.id === chatId ? { ...c, messages: updater(c.messages) } : c,
                ),
              },
        );
      },
      deleteMessage: (chatId, isGroup, messageId) => {
        const updater = (messages: ChatMessage[]) =>
          messages.map((m) =>
            m.id === messageId
              ? { ...m, deleted: true, text: 'This message was deleted', imageUrl: null, attachment: null }
              : m,
          );

        setState((s) =>
          isGroup
            ? {
                ...s,
                groups: s.groups.map((g) => (g.id === chatId ? { ...g, messages: updater(g.messages) } : g)),
              }
            : {
                ...s,
                conversations: s.conversations.map((c) =>
                  c.id === chatId ? { ...c, messages: updater(c.messages) } : c,
                ),
              },
        );
      },
      openOrCreateConversation: (otherUid) => {
        const existing = state.conversations.find((c) => c.otherUid === otherUid);
        if (existing) {
          setState((s) => ({
            ...s,
            chatPrefs: {
              ...s.chatPrefs,
              [existing.id]: { ...s.chatPrefs[existing.id], deleted: false, archived: false },
            },
            conversations: s.conversations.map((c) =>
              c.id === existing.id ? { ...c, unreadCount: 0 } : c,
            ),
          }));
          return existing.id;
        }
        const id = `conv-${otherUid}-${Date.now()}`;
        const created: Conversation = {
          id,
          otherUid,
          messages: [],
          lastMessage: '',
          lastMessageAt: Date.now(),
          unreadCount: 0,
        };
        setState((s) => ({ ...s, conversations: [created, ...s.conversations] }));
        return id;
      },
      createGroup: (name, description, memberIds) => {
        const id = `group-${Date.now()}`;
        const members = Array.from(new Set([state.currentUser.uid, ...memberIds]));
        const group: GroupChat = {
          id,
          name: name.trim(),
          description: description.trim(),
          memberIds: members,
          adminId: state.currentUser.uid,
          messages: [
            {
              id: `gm-${Date.now()}`,
              senderId: state.currentUser.uid,
              text: `Created group "${name.trim()}"`,
              createdAt: Date.now(),
            },
          ],
          lastMessage: `Group created`,
          lastMessageAt: Date.now(),
        };
        setState((s) => ({ ...s, groups: [group, ...s.groups] }));
        showToast(`Created ${group.name}`);
        return id;
      },
      sendGroupMessage: (groupId, text, options) => {
        const clean = text.trim();
        if (!clean && !options?.imageUrl && !options?.attachment && !options?.watchInvite) return;
        const att = options?.attachment ?? null;
        const msg: ChatMessage = {
          id: `gm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          senderId: state.currentUser.uid,
          text: clean,
          imageUrl: options?.imageUrl ?? null,
          attachment: att,
          watchInvite: options?.watchInvite ?? null,
          replyTo: options?.replyTo ?? null,
          createdAt: Date.now(),
        };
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
          : '📷 Photo';
        setState((s) => ({
          ...s,
          groups: s.groups.map((g) =>
            g.id === groupId
              ? {
                  ...g,
                  messages: [...g.messages, msg],
                  lastMessage: `${s.currentUser.displayName.split(' ')[0]}: ${clean || previewFallback}`,
                  lastMessageAt: msg.createdAt,
                }
              : g,
          ),
        }));
        maybeAutoSaveChatMedia(att, options?.imageUrl);
      },
      updateChatPref: (chatId, patch) => {
        setState((s) => ({
          ...s,
          chatPrefs: {
            ...s.chatPrefs,
            [chatId]: { ...(s.chatPrefs[chatId] || {}), ...patch },
          },
        }));
      },
      acceptFriendRequest: (uid) => {
        setState((s) => ({
          ...s,
          incomingRequestIds: s.incomingRequestIds.filter((id) => id !== uid),
          outgoingRequestIds: s.outgoingRequestIds.filter((id) => id !== uid),
          friendIds: Array.from(new Set([...s.friendIds, uid])),
        }));
        showToast('Friend request accepted');
      },
      declineFriendRequest: (uid) => {
        setState((s) => ({
          ...s,
          incomingRequestIds: s.incomingRequestIds.filter((id) => id !== uid),
        }));
      },
      addFriend: (uid) => {
        const target = state.users[uid];
        const isTargetPrivate = target?.accountPrivacy === 'private';
        const alreadyRequestedMe = state.incomingRequestIds.includes(uid);

        if (isTargetPrivate && !alreadyRequestedMe) {
          setState((s) => ({
            ...s,
            outgoingRequestIds: Array.from(new Set([...s.outgoingRequestIds, uid])),
          }));
          showToast(`Friend request sent to ${target?.displayName || 'user'}`);
          return;
        }

        setState((s) => ({
          ...s,
          friendIds: Array.from(new Set([...s.friendIds, uid])),
          incomingRequestIds: s.incomingRequestIds.filter((id) => id !== uid),
          outgoingRequestIds: s.outgoingRequestIds.filter((id) => id !== uid),
        }));
        showToast(
          target
            ? `You and ${target.displayName} are now friends!`
            : 'Added to your orbit',
        );
      },
      cancelFriendRequest: (uid) => {
        setState((s) => ({
          ...s,
          outgoingRequestIds: s.outgoingRequestIds.filter((id) => id !== uid),
        }));
        showToast('Friend request cancelled');
      },
      removeFriend: (uid) => {
        setState((s) => ({
          ...s,
          friendIds: s.friendIds.filter((id) => id !== uid),
          closeFriendIds: s.closeFriendIds.filter((id) => id !== uid),
          outgoingRequestIds: s.outgoingRequestIds.filter((id) => id !== uid),
        }));
        showToast('Removed from friends');
      },
      toggleCloseFriend: (uid) => {
        setState((s) => {
          const exists = s.closeFriendIds.includes(uid);
          return {
            ...s,
            closeFriendIds: exists
              ? s.closeFriendIds.filter((id) => id !== uid)
              : [...s.closeFriendIds, uid],
          };
        });
      },
      createWatchRoom: ({ title, sourceType, mediaUrl, mediaTitle, controllerMode, invitedUids }) => {
        const id = `room-${Date.now()}`;
        const room: WatchRoom = {
          id,
          title,
          hostUid: state.currentUser.uid,
          sourceType,
          mediaUrl,
          mediaTitle,
          controllerMode,
          isPlaying: true,
          currentTime: 0,
          participantUids: [state.currentUser.uid, ...invitedUids],
          invitedUids,
          createdAt: Date.now(),
          messages: [
            {
              id: `wm-${Date.now()}`,
              senderUid: state.currentUser.uid,
              senderName: state.currentUser.displayName,
              type: 'system',
              text: `Started "${title}"`,
              createdAt: Date.now(),
            },
          ],
        };
        setState((s) => ({ ...s, watchRooms: [room, ...s.watchRooms] }));
        return id;
      },
      sendWatchRoomMessage: (roomId, text) => {
        const clean = text.trim();
        if (!clean) return;
        setState((s) => ({
          ...s,
          watchRooms: s.watchRooms.map((r) =>
            r.id === roomId
              ? {
                  ...r,
                  messages: [
                    ...r.messages,
                    {
                      id: `wm-${Date.now()}`,
                      senderUid: s.currentUser.uid,
                      senderName: s.currentUser.displayName,
                      type: 'text',
                      text: clean,
                      createdAt: Date.now(),
                    },
                  ],
                }
              : r,
          ),
        }));
      },
      sendWatchRoomReaction: (roomId, reaction) => {
        setState((s) => ({
          ...s,
          watchRooms: s.watchRooms.map((r) =>
            r.id === roomId
              ? {
                  ...r,
                  messages: [
                    ...r.messages,
                    {
                      id: `wr-${Date.now()}`,
                      senderUid: s.currentUser.uid,
                      senderName: s.currentUser.displayName,
                      type: 'reaction',
                      reaction,
                      createdAt: Date.now(),
                    },
                  ],
                }
              : r,
          ),
        }));
      },
      toggleWatchRoomPlay: (roomId) => {
        setState((s) => ({
          ...s,
          watchRooms: s.watchRooms.map((r) =>
            r.id === roomId ? { ...r, isPlaying: !r.isPlaying } : r,
          ),
        }));
      },
      leaveWatchRoom: (roomId) => {
        setState((s) => ({
          ...s,
          watchRooms: s.watchRooms.filter((r) => r.id !== roomId || r.hostUid !== s.currentUser.uid),
        }));
      },
      resetDemoData: () => {
        localStorage.removeItem(STORAGE_KEY);
        setState(createInitialState());
        showToast('Orbit demo data reset');
      },
    }),
    [state, toastMessage],
  );

  return <RocketContext.Provider value={value}>{children}</RocketContext.Provider>;
}

export function useRocket() {
  const ctx = useContext(RocketContext);
  if (!ctx) throw new Error('useRocket must be used inside RocketProvider');
  return ctx;
}
