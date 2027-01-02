import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BarChart3,
  BellOff,
  Check,
  CheckCheck,
  Copy,
  Download,
  Edit3,
  Eye,
  File as FileIcon,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Mic,
  MoreVertical,
  Music,
  Paperclip,
  Pause,
  Phone,
  PhoneCall,
  PhoneMissed,
  PhoneOff,
  Pin,
  Play,
  PlayCircle,
  Plus,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { apiUrl } from '../config';
import { getIdTokenOrNull } from '../firebase';
import { MediaCleanupCategory, uploadMediaFile } from '../media-upload';
import { setNativeSecureScreen } from '../native-security';
import { useRocket } from '../store';
import { useTogether } from '../together-client';
import {
  ChatAttachment,
  ChatAttachmentKind,
  ChatMessage,
  ChatPoll,
  Conversation,
  formatCallDurationText,
  formatChatDateDivider,
  formatChatTime,
  formatFileSize,
  formatLastSeen,
  formatMessageClockTime,
  formatPlaybackTime,
  GroupChat,
  isSameCalendarDay,
  parseCallLogMessageText,
  ReplyPreview,
  WATCH_SOURCE_CONFIG,
} from '../types';
import { ModalShell, RocketAvatar, RocketBrand } from '../components/ui';
import { VoiceMessagePlayer } from '../components/VoiceMessagePlayer';
import {
  ChatPollCard,
  formatPollMarkerText,
  parsePollMarker,
} from '../components/ChatPollCard';

type FilterType = 'all' | 'unread' | 'direct' | 'groups';

type UnifiedChatItem =
  | { kind: 'group'; group: GroupChat; sortTime: number }
  | { kind: 'conversation'; conversation: Conversation; sortTime: number };

const QUICK_REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🔥'];
const MAX_CHAT_FILE_BYTES = 50 * 1024 * 1024;

function getFileExtension(name: string): string {
  const parts = name.split('.');
  return parts.length > 1 ? parts[parts.length - 1].toUpperCase().slice(0, 6) : 'FILE';
}

function getFileBadgeVisual(name: string, mimeType: string) {
  const ext = getFileExtension(name).toLowerCase();
  if (ext === 'pdf') return { icon: FileText, color: '#EF4444' };
  if (['doc', 'docx', 'rtf', 'txt', 'md'].includes(ext)) return { icon: FileText, color: '#3B82F6' };
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return { icon: FileSpreadsheet, color: '#10B981' };
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return { icon: FileArchive, color: '#F59E0B' };
  if (['js', 'ts', 'tsx', 'jsx', 'py', 'json', 'html', 'css', 'java', 'cpp', 'c', 'sh', 'yaml', 'yml'].includes(ext)) {
    return { icon: FileCode, color: '#A855F7' };
  }
  if (mimeType.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a'].includes(ext)) {
    return { icon: Music, color: '#EC4899' };
  }
  return { icon: FileIcon, color: '#38BDF8' };
}

async function uploadChatFile(
  file: File,
  onProgress?: (pct: number) => void,
  category?: MediaCleanupCategory,
): Promise<ChatAttachment> {
  const uploaded = await uploadMediaFile(file, {
    onProgress,
    compressImage: file.type.startsWith('image/'),
    maxBytes: MAX_CHAT_FILE_BYTES,
    category,
  });
  const kind: ChatAttachmentKind =
    uploaded.kind === 'image' ||
    uploaded.kind === 'video' ||
    uploaded.kind === 'audio'
      ? uploaded.kind
      : 'file';
  return {
    id: uploaded.id,
    name: uploaded.name,
    mimeType: uploaded.mimeType,
    size: uploaded.size,
    kind,
    url: uploaded.url,
    downloadUrl: uploaded.downloadUrl,
  };
}

export function ChatsScreen({
  initialActiveChat,
  onClearInitialChat,
  onActiveChatChange,
  onActiveChatTargetChange,
  onOpenFriends,
  onOpenProfile,
  onJoinWatchParty,
  backHandlerRef,
}: {
  initialActiveChat: { id: string; isGroup: boolean } | null;
  onClearInitialChat: () => void;
  onActiveChatChange?: (open: boolean) => void;
  onActiveChatTargetChange?: (target: { id: string; isGroup: boolean } | null) => void;
  onOpenFriends: () => void;
  onOpenProfile: () => void;
  onJoinWatchParty?: (roomId: string, code: string) => void;
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const {
    currentUser,
    users,
    friendIds,
    conversations,
    groups,
    chatPrefs,
    typingByChat,
    sendDirectMessage,
    markViewOnceOpened,
    sendGroupMessage,
    reactToMessage,
    editMessage,
    deleteMessage,
    deleteMessageForMe,
    setTyping,
    createGroup,
    updateChatPref,
    saveMediaFileToDevice,
    setActiveChatTarget,
    showToast,
  } = useRocket();

  const [activeFilter, setActiveFilter] = useState<FilterType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchivedView, setShowArchivedView] = useState(false);
  const {
    startCall,
    activeCall,
    expandIncomingCall,
    declineCall,
    isIncomingSilenced,
  } = useTogether();
  const [activeChat, setActiveChat] = useState<{ id: string; isGroup: boolean } | null>(
    initialActiveChat,
  );
  const [menuChatId, setMenuChatId] = useState<string | null>(null);

  useEffect(() => {
    setActiveChatTarget(activeChat);
    onActiveChatChange?.(Boolean(activeChat));
    onActiveChatTargetChange?.(activeChat);
    return () => {
      setActiveChatTarget(null);
      onActiveChatChange?.(false);
      onActiveChatTargetChange?.(null);
    };
  }, [activeChat, setActiveChatTarget, onActiveChatChange, onActiveChatTargetChange]);

  // Create group modal
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  // Chat composer
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ReplyPreview | null>(null);
  const [editingMsg, setEditingMsg] = useState<{ id: string; text: string } | null>(null);
  const [actionMsg, setActionMsg] = useState<ChatMessage | null>(null);
  const [actionChatId, setActionChatId] = useState<string | null>(null);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const [stickyDateLabel, setStickyDateLabel] = useState<string | null>(null);
  const [showStickyDate, setShowStickyDate] = useState(false);
  const [swipeDrag, setSwipeDrag] = useState<{ id: string; dx: number } | null>(null);
  const swipeStateRef = useRef<{
    id: string;
    msg: ChatMessage;
    senderName: string;
    startX: number;
    startY: number;
    dx: number;
    locked: 'none' | 'horizontal' | 'vertical';
    hapticFired: boolean;
  } | null>(null);
  const msgLongPressRef = useRef<number | null>(null);
  const chatLongPressRef = useRef<{ timer: number; startX: number; startY: number } | null>(null);
  const stickyHideTimerRef = useRef<number | null>(null);
  const typingIdleTimerRef = useRef<number | null>(null);
  const lastTypingChatRef = useRef<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [viewOnceEnabled, setViewOnceEnabled] = useState(false);
  const [activeViewOnce, setActiveViewOnce] = useState<{
    msgId: string;
    convId: string;
    url: string;
    isVideo: boolean;
  } | null>(null);
  const [viewOnceShielded, setViewOnceShielded] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  // Chat polls state
  const [pollsById, setPollsById] = useState<Record<string, ChatPoll>>({});
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollAllowMultiple, setPollAllowMultiple] = useState(false);
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [viewportBox, setViewportBox] = useState<{ top: number; height: number; keyboardOpen: boolean }>(() => ({
    top: 0,
    height: typeof window !== 'undefined' ? window.innerHeight : 700,
    keyboardOpen: false,
  }));
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const forceScrollBottomRef = useRef(true);
  const isNearBottomRef = useRef(true);

  const scrollMessagesToBottom = (behavior: ScrollBehavior = 'auto') => {
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    if (behavior === 'smooth') {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
    } else {
      scroller.scrollTop = scroller.scrollHeight;
    }
  };

  const keepComposerFocused = () => {
    const el = composerRef.current;
    if (!el || el.disabled) return;
    el.focus({ preventScroll: true });
    window.requestAnimationFrame(() => {
      if (document.activeElement !== el && !el.disabled) {
        el.focus({ preventScroll: true });
      }
    });
  };

  // Sync open chat layout to the visual viewport so mobile keyboard keeps header + latest messages + composer aligned (Instagram-style)
  useEffect(() => {
    if (!activeChat) return;

    const prevOverflow = document.body.style.overflow;
    const prevOverflowX = document.documentElement.style.overflowX;
    const prevOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflowX = 'hidden';
    document.body.style.overscrollBehavior = 'none';

    let lastHeight = window.visualViewport ? Math.round(window.visualViewport.height) : window.innerHeight;
    let rafId: number | null = null;
    const updateViewport = () => {
      const vv = window.visualViewport;
      const layoutHeight = window.innerHeight;
      const nextHeight = vv ? Math.round(vv.height) : layoutHeight;
      const nextTop = vv ? Math.round(vv.offsetTop) : 0;
      const keyboardOpen = layoutHeight - nextHeight > 110;
      setViewportBox((prev) =>
        prev.top === nextTop && prev.height === nextHeight && prev.keyboardOpen === keyboardOpen
          ? prev
          : { top: nextTop, height: nextHeight, keyboardOpen },
      );
      const heightChanged = nextHeight !== lastHeight;
      lastHeight = nextHeight;
      if (heightChanged && (forceScrollBottomRef.current || isNearBottomRef.current)) {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          scrollMessagesToBottom('auto');
        });
      }
    };

    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewport);
    window.addEventListener('resize', updateViewport);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      document.body.style.overflow = prevOverflow;
      document.documentElement.style.overflowX = prevOverflowX;
      document.body.style.overscrollBehavior = prevOverscroll;
      vv?.removeEventListener('resize', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, [activeChat]);

  const activeThreadMessages = useMemo(() => {
    if (!activeChat) return [];
    if (activeChat.isGroup) {
      return groups.find((g) => g.id === activeChat.id)?.messages || [];
    }
    return conversations.find((c) => c.id === activeChat.id)?.messages || [];
  }, [activeChat, groups, conversations]);

  const activeLastMessage =
    activeThreadMessages.length > 0
      ? activeThreadMessages[activeThreadMessages.length - 1]
      : null;
  const activeLastMessageKey = activeLastMessage
    ? `${activeThreadMessages.length}:${activeLastMessage.id}:${activeLastMessage.senderId}`
    : `${activeThreadMessages.length}`;

  useLayoutEffect(() => {
    if (!activeChat) return;
    forceScrollBottomRef.current = true;
    isNearBottomRef.current = true;
    scrollMessagesToBottom('auto');
    const raf = window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
    return () => window.cancelAnimationFrame(raf);
  }, [activeChat?.id, activeChat?.isGroup]);

  useLayoutEffect(() => {
    if (!activeChat || activeThreadMessages.length === 0) return;
    const isFromMe = activeLastMessage?.senderId === currentUser.uid;
    if (isFromMe || forceScrollBottomRef.current || isNearBottomRef.current) {
      forceScrollBottomRef.current = false;
      const raf = window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
      return () => {
        window.cancelAnimationFrame(raf);
      };
    }
  }, [activeChat?.id, activeLastMessageKey, activeLastMessage?.senderId, currentUser.uid]);

  // Keep latest messages pinned above composer when images load or message height grows while already near bottom
  useEffect(() => {
    if (!activeChat || typeof ResizeObserver === 'undefined') return;
    const content = messagesContentRef.current;
    if (!content) return;

    let rafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (!forceScrollBottomRef.current && !isNearBottomRef.current) return;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        scrollMessagesToBottom('auto');
      });
    });
    ro.observe(content);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [activeChat?.id, activeChat?.isGroup]);

  // Voice note recorder state
  const [isRecording, setIsRecording] = useState(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(() => Array(20).fill(0.18));
  const [sendingVoice, setSendingVoice] = useState(false);
  const [voiceReactionTarget, setVoiceReactionTarget] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const waveformSamplesRef = useRef<number[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const levelIntervalRef = useRef<number | null>(null);
  const recordingSecRef = useRef(0);
  const isRecordingPausedRef = useRef(false);
  const recorderActionRef = useRef<'send' | 'cancel'>('cancel');
  const isVoiceReactionRef = useRef(false);

  const cleanupVoiceRecorder = () => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (levelIntervalRef.current !== null) {
      window.clearInterval(levelIntervalRef.current);
      levelIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setIsRecording(false);
    setIsRecordingPaused(false);
    isRecordingPausedRef.current = false;
    setRecordingSec(0);
    recordingSecRef.current = 0;
    setVoiceReactionTarget(null);
    isVoiceReactionRef.current = false;
  };

  useEffect(() => {
    return () => {
      recorderActionRef.current = 'cancel';
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupVoiceRecorder();
    };
  }, []);

  React.useEffect(() => {
    if (initialActiveChat) {
      setActiveChat(initialActiveChat);
      onClearInitialChat();
    }
  }, [initialActiveChat, onClearInitialChat]);

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (activeViewOnce) {
        markViewOnceOpened(activeViewOnce.convId, activeViewOnce.msgId, activeViewOnce.url);
        setActiveViewOnce(null);
        return true;
      }
      if (lightboxImageUrl) {
        setLightboxImageUrl(null);
        return true;
      }
      if (pollModalOpen) {
        setPollModalOpen(false);
        return true;
      }
      if (createGroupOpen) {
        setCreateGroupOpen(false);
        return true;
      }
      if (actionMsg) {
        setActionMsg(null);
        return true;
      }
      if (actionChatId) {
        setActionChatId(null);
        return true;
      }
      if (editingMsg) {
        setEditingMsg(null);
        setDraft('');
        return true;
      }
      if (menuChatId) {
        setMenuChatId(null);
        return true;
      }
      if (reactionTargetId) {
        setReactionTargetId(null);
        return true;
      }
      if (replyTo) {
        setReplyTo(null);
        return true;
      }
      if (activeChat) {
        if (isRecording) {
          recorderActionRef.current = 'cancel';
          try {
            mediaRecorderRef.current?.stop();
          } catch {
            cleanupVoiceRecorder();
          }
        }
        setActiveChat(null);
        setPendingFiles([]);
        setViewOnceEnabled(false);
        return true;
      }
      if (showArchivedView) {
        setShowArchivedView(false);
        return true;
      }
      return false;
    };
    return () => {
      backHandlerRef.current = null;
    };
  }, [
    backHandlerRef,
    activeViewOnce,
    markViewOnceOpened,
    lightboxImageUrl,
    pollModalOpen,
    createGroupOpen,
    actionMsg,
    actionChatId,
    editingMsg,
    menuChatId,
    reactionTargetId,
    replyTo,
    activeChat,
    isRecording,
    showArchivedView,
  ]);

  // Clear typing status on chat leave/hide/unmount
  useEffect(() => {
    const prevChatId = lastTypingChatRef.current;
    const nextChatId = activeChat && !activeChat.isGroup ? activeChat.id : null;
    if (prevChatId && prevChatId !== nextChatId) {
      setTyping(prevChatId, false);
    }
    lastTypingChatRef.current = nextChatId;
    setEditingMsg(null);
    setActionMsg(null);
    setStickyDateLabel(null);
    setShowStickyDate(false);
    setViewOnceEnabled(false);
    setActiveViewOnce(null);
    setPollModalOpen(false);
  }, [activeChat, setTyping]);

  // Fetch polls for the active chat and subscribe to real-time poll vote broadcasts
  useEffect(() => {
    const chatId = activeChat?.id;
    if (!chatId) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getIdTokenOrNull();
        if (!token || cancelled) return;
        const resp = await fetch(apiUrl(`/api/chats/polls/${encodeURIComponent(chatId)}`), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as { polls?: ChatPoll[] };
        if (Array.isArray(data.polls) && !cancelled) {
          setPollsById((prev) => {
            const next = { ...prev };
            for (const p of data.polls!) next[p.id] = p;
            return next;
          });
        }
      } catch {
        // non-fatal
      }
    })();

    const onPollUpdate = (ev: Event) => {
      const poll = (ev as CustomEvent<ChatPoll>).detail;
      if (!poll?.id || poll.chatId !== chatId) return;
      setPollsById((prev) => ({ ...prev, [poll.id]: poll }));
    };
    window.addEventListener('rocket:poll-update', onPollUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener('rocket:poll-update', onPollUpdate);
    };
  }, [activeChat?.id]);

  // Protect View-Once media against screenshots, screen recording, printing & app-switcher captures
  useEffect(() => {
    if (!activeViewOnce) {
      setViewOnceShielded(false);
      setNativeSecureScreen(false);
      return;
    }

    setNativeSecureScreen(true);
    setViewOnceShielded(false);

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        markViewOnceOpened(activeViewOnce.convId, activeViewOnce.msgId, activeViewOnce.url);
        setActiveViewOnce(null);
        return;
      }
      const key = ev.key.toLowerCase();
      const isPrintScreen = ev.key === 'PrintScreen' || key === 'printscreen';
      const isMacShot = ev.metaKey && ev.shiftKey && ['3', '4', '5'].includes(ev.key);
      const isWinSnip = ev.metaKey && ev.shiftKey && key === 's';
      const isSaveOrPrint = (ev.ctrlKey || ev.metaKey) && (key === 'p' || key === 's');
      if (isPrintScreen || isMacShot || isWinSnip || isSaveOrPrint) {
        ev.preventDefault();
        ev.stopPropagation();
        setViewOnceShielded(true);
        if (isPrintScreen && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText('').catch(() => undefined);
        }
        showToast('Screenshots are blocked for View-Once media.');
      }
    };

    const onBlur = () => setViewOnceShielded(true);
    const onFocus = () => setViewOnceShielded(false);
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        setViewOnceShielded(true);
      } else {
        setViewOnceShielded(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      setNativeSecureScreen(false);
    };
  }, [activeViewOnce, markViewOnceOpened, showToast]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden' && lastTypingChatRef.current) {
        setTyping(lastTypingChatRef.current, false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (typingIdleTimerRef.current !== null) window.clearTimeout(typingIdleTimerRef.current);
      if (stickyHideTimerRef.current !== null) window.clearTimeout(stickyHideTimerRef.current);
      if (msgLongPressRef.current !== null) window.clearTimeout(msgLongPressRef.current);
      if (chatLongPressRef.current !== null) window.clearTimeout(chatLongPressRef.current.timer);
      if (lastTypingChatRef.current) setTyping(lastTypingChatRef.current, false);
    };
  }, [setTyping]);

  const archivedCount = useMemo(() => {
    let count = 0;
    for (const c of conversations) {
      if (chatPrefs[c.id]?.archived && !chatPrefs[c.id]?.deleted) count += 1;
    }
    for (const g of groups) {
      if (chatPrefs[g.id]?.archived && !chatPrefs[g.id]?.deleted) count += 1;
    }
    return count;
  }, [conversations, groups, chatPrefs]);

  const visibleDirectCount = useMemo(
    () => conversations.filter((c) => !chatPrefs[c.id]?.deleted && !chatPrefs[c.id]?.archived).length,
    [conversations, chatPrefs],
  );
  const visibleGroupCount = useMemo(
    () => groups.filter((g) => !chatPrefs[g.id]?.deleted && !chatPrefs[g.id]?.archived).length,
    [groups, chatPrefs],
  );
  const visibleUnreadCount = useMemo(() => {
    let count = 0;
    for (const c of conversations) {
      if (!chatPrefs[c.id]?.deleted && !chatPrefs[c.id]?.archived && c.unreadCount > 0) count += 1;
    }
    for (const g of groups) {
      if (!chatPrefs[g.id]?.deleted && !chatPrefs[g.id]?.archived && (g.unreadCount || 0) > 0) count += 1;
    }
    return count;
  }, [conversations, groups, chatPrefs]);
  const totalVisibleCount = visibleDirectCount + visibleGroupCount;

  const listItems = useMemo(() => {
    const pinned: UnifiedChatItem[] = [];
    const regular: UnifiedChatItem[] = [];

    const includeArchived = showArchivedView;

    if (
      activeFilter === 'all' ||
      activeFilter === 'unread' ||
      activeFilter === 'groups' ||
      includeArchived
    ) {
      for (const group of groups) {
        const pref = chatPrefs[group.id];
        if (pref?.deleted) continue;
        if (Boolean(pref?.archived) !== includeArchived) continue;
        if (activeFilter === 'unread' && !includeArchived && !(group.unreadCount && group.unreadCount > 0)) {
          continue;
        }
        const item: UnifiedChatItem = { kind: 'group', group, sortTime: group.lastMessageAt };
        if (pref?.pinned && !includeArchived) pinned.push(item);
        else regular.push(item);
      }
    }

    if (
      activeFilter === 'all' ||
      activeFilter === 'unread' ||
      activeFilter === 'direct' ||
      includeArchived
    ) {
      for (const conversation of conversations) {
        const pref = chatPrefs[conversation.id];
        if (pref?.deleted) continue;
        if (Boolean(pref?.archived) !== includeArchived) continue;
        if (activeFilter === 'unread' && !includeArchived && !(conversation.unreadCount > 0)) {
          continue;
        }
        const item: UnifiedChatItem = {
          kind: 'conversation',
          conversation,
          sortTime: conversation.lastMessageAt,
        };
        if (pref?.pinned && !includeArchived) pinned.push(item);
        else regular.push(item);
      }
    }

    pinned.sort((a, b) => b.sortTime - a.sortTime);
    regular.sort((a, b) => b.sortTime - a.sortTime);
    const merged = [...pinned, ...regular];

    const clean = searchQuery.trim().toLowerCase();
    if (!clean) return merged;
    return merged.filter((item) => {
      if (item.kind === 'group') {
        return item.group.name.toLowerCase().includes(clean);
      }
      const u = users[item.conversation.otherUid];
      if (!u) return false;
      return (
        u.displayName.toLowerCase().includes(clean) || u.username.toLowerCase().includes(clean)
      );
    });
  }, [activeFilter, groups, conversations, chatPrefs, showArchivedView, searchQuery, users]);

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) return;
    const id = createGroup(groupName, groupDesc, selectedMemberIds);
    setGroupName('');
    setGroupDesc('');
    setSelectedMemberIds([]);
    setCreateGroupOpen(false);
    setActiveChat({ id, isGroup: true });
  };

  // Active Chat Thread View
  if (activeChat) {
    const conv = !activeChat.isGroup
      ? conversations.find((c) => c.id === activeChat.id)
      : undefined;
    const grp = activeChat.isGroup ? groups.find((g) => g.id === activeChat.id) : undefined;
    const otherUser = conv ? users[conv.otherUid] : undefined;
    const messages: ChatMessage[] = conv ? conv.messages : grp ? grp.messages : [];
    const title = grp ? grp.name : otherUser?.displayName || 'Conversation';
    const isOtherTyping = Boolean(!grp && activeChat && typingByChat[activeChat.id]);
    const isOtherFriend = Boolean(otherUser && friendIds.includes(otherUser.uid));
    const subtitle = grp
      ? `${grp.memberIds.length} members`
      : isOtherTyping
        ? 'typing...'
        : isOtherFriend
          ? otherUser?.online
            ? 'Online'
            : formatLastSeen(otherUser?.lastSeen)
          : otherUser?.username
            ? `@${otherUser.username}`
            : '';

    const buildReplyPreview = (msg: ChatMessage, senderName: string): ReplyPreview => {
      let type: ReplyPreview['type'] = 'text';
      if (msg.imageUrl) type = 'image';
      else if (msg.attachment) type = 'file';
      return {
        messageId: msg.id,
        senderName,
        senderId: msg.senderId,
        type,
        text: (
          msg.text ||
          (msg.imageUrl
            ? '📷 Photo'
            : msg.attachment?.isVoiceNote
              ? 'Voice message'
              : msg.attachment?.name || 'Attachment')
        ).slice(0, 200),
      };
    };

    const clearMsgLongPress = () => {
      if (msgLongPressRef.current !== null) {
        window.clearTimeout(msgLongPressRef.current);
        msgLongPressRef.current = null;
      }
    };

    const updateStickyDateFromScroll = () => {
      const scroller = messagesScrollRef.current;
      if (!scroller) return;
      const topY = scroller.getBoundingClientRect().top + 12;
      const nodes = scroller.querySelectorAll<HTMLElement>('[data-msg-ts]');
      for (let i = 0; i < nodes.length; i += 1) {
        const rect = nodes[i].getBoundingClientRect();
        if (rect.bottom > topY) {
          const ts = Number(nodes[i].dataset.msgTs || 0);
          if (ts > 0) {
            setStickyDateLabel(formatChatDateDivider(ts));
          }
          break;
        }
      }
      setShowStickyDate(true);
      if (stickyHideTimerRef.current !== null) window.clearTimeout(stickyHideTimerRef.current);
      stickyHideTimerRef.current = window.setTimeout(() => setShowStickyDate(false), 1600);
    };

    const stageFiles = (incoming: FileList | File[]) => {
      const arr = Array.from(incoming);
      if (arr.length === 0) return;
      const accepted: File[] = [];
      for (const f of arr) {
        if (f.size === 0) {
          showToast(`Skipped empty file: ${f.name}`);
          continue;
        }
        if (f.size > MAX_CHAT_FILE_BYTES) {
          showToast(`${f.name} exceeds the 50 MB limit.`);
          continue;
        }
        accepted.push(f);
      }
      if (accepted.length > 0) {
        setPendingFiles((prev) => [...prev, ...accepted].slice(0, 10));
      }
    };

    const handleSend = async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (uploadingFiles) return;
      const hasText = Boolean(draft.trim());
      const hasFiles = pendingFiles.length > 0;
      if (!hasText && !hasFiles) return;

      const sendFn = activeChat.isGroup ? sendGroupMessage : sendDirectMessage;

      if (editingMsg && !hasFiles) {
        const nextText = draft.trim();
        if (nextText && nextText !== editingMsg.text) {
          editMessage(activeChat.id, activeChat.isGroup, editingMsg.id, nextText);
        }
        setEditingMsg(null);
        setDraft('');
        if (!activeChat.isGroup) setTyping(activeChat.id, false);
        if (composerRef.current) composerRef.current.style.height = '40px';
        return;
      }

      if (!hasFiles) {
        forceScrollBottomRef.current = true;
        isNearBottomRef.current = true;
        sendFn(activeChat.id, draft, { replyTo });
        setDraft('');
        setReplyTo(null);
        if (!activeChat.isGroup) setTyping(activeChat.id, false);
        if (composerRef.current) {
          composerRef.current.style.height = '40px';
        }
        keepComposerFocused();
        window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
        return;
      }

      setUploadingFiles(true);
      setUploadProgress(0);
      const filesToSend = [...pendingFiles];
      const caption = draft.trim();
      const currentReply = replyTo;
      const isSelfDm = !activeChat.isGroup && activeChat.id === `${currentUser.uid}_${currentUser.uid}`;
      const wantsViewOnce = viewOnceEnabled && !activeChat.isGroup && !isSelfDm;

      try {
        for (let i = 0; i < filesToSend.length; i += 1) {
          const file = filesToSend[i];
          const isVisualMedia = file.type.startsWith('image/') || file.type.startsWith('video/');
          const sendAsViewOnce = wantsViewOnce && isVisualMedia;
          const attachment = await uploadChatFile(
            file,
            (pct) => {
              const overall = Math.round(((i + pct / 100) / filesToSend.length) * 100);
              setUploadProgress(overall);
            },
            sendAsViewOnce ? 'view_once' : 'chat',
          );
          if (!activeChat.isGroup) {
            sendDirectMessage(activeChat.id, i === 0 ? caption : '', {
              attachment,
              replyTo: i === 0 ? currentReply : null,
              viewOnce: sendAsViewOnce,
            });
          } else {
            sendFn(activeChat.id, i === 0 ? caption : '', {
              attachment,
              replyTo: i === 0 ? currentReply : null,
            });
          }
        }
        forceScrollBottomRef.current = true;
        isNearBottomRef.current = true;
        setDraft('');
        setPendingFiles([]);
        setViewOnceEnabled(false);
        setReplyTo(null);
        if (composerRef.current) {
          composerRef.current.style.height = '40px';
        }
        keepComposerFocused();
        window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to send file.');
      } finally {
        setUploadingFiles(false);
        setUploadProgress(0);
      }
    };

    const handleCreatePoll = async (e: React.FormEvent) => {
      e.preventDefault();
      if (creatingPoll) return;
      const question = pollQuestion.trim();
      const cleanedOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
      if (!question) {
        showToast('Enter a poll question.');
        return;
      }
      if (cleanedOpts.length < 2) {
        showToast('Add at least 2 poll options.');
        return;
      }
      setCreatingPoll(true);
      try {
        const token = await getIdTokenOrNull();
        if (!token) {
          showToast('Please sign in to create a poll.');
          return;
        }
        const resp = await fetch(apiUrl('/api/chats/polls'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            chatId: activeChat.id,
            isGroup: activeChat.isGroup,
            question,
            options: cleanedOpts,
            allowMultiple: pollAllowMultiple,
            creatorName: currentUser.displayName || currentUser.username || 'Friend',
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as { poll?: ChatPoll; error?: string };
        if (!resp.ok || !data.poll) {
          showToast(data.error || 'Could not create poll.');
          return;
        }
        setPollsById((prev) => ({ ...prev, [data.poll!.id]: data.poll! }));
        const sendFn = activeChat.isGroup ? sendGroupMessage : sendDirectMessage;
        sendFn(activeChat.id, formatPollMarkerText(data.poll.id, data.poll.question));
        setPollModalOpen(false);
        setPollQuestion('');
        setPollOptions(['', '']);
        setPollAllowMultiple(false);
        forceScrollBottomRef.current = true;
        isNearBottomRef.current = true;
        window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
      } catch {
        showToast('Could not create poll right now.');
      } finally {
        setCreatingPoll(false);
      }
    };

    const handleVotePoll = async (pollId: string, optionId: string) => {
      try {
        const token = await getIdTokenOrNull();
        if (!token) return;
        const resp = await fetch(apiUrl(`/api/chats/polls/${encodeURIComponent(pollId)}/vote`), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ optionId }),
        });
        const data = (await resp.json().catch(() => ({}))) as { poll?: ChatPoll; error?: string };
        if (resp.ok && data.poll) {
          setPollsById((prev) => ({ ...prev, [data.poll!.id]: data.poll! }));
        } else if (data.error) {
          showToast(data.error);
        }
      } catch {
        showToast('Could not submit vote.');
      }
    };

    const closeActiveViewOnce = () => {
      if (!activeViewOnce) return;
      markViewOnceOpened(activeViewOnce.convId, activeViewOnce.msgId, activeViewOnce.url);
      setActiveViewOnce(null);
    };

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files.length > 0) {
        stageFiles(e.target.files);
      }
      e.target.value = '';
    };

    const pickSupportedAudioMime = (): string => {
      if (typeof MediaRecorder === 'undefined') return '';
      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      for (const mime of candidates) {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
      }
      return '';
    };

    const compressWaveform = (samples: number[], targetCount = 28): number[] => {
      if (samples.length === 0) {
        return Array.from({ length: targetCount }, (_, i) => 0.25 + ((i * 7) % 5) * 0.12);
      }
      const out: number[] = [];
      for (let i = 0; i < targetCount; i += 1) {
        const start = Math.floor((i * samples.length) / targetCount);
        const end = Math.max(start + 1, Math.floor(((i + 1) * samples.length) / targetCount));
        let sum = 0;
        for (let j = start; j < end && j < samples.length; j += 1) {
          sum += samples[j];
        }
        const avg = sum / Math.max(1, end - start);
        out.push(Number(Math.max(0.18, Math.min(1, avg)).toFixed(2)));
      }
      return out;
    };

    const startVoiceRecording = async (reactionReply?: ReplyPreview | null) => {
      if (isRecording || sendingVoice || uploadingFiles) return;
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        showToast('Voice recording is not supported in this browser.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        micStreamRef.current = stream;
        const mimeType = pickSupportedAudioMime();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;
        recorderChunksRef.current = [];
        waveformSamplesRef.current = [];
        recorderActionRef.current = 'cancel';
        recordingSecRef.current = 0;
        isRecordingPausedRef.current = false;
        const isReactionClip = Boolean(reactionReply);
        isVoiceReactionRef.current = isReactionClip;
        setVoiceReactionTarget(isReactionClip ? reactionReply!.senderName || 'message' : null);

        setRecordingSec(0);
        setIsRecordingPaused(false);
        setLiveBars(Array(20).fill(0.18));
        setIsRecording(true);

        const chatSnapshot = { id: activeChat.id, isGroup: activeChat.isGroup };
        const replySnapshot = reactionReply ?? replyTo;
        if (reactionReply) {
          setReplyTo(reactionReply);
        }

        // Real-time amplitude analyser for live waveform
        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            audioCtxRef.current = ctx;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 128;
            source.connect(analyser);
            const dataArr = new Uint8Array(analyser.frequencyBinCount);

            levelIntervalRef.current = window.setInterval(() => {
              if (isRecordingPausedRef.current) return;
              analyser.getByteTimeDomainData(dataArr);
              let sumSq = 0;
              for (let i = 0; i < dataArr.length; i += 1) {
                const v = (dataArr[i] - 128) / 128;
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / dataArr.length);
              const normalized = Math.max(0.16, Math.min(1, rms * 4.5));
              waveformSamplesRef.current.push(normalized);
              setLiveBars((prev) => [...prev.slice(1), normalized]);
            }, 100);
          }
        } catch {
          // fallback gentle pulse if Web Audio API is unavailable
        }

        recordingTimerRef.current = window.setInterval(() => {
          if (isRecordingPausedRef.current) return;
          recordingSecRef.current += 1;
          setRecordingSec(recordingSecRef.current);
          if (isVoiceReactionRef.current && recordingSecRef.current >= 15) {
            recorderActionRef.current = 'send';
            try {
              if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                mediaRecorderRef.current.stop();
              }
            } catch {
              // ignore
            }
          }
        }, 1000);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recorderChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          const action = recorderActionRef.current;
          const durationSec = Math.max(1, recordingSecRef.current);
          const samples = [...waveformSamplesRef.current];
          const chunks = [...recorderChunksRef.current];
          const wasVoiceReaction = isVoiceReactionRef.current;
          const finalMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0].trim();
          cleanupVoiceRecorder();

          if (action !== 'send' || chunks.length === 0) {
            if (wasVoiceReaction) setReplyTo(null);
            return;
          }

          const blob = new Blob(chunks, { type: finalMime || 'audio/webm' });
          if (blob.size === 0) return;
          const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
          const prefix = wasVoiceReaction ? 'voice-reaction' : 'voice-note';
          const file = new File([blob], `${prefix}-${Date.now()}.${ext}`, {
            type: finalMime || 'audio/webm',
          });

          setSendingVoice(true);
          try {
            const uploaded = await uploadChatFile(file, undefined, 'chat');
            const voiceAttachment: ChatAttachment = {
              ...uploaded,
              kind: 'audio',
              isVoiceNote: true,
              durationSec,
              waveform: compressWaveform(samples, 28),
            };
            const sendFn = chatSnapshot.isGroup ? sendGroupMessage : sendDirectMessage;
            sendFn(chatSnapshot.id, '', {
              attachment: voiceAttachment,
              replyTo: replySnapshot,
            });
            setReplyTo(null);
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Could not send voice recording.');
          } finally {
            setSendingVoice(false);
          }
        };

        recorder.start(250);
      } catch {
        cleanupVoiceRecorder();
        showToast('Microphone permission denied. Allow microphone access to record voice notes.');
      }
    };

    const togglePauseVoiceRecording = () => {
      const rec = mediaRecorderRef.current;
      if (!rec) return;
      if (rec.state === 'recording') {
        try {
          rec.pause();
          isRecordingPausedRef.current = true;
          setIsRecordingPaused(true);
        } catch {
          // ignore if browser does not support pause
        }
      } else if (rec.state === 'paused') {
        try {
          rec.resume();
          isRecordingPausedRef.current = false;
          setIsRecordingPaused(false);
        } catch {
          // ignore
        }
      }
    };

    const cancelVoiceRecording = () => {
      recorderActionRef.current = 'cancel';
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          cleanupVoiceRecorder();
        }
      } else {
        cleanupVoiceRecorder();
      }
    };

    const sendVoiceRecording = () => {
      recorderActionRef.current = 'send';
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          cleanupVoiceRecorder();
        }
      } else {
        cleanupVoiceRecorder();
      }
    };

    return (
      <div
        className="fixed inset-x-0 mx-auto w-full max-w-[540px] z-20 flex flex-col sm:border-x overflow-hidden overscroll-x-none"
        style={{
          top: `${viewportBox.top}px`,
          height: `${viewportBox.height}px`,
          backgroundColor: 'var(--rk-bg)',
          borderColor: 'var(--rk-border-subtle)',
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDraggingFile) setIsDraggingFile(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setIsDraggingFile(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingFile(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            stageFiles(e.dataTransfer.files);
          }
        }}
      >
        {isDraggingFile ? (
          <div className="absolute inset-0 z-40 bg-[#080A11]/85 backdrop-blur-xs border-2 border-dashed border-[#7052FF] m-2 rounded-2xl flex flex-col items-center justify-center gap-2 pointer-events-none">
            <Paperclip size={32} className="text-[#7052FF]" />
            <div className="text-sm font-extrabold text-white">Drop any file to attach</div>
            <div className="text-xs text-slate-300">PDF, documents, archives, audio, video, images — up to 50 MB</div>
          </div>
        ) : null}
        {/* Chat Header */}
        <header
          className="flex items-center justify-between px-3 py-3 border-b shrink-0"
          style={{
            paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))',
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                cancelVoiceRecording();
                setActiveChat(null);
                setReplyTo(null);
                setPendingFiles([]);
                setReactionTargetId(null);
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              style={{ color: 'var(--rk-text)' }}
              aria-label="Back to messages"
            >
              <ArrowLeft size={20} />
            </button>
            <RocketAvatar
              uid={grp ? grp.id : otherUser?.uid || activeChat.id}
              name={title}
              photoUrl={otherUser?.photoUrl}
              size={38}
              online={otherUser?.online}
              colorOverride={grp ? '#38BDF8' : undefined}
            />
            <div className="min-w-0">
              <div className="font-bold text-sm truncate" style={{ color: 'var(--rk-text)' }}>
                {title}
              </div>
              <div
                className={`text-xs truncate ${isOtherTyping ? 'font-semibold' : ''}`}
                style={{
                  color:
                    isOtherTyping || otherUser?.online
                      ? 'var(--rk-success)'
                      : 'var(--rk-text-secondary)',
                }}
              >
                {subtitle}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (grp || !otherUser) {
                  showToast('Group calls are coming soon — open a direct chat to call.');
                  return;
                }
                void startCall({
                  peerUid: otherUser.uid,
                  peerName: otherUser.displayName,
                  peerPhotoUrl: otherUser.photoUrl,
                  kind: 'voice',
                });
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title="Voice call"
            >
              <Phone size={16} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (grp || !otherUser) {
                  showToast('Group calls are coming soon — open a direct chat to call.');
                  return;
                }
                void startCall({
                  peerUid: otherUser.uid,
                  peerName: otherUser.displayName,
                  peerPhotoUrl: otherUser.photoUrl,
                  kind: 'video',
                });
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title="Video call"
            >
              <Video size={16} />
            </button>
          </div>
        </header>

        {/* In-Chat Incoming Call Banner — click anywhere on it to open full-screen call screen */}
        {activeCall?.status === 'incoming' ? (
          <div
            className="shrink-0 px-3 py-2.5 border-b flex items-center justify-between gap-2.5"
            style={{
              backgroundColor: 'rgba(16, 185, 129, 0.14)',
              borderColor: 'rgba(16, 185, 129, 0.45)',
            }}
          >
            <button
              type="button"
              onClick={expandIncomingCall}
              className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
            >
              <div className="relative shrink-0">
                {!isIncomingSilenced ? (
                  <span className="absolute inset-0 -m-0.5 rounded-full border-2 border-[#10B981] animate-ping" />
                ) : null}
                <div className="w-9 h-9 rounded-full bg-[#10B981] text-white flex items-center justify-center">
                  {activeCall.kind === 'video' ? <Video size={17} /> : <PhoneCall size={17} />}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#34D399] truncate">
                  Incoming {activeCall.kind === 'video' ? 'video' : 'voice'} call · {activeCall.peerName}
                </div>
                <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                  Tap here to open full-screen call &amp; answer
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={declineCall}
              className="w-8 h-8 rounded-full bg-red-500 text-white flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
              aria-label="Decline call"
            >
              <PhoneOff size={15} />
            </button>
          </div>
        ) : null}

        {/* Messages */}
        <div className="relative flex-1 min-h-0 min-w-0 w-full flex flex-col">
          {/* WhatsApp-style floating sticky date header shown while scrolling */}
          {stickyDateLabel && showStickyDate ? (
            <div className="pointer-events-none absolute top-2.5 inset-x-0 z-20 flex justify-center">
              <span
                className="px-3 py-1 rounded-full text-[11px] font-bold shadow-md border backdrop-blur-sm transition-opacity"
                style={{
                  backgroundColor: 'rgba(15, 20, 32, 0.88)',
                  borderColor: 'var(--rk-border)',
                  color: '#E2E8F0',
                }}
              >
                {stickyDateLabel}
              </span>
            </div>
          ) : null}

        <div
          ref={messagesScrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
            isNearBottomRef.current = distanceFromBottom < 180;
            updateStickyDateFromScroll();
          }}
          style={{ overflowAnchor: 'none' }}
          className="flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-hidden overscroll-x-none overscroll-contain touch-pan-y px-4 pt-4 pb-3"
        >
          <div ref={messagesContentRef} className="w-full max-w-full min-w-0 space-y-2.5 overflow-x-hidden">
          {messages.length === 0 ? (
            <div className="text-center py-16 text-sm" style={{ color: 'var(--rk-text-muted)' }}>
              Say hello to start your conversation with {title}.
            </div>
          ) : (
            messages.map((msg, msgIndex) => {
              const isMe = msg.senderId === currentUser.uid;
              const sender = users[msg.senderId];
              const reactions = Object.values(msg.reactions || {});
              const prevMsg = msgIndex > 0 ? messages[msgIndex - 1] : null;
              const showDateDivider =
                msg.createdAt > 0 &&
                (!prevMsg || prevMsg.createdAt <= 0 || !isSameCalendarDay(prevMsg.createdAt, msg.createdAt));
              const dateDividerNode = showDateDivider ? (
                <div className="flex justify-center py-1.5" key={`day-${msg.id}`}>
                  <span
                    className="px-3 py-1 rounded-full text-[11px] font-semibold border"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border-subtle)',
                      color: 'var(--rk-text-secondary)',
                    }}
                  >
                    {formatChatDateDivider(msg.createdAt)}
                  </span>
                </div>
              ) : null;

              if (msg.callLog && !msg.deleted) {
                const { kind, outcome, durationSec } = msg.callLog;
                const isVideo = kind === 'video';
                const isMissed = outcome === 'missed';
                const isDeclined = outcome === 'declined';
                const isCancelled = outcome === 'cancelled';
                const isBad = isMissed || isDeclined;
                const durationLabel =
                  outcome === 'completed' ? formatCallDurationText(durationSec) : '';

                const heading = isMissed
                  ? isMe
                    ? `${isVideo ? 'Video' : 'Voice'} call · No answer`
                    : `Missed ${isVideo ? 'video' : 'voice'} call`
                  : isDeclined
                    ? isMe
                      ? `${isVideo ? 'Video' : 'Voice'} call · Declined`
                      : `Declined ${isVideo ? 'video' : 'voice'} call`
                    : isCancelled
                      ? `Cancelled ${isVideo ? 'video' : 'voice'} call`
                      : `${isVideo ? 'Video' : 'Voice'} call`;

                const subtitle = durationLabel
                  ? `${durationLabel} · ${formatMessageClockTime(msg.createdAt)}`
                  : `${isMe ? 'Outgoing' : 'Incoming'} · ${formatMessageClockTime(msg.createdAt)}`;

                const iconBg = isBad
                  ? 'rgba(239, 68, 68, 0.16)'
                  : isCancelled
                    ? 'var(--rk-surface-tertiary)'
                    : 'rgba(16, 185, 129, 0.16)';
                const iconColor = isBad
                  ? '#EF4444'
                  : isCancelled
                    ? 'var(--rk-text-secondary)'
                    : '#10B981';

                const CallIcon = isVideo
                  ? isBad || isCancelled
                    ? VideoOff
                    : Video
                  : isMissed
                    ? PhoneMissed
                    : isDeclined || isCancelled
                      ? PhoneOff
                      : PhoneCall;

                return (
                  <React.Fragment key={msg.id}>
                    {dateDividerNode}
                  <div
                    data-msg-ts={msg.createdAt || 0}
                    className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className="flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 max-w-[92%] min-w-0 overflow-hidden shadow-sm"
                      style={{
                        backgroundColor: 'var(--rk-surface)',
                        borderColor: isBad
                          ? 'rgba(239, 68, 68, 0.28)'
                          : 'var(--rk-border-subtle)',
                      }}
                    >
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                        style={{ backgroundColor: iconBg, color: iconColor }}
                      >
                        <CallIcon size={17} />
                      </div>
                      <div className="min-w-0">
                        <div
                          className="text-xs font-extrabold truncate"
                          style={{ color: isBad ? '#F87171' : 'var(--rk-text)' }}
                        >
                          {heading}
                        </div>
                        <div
                          className="text-[11px] truncate"
                          style={{ color: 'var(--rk-text-secondary)' }}
                        >
                          {subtitle}
                        </div>
                      </div>
                      {!grp && otherUser ? (
                        <button
                          type="button"
                          onClick={() =>
                            void startCall({
                              peerUid: otherUser.uid,
                              peerName: otherUser.displayName,
                              peerPhotoUrl: otherUser.photoUrl,
                              kind,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-full text-[11px] font-bold shrink-0 cursor-pointer transition-transform active:scale-95"
                          style={{
                            backgroundColor: isBad
                              ? 'rgba(239, 68, 68, 0.14)'
                              : 'var(--rk-surface-secondary)',
                            color: isBad ? '#F87171' : 'var(--rk-text)',
                          }}
                        >
                          {isBad ? 'Call back' : 'Call again'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  </React.Fragment>
                );
              }

              const msgSenderName = isMe ? 'You' : sender?.displayName || title || 'Friend';
              const isSwipingThis = swipeDrag?.id === msg.id;
              const swipeOffset = isSwipingThis ? swipeDrag.dx : 0;
              const resolvedReplySenderName = msg.replyTo
                ? msg.replyTo.senderName ||
                  (msg.replyTo.senderId === currentUser.uid
                    ? 'You'
                    : (msg.replyTo.senderId && users[msg.replyTo.senderId]?.displayName) || title)
                : '';

              return (
                <React.Fragment key={msg.id}>
                  {dateDividerNode}
                <div
                  data-msg-ts={msg.createdAt || 0}
                  className={`relative flex flex-col ${isMe ? 'items-end' : 'items-start'} select-none`}
                >
                  {activeChat.isGroup && !isMe ? (
                    <span
                      className="text-[11px] font-semibold mb-1 px-1"
                      style={{ color: 'var(--rk-text-secondary)' }}
                    >
                      {sender?.displayName || 'Member'}
                    </span>
                  ) : null}

                  <div
                    className="group relative flex items-end gap-1.5 max-w-[84%] min-w-0 touch-pan-y"
                    onPointerDown={(e) => {
                      if (e.button !== 0 && e.pointerType === 'mouse') return;
                      const target = e.target as HTMLElement | null;
                      if (target?.closest('button, a, audio, video, input, textarea')) return;
                      swipeStateRef.current = {
                        id: msg.id,
                        msg,
                        senderName: msgSenderName,
                        startX: e.clientX,
                        startY: e.clientY,
                        dx: 0,
                        locked: 'none',
                        hapticFired: false,
                      };
                      clearMsgLongPress();
                      msgLongPressRef.current = window.setTimeout(() => {
                        msgLongPressRef.current = null;
                        swipeStateRef.current = null;
                        setSwipeDrag(null);
                        setActionMsg(msg);
                        try {
                          navigator.vibrate?.(18);
                        } catch {
                          // ignore unsupported vibrate
                        }
                      }, 420);
                    }}
                    onPointerMove={(e) => {
                      const st = swipeStateRef.current;
                      if (!st || st.id !== msg.id) return;
                      const dx = e.clientX - st.startX;
                      const dy = e.clientY - st.startY;
                      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
                        clearMsgLongPress();
                      }
                      if (st.locked === 'none') {
                        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
                          st.locked = 'vertical';
                          return;
                        }
                        if (dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                          st.locked = 'horizontal';
                        } else {
                          return;
                        }
                      }
                      if (st.locked === 'horizontal' && !st.msg.deleted) {
                        const clamped = Math.max(0, Math.min(82, dx));
                        st.dx = clamped;
                        setSwipeDrag({ id: msg.id, dx: clamped });
                        if (clamped >= 56 && !st.hapticFired) {
                          st.hapticFired = true;
                          try {
                            navigator.vibrate?.(12);
                          } catch {
                            // ignore
                          }
                        }
                      }
                    }}
                    onPointerUp={() => {
                      clearMsgLongPress();
                      const st = swipeStateRef.current;
                      if (st && st.id === msg.id && st.dx >= 56 && !st.msg.deleted) {
                        setReplyTo(buildReplyPreview(st.msg, st.senderName));
                        window.setTimeout(() => composerRef.current?.focus(), 40);
                      }
                      swipeStateRef.current = null;
                      setSwipeDrag(null);
                    }}
                    onPointerCancel={() => {
                      clearMsgLongPress();
                      swipeStateRef.current = null;
                      setSwipeDrag(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setActionMsg(msg);
                    }}
                    style={{
                      transform: swipeOffset > 0 ? `translateX(${swipeOffset}px)` : undefined,
                      transition: isSwipingThis ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    {/* Revealed reply badge while swiping right */}
                    {swipeOffset > 8 ? (
                      <div
                        className="pointer-events-none absolute -left-9 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center transition-transform"
                        style={{
                          backgroundColor:
                            swipeOffset >= 56 ? 'var(--rk-accent)' : 'var(--rk-surface-tertiary)',
                          color: swipeOffset >= 56 ? '#FFFFFF' : 'var(--rk-text-secondary)',
                          opacity: Math.min(1, swipeOffset / 40),
                          transform: `translateY(-50%) scale(${swipeOffset >= 56 ? 1.1 : 0.85})`,
                        }}
                      >
                        <Reply size={14} />
                      </div>
                    ) : null}

                    {isMe && !msg.deleted ? (
                      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 transition-opacity">
                        <button
                          type="button"
                          onClick={() => setReplyTo(buildReplyPreview(msg, 'You'))}
                          className="p-1 rounded-full cursor-pointer"
                          style={{ color: 'var(--rk-text-muted)' }}
                          title="Reply"
                        >
                          <Reply size={13} />
                        </button>
                      </div>
                    ) : null}

                    <div
                      onClick={() =>
                        setReactionTargetId((prev) => (prev === msg.id ? null : msg.id))
                      }
                      className="rounded-2xl px-3.5 py-2 text-sm cursor-pointer border min-w-0 max-w-full overflow-hidden break-words [overflow-wrap:anywhere]"
                      style={{
                        backgroundColor: msg.deleted
                          ? 'transparent'
                          : isMe
                            ? 'var(--rk-accent)'
                            : 'var(--rk-surface-secondary)',
                        borderColor: msg.deleted
                          ? 'var(--rk-border-subtle)'
                          : isMe
                            ? 'transparent'
                            : 'var(--rk-border-subtle)',
                        color: msg.deleted
                          ? 'var(--rk-text-muted)'
                          : isMe
                            ? '#FFFFFF'
                            : 'var(--rk-text)',
                      }}
                    >
                      {msg.replyTo ? (
                        <div
                          className="text-[11px] rounded-lg px-2.5 py-1.5 mb-2 border-l-2"
                          style={{
                            backgroundColor: isMe
                              ? 'rgba(0,0,0,0.2)'
                              : 'rgba(112, 82, 255, 0.12)',
                            borderColor: isMe ? '#FFFFFF' : 'var(--rk-accent)',
                          }}
                        >
                          <div className="font-bold opacity-90">{resolvedReplySenderName}</div>
                          <div className="truncate opacity-80">{msg.replyTo.text}</div>
                        </div>
                      ) : null}

                      {msg.viewOnce && !msg.deleted ? (
                        (() => {
                          const voUrl = msg.imageUrl || msg.attachment?.url || null;
                          const voIsVideo = Boolean(!msg.imageUrl && msg.attachment?.kind === 'video');
                          if (msg.viewedAt) {
                            return (
                              <div
                                className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold opacity-75 border mb-1"
                                style={{
                                  backgroundColor: isMe
                                    ? 'rgba(0,0,0,0.18)'
                                    : 'rgba(148,163,184,0.12)',
                                  borderColor: isMe
                                    ? 'rgba(255,255,255,0.2)'
                                    : 'var(--rk-border-subtle)',
                                }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Eye size={14} className="opacity-70" />
                                <span>Opened</span>
                              </div>
                            );
                          }
                          if (isMe) {
                            return (
                              <div
                                className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold border mb-1"
                                style={{
                                  backgroundColor: 'rgba(0,0,0,0.22)',
                                  borderColor: 'rgba(255,255,255,0.28)',
                                }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className="w-5 h-5 rounded-full border border-dashed border-white/80 flex items-center justify-center text-[10px] font-black">
                                  1
                                </span>
                                <span>View once {voIsVideo ? 'video' : 'photo'} · Sent</span>
                              </div>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!voUrl) {
                                  showToast('This media is no longer available.');
                                  return;
                                }
                                setActiveViewOnce({
                                  msgId: msg.id,
                                  convId: activeChat.id,
                                  url: voUrl,
                                  isVideo: voIsVideo,
                                });
                              }}
                              className="inline-flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-bold border cursor-pointer transition-transform active:scale-95 mb-1"
                              style={{
                                backgroundColor: 'rgba(112, 82, 255, 0.16)',
                                borderColor: 'var(--rk-accent)',
                                color: 'var(--rk-text)',
                              }}
                            >
                              <span
                                className="w-6 h-6 rounded-full border-2 border-dashed flex items-center justify-center text-[11px] font-black shrink-0"
                                style={{ borderColor: 'var(--rk-accent)', color: 'var(--rk-accent)' }}
                              >
                                1
                              </span>
                              <span className="text-left">
                                <span className="block">{voIsVideo ? 'Video' : 'Photo'}</span>
                                <span
                                  className="block text-[10px] font-semibold"
                                  style={{ color: 'var(--rk-text-secondary)' }}
                                >
                                  Tap to open once
                                </span>
                              </span>
                            </button>
                          );
                        })()
                      ) : (
                        <>
                          {msg.imageUrl && !msg.deleted ? (
                            <div className="mb-1.5 space-y-1" onClick={(e) => e.stopPropagation()}>
                              <img
                                src={msg.imageUrl}
                                alt="Attachment"
                                onClick={() => setLightboxImageUrl(msg.imageUrl!)}
                                className="rounded-xl max-h-60 object-cover cursor-pointer"
                              />
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={() =>
                                    saveMediaFileToDevice(msg.imageUrl!, `rocket-photo-${msg.id}.png`)
                                  }
                                  className="inline-flex items-center gap-1 text-[10px] font-bold underline opacity-85 hover:opacity-100 cursor-pointer"
                                >
                                  <Download size={11} /> Save file
                                </button>
                              </div>
                            </div>
                          ) : null}

                          {msg.attachment && !msg.deleted ? (
                            <div className="mb-1.5" onClick={(e) => e.stopPropagation()}>
                              {msg.attachment.kind === 'image' ? (
                                <div className="space-y-1">
                                  <img
                                    src={msg.attachment.url}
                                    alt={msg.attachment.name}
                                    onClick={() => setLightboxImageUrl(msg.attachment!.url)}
                                    className="rounded-xl max-h-64 object-cover cursor-pointer"
                                  />
                                  <div className="flex items-center justify-between gap-2 text-[10px] opacity-85">
                                    <span className="truncate">{msg.attachment.name}</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        saveMediaFileToDevice(
                                          msg.attachment!.downloadUrl,
                                          msg.attachment!.name,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 font-bold underline shrink-0 cursor-pointer"
                                    >
                                      <Download size={11} /> Save file
                                    </button>
                                  </div>
                                </div>
                              ) : msg.attachment.kind === 'video' ? (
                                <div className="space-y-1.5">
                                  <video
                                    src={msg.attachment.url}
                                    controls
                                    playsInline
                                    className="rounded-xl max-h-64 w-full bg-black"
                                  />
                                  <div className="flex items-center justify-between gap-2 text-[10px] opacity-85">
                                    <span className="truncate">
                                      {msg.attachment.name} · {formatFileSize(msg.attachment.size)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        saveMediaFileToDevice(
                                          msg.attachment!.downloadUrl,
                                          msg.attachment!.name,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 font-bold underline shrink-0 cursor-pointer"
                                    >
                                      <Download size={11} /> Save file
                                    </button>
                                  </div>
                                </div>
                              ) : msg.attachment.kind === 'audio' && msg.attachment.isVoiceNote ? (
                                <div className="space-y-1">
                                  {msg.attachment.name.startsWith('voice-reaction-') ? (
                                    <div className="inline-flex items-center gap-1 text-[10px] font-bold opacity-85">
                                      <Mic size={10} /> Voice reaction
                                    </div>
                                  ) : null}
                                  <VoiceMessagePlayer attachment={msg.attachment} isMe={isMe} />
                                </div>
                              ) : msg.attachment.kind === 'audio' ? (
                                <div
                                  className="rounded-xl p-2.5 border space-y-1.5 w-full max-w-[260px] min-w-0"
                                  style={{
                                    backgroundColor: isMe
                                      ? 'rgba(0, 0, 0, 0.2)'
                                      : 'rgba(112, 82, 255, 0.08)',
                                    borderColor: isMe ? 'rgba(255,255,255,0.2)' : 'var(--rk-border)',
                                  }}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <Music size={14} className="shrink-0" />
                                      <span className="text-xs font-bold truncate">{msg.attachment.name}</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        saveMediaFileToDevice(
                                          msg.attachment!.downloadUrl,
                                          msg.attachment!.name,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-[10px] font-bold underline shrink-0 cursor-pointer"
                                    >
                                      <Download size={11} /> Save file
                                    </button>
                                  </div>
                                  <audio src={msg.attachment.url} controls className="w-full h-8" />
                                  <div className="text-[10px] opacity-75">
                                    {formatFileSize(msg.attachment.size)}
                                  </div>
                                </div>
                              ) : (
                                (() => {
                                  const visual = getFileBadgeVisual(
                                    msg.attachment.name,
                                    msg.attachment.mimeType,
                                  );
                                  const Icon = visual.icon;
                                  return (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        saveMediaFileToDevice(
                                          msg.attachment!.downloadUrl,
                                          msg.attachment!.name,
                                        )
                                      }
                                      className="w-full max-w-[260px] min-w-0 text-left flex items-center gap-2.5 rounded-xl p-2.5 border transition-opacity hover:opacity-90 cursor-pointer"
                                      style={{
                                        backgroundColor: isMe
                                          ? 'rgba(0, 0, 0, 0.22)'
                                          : 'var(--rk-surface)',
                                        borderColor: isMe
                                          ? 'rgba(255, 255, 255, 0.22)'
                                          : 'var(--rk-border)',
                                      }}
                                    >
                                      <div
                                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white"
                                        style={{ backgroundColor: visual.color }}
                                      >
                                        <Icon size={19} />
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <div className="text-xs font-bold truncate">
                                          {msg.attachment.name}
                                        </div>
                                        <div className="text-[10px] opacity-75 flex items-center gap-1.5 mt-0.5">
                                          <span className="font-mono font-bold">
                                            {getFileExtension(msg.attachment.name)}
                                          </span>
                                          <span>·</span>
                                          <span>{formatFileSize(msg.attachment.size)}</span>
                                        </div>
                                      </div>
                                      <div
                                        className="px-2.5 py-1.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 shrink-0"
                                        style={{
                                          backgroundColor: isMe
                                            ? 'rgba(255, 255, 255, 0.18)'
                                            : 'var(--rk-surface-secondary)',
                                        }}
                                      >
                                        <Download size={12} /> Save file
                                      </div>
                                    </button>
                                  );
                                })()
                              )}
                            </div>
                          ) : null}
                        </>
                      )}

                      {msg.text && !(msg.viewOnce && msg.text === 'View Once media') ? (
                        (() => {
                          const pollMarker = !msg.deleted ? parsePollMarker(msg.text) : null;
                          if (pollMarker) {
                            return (
                              <ChatPollCard
                                poll={pollsById[pollMarker.pollId]}
                                fallbackQuestion={pollMarker.question}
                                currentUid={currentUser.uid}
                                isMe={isMe}
                                onVote={(pollId, optionId) => void handleVotePoll(pollId, optionId)}
                              />
                            );
                          }
                          return (
                            <p className={`${msg.deleted ? 'italic text-xs' : 'leading-relaxed'} break-words [overflow-wrap:anywhere] whitespace-pre-wrap`}>
                              {msg.text}
                            </p>
                          );
                        })()
                      ) : null}

                      {msg.watchInvite && !msg.deleted ? (
                        <div
                          className="mt-2 rounded-xl p-2.5 border space-y-2"
                          style={{
                            backgroundColor: isMe
                              ? 'rgba(0, 0, 0, 0.22)'
                              : 'rgba(112, 82, 255, 0.12)',
                            borderColor: isMe ? 'rgba(255,255,255,0.2)' : 'rgba(112, 82, 255, 0.35)',
                          }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                            <span className="inline-flex items-center gap-1">
                              <PlayCircle size={13} />
                              {WATCH_SOURCE_CONFIG[msg.watchInvite.sourceType]?.name || 'Watch Party'}
                            </span>
                            <span
                              className="font-mono font-extrabold px-2 py-0.5 rounded text-[10px] tracking-wider"
                              style={{
                                backgroundColor: isMe
                                  ? 'rgba(255,255,255,0.2)'
                                  : 'rgba(112, 82, 255, 0.18)',
                              }}
                            >
                              Code: {msg.watchInvite.code}
                            </span>
                          </div>
                          <div className="text-xs font-extrabold">{msg.watchInvite.title}</div>
                          <button
                            type="button"
                            onClick={() =>
                              onJoinWatchParty?.(msg.watchInvite!.roomId, msg.watchInvite!.code)
                            }
                            className="w-full py-1.5 rounded-full text-xs font-bold cursor-pointer"
                            style={{
                              backgroundColor: isMe ? '#FFFFFF' : 'var(--rk-accent)',
                              color: isMe ? '#080A11' : '#FFFFFF',
                            }}
                          >
                            Join Watch Party
                          </button>
                        </div>
                      ) : null}

                      <div
                        className={`text-[10px] mt-1 flex items-center justify-end gap-1 ${
                          isMe ? 'text-white/75' : ''
                        }`}
                        style={!isMe ? { color: 'var(--rk-text-muted)' } : undefined}
                      >
                        {msg.editedAt && !msg.deleted ? (
                          <span className="italic opacity-80">Edited ·</span>
                        ) : null}
                        <span>{formatMessageClockTime(msg.createdAt)}</span>
                        {isMe && !msg.deleted ? (
                          activeChat.isGroup ? (
                            <Check size={12} className="text-white/75 shrink-0" aria-label="Sent" />
                          ) : msg.seenAt ? (
                            <CheckCheck
                              size={13}
                              className="shrink-0"
                              style={{ color: '#53BDEB' }}
                              aria-label="Seen"
                            />
                          ) : msg.deliveredAt ? (
                            <CheckCheck
                              size={13}
                              className="text-white/75 shrink-0"
                              aria-label="Delivered"
                            />
                          ) : (
                            <Check size={12} className="text-white/70 shrink-0" aria-label="Sent" />
                          )
                        ) : null}
                      </div>
                    </div>

                    {!isMe && !msg.deleted ? (
                      <button
                        type="button"
                        onClick={() => setReplyTo(buildReplyPreview(msg, msgSenderName))}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded-full cursor-pointer transition-opacity"
                        style={{ color: 'var(--rk-text-muted)' }}
                        title="Reply"
                      >
                        <Reply size={13} />
                      </button>
                    ) : null}
                  </div>

                  {reactions.length > 0 ? (
                    <div
                      className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs -mt-1.5 border"
                      style={{
                        backgroundColor: 'var(--rk-surface)',
                        borderColor: 'var(--rk-border)',
                      }}
                    >
                      {reactions.map((emoji, idx) => (
                        <span key={`${msg.id}-r-${idx}`}>{emoji}</span>
                      ))}
                    </div>
                  ) : null}

                  {reactionTargetId === msg.id && !msg.deleted ? (
                    <div
                      className="flex items-center gap-1 mt-1 px-2 py-1 rounded-full border shadow-lg"
                      style={{
                        backgroundColor: 'var(--rk-surface)',
                        borderColor: 'var(--rk-border)',
                      }}
                    >
                      {QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            reactToMessage(activeChat.id, activeChat.isGroup, msg.id, emoji);
                            setReactionTargetId(null);
                          }}
                          className="w-7 h-7 rounded-full hover:scale-125 transition-transform cursor-pointer"
                        >
                          {emoji}
                        </button>
                      ))}
                      {!msg.callLog ? (
                        <button
                          type="button"
                          onClick={() => {
                            const preview = buildReplyPreview(msg, msgSenderName);
                            setReactionTargetId(null);
                            void startVoiceRecording(preview);
                          }}
                          className="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[10px] font-bold cursor-pointer ml-0.5"
                          style={{
                            backgroundColor: 'rgba(112, 82, 255, 0.16)',
                            color: 'var(--rk-accent)',
                          }}
                          title="Send a quick voice reaction"
                        >
                          <Mic size={11} /> Voice
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                </React.Fragment>
              );
            })
          )}
          {isOtherTyping ? (
            <div className="flex items-start">
              <div
                className="inline-flex items-center gap-1 rounded-2xl px-3.5 py-2.5 border"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
                aria-label={`${title} is typing`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:0ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:150ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:300ms]" />
              </div>
            </div>
          ) : null}
          <div ref={messagesEndRef} />
          </div>
        </div>
        </div>

        {/* Editing Banner */}
        {editingMsg ? (
          <div
            className="flex items-center justify-between px-4 py-2 border-t text-xs"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="min-w-0">
              <span className="font-bold flex items-center gap-1.5" style={{ color: '#38BDF8' }}>
                <Edit3 size={12} /> Editing message
              </span>
              <div className="truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                {editingMsg.text}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingMsg(null);
                setDraft('');
              }}
              className="p-1 cursor-pointer"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <X size={15} />
            </button>
          </div>
        ) : null}

        {/* Reply Banner */}
        {replyTo && !editingMsg ? (
          <div
            className="flex items-center justify-between px-4 py-2 border-t text-xs"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="min-w-0">
              <span className="font-bold" style={{ color: 'var(--rk-accent)' }}>
                Replying to {replyTo.senderName}
              </span>
              <div className="truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                {replyTo.text}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              className="p-1 cursor-pointer"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <X size={15} />
            </button>
          </div>
        ) : null}

        {/* Pending File Attachments Bar */}
        {pendingFiles.length > 0 ? (
          <div
            className="px-3 py-2 border-t space-y-1.5"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {pendingFiles.map((file, idx) => {
                const visual = getFileBadgeVisual(file.name, file.type);
                const Icon = visual.icon;
                return (
                  <div
                    key={`${file.name}-${file.size}-${idx}`}
                    className="flex items-center gap-2 pl-2 pr-1.5 py-1.5 rounded-xl border shrink-0 max-w-[220px]"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border)',
                    }}
                  >
                    <div
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: visual.color }}
                    >
                      <Icon size={14} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                        {file.name}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--rk-text-muted)' }}>
                        {formatFileSize(file.size)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={uploadingFiles}
                      onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-40"
                      style={{ color: 'var(--rk-text-muted)' }}
                      aria-label={`Remove ${file.name}`}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
            {!activeChat.isGroup &&
            activeChat.id !== `${currentUser.uid}_${currentUser.uid}` &&
            pendingFiles.some((f) => f.type.startsWith('image/') || f.type.startsWith('video/')) ? (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={uploadingFiles}
                  onClick={() => setViewOnceEnabled((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: viewOnceEnabled
                      ? 'var(--rk-accent)'
                      : 'var(--rk-surface-secondary)',
                    borderColor: viewOnceEnabled ? 'var(--rk-accent)' : 'var(--rk-border)',
                    color: viewOnceEnabled ? '#FFFFFF' : 'var(--rk-text-secondary)',
                  }}
                >
                  <span
                    className="w-4 h-4 rounded-full border border-dashed flex items-center justify-center text-[9px] font-black"
                    style={{
                      borderColor: viewOnceEnabled ? '#FFFFFF' : 'currentColor',
                    }}
                  >
                    1
                  </span>
                  {viewOnceEnabled ? 'View once ON · deletes after open' : 'Send as view once'}
                </button>
              </div>
            ) : null}
            {uploadingFiles ? (
              <div className="flex items-center gap-2 text-[11px] font-semibold" style={{ color: 'var(--rk-accent)' }}>
                <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${uploadProgress}%`, backgroundColor: 'var(--rk-accent)' }}
                  />
                </div>
                <span>{uploadProgress}%</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Composer / Live Voice Recorder */}
        {isRecording ? (
          <div
            className="border-t shrink-0"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            {voiceReactionTarget ? (
              <div
                className="px-4 pt-2 text-[11px] font-bold flex items-center gap-1.5"
                style={{ color: 'var(--rk-accent)' }}
              >
                <Mic size={11} /> Voice reaction to {voiceReactionTarget} · auto-sends at 0:15
              </div>
            ) : null}
          <div className="flex items-center gap-2.5 px-3 py-3">
            <button
              type="button"
              onClick={cancelVoiceRecording}
              className="w-10 h-10 rounded-full flex items-center justify-center text-red-400 bg-red-500/15 cursor-pointer shrink-0"
              title="Discard voice recording"
              aria-label="Discard voice recording"
            >
              <Trash2 size={17} />
            </button>

            <div
              className="flex-1 flex items-center gap-2.5 rounded-full px-3.5 py-2 border min-w-0"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: isRecordingPaused ? 'var(--rk-border)' : 'rgba(239, 68, 68, 0.5)',
              }}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isRecordingPaused ? 'bg-amber-400' : 'bg-red-500 animate-pulse'
                }`}
              />
              <span
                className="text-xs font-mono font-bold tabular-nums shrink-0"
                style={{ color: 'var(--rk-text)' }}
              >
                {formatPlaybackTime(recordingSec)}
              </span>

              {/* Live amplitude waveform */}
              <div className="flex-1 flex items-center gap-[3px] h-6 overflow-hidden">
                {liveBars.map((level, i) => (
                  <span
                    key={i}
                    className="flex-1 rounded-full transition-all duration-75"
                    style={{
                      height: `${Math.max(18, Math.round(level * 100))}%`,
                      backgroundColor: isRecordingPaused ? 'var(--rk-text-muted)' : 'var(--rk-accent)',
                    }}
                  />
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={togglePauseVoiceRecording}
              className="w-10 h-10 rounded-full flex items-center justify-center cursor-pointer shrink-0"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title={isRecordingPaused ? 'Resume recording' : 'Pause recording'}
              aria-label={isRecordingPaused ? 'Resume recording' : 'Pause recording'}
            >
              {isRecordingPaused ? <Play size={16} /> : <Pause size={16} />}
            </button>

            <button
              type="button"
              onClick={sendVoiceRecording}
              className="w-10 h-10 rounded-full flex items-center justify-center text-white cursor-pointer shrink-0"
              style={{ backgroundColor: 'var(--rk-accent)' }}
              title="Send voice recording"
              aria-label="Send voice recording"
            >
              <Send size={16} />
            </button>
          </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleSend(e)}
            noValidate
            className="flex items-end gap-2 px-3 pt-2.5 border-t shrink-0"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
              paddingBottom: viewportBox.keyboardOpen
                ? '10px'
                : 'max(10px, env(safe-area-inset-bottom))',
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingFiles || sendingVoice}
              onClick={() => fileInputRef.current?.click()}
              className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text-secondary)',
              }}
              title="Attach any file (PDF, docs, zip, audio, video, photo...)"
              aria-label="Attach any file"
            >
              <Paperclip size={18} />
            </button>
            <button
              type="button"
              disabled={uploadingFiles || sendingVoice}
              onClick={() => setPollModalOpen(true)}
              className="w-9 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text-secondary)',
              }}
              title="Create a poll"
              aria-label="Create a poll"
            >
              <BarChart3 size={17} />
            </button>

            <textarea
              ref={composerRef}
              rows={1}
              name="rocket_chat_draft"
              id="rocket_chat_draft"
              autoComplete="on"
              autoCorrect="on"
              autoCapitalize="sentences"
              spellCheck={true}
              enterKeyHint="send"
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              value={draft}
              onChange={(e) => {
                const nextVal = e.target.value;
                setDraft(nextVal);
                e.target.style.height = '40px';
                e.target.style.height = `${Math.min(112, Math.max(40, e.target.scrollHeight))}px`;
                if (!activeChat.isGroup && !editingMsg) {
                  if (typingIdleTimerRef.current !== null) {
                    window.clearTimeout(typingIdleTimerRef.current);
                  }
                  if (nextVal.trim()) {
                    setTyping(activeChat.id, true);
                    typingIdleTimerRef.current = window.setTimeout(() => {
                      setTyping(activeChat.id, false);
                    }, 3000);
                  } else {
                    setTyping(activeChat.id, false);
                  }
                }
                if (isNearBottomRef.current) {
                  window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
                }
              }}
              onFocus={() => {
                if (isNearBottomRef.current) {
                  forceScrollBottomRef.current = true;
                  window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              disabled={sendingVoice}
              placeholder={
                sendingVoice
                  ? 'Sending voice message...'
                  : pendingFiles.length > 0
                    ? 'Add a caption (optional)...'
                    : 'Message...'
              }
              className="flex-1 min-h-[40px] max-h-[112px] rounded-2xl px-4 py-2 text-sm leading-5 border outline-none resize-none overflow-y-auto"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
                height: '40px',
              }}
            />

            {draft.trim() || pendingFiles.length > 0 ? (
              <button
                type="button"
                disabled={uploadingFiles || sendingVoice}
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => void handleSend()}
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-white cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: 'var(--rk-accent)' }}
                aria-label="Send"
              >
                <Send size={16} />
              </button>
            ) : (
              <button
                type="button"
                disabled={uploadingFiles || sendingVoice}
                onClick={() => void startVoiceRecording()}
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-white cursor-pointer disabled:opacity-40 transition-transform active:scale-95"
                style={{ backgroundColor: 'var(--rk-accent)' }}
                title="Record voice message"
                aria-label="Record voice message"
              >
                <Mic size={18} />
              </button>
            )}
          </form>
        )}

        {/* Fullscreen Image Lightbox */}
        {lightboxImageUrl ? (
          <div
            className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
            onClick={() => setLightboxImageUrl(null)}
          >
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              className="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/15 text-white font-bold cursor-pointer"
            >
              ✕
            </button>
            <img
              src={lightboxImageUrl}
              alt="Full view"
              className="max-w-full max-h-[85vh] object-contain rounded-xl"
            />
          </div>
        ) : null}

        {/* Instagram-style Long-Press Message Action Sheet */}
        {actionMsg ? (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end justify-center p-3"
            onClick={() => setActionMsg(null)}
          >
            <div
              className="w-full max-w-[420px] rounded-3xl border shadow-2xl overflow-hidden"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border)',
                marginBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Quick emoji reaction bar + Voice Reaction button */}
              {!actionMsg.deleted && !actionMsg.callLog ? (
                <div
                  className="flex items-center justify-around px-2.5 py-3 border-b gap-1"
                  style={{ borderColor: 'var(--rk-border-subtle)' }}
                >
                  {!activeChat.isGroup
                    ? QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            reactToMessage(activeChat.id, activeChat.isGroup, actionMsg.id, emoji);
                            setActionMsg(null);
                          }}
                          className="w-9 h-9 rounded-full text-xl flex items-center justify-center hover:scale-125 active:scale-95 transition-transform cursor-pointer"
                        >
                          {emoji}
                        </button>
                      ))
                    : null}
                  <button
                    type="button"
                    onClick={() => {
                      const senderName =
                        actionMsg.senderId === currentUser.uid
                          ? 'You'
                          : users[actionMsg.senderId]?.displayName || title || 'Friend';
                      const preview = buildReplyPreview(actionMsg, senderName);
                      setActionMsg(null);
                      void startVoiceRecording(preview);
                    }}
                    className="h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer active:scale-95 transition-transform shrink-0"
                    style={{
                      backgroundColor: 'rgba(112, 82, 255, 0.16)',
                      color: 'var(--rk-accent)',
                    }}
                    title="Record a voice reaction"
                  >
                    <Mic size={14} /> Voice
                  </button>
                </div>
              ) : null}

              <div className="py-1.5">
                {!actionMsg.deleted && !actionMsg.callLog ? (
                  <button
                    type="button"
                    onClick={() => {
                      const senderName =
                        actionMsg.senderId === currentUser.uid
                          ? 'You'
                          : users[actionMsg.senderId]?.displayName || title || 'Friend';
                      setReplyTo(buildReplyPreview(actionMsg, senderName));
                      setEditingMsg(null);
                      setActionMsg(null);
                      window.setTimeout(() => composerRef.current?.focus(), 60);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold cursor-pointer hover:bg-white/5"
                    style={{ color: 'var(--rk-text)' }}
                  >
                    <Reply size={17} /> Reply
                  </button>
                ) : null}

                {!actionMsg.deleted && actionMsg.text ? (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(actionMsg.text).catch(() => undefined);
                      showToast('Copied message');
                      setActionMsg(null);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold cursor-pointer hover:bg-white/5"
                    style={{ color: 'var(--rk-text)' }}
                  >
                    <Copy size={17} /> Copy
                  </button>
                ) : null}

                {!activeChat.isGroup &&
                actionMsg.senderId === currentUser.uid &&
                !actionMsg.deleted &&
                !actionMsg.callLog &&
                !actionMsg.imageUrl &&
                !actionMsg.attachment &&
                actionMsg.text ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsg({ id: actionMsg.id, text: actionMsg.text });
                      setDraft(actionMsg.text);
                      setReplyTo(null);
                      setActionMsg(null);
                      window.setTimeout(() => {
                        composerRef.current?.focus();
                      }, 60);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold cursor-pointer hover:bg-white/5"
                    style={{ color: 'var(--rk-text)' }}
                  >
                    <Edit3 size={17} /> Edit
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    deleteMessageForMe(actionMsg.id);
                    setActionMsg(null);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold cursor-pointer hover:bg-white/5"
                  style={{ color: 'var(--rk-text)' }}
                >
                  <Trash2 size={17} /> Delete for me
                </button>

                {!activeChat.isGroup &&
                actionMsg.senderId === currentUser.uid &&
                !actionMsg.deleted &&
                !actionMsg.callLog ? (
                  <button
                    type="button"
                    onClick={() => {
                      deleteMessage(activeChat.id, activeChat.isGroup, actionMsg.id);
                      setActionMsg(null);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold text-red-400 cursor-pointer hover:bg-white/5"
                  >
                    <Trash2 size={17} /> Unsend
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {/* Fullscreen View-Once Media Viewer (FLAG_SECURE on Android + privacy shield on web) */}
        {activeViewOnce ? (
          <div
            className="fixed inset-0 z-50 bg-black flex flex-col items-center justify-center p-4 select-none print:hidden"
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            onCopy={(e) => e.preventDefault()}
            onClick={closeActiveViewOnce}
          >
            <div className="absolute top-0 inset-x-0 z-20 flex items-center justify-between px-4 pt-5 pb-3 bg-gradient-to-b from-black/80 to-transparent">
              <div className="inline-flex items-center gap-2 text-white text-xs font-bold">
                <span className="w-5 h-5 rounded-full border border-dashed border-white/80 flex items-center justify-center text-[10px] font-black">
                  1
                </span>
                <span>View once · protected</span>
                <ShieldCheck size={14} className="text-emerald-400" />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  closeActiveViewOnce();
                }}
                className="w-9 h-9 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
                aria-label="Close view-once media"
              >
                <X size={18} />
              </button>
            </div>
            <div
              className="relative max-w-full max-h-[82vh] flex items-center justify-center overflow-hidden rounded-xl"
              onClick={(e) => e.stopPropagation()}
            >
              {activeViewOnce.isVideo ? (
                <video
                  src={activeViewOnce.url}
                  controls
                  autoPlay
                  playsInline
                  controlsList="nodownload noplaybackrate"
                  disablePictureInPicture
                  className={`max-w-full max-h-[82vh] rounded-xl bg-black transition-all duration-150 ${
                    viewOnceShielded ? 'blur-3xl opacity-0 scale-95' : ''
                  }`}
                />
              ) : (
                <img
                  src={activeViewOnce.url}
                  alt="View once photo"
                  draggable={false}
                  className={`max-w-full max-h-[82vh] object-contain rounded-xl pointer-events-none transition-all duration-150 ${
                    viewOnceShielded ? 'blur-3xl opacity-0 scale-95' : ''
                  }`}
                />
              )}

              {/* Subtle anti-capture watermark overlay */}
              {!viewOnceShielded ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden flex flex-col justify-between py-6 opacity-[0.14]"
                >
                  {[0, 1, 2].map((row) => (
                    <div
                      key={row}
                      className="flex items-center justify-around -rotate-12 whitespace-nowrap text-[11px] font-black tracking-[0.22em] text-white uppercase"
                    >
                      <span>@{currentUser.username || 'rocket'} · VIEW ONCE</span>
                      <span>@{currentUser.username || 'rocket'} · VIEW ONCE</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="absolute inset-0 bg-black flex flex-col items-center justify-center gap-2 text-center px-6">
                  <ShieldCheck size={34} className="text-emerald-400" />
                  <div className="text-sm font-bold text-white">Protected View-Once</div>
                  <div className="text-xs text-white/65">
                    Screenshots and screen capture are blocked while viewing.
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewOnceShielded(false)}
                    className="mt-2 px-4 py-1.5 rounded-full text-xs font-bold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--rk-accent)' }}
                  >
                    Tap to resume viewing
                  </button>
                </div>
              )}
            </div>
            <div className="mt-4 text-[11px] font-medium text-white/60 text-center">
              Screenshots blocked on Android app · Tap outside or X to close &amp; delete
            </div>
          </div>
        ) : null}

        {/* Create Poll Modal */}
        <ModalShell
          open={pollModalOpen}
          onClose={() => setPollModalOpen(false)}
          title="Create a poll"
        >
          <form onSubmit={(e) => void handleCreatePoll(e)} className="space-y-3.5">
            <div className="space-y-1">
              <label className="text-xs font-bold" style={{ color: 'var(--rk-text-secondary)' }}>
                Question
              </label>
              <input
                type="text"
                maxLength={140}
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Where should we hang out tonight?"
                className="w-full px-3.5 py-2.5 rounded-xl text-sm border outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold" style={{ color: 'var(--rk-text-secondary)' }}>
                Options ({pollOptions.length}/6)
              </label>
              {pollOptions.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={80}
                    value={opt}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPollOptions((prev) => prev.map((item, i) => (i === idx ? val : item)));
                    }}
                    placeholder={`Option ${idx + 1}`}
                    className="flex-1 px-3.5 py-2 rounded-xl text-sm border outline-none"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border)',
                      color: 'var(--rk-text)',
                    }}
                  />
                  {pollOptions.length > 2 ? (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                      className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                      style={{ color: 'var(--rk-text-muted)' }}
                      aria-label="Remove option"
                    >
                      <X size={15} />
                    </button>
                  ) : null}
                </div>
              ))}
              {pollOptions.length < 6 ? (
                <button
                  type="button"
                  onClick={() => setPollOptions((prev) => [...prev, ''])}
                  className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer py-1"
                  style={{ color: 'var(--rk-accent)' }}
                >
                  <Plus size={14} /> Add option
                </button>
              ) : null}
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={pollAllowMultiple}
              onClick={() => setPollAllowMultiple((v) => !v)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: pollAllowMultiple ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
              }}
            >
              <span className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                Allow multiple answers
              </span>
              <span
                className="w-9 h-5 rounded-full p-0.5 transition-colors flex items-center"
                style={{
                  backgroundColor: pollAllowMultiple
                    ? 'var(--rk-accent)'
                    : 'rgba(148,163,184,0.35)',
                }}
              >
                <span
                  className={`w-4 h-4 rounded-full bg-white transition-transform ${
                    pollAllowMultiple ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            <button
              type="submit"
              disabled={creatingPoll}
              className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              {creatingPoll ? 'Sending poll...' : 'Send Poll'}
            </button>
          </form>
        </ModalShell>
      </div>
    );
  }

  // Chats List View
  return (
    <div
      className="pb-28 w-full max-w-full overflow-x-hidden overscroll-x-none"
      style={{ paddingBottom: 'calc(7rem + env(safe-area-inset-bottom, 0px))' }}
    >
      {/* Header */}
      <header
        className="flex items-center justify-between px-4 pt-3 pb-2"
        style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
      >
        <RocketBrand compact showSpark />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCreateGroupOpen(true)}
            title="Create group"
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              color: 'var(--rk-text)',
            }}
          >
            <Users size={18} />
          </button>
          <button
            type="button"
            onClick={onOpenFriends}
            title="Start conversation"
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              color: 'var(--rk-text)',
            }}
          >
            <Edit3 size={17} />
          </button>
          <button type="button" onClick={onOpenProfile} className="cursor-pointer">
            <RocketAvatar
              uid={currentUser.uid}
              name={currentUser.displayName}
              photoUrl={currentUser.photoUrl}
              size={36}
            />
          </button>
        </div>
      </header>

      <div className="px-4 pt-2 space-y-3">
        <div>
          <div className="flex items-center gap-2">
            {showArchivedView ? (
              <button
                type="button"
                onClick={() => setShowArchivedView(false)}
                className="p-1 -ml-1 rounded-full cursor-pointer"
                style={{ color: 'var(--rk-text)' }}
              >
                <ArrowLeft size={20} />
              </button>
            ) : null}
            <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
              {showArchivedView ? 'Archived' : 'Messages'}
            </h1>
            {!showArchivedView && totalVisibleCount > 0 ? (
              <span
                className="text-xs font-bold px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  color: 'var(--rk-text-secondary)',
                }}
              >
                {totalVisibleCount}
              </span>
            ) : null}
          </div>
          <p className="text-sm mt-0.5" style={{ color: 'var(--rk-text-secondary)' }}>
            {showArchivedView ? 'Chats tucked away from your main inbox.' : 'Keep the conversation moving.'}
          </p>
        </div>

        {/* Search Bar */}
        <div
          className="flex items-center gap-2 h-11 rounded-full border px-3.5"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <Search size={17} style={{ color: 'var(--rk-text-secondary)' }} />
          <input
            type="search"
            name="rocket_search_chats"
            autoComplete="off"
            aria-autocomplete="none"
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations..."
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: 'var(--rk-text)' }}
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="cursor-pointer"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <X size={16} />
            </button>
          ) : null}
        </div>

        {/* Filter Pills */}
        {!showArchivedView && totalVisibleCount > 0 ? (
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'all', label: `All ${totalVisibleCount}` },
                { id: 'unread', label: visibleUnreadCount > 0 ? `Unread ${visibleUnreadCount}` : 'Unread' },
                ...(visibleDirectCount > 0 && visibleGroupCount > 0
                  ? [
                      { id: 'direct' as const, label: `Direct ${visibleDirectCount}` },
                      { id: 'groups' as const, label: `Groups ${visibleGroupCount}` },
                    ]
                  : []),
              ] as const
            ).map((f) => {
              const selected = activeFilter === f.id;
              const isUnreadPill = f.id === 'unread' && visibleUnreadCount > 0;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFilter(f.id)}
                  className="px-3.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer transition-colors shrink-0"
                  style={{
                    backgroundColor: selected
                      ? isUnreadPill
                        ? 'rgba(16, 185, 129, 0.16)'
                        : 'var(--rk-surface-secondary)'
                      : 'transparent',
                    borderColor: selected
                      ? isUnreadPill
                        ? '#10B981'
                        : 'var(--rk-accent)'
                      : isUnreadPill
                        ? 'rgba(16, 185, 129, 0.45)'
                        : 'var(--rk-border-subtle)',
                    color: selected
                      ? isUnreadPill
                        ? '#34D399'
                        : 'var(--rk-text)'
                      : isUnreadPill
                        ? '#34D399'
                        : 'var(--rk-text-muted)',
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Archived Banner */}
        {!showArchivedView && archivedCount > 0 ? (
          <button
            type="button"
            onClick={() => setShowArchivedView(true)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl border cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl border flex items-center justify-center"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <Archive size={16} style={{ color: 'var(--rk-accent)' }} />
              </div>
              <div className="text-left">
                <div className="text-sm font-semibold" style={{ color: 'var(--rk-text)' }}>
                  Archived
                </div>
                <div className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                  {archivedCount} {archivedCount === 1 ? 'chat' : 'chats'}
                </div>
              </div>
            </div>
            <span className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
              View →
            </span>
          </button>
        ) : null}
      </div>

      {/* Incoming Call Banner Inside Messages List (tap to open full-screen call screen) */}
      {activeCall?.status === 'incoming' ? (
        <div className="px-4 mt-3">
          <div
            className="w-full rounded-2xl border p-3 flex items-center justify-between gap-2.5 shadow-lg"
            style={{
              backgroundColor: 'rgba(16, 185, 129, 0.14)',
              borderColor: 'rgba(16, 185, 129, 0.5)',
            }}
          >
            <button
              type="button"
              onClick={expandIncomingCall}
              className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
            >
              <div className="relative shrink-0">
                {!isIncomingSilenced ? (
                  <span className="absolute inset-0 -m-1 rounded-full border-2 border-[#10B981] animate-ping" />
                ) : null}
                <RocketAvatar
                  uid={activeCall.peerUid}
                  name={activeCall.peerName}
                  photoUrl={activeCall.peerPhotoUrl}
                  size={44}
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#34D399] flex items-center gap-1">
                  {activeCall.kind === 'video' ? <Video size={13} /> : <PhoneCall size={13} />}
                  Incoming {activeCall.kind === 'video' ? 'video' : 'voice'} call
                </div>
                <div className="text-sm font-extrabold truncate" style={{ color: 'var(--rk-text)' }}>
                  {activeCall.peerName}
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                  Tap to open full-screen &amp; answer
                </div>
              </div>
            </button>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={declineCall}
                className="w-9 h-9 rounded-full bg-red-500 text-white flex items-center justify-center cursor-pointer active:scale-95"
                aria-label="Decline call"
              >
                <PhoneOff size={16} />
              </button>
              <button
                type="button"
                onClick={expandIncomingCall}
                className="px-3 h-9 rounded-full bg-[#10B981] text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer active:scale-95"
              >
                Open
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Chat Rows */}
      <div className="mt-3 w-full max-w-full overflow-x-hidden">
        {listItems.length === 0 ? (
          <div className="text-center py-14 px-6 space-y-3">
            <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              {searchQuery ? 'No results' : 'No conversations here'}
            </div>
            <p className="text-sm" style={{ color: 'var(--rk-text-secondary)' }}>
              {searchQuery
                ? `No conversations matching "${searchQuery}".`
                : 'Open a chat from your friends list or create a group.'}
            </p>
          </div>
        ) : (
          listItems.map((item) => {
            const id = item.kind === 'group' ? item.group.id : item.conversation.id;
            const pref = chatPrefs[id];
            const isGroup = item.kind === 'group';
            const other = !isGroup ? users[item.conversation.otherUid] : undefined;
            const title = isGroup ? item.group.name : other?.displayName || 'Friend';
            const preview = isGroup
              ? item.group.lastMessage || 'Group created'
              : item.conversation.lastMessage || 'Start a conversation';
            const time = formatChatTime(item.sortTime);

            const unreadCount = isGroup
              ? item.group.unreadCount || 0
              : item.conversation.unreadCount || 0;
            const isUnread = unreadCount > 0;
            const isLastFromMe = isGroup
              ? item.group.lastSenderUid === currentUser.uid
              : item.conversation.lastSenderUid === currentUser.uid;
            const isLastCallLog = Boolean(!isGroup && parseCallLogMessageText(preview));
            const isLastSeen = !isGroup && !isLastCallLog && Boolean(item.conversation.lastMessageSeen);
            const isLastDelivered = !isGroup && !isLastCallLog && Boolean(item.conversation.lastMessageDelivered);

            return (
              <div
                key={id}
                className="relative flex items-center gap-3 px-4 py-3 border-b hover:bg-white/[0.03] transition-colors select-none"
                style={{
                  borderColor: 'var(--rk-border-subtle)',
                  backgroundColor: isUnread ? 'rgba(16, 185, 129, 0.08)' : undefined,
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  const startX = e.clientX;
                  const startY = e.clientY;
                  if (chatLongPressRef.current) window.clearTimeout(chatLongPressRef.current.timer);
                  const timer = window.setTimeout(() => {
                    chatLongPressRef.current = null;
                    setActionChatId(id);
                    try {
                      navigator.vibrate?.(18);
                    } catch {
                      // ignore
                    }
                  }, 450);
                  chatLongPressRef.current = { timer, startX, startY };
                }}
                onPointerMove={(e) => {
                  const st = chatLongPressRef.current;
                  if (!st) return;
                  if (Math.abs(e.clientX - st.startX) > 10 || Math.abs(e.clientY - st.startY) > 10) {
                    window.clearTimeout(st.timer);
                    chatLongPressRef.current = null;
                  }
                }}
                onPointerUp={() => {
                  if (chatLongPressRef.current) {
                    window.clearTimeout(chatLongPressRef.current.timer);
                    chatLongPressRef.current = null;
                  }
                }}
                onPointerCancel={() => {
                  if (chatLongPressRef.current) {
                    window.clearTimeout(chatLongPressRef.current.timer);
                    chatLongPressRef.current = null;
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setActionChatId(id);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (actionChatId === id) return;
                    if (
                      activeCall?.status === 'incoming' &&
                      !isGroup &&
                      activeCall.peerUid === item.conversation.otherUid
                    ) {
                      expandIncomingCall();
                      return;
                    }
                    setActiveChat({ id, isGroup });
                  }}
                  className="flex-1 flex items-center gap-3 min-w-0 text-left cursor-pointer"
                >
                  <RocketAvatar
                    uid={isGroup ? id : other?.uid || id}
                    name={title}
                    photoUrl={other?.photoUrl}
                    size={48}
                    online={other?.online}
                    colorOverride={isGroup ? '#38BDF8' : undefined}
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-sm truncate ${isUnread ? 'font-extrabold' : 'font-bold'}`}
                          style={{ color: 'var(--rk-text)' }}
                        >
                          {title}
                        </span>
                        {pref?.pinned ? (
                          <Pin size={12} style={{ color: 'var(--rk-accent)' }} />
                        ) : null}
                        {pref?.muted ? (
                          <BellOff size={12} style={{ color: 'var(--rk-text-muted)' }} />
                        ) : null}
                      </div>
                      <span
                        className={`text-[11px] shrink-0 ${isUnread ? 'font-bold' : ''}`}
                        style={{ color: isUnread ? '#10B981' : 'var(--rk-text-muted)' }}
                      >
                        {time}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <div className="flex items-center gap-1 min-w-0">
                        {isLastFromMe && !isUnread && !isLastCallLog ? (
                          isGroup ? (
                            <Check
                              size={13}
                              className="shrink-0"
                              style={{ color: 'var(--rk-text-muted)' }}
                            />
                          ) : isLastSeen ? (
                            <CheckCheck
                              size={14}
                              className="shrink-0"
                              style={{ color: '#53BDEB' }}
                            />
                          ) : isLastDelivered ? (
                            <CheckCheck
                              size={14}
                              className="shrink-0"
                              style={{ color: 'var(--rk-text-muted)' }}
                            />
                          ) : (
                            <Check
                              size={13}
                              className="shrink-0"
                              style={{ color: 'var(--rk-text-muted)' }}
                            />
                          )
                        ) : null}
                        <p
                          className={`text-xs truncate ${isUnread ? 'font-semibold' : ''}`}
                          style={{
                            color: isUnread ? 'var(--rk-text)' : 'var(--rk-text-secondary)',
                          }}
                        >
                          {preview}
                        </p>
                      </div>
                      {isUnread ? (
                        <span
                          className="min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: pref?.muted ? 'var(--rk-surface-tertiary)' : '#10B981',
                            color: pref?.muted ? 'var(--rk-text)' : '#051B11',
                          }}
                        >
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setMenuChatId((prev) => (prev === id ? null : id))}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ color: 'var(--rk-text-muted)' }}
                  aria-label="Chat options"
                >
                  <MoreVertical size={16} />
                </button>

                {menuChatId === id ? (
                  <div
                    className="absolute right-4 top-12 z-30 w-44 rounded-2xl border shadow-xl py-1.5"
                    style={{
                      backgroundColor: 'var(--rk-surface)',
                      borderColor: 'var(--rk-border)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { pinned: !pref?.pinned });
                        setMenuChatId(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold cursor-pointer hover:bg-white/5"
                      style={{ color: 'var(--rk-text)' }}
                    >
                      <Pin size={14} /> {pref?.pinned ? 'Unpin chat' : 'Pin chat'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { muted: !pref?.muted });
                        setMenuChatId(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold cursor-pointer hover:bg-white/5"
                      style={{ color: 'var(--rk-text)' }}
                    >
                      <BellOff size={14} /> {pref?.muted ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { archived: !pref?.archived, pinned: false });
                        setMenuChatId(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold cursor-pointer hover:bg-white/5"
                      style={{ color: 'var(--rk-text)' }}
                    >
                      <Archive size={14} /> {pref?.archived ? 'Unarchive' : 'Archive'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { deleted: true });
                        setMenuChatId(null);
                        showToast('Chat removed from your view');
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-red-400 cursor-pointer hover:bg-white/5"
                    >
                      <Trash2 size={14} /> Delete chat
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Instagram-style Long-Press Chat Row Action Sheet */}
      {actionChatId ? (() => {
        const targetItem = listItems.find((it) =>
          (it.kind === 'group' ? it.group.id : it.conversation.id) === actionChatId,
        );
        const pref = chatPrefs[actionChatId];
        const targetTitle = targetItem
          ? targetItem.kind === 'group'
            ? targetItem.group.name
            : users[targetItem.conversation.otherUid]?.displayName || 'Chat'
          : 'Chat';
        return (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end justify-center p-3"
            onClick={() => setActionChatId(null)}
          >
            <div
              className="w-full max-w-[420px] rounded-3xl border shadow-2xl overflow-hidden"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border)',
                marginBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="px-4 py-3 border-b flex items-center justify-between"
                style={{ borderColor: 'var(--rk-border-subtle)' }}
              >
                <span className="text-sm font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                  {targetTitle}
                </span>
                <button
                  type="button"
                  onClick={() => setActionChatId(null)}
                  className="p-1 cursor-pointer"
                  style={{ color: 'var(--rk-text-muted)' }}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="py-1.5">
                <button
                  type="button"
                  onClick={() => {
                    updateChatPref(actionChatId, { pinned: !pref?.pinned });
                    setActionChatId(null);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold cursor-pointer hover:bg-white/5"
                  style={{ color: 'var(--rk-text)' }}
                >
                  <Pin size={17} /> {pref?.pinned ? 'Unpin chat' : 'Pin chat'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateChatPref(actionChatId, { muted: !pref?.muted });
                    setActionChatId(null);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold cursor-pointer hover:bg-white/5"
                  style={{ color: 'var(--rk-text)' }}
                >
                  <BellOff size={17} /> {pref?.muted ? 'Unmute notifications' : 'Mute notifications'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateChatPref(actionChatId, { archived: !pref?.archived, pinned: false });
                    setActionChatId(null);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold cursor-pointer hover:bg-white/5"
                  style={{ color: 'var(--rk-text)' }}
                >
                  <Archive size={17} /> {pref?.archived ? 'Unarchive chat' : 'Archive chat'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateChatPref(actionChatId, { deleted: true });
                    setActionChatId(null);
                    showToast('Chat removed from your view');
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-semibold text-red-400 cursor-pointer hover:bg-white/5"
                >
                  <Trash2 size={17} /> Delete chat
                </button>
              </div>
            </div>
          </div>
        );
      })() : null}

      {/* Create Group Modal */}
      <ModalShell
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        title="New group chat"
      >
        <form onSubmit={handleCreateGroup} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Group name
            </label>
            <input
              type="text"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="e.g. Weekend Plans 🚀"
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Description (optional)
            </label>
            <input
              type="text"
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              placeholder="What is this group about?"
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Add friends ({selectedMemberIds.length})
            </div>
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {friendIds.map((uid) => {
                const friend = users[uid];
                if (!friend) return null;
                const selected = selectedMemberIds.includes(uid);
                return (
                  <button
                    key={uid}
                    type="button"
                    onClick={() =>
                      setSelectedMemberIds((prev) =>
                        prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
                      )
                    }
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl cursor-pointer"
                    style={{ backgroundColor: 'var(--rk-surface-secondary)' }}
                  >
                    <div className="flex items-center gap-2.5">
                      <RocketAvatar uid={uid} name={friend.displayName} size={32} />
                      <div className="text-left">
                        <div className="text-sm font-semibold" style={{ color: 'var(--rk-text)' }}>
                          {friend.displayName}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                          @{friend.username}
                        </div>
                      </div>
                    </div>
                    <div
                      className="w-5 h-5 rounded-md border flex items-center justify-center"
                      style={{
                        backgroundColor: selected ? 'var(--rk-accent)' : 'transparent',
                        borderColor: selected ? 'var(--rk-accent)' : 'var(--rk-border)',
                        color: '#FFFFFF',
                      }}
                    >
                      {selected ? <Check size={13} /> : null}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={!groupName.trim()}
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-40"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            Create Group
          </button>
        </form>
      </ModalShell>
    </div>
  );
}
