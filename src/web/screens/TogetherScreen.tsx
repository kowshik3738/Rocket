import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Crown,
  Film,
  FolderOpen,
  Gamepad2,
  Globe,
  Hash,
  ListVideo,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  MonitorPlay,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Tv,
  UserPlus,
  Users,
  X,
  Youtube,
} from 'lucide-react';
import {
  connectGoogleDrive,
  disconnectGoogleDrive,
  DriveAuthState,
  DriveVideoItem,
  getDriveAuthState,
  GoogleLogoMark,
  listDriveVideos,
  subscribeDriveAuth,
} from '../drive-oauth';
import { useRocket } from '../store';
import { useTogether } from '../together-client';
import {
  ControllerMode,
  extractGoogleDriveEmbedUrl,
  extractYouTubeId,
  GAME_CONFIG,
  GameType,
  isValidSafeUrl,
  LiveChatReplyPreview,
  normalizeSafeUrl,
  TOGETHER_QUICK_PICKS,
  WATCH_SOURCE_CONFIG,
  WatchSourceType,
} from '../types';
import {
  Connect4Board,
  GameRematchBar,
  RpsBoard,
  TicTacToeBoard,
  WordGuessBoard,
} from '../components/GameBoards';
import { LiveChatBubble, LiveTypingIndicator } from '../components/LiveChatBubble';
import { canCaptureScreen } from '../native-screen-share';
import { TogetherPlayer } from '../components/TogetherPlayer';
import { ModalShell, RocketAvatar } from '../components/ui';

const GAME_KEYS: GameType[] = ['tictactoe', 'connect4', 'rps', 'wordguess'];

const SOURCE_KEYS: WatchSourceType[] = [
  'youtube',
  'screen_share',
  'local_file',
  'video_url',
  'drive',
];

const ROOM_REACTIONS = ['🔥', '😂', '❤️', '🍿', '🤯', '🚀'];

function SourceIcon({ type, color, size = 20 }: { type: WatchSourceType; color: string; size?: number }) {
  switch (type) {
    case 'youtube':
      return <Youtube size={size} style={{ color }} />;
    case 'screen_share':
      return <MonitorPlay size={size} style={{ color }} />;
    case 'netflix':
    case 'prime':
    case 'hotstar':
      return <Film size={size} style={{ color }} />;
    case 'local_file':
      return <FolderOpen size={size} style={{ color }} />;
    case 'drive':
      return <Tv size={size} style={{ color }} />;
    default:
      return <Globe size={size} style={{ color }} />;
  }
}

export function TogetherScreen() {
  const { currentUser, users, friendIds, showToast } = useRocket();
  const {
    connectionError,
    retryConnection,
    socketId,
    rooms,
    activeRoom,
    serverOffsetMs,
    floatingReactions,
    localScreenStream,
    remoteScreenStream,
    isMicOn,
    createRoom,
    joinRoom,
    leaveRoom,
    endRoom,
    sendPlayback,
    updateRoomSettings,
    switchRoomSource,
    clearRoomMedia,
    addToQueue,
    playQueueItem,
    removeQueueItem,
    sendRoomChat,
    reactToRoomMessage,
    setRoomTyping,
    roomTypingUsers,
    sendRoomReaction,
    inviteFriendsToRoom,
    startScreenShare,
    stopScreenShare,
    toggleMic,
    uploadLocalVideo,
    games,
    activeGame,
    createGame,
    joinGame,
    leaveGame,
    deleteGame,
    sendGameMove,
    requestRematch,
    sendGameChat,
    reactToGameMessage,
    setGameTyping,
    gameTypingUsers,
    inviteFriendsToGame,
  } = useTogether();

  // Lobby mode switcher (Watch vs Games)
  const [togetherTab, setTogetherTab] = useState<'watch' | 'games'>('watch');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [gameCodeInput, setGameCodeInput] = useState('');

  // Create Game Modal State
  const [gameModalOpen, setGameModalOpen] = useState(false);
  const [selectedGameType, setSelectedGameType] = useState<GameType>('tictactoe');
  const [gameTitleInput, setGameTitleInput] = useState('');
  const [gameInviteSelection, setGameInviteSelection] = useState<string[]>([]);

  // Active Game Room State
  const [gameChatInput, setGameChatInput] = useState('');
  const [gameReplyTo, setGameReplyTo] = useState<LiveChatReplyPreview | null>(null);
  const [gameReactionPickerId, setGameReactionPickerId] = useState<string | null>(null);
  const [gameHighlightedMsgId, setGameHighlightedMsgId] = useState<string | null>(null);
  const [gameInviteModalOpen, setGameInviteModalOpen] = useState(false);
  const [inGameInviteSelection, setInGameInviteSelection] = useState<string[]>([]);
  const [deleteConfirmGame, setDeleteConfirmGame] = useState<{ id: string; title: string } | null>(null);
  const gameChatEndRef = useRef<HTMLDivElement>(null);
  const gameChatInputRef = useRef<HTMLInputElement>(null);
  const gameTypingTimerRef = useRef<number | null>(null);
  const gameLastTypingSentRef = useRef<number>(0);

  useEffect(() => {
    gameChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeGame?.messages.length, gameTypingUsers.length]);

  useEffect(() => {
    if (!activeGame) {
      setGameReplyTo(null);
      setGameReactionPickerId(null);
    }
  }, [activeGame?.id]);

  const openCreateGameModal = (type: GameType) => {
    setSelectedGameType(type);
    setGameTitleInput(GAME_CONFIG[type].name);
    setGameInviteSelection([]);
    setGameModalOpen(true);
  };

  // Create Room Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedSource, setSelectedSource] = useState<WatchSourceType>('youtube');
  const [roomTitle, setRoomTitle] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [controllerMode, setControllerMode] = useState<ControllerMode>('everyone');
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [modalError, setModalError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [driveAuth, setDriveAuth] = useState<DriveAuthState>(() => getDriveAuthState());
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveFiles, setDriveFiles] = useState<DriveVideoItem[]>([]);
  const [driveFilesLoading, setDriveFilesLoading] = useState(false);
  const [driveFilesError, setDriveFilesError] = useState<string | null>(null);
  const [driveSearch, setDriveSearch] = useState('');
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);

  useEffect(() => subscribeDriveAuth(setDriveAuth), []);
  useEffect(() => {
    if (!activeRoom && isPlayerFullscreen) {
      setIsPlayerFullscreen(false);
    }
  }, [activeRoom, isPlayerFullscreen]);

  const fetchUserDriveVideos = async (searchText?: string) => {
    setDriveFilesLoading(true);
    setDriveFilesError(null);
    const res = await listDriveVideos(searchText);
    if (!res.ok) {
      setDriveFiles([]);
      setDriveFilesError(res.error);
    } else {
      setDriveFiles(res.files);
    }
    setDriveFilesLoading(false);
  };

  useEffect(() => {
    if (!modalOpen || selectedSource !== 'drive' || !driveAuth.connected) return;
    const timer = window.setTimeout(() => {
      void fetchUserDriveVideos(driveSearch);
    }, driveSearch ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [modalOpen, selectedSource, driveAuth.connected, driveSearch]);

  // Inside-room tabs & modals
  const [roomPanel, setRoomPanel] = useState<'chat' | 'queue' | 'switch'>('chat');
  const [chatInput, setChatInput] = useState('');
  const [isRoomChatTyping, setIsRoomChatTyping] = useState(false);
  const [roomReplyTo, setRoomReplyTo] = useState<LiveChatReplyPreview | null>(null);
  const [roomReactionPickerId, setRoomReactionPickerId] = useState<string | null>(null);
  const [roomHighlightedMsgId, setRoomHighlightedMsgId] = useState<string | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteSelection, setInviteSelection] = useState<string[]>([]);
  const [queueUrl, setQueueUrl] = useState('');
  const [queueTitle, setQueueTitle] = useState('');
  const [switchUrl, setSwitchUrl] = useState('');
  const [switchTitle, setSwitchTitle] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const switchFileRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const roomChatInputRef = useRef<HTMLInputElement>(null);
  const roomTypingTimerRef = useRef<number | null>(null);
  const roomBlurTimerRef = useRef<number | null>(null);
  const roomLastTypingSentRef = useRef<number>(0);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeRoom?.messages.length, roomTypingUsers.length]);

  useEffect(() => {
    if (!activeRoom) {
      setRoomReplyTo(null);
      setRoomReactionPickerId(null);
      setIsRoomChatTyping(false);
    }
  }, [activeRoom?.id]);

  // Keep chat scrolled to bottom when typing mode activates & auto-restore bars when Android keyboard closes
  useEffect(() => {
    if (!isRoomChatTyping) return;
    const scrollTimer = window.setTimeout(() => {
      chatEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }, 140);
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) {
      return () => window.clearTimeout(scrollTimer);
    }
    let baselineHeight = Math.max(window.innerHeight, vv.height);
    let sawKeyboardShrink = vv.height < baselineHeight - 100;
    const onResize = () => {
      if (vv.height > baselineHeight) baselineHeight = vv.height;
      const shrunk = vv.height < baselineHeight - 100;
      if (shrunk) {
        sawKeyboardShrink = true;
        window.setTimeout(() => {
          chatEndRef.current?.scrollIntoView({ behavior: 'auto' });
        }, 60);
      } else if (sawKeyboardShrink) {
        setIsRoomChatTyping(false);
        if (document.activeElement === roomChatInputRef.current) {
          roomChatInputRef.current?.blur();
        }
      }
    };
    vv.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(scrollTimer);
      vv.removeEventListener('resize', onResize);
    };
  }, [isRoomChatTyping]);

  useEffect(() => {
    if (roomPanel !== 'chat' && isRoomChatTyping) {
      setIsRoomChatTyping(false);
    }
  }, [roomPanel, isRoomChatTyping]);

  const jumpToLiveMessage = (messageId: string, scope: 'room' | 'game') => {
    const el = document.querySelector(`[data-live-msg-id="${CSS.escape(messageId)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (scope === 'room') {
      setRoomHighlightedMsgId(messageId);
      window.setTimeout(() => {
        setRoomHighlightedMsgId((prev) => (prev === messageId ? null : prev));
      }, 1500);
    } else {
      setGameHighlightedMsgId(messageId);
      window.setTimeout(() => {
        setGameHighlightedMsgId((prev) => (prev === messageId ? null : prev));
      }, 1500);
    }
  };

  useEffect(() => {
    return () => {
      if (roomTypingTimerRef.current !== null) window.clearTimeout(roomTypingTimerRef.current);
      if (roomBlurTimerRef.current !== null) window.clearTimeout(roomBlurTimerRef.current);
      if (gameTypingTimerRef.current !== null) window.clearTimeout(gameTypingTimerRef.current);
    };
  }, []);

  const openCreateModal = (source: WatchSourceType) => {
    const conf = WATCH_SOURCE_CONFIG[source];
    setSelectedSource(source);
    setRoomTitle(`${conf.name} Party`);
    setMediaUrl(conf.portalUrl || '');
    setLocalFile(null);
    setUploadProgress(null);
    setSelectedFriends([]);
    setModalError('');
    setSubmitting(false);
    setModalOpen(true);
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setModalError('');

    const conf = WATCH_SOURCE_CONFIG[selectedSource];
    let finalUrl = mediaUrl.trim();
    let mediaTitle = conf.name;

    if (selectedSource === 'youtube') {
      const ytId = extractYouTubeId(finalUrl);
      if (!ytId) {
        setModalError('Enter a valid YouTube link (youtube.com, youtu.be, Shorts) or 11-character video ID.');
        return;
      }
      finalUrl = `https://www.youtube.com/watch?v=${ytId}`;
      mediaTitle = roomTitle.trim() || 'YouTube Video';
    } else if (selectedSource === 'drive') {
      const normalizedDrive = normalizeSafeUrl(finalUrl);
      if (!extractGoogleDriveEmbedUrl(normalizedDrive)) {
        setModalError('Enter a valid Google Drive share link (drive.google.com/file/d/...).');
        return;
      }
      finalUrl = normalizedDrive;
      mediaTitle = roomTitle.trim() || 'Google Drive Video';
    } else if (selectedSource === 'local_file') {
      if (!localFile) {
        setModalError('Pick an MP4, WebM, OGG, or MOV file from your device first.');
        return;
      }
      setSubmitting(true);
      setUploadProgress(5);
      try {
        finalUrl = await uploadLocalVideo(localFile, (pct) => setUploadProgress(pct));
        mediaTitle = localFile.name;
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Video upload failed.');
        setSubmitting(false);
        setUploadProgress(null);
        return;
      }
    } else if (selectedSource === 'screen_share') {
      finalUrl = '';
      mediaTitle = 'Live Screen Share';
    } else {
      const normalizedUrl = normalizeSafeUrl(finalUrl || conf.portalUrl || '');
      if (!isValidSafeUrl(normalizedUrl)) {
        setModalError('Provide a valid https:// video link or streaming URL.');
        return;
      }
      finalUrl = normalizedUrl;
      mediaTitle = roomTitle.trim() || conf.name;
    }

    createRoom({
      title: roomTitle.trim() || `${conf.name} Watch Party`,
      sourceType: selectedSource,
      mediaUrl: finalUrl,
      mediaTitle,
      controllerMode,
      invitedUids: selectedFriends,
    });

    setModalOpen(false);
    setSubmitting(false);
    setUploadProgress(null);

    if (selectedSource === 'screen_share' && canCaptureScreen()) {
      window.setTimeout(() => {
        void startScreenShare();
      }, 450);
    }
  };

  const handleCopyInvite = () => {
    if (!activeRoom) return;
    const text = `Join my Watch Party "${activeRoom.title}" in Rocket Together! Room Code: ${activeRoom.code}`;
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    showToast(`Invite code copied: ${activeRoom.code}`);
  };

  const inferSourceFromUrl = (rawUrl: string): WatchSourceType | null => {
    const clean = rawUrl.trim();
    if (extractYouTubeId(clean)) return 'youtube';
    if (extractGoogleDriveEmbedUrl(clean)) return 'drive';
    if (isValidSafeUrl(clean)) return 'video_url';
    return null;
  };

  // ==================== ACTIVE LIVE WATCH ROOM ====================
  if (activeRoom) {
    const meParticipant = activeRoom.participants.find((p) => p.socketId === socketId);
    const isHost = Boolean(meParticipant?.isHost || activeRoom.hostUid === currentUser.uid);
    const canControl = activeRoom.controllerMode === 'everyone' || isHost;

    const handleSendChat = (e: React.FormEvent) => {
      e.preventDefault();
      if (!chatInput.trim()) return;
      if (roomTypingTimerRef.current !== null) {
        window.clearTimeout(roomTypingTimerRef.current);
        roomTypingTimerRef.current = null;
      }
      setRoomTyping(false);
      roomLastTypingSentRef.current = 0;
      sendRoomChat(chatInput, roomReplyTo);
      setChatInput('');
      setRoomReplyTo(null);
    };

    const handleRoomChatInputChange = (nextVal: string) => {
      const val = nextVal.slice(0, 500);
      setChatInput(val);
      if (roomTypingTimerRef.current !== null) {
        window.clearTimeout(roomTypingTimerRef.current);
        roomTypingTimerRef.current = null;
      }
      if (!val.trim()) {
        setRoomTyping(false);
        roomLastTypingSentRef.current = 0;
        return;
      }
      const now = Date.now();
      if (now - roomLastTypingSentRef.current > 2400) {
        roomLastTypingSentRef.current = now;
        setRoomTyping(true);
      }
      roomTypingTimerRef.current = window.setTimeout(() => {
        setRoomTyping(false);
        roomLastTypingSentRef.current = 0;
        roomTypingTimerRef.current = null;
      }, 2800);
    };

    const handleAddQueue = (e: React.FormEvent) => {
      e.preventDefault();
      const src = inferSourceFromUrl(queueUrl);
      if (!src) {
        showToast('Paste a valid YouTube, Google Drive, or MP4 link.');
        return;
      }
      const ytId = src === 'youtube' ? extractYouTubeId(queueUrl) : null;
      const finalUrl = ytId
        ? `https://www.youtube.com/watch?v=${ytId}`
        : normalizeSafeUrl(queueUrl);
      addToQueue(
        queueTitle.trim() || WATCH_SOURCE_CONFIG[src].name,
        src,
        finalUrl,
      );
      setQueueUrl('');
      setQueueTitle('');
    };

    const handleSwitchVideo = (e: React.FormEvent) => {
      e.preventDefault();
      const src = inferSourceFromUrl(switchUrl);
      if (!src) {
        showToast('Paste a valid YouTube, Google Drive, or MP4 link.');
        return;
      }
      const ytId = src === 'youtube' ? extractYouTubeId(switchUrl) : null;
      const finalUrl = ytId
        ? `https://www.youtube.com/watch?v=${ytId}`
        : normalizeSafeUrl(switchUrl);
      switchRoomSource(src, finalUrl, switchTitle.trim() || WATCH_SOURCE_CONFIG[src].name);
      setSwitchUrl('');
      setSwitchTitle('');
      setRoomPanel('chat');
    };

    const handleSwitchLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      showToast(`Uploading "${file.name}" for everyone in the room...`);
      try {
        const url = await uploadLocalVideo(file);
        switchRoomSource('local_file', url, file.name);
        setRoomPanel('chat');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Upload failed');
      }
    };

    return (
      <div
        className={`flex flex-col h-[100dvh] overflow-hidden ${
          isPlayerFullscreen ? 'bg-transparent' : ''
        }`}
      >
        {/* Room Header */}
        {!isPlayerFullscreen ? (
        <header
          className="flex items-center justify-between gap-2 px-3 py-2.5 border-b shrink-0"
          style={{
            paddingTop: 'calc(0.625rem + env(safe-area-inset-top, 0px))',
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={leaveRoom}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer shrink-0"
              style={{ color: 'var(--rk-text)' }}
              aria-label="Leave room"
            >
              <ArrowLeft size={19} />
            </button>
            <div className="min-w-0">
              <div className="font-bold text-sm truncate" style={{ color: 'var(--rk-text)' }}>
                {activeRoom.title}
              </div>
              <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--rk-text-secondary)' }}>
                <span className="inline-flex items-center gap-1 font-bold text-[#10B981]">
                  ● LIVE
                </span>
                <span>{activeRoom.participants.length} watching</span>
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="inline-flex items-center gap-1 font-mono font-bold px-1.5 py-0.5 rounded cursor-pointer"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-accent)',
                  }}
                  title="Copy invite link & room code"
                >
                  {activeRoom.code} <Copy size={10} />
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void toggleMic()}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: isMicOn ? '#10B981' : 'var(--rk-surface-secondary)',
                color: isMicOn ? '#FFFFFF' : 'var(--rk-text)',
              }}
              title={isMicOn ? 'Mute room mic' : 'Turn on voice chat'}
            >
              {isMicOn ? <Mic size={15} /> : <MicOff size={15} />}
            </button>

            <button
              type="button"
              onClick={() => {
                setInviteSelection([]);
                setInviteModalOpen(true);
              }}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-accent-subtle)',
                color: 'var(--rk-accent)',
              }}
              title="Invite friends"
            >
              <UserPlus size={15} />
            </button>

            {isHost ? (
              <button
                type="button"
                onClick={endRoom}
                className="px-2.5 py-1.5 rounded-full text-[11px] font-bold text-red-400 border border-red-500/30 bg-red-500/10 cursor-pointer"
              >
                End
              </button>
            ) : (
              <button
                type="button"
                onClick={leaveRoom}
                className="px-2.5 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer"
                style={{
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text-secondary)',
                }}
              >
                Leave
              </button>
            )}
          </div>
        </header>
        ) : null}

        {!isPlayerFullscreen && connectionError ? (
          <div className="px-3 py-2 border-b border-amber-500/30 bg-amber-500/15 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] text-amber-200 leading-snug">{connectionError}</span>
            <button
              type="button"
              onClick={retryConnection}
              className="px-2.5 py-1 rounded-full text-[10px] font-bold text-white bg-amber-500/80 cursor-pointer shrink-0"
            >
              Retry
            </button>
          </div>
        ) : null}

        {/* Synchronized Player */}
        <TogetherPlayer
          room={activeRoom}
          canControl={canControl}
          serverOffsetMs={serverOffsetMs}
          floatingReactions={floatingReactions}
          localScreenStream={localScreenStream}
          remoteScreenStream={remoteScreenStream}
          onSendPlayback={sendPlayback}
          onStartScreenShare={startScreenShare}
          onStopScreenShare={stopScreenShare}
          onClearMedia={clearRoomMedia}
          onFullscreenChange={setIsPlayerFullscreen}
        />

        {/* Active Watchers & Controller Mode Strip (hidden while typing so chat has full room) */}
        {!isPlayerFullscreen ? (
        <>
        {!(isRoomChatTyping && roomPanel === 'chat') ? (
        <>
        <div
          className="flex items-center justify-between gap-2 px-3 py-2 border-b shrink-0 overflow-x-auto no-scrollbar"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            {activeRoom.participants.map((p) => (
              <div
                key={p.socketId}
                className="inline-flex items-center gap-1.5 pr-2 pl-1 py-0.5 rounded-full border shrink-0"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: p.isSharingScreen ? '#FF3E83' : 'var(--rk-border-subtle)',
                }}
              >
                <RocketAvatar uid={p.uid} name={p.displayName} size={22} />
                <span className="text-[11px] font-semibold" style={{ color: 'var(--rk-text)' }}>
                  {p.socketId === socketId ? 'You' : p.displayName.split(' ')[0]}
                </span>
                {p.isHost ? <Crown size={11} className="text-amber-400" /> : null}
                {p.isMicOn ? <Mic size={11} className="text-[#10B981]" /> : null}
                {p.isSharingScreen ? <MonitorPlay size={11} className="text-[#FF3E83]" /> : null}
              </div>
            ))}
          </div>

          {isHost ? (
            <button
              type="button"
              onClick={() =>
                updateRoomSettings(
                  activeRoom.controllerMode === 'everyone' ? 'host_only' : 'everyone',
                )
              }
              className="px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0 cursor-pointer"
              style={{
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text-secondary)',
              }}
              title="Toggle who can control playback"
            >
              {activeRoom.controllerMode === 'everyone' ? '👥 Everyone controls' : '👑 Host only'}
            </button>
          ) : (
            <span className="text-[10px] font-semibold shrink-0" style={{ color: 'var(--rk-text-muted)' }}>
              {activeRoom.controllerMode === 'everyone' ? 'Shared controls' : 'Host controls'}
            </span>
          )}
        </div>

        {/* Sub-Tabs: Chat | Up Next Queue | Switch Video */}
        <div
          className="grid grid-cols-3 border-b shrink-0"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          {(
            [
              { id: 'chat', label: 'Room Chat', icon: MessageCircle },
              { id: 'queue', label: `Up Next (${activeRoom.queue.length})`, icon: ListVideo },
              { id: 'switch', label: 'Change Video', icon: Film },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = roomPanel === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setRoomPanel(id)}
                className="flex items-center justify-center gap-1.5 py-2.5 text-xs font-bold border-b-2 cursor-pointer"
                style={{
                  borderColor: active ? 'var(--rk-accent)' : 'transparent',
                  color: active ? 'var(--rk-text)' : 'var(--rk-text-muted)',
                }}
              >
                <Icon size={14} /> {label}
              </button>
            );
          })}
        </div>
        </>
        ) : null}

        {/* Panel Body */}
        {roomPanel === 'chat' ? (
          <>
            <div
              className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5"
              style={{ backgroundColor: 'var(--rk-bg)' }}
              onClick={() => {
                if (isRoomChatTyping) {
                  setIsRoomChatTyping(false);
                  roomChatInputRef.current?.blur();
                }
              }}
            >
              {activeRoom.messages.map((m) => (
                <div key={m.id} className="text-sm">
                  {m.type === 'system' ? (
                    <div className="text-center text-[11px] py-0.5" style={{ color: 'var(--rk-text-muted)' }}>
                      ✦ {m.senderName} {m.text}
                    </div>
                  ) : m.type === 'reaction' ? (
                    <div className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                      <span className="font-bold" style={{ color: 'var(--rk-text)' }}>
                        {m.senderName.split(' ')[0]}
                      </span>
                      <span>reacted {m.reaction}</span>
                    </div>
                  ) : (
                    <LiveChatBubble
                      id={m.id}
                      senderUid={m.senderUid}
                      senderName={m.senderName}
                      text={m.text || ''}
                      replyTo={m.replyTo}
                      reactions={m.reactions}
                      currentUserUid={currentUser.uid}
                      isMe={m.senderUid === currentUser.uid}
                      highlighted={roomHighlightedMsgId === m.id}
                      pickerOpen={roomReactionPickerId === m.id}
                      onTogglePicker={() =>
                        setRoomReactionPickerId((prev) => (prev === m.id ? null : m.id))
                      }
                      onReply={(reply) => {
                        setRoomReplyTo(reply);
                        setIsRoomChatTyping(true);
                        roomChatInputRef.current?.focus();
                      }}
                      onReact={(messageId, emoji) => reactToRoomMessage(messageId, emoji)}
                      onJumpToReply={(messageId) => jumpToLiveMessage(messageId, 'room')}
                    />
                  )}
                </div>
              ))}
              <LiveTypingIndicator users={roomTypingUsers} />
              <div ref={chatEndRef} />
            </div>

            {/* Quick Reactions (hidden while typing) + Reply Preview + Chat Input */}
            <div
              className={`px-3 border-t shrink-0 ${isRoomChatTyping ? 'pt-1.5 space-y-1.5' : 'pt-2 space-y-2'}`}
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border-subtle)',
                paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom, 0px))',
              }}
            >
              {!isRoomChatTyping ? (
              <div className="flex items-center justify-between gap-1">
                {ROOM_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => sendRoomReaction(emoji)}
                    className="flex-1 h-8 rounded-full text-sm flex items-center justify-center cursor-pointer transition-transform active:scale-125"
                    style={{ backgroundColor: 'var(--rk-surface-secondary)' }}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              ) : null}

              {roomReplyTo ? (
                <div
                  className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border-l-2"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-accent)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold" style={{ color: 'var(--rk-accent)' }}>
                      Replying to {roomReplyTo.senderName.split(' ')[0]}
                    </div>
                    <div className="text-xs truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                      {roomReplyTo.text}
                    </div>
                  </div>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setRoomReplyTo(null)}
                    aria-label="Cancel reply"
                    className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 cursor-pointer hover:bg-white/10"
                    style={{ color: 'var(--rk-text-muted)' }}
                  >
                    <X size={13} />
                  </button>
                </div>
              ) : null}

              <form onSubmit={handleSendChat} className="flex items-center gap-2">
                <input
                  ref={roomChatInputRef}
                  type="text"
                  value={chatInput}
                  onFocus={() => {
                    if (roomBlurTimerRef.current !== null) {
                      window.clearTimeout(roomBlurTimerRef.current);
                      roomBlurTimerRef.current = null;
                    }
                    setIsRoomChatTyping(true);
                  }}
                  onBlur={() => {
                    if (roomBlurTimerRef.current !== null) {
                      window.clearTimeout(roomBlurTimerRef.current);
                    }
                    roomBlurTimerRef.current = window.setTimeout(() => {
                      roomBlurTimerRef.current = null;
                      if (document.activeElement !== roomChatInputRef.current) {
                        setIsRoomChatTyping(false);
                      }
                    }, 120);
                  }}
                  onChange={(e) => handleRoomChatInputChange(e.target.value)}
                  placeholder="Chat with everyone watching..."
                  className="flex-1 rounded-full px-4 py-2 text-sm border outline-none"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border)',
                    color: 'var(--rk-text)',
                  }}
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim()}
                  onMouseDown={(e) => e.preventDefault()}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-white cursor-pointer disabled:opacity-40"
                  style={{ backgroundColor: 'var(--rk-accent)' }}
                >
                  <Send size={15} />
                </button>
              </form>
            </div>
          </>
        ) : roomPanel === 'queue' ? (
          <div
            className="flex-1 overflow-y-auto p-4 space-y-4"
            style={{ backgroundColor: 'var(--rk-bg)' }}
          >
            <form onSubmit={handleAddQueue} className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                Add to Shared Queue
              </div>
              <input
                type="text"
                value={queueUrl}
                onChange={(e) => setQueueUrl(e.target.value)}
                placeholder="Paste YouTube, Google Drive, or MP4 link..."
                className="w-full rounded-xl px-3.5 py-2 text-sm border outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              />
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={queueTitle}
                  onChange={(e) => setQueueTitle(e.target.value)}
                  placeholder="Title (optional)"
                  className="flex-1 rounded-xl px-3.5 py-2 text-sm border outline-none"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border)',
                    color: 'var(--rk-text)',
                  }}
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--rk-accent)' }}
                >
                  + Queue
                </button>
              </div>
            </form>

            {activeRoom.queue.length === 0 ? (
              <div className="text-center py-8 text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                Queue is empty. Add videos above or pick from quick picks below!
              </div>
            ) : (
              <div className="space-y-2">
                {activeRoom.queue.map((item) => {
                  const itemConf = WATCH_SOURCE_CONFIG[item.sourceType];
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 p-3 rounded-xl border"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: 'var(--rk-border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                          {item.title}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                          {itemConf.name} · Added by {item.addedByName.split(' ')[0]}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canControl ? (
                          <>
                            <button
                              type="button"
                              onClick={() => playQueueItem(item.id)}
                              className="px-2.5 py-1.5 rounded-full text-xs font-bold text-white inline-flex items-center gap-1 cursor-pointer"
                              style={{ backgroundColor: 'var(--rk-accent)' }}
                            >
                              <Play size={11} /> Play
                            </button>
                            <button
                              type="button"
                              onClick={() => removeQueueItem(item.id)}
                              className="p-1.5 rounded-full cursor-pointer"
                              style={{ color: 'var(--rk-text-muted)' }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div
            className="flex-1 overflow-y-auto p-4 space-y-4"
            style={{ backgroundColor: 'var(--rk-bg)' }}
          >
            {!canControl ? (
              <div className="text-center py-8 text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                Only the host can switch the active video right now. You can still add videos in the Up Next queue!
              </div>
            ) : (
              <>
                <form onSubmit={handleSwitchVideo} className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                    Play Any Link Together
                  </div>
                  <input
                    type="text"
                    value={switchUrl}
                    onChange={(e) => setSwitchUrl(e.target.value)}
                    placeholder="YouTube URL, Direct MP4, or Google Drive link..."
                    className="w-full rounded-xl px-3.5 py-2 text-sm border outline-none"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border)',
                      color: 'var(--rk-text)',
                    }}
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={switchTitle}
                      onChange={(e) => setSwitchTitle(e.target.value)}
                      placeholder="Video title (optional)"
                      className="flex-1 rounded-xl px-3.5 py-2 text-sm border outline-none"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: 'var(--rk-border)',
                        color: 'var(--rk-text)',
                      }}
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl text-xs font-bold text-white cursor-pointer"
                      style={{ backgroundColor: 'var(--rk-accent)' }}
                    >
                      Play Now
                    </button>
                  </div>
                </form>

                <div className="flex items-center gap-2">
                  <input
                    ref={switchFileRef}
                    type="file"
                    accept="video/mp4,video/webm,video/ogg,video/quicktime,video/x-matroska,.mkv"
                    onChange={(e) => void handleSwitchLocalFile(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => switchFileRef.current?.click()}
                    className="flex-1 py-2.5 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border)',
                      color: 'var(--rk-text)',
                    }}
                  >
                    <FolderOpen size={14} style={{ color: 'var(--rk-accent)' }} /> Upload Local Video
                  </button>
                  <button
                    type="button"
                    onClick={() => (localScreenStream ? stopScreenShare() : void startScreenShare())}
                    className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    style={{ backgroundColor: localScreenStream ? '#DC2626' : '#FF3E83' }}
                  >
                    <MonitorPlay size={14} /> {localScreenStream ? 'Stop Sharing' : 'Share Screen Live'}
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                    Quick Picks (Instant Sync)
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {TOGETHER_QUICK_PICKS.map((pick) => (
                      <button
                        key={pick.title}
                        type="button"
                        onClick={() => {
                          switchRoomSource(pick.sourceType, pick.mediaUrl, pick.title);
                          setRoomPanel('chat');
                        }}
                        className="flex items-center justify-between p-3 rounded-xl border text-left cursor-pointer"
                        style={{
                          backgroundColor: 'var(--rk-surface-secondary)',
                          borderColor: 'var(--rk-border-subtle)',
                        }}
                      >
                        <div>
                          <div className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                            {pick.title}
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                            {pick.subtitle}
                          </div>
                        </div>
                        <Play size={14} style={{ color: 'var(--rk-accent)' }} />
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
        </>
        ) : null}

        {/* Invite Friends Modal inside Room */}
        <ModalShell
          open={inviteModalOpen}
          onClose={() => setInviteModalOpen(false)}
          title="Invite Friends to Watch"
        >
          <div className="p-5 space-y-4">
            <div
              className="rounded-2xl border p-3.5 flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <div>
                <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                  Room Code & Direct Link
                </div>
                <div className="text-lg font-black tracking-widest font-mono" style={{ color: 'var(--rk-accent)' }}>
                  {activeRoom.code}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="px-3.5 py-2 rounded-full text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                <Copy size={13} /> Copy Link
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                Send In-App Invite
              </div>
              <div className="space-y-1.5">
                {friendIds.length === 0 ? (
                  <div
                    className="rounded-xl border p-3.5 text-xs text-center"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border-subtle)',
                      color: 'var(--rk-text-secondary)',
                    }}
                  >
                    No friends added yet. Copy the room code or link above to invite anyone!
                  </div>
                ) : (
                  friendIds.map((uid) => {
                    const f = users[uid];
                    if (!f) return null;
                    const checked = inviteSelection.includes(uid);
                    return (
                      <button
                        key={uid}
                        type="button"
                        onClick={() =>
                          setInviteSelection((prev) =>
                            prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
                          )
                        }
                        className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--rk-surface-secondary)',
                          borderColor: checked ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                        }}
                      >
                        <div className="flex items-center gap-2.5">
                          <RocketAvatar uid={uid} name={f.displayName} size={32} online={f.online} />
                          <div className="text-left">
                            <div className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                              {f.displayName}
                            </div>
                            <div className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                              @{f.username}
                            </div>
                          </div>
                        </div>
                        <div
                          className="w-5 h-5 rounded-md border flex items-center justify-center"
                          style={{
                            backgroundColor: checked ? 'var(--rk-accent)' : 'transparent',
                            borderColor: checked ? 'var(--rk-accent)' : 'var(--rk-border)',
                            color: '#FFFFFF',
                          }}
                        >
                          {checked ? <Check size={12} /> : null}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={inviteSelection.length === 0}
              onClick={() => {
                inviteFriendsToRoom(inviteSelection);
                setInviteModalOpen(false);
              }}
              className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Send Invite ({inviteSelection.length})
            </button>
          </div>
        </ModalShell>
      </div>
    );
  }

  // ==================== ACTIVE MULTIPLAYER GAME ROOM ====================
  if (activeGame) {
    const gConf = GAME_CONFIG[activeGame.gameType];
    const mePlayer = activeGame.players.find((p) => p.socketId === socketId);
    const mySeat: 0 | 1 | -1 = mePlayer?.seat ?? -1;
    const p0 = activeGame.players.find((p) => p.seat === 0);
    const p1 = activeGame.players.find((p) => p.seat === 1);
    const isFinished = activeGame.status === 'finished';

    const handleCopyGameInvite = () => {
      const text = `I invited you to play ${gConf.name} in Rocket Together! Room Code: ${activeGame.code}`;
      if (navigator.clipboard) {
        void navigator.clipboard.writeText(text).catch(() => undefined);
      }
      showToast(`Invite code copied: ${activeGame.code}`);
    };

    const handleSendGameChat = (e: React.FormEvent) => {
      e.preventDefault();
      if (!gameChatInput.trim()) return;
      if (gameTypingTimerRef.current !== null) {
        window.clearTimeout(gameTypingTimerRef.current);
        gameTypingTimerRef.current = null;
      }
      setGameTyping(false);
      gameLastTypingSentRef.current = 0;
      sendGameChat(gameChatInput, gameReplyTo);
      setGameChatInput('');
      setGameReplyTo(null);
    };

    const handleGameChatInputChange = (nextVal: string) => {
      const val = nextVal.slice(0, 300);
      setGameChatInput(val);
      if (gameTypingTimerRef.current !== null) {
        window.clearTimeout(gameTypingTimerRef.current);
        gameTypingTimerRef.current = null;
      }
      if (!val.trim()) {
        setGameTyping(false);
        gameLastTypingSentRef.current = 0;
        return;
      }
      const now = Date.now();
      if (now - gameLastTypingSentRef.current > 2400) {
        gameLastTypingSentRef.current = now;
        setGameTyping(true);
      }
      gameTypingTimerRef.current = window.setTimeout(() => {
        setGameTyping(false);
        gameLastTypingSentRef.current = 0;
        gameTypingTimerRef.current = null;
      }, 2800);
    };

    return (
      <div className="pb-28" style={{ paddingBottom: 'calc(7rem + env(safe-area-inset-bottom, 0px))' }}>
        <header
          className="flex items-center justify-between gap-2 px-3 py-2.5 border-b sticky top-0 z-20"
          style={{
            paddingTop: 'calc(0.625rem + env(safe-area-inset-top, 0px))',
            backgroundColor: 'var(--rk-bg)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={leaveGame}
              className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
              style={{ color: 'var(--rk-text)', backgroundColor: 'var(--rk-surface-secondary)' }}
              aria-label="Leave game"
            >
              <ArrowLeft size={16} />
            </button>
            <div className="min-w-0">
              <div className="text-sm font-extrabold truncate" style={{ color: 'var(--rk-text)' }}>
                {gConf.emoji} {activeGame.title}
              </div>
              <div className="text-[11px] font-mono" style={{ color: 'var(--rk-text-muted)' }}>
                Code {activeGame.code} · {activeGame.players.length} in room
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyGameInvite}
              className="w-8 h-8 rounded-full flex items-center justify-center border cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text)',
              }}
              title="Copy game link"
            >
              <Copy size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setInGameInviteSelection([]);
                setGameInviteModalOpen(true);
              }}
              className="px-3 h-8 rounded-full text-xs font-bold text-white inline-flex items-center gap-1 cursor-pointer"
              style={{ backgroundColor: gConf.accent }}
            >
              <UserPlus size={13} /> Invite
            </button>
            {activeGame.hostUid === currentUser.uid ? (
              <button
                type="button"
                onClick={() =>
                  setDeleteConfirmGame({ id: activeGame.id, title: activeGame.title })
                }
                className="w-8 h-8 rounded-full flex items-center justify-center border cursor-pointer text-red-400 border-red-500/30 bg-red-500/10"
                title="Delete game room"
                aria-label="Delete game room"
              >
                <Trash2 size={14} />
              </button>
            ) : null}
          </div>
        </header>

        <div className="p-4 space-y-4">
          {/* Player Scoreboard */}
          <div
            className="rounded-2xl border p-3 flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <RocketAvatar uid={p0?.uid || 'p0'} name={p0?.displayName || '?'} size={34} />
              <div className="min-w-0">
                <div className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                  {p0 ? (p0.seat === mySeat ? `${p0.displayName} (You)` : p0.displayName) : 'Waiting...'}
                </div>
                <div className="text-[10px] font-bold uppercase" style={{ color: '#7052FF' }}>
                  {activeGame.gameType === 'tictactoe' ? 'Player X' : activeGame.gameType === 'connect4' ? 'Violet' : 'Player 1'}
                </div>
              </div>
            </div>

            <div className="px-3 py-1 rounded-xl text-center font-black font-mono text-base shrink-0" style={{ backgroundColor: 'var(--rk-surface)', color: 'var(--rk-text)' }}>
              {activeGame.scores[0]} : {activeGame.scores[1]}
            </div>

            <div className="flex items-center gap-2 min-w-0 flex-1 justify-end text-right">
              <div className="min-w-0">
                <div className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                  {p1 ? (p1.seat === mySeat ? `${p1.displayName} (You)` : p1.displayName) : 'Open seat'}
                </div>
                <div className="text-[10px] font-bold uppercase" style={{ color: '#FF3E83' }}>
                  {activeGame.gameType === 'tictactoe' ? 'Player O' : activeGame.gameType === 'connect4' ? 'Pink' : 'Player 2'}
                </div>
              </div>
              <RocketAvatar uid={p1?.uid || 'p1'} name={p1?.displayName || '?'} size={34} />
            </div>
          </div>

          {mySeat === -1 ? (
            <div className="text-center text-xs font-semibold py-1.5 px-3 rounded-xl border" style={{ borderColor: 'var(--rk-border-subtle)', color: 'var(--rk-text-muted)' }}>
              Spectating this live match
            </div>
          ) : null}

          {/* Live Game Board */}
          <div
            className="rounded-2xl border p-4 space-y-4"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            {activeGame.gameType === 'tictactoe' ? (
              <TicTacToeBoard game={activeGame} mySeat={mySeat} onMove={sendGameMove} />
            ) : activeGame.gameType === 'connect4' ? (
              <Connect4Board game={activeGame} mySeat={mySeat} onMove={sendGameMove} />
            ) : activeGame.gameType === 'rps' ? (
              <RpsBoard game={activeGame} mySeat={mySeat} onMove={sendGameMove} />
            ) : (
              <WordGuessBoard game={activeGame} mySeat={mySeat} onMove={sendGameMove} />
            )}

            <GameRematchBar
              show={isFinished && (mySeat === 0 || mySeat === 1)}
              onRematch={requestRematch}
            />
          </div>

          {/* Waiting invite helper */}
          {!p1 && mySeat !== -1 ? (
            <div
              className="rounded-2xl border p-3.5 flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <div className="text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                Share code <span className="font-mono font-bold" style={{ color: 'var(--rk-text)' }}>{activeGame.code}</span> or invite a friend to play!
              </div>
              <button
                type="button"
                onClick={() => {
                  setInGameInviteSelection([]);
                  setGameInviteModalOpen(true);
                }}
                className="px-3 py-1.5 rounded-full text-xs font-bold text-white shrink-0 cursor-pointer"
                style={{ backgroundColor: gConf.accent }}
              >
                Invite Friend
              </button>
            </div>
          ) : null}

          {/* Compact Match Chat */}
          <div
            className="rounded-2xl border overflow-hidden"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div
              className="px-3.5 py-2 border-b text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
              style={{ borderColor: 'var(--rk-border-subtle)', color: 'var(--rk-text-muted)' }}
            >
              <MessageCircle size={12} /> Match Chat
            </div>
            <div className="max-h-[220px] overflow-y-auto p-3 space-y-2">
              {activeGame.messages.map((m) => (
                <div key={m.id} className="text-xs">
                  {m.type === 'system' ? (
                    <div className="text-center text-[11px] py-0.5" style={{ color: 'var(--rk-text-muted)' }}>
                      <strong style={{ color: 'var(--rk-text-secondary)' }}>{m.senderName}</strong> {m.text}
                    </div>
                  ) : (
                    <LiveChatBubble
                      id={m.id}
                      senderUid={m.senderUid}
                      senderName={m.senderName}
                      text={m.text}
                      replyTo={m.replyTo}
                      reactions={m.reactions}
                      currentUserUid={currentUser.uid}
                      isMe={m.senderUid === currentUser.uid}
                      accentColor={gConf.accent}
                      compact
                      highlighted={gameHighlightedMsgId === m.id}
                      pickerOpen={gameReactionPickerId === m.id}
                      onTogglePicker={() =>
                        setGameReactionPickerId((prev) => (prev === m.id ? null : m.id))
                      }
                      onReply={(reply) => {
                        setGameReplyTo(reply);
                        gameChatInputRef.current?.focus();
                      }}
                      onReact={(messageId, emoji) => reactToGameMessage(messageId, emoji)}
                      onJumpToReply={(messageId) => jumpToLiveMessage(messageId, 'game')}
                    />
                  )}
                </div>
              ))}
              <LiveTypingIndicator users={gameTypingUsers} accentColor={gConf.accent} />
              <div ref={gameChatEndRef} />
            </div>
            {gameReplyTo ? (
              <div
                className="mx-2 mb-1 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border-l-2"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: gConf.accent,
                }}
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-bold" style={{ color: gConf.accent }}>
                    Replying to {gameReplyTo.senderName.split(' ')[0]}
                  </div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                    {gameReplyTo.text}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGameReplyTo(null)}
                  aria-label="Cancel reply"
                  className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 cursor-pointer hover:bg-white/10"
                  style={{ color: 'var(--rk-text-muted)' }}
                >
                  <X size={12} />
                </button>
              </div>
            ) : null}
            <form
              onSubmit={handleSendGameChat}
              className="flex items-center gap-2 p-2 border-t"
              style={{ borderColor: 'var(--rk-border-subtle)' }}
            >
              <input
                ref={gameChatInputRef}
                type="text"
                value={gameChatInput}
                onChange={(e) => handleGameChatInputChange(e.target.value)}
                placeholder="Say gg or send a message..."
                className="flex-1 bg-transparent px-2 text-xs outline-none"
                style={{ color: 'var(--rk-text)' }}
              />
              <button
                type="submit"
                disabled={!gameChatInput.trim()}
                className="w-8 h-8 rounded-full flex items-center justify-center text-white disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: gConf.accent }}
              >
                <Send size={13} />
              </button>
            </form>
          </div>
        </div>

        {/* Invite Friends Modal inside Game */}
        <ModalShell
          open={gameInviteModalOpen}
          onClose={() => setGameInviteModalOpen(false)}
          title={`Invite Friends to ${gConf.name}`}
        >
          <div className="p-5 space-y-4">
            <div
              className="rounded-2xl border p-3.5 flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <div>
                <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                  Game Code
                </div>
                <div className="text-lg font-black tracking-widest font-mono" style={{ color: gConf.accent }}>
                  {activeGame.code}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyGameInvite}
                className="px-3.5 py-2 rounded-full text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: gConf.accent }}
              >
                <Copy size={13} /> Copy Link
              </button>
            </div>

            <div className="space-y-1.5">
              {friendIds.length === 0 ? (
                <div
                  className="rounded-xl border p-3.5 text-xs text-center"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border-subtle)',
                    color: 'var(--rk-text-secondary)',
                  }}
                >
                  No friends added yet. Copy the game code or link above to challenge anyone!
                </div>
              ) : (
                friendIds.map((uid) => {
                  const f = users[uid];
                  if (!f) return null;
                  const checked = inGameInviteSelection.includes(uid);
                  return (
                    <button
                      key={uid}
                      type="button"
                      onClick={() =>
                        setInGameInviteSelection((prev) =>
                          prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
                        )
                      }
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border cursor-pointer"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: checked ? gConf.accent : 'var(--rk-border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-2.5">
                        <RocketAvatar uid={uid} name={f.displayName} size={32} online={f.online} />
                        <div className="text-left">
                          <div className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                            {f.displayName}
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                            @{f.username}
                          </div>
                        </div>
                      </div>
                      <div
                        className="w-5 h-5 rounded-md border flex items-center justify-center"
                        style={{
                          backgroundColor: checked ? gConf.accent : 'transparent',
                          borderColor: checked ? gConf.accent : 'var(--rk-border)',
                          color: '#FFFFFF',
                        }}
                      >
                        {checked ? <Check size={12} /> : null}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <button
              type="button"
              disabled={inGameInviteSelection.length === 0}
              onClick={() => {
                inviteFriendsToGame(inGameInviteSelection);
                setGameInviteModalOpen(false);
              }}
              className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: gConf.accent }}
            >
              Send Game Invite ({inGameInviteSelection.length})
            </button>
          </div>
        </ModalShell>

        <ModalShell
          open={Boolean(deleteConfirmGame)}
          onClose={() => setDeleteConfirmGame(null)}
          title="Delete Game Room?"
        >
          <div className="p-5 space-y-4">
            <p className="text-sm" style={{ color: 'var(--rk-text-secondary)' }}>
              Delete <span className="font-bold" style={{ color: 'var(--rk-text)' }}>{deleteConfirmGame?.title}</span>? Everyone inside will be disconnected and the room will be removed.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteConfirmGame(null)}
                className="py-2.5 rounded-full text-xs font-bold border cursor-pointer"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (deleteConfirmGame) {
                    deleteGame(deleteConfirmGame.id);
                    setDeleteConfirmGame(null);
                  }
                }}
                className="py-2.5 rounded-full text-xs font-bold text-white bg-red-500 cursor-pointer"
              >
                Delete Room
              </button>
            </div>
          </div>
        </ModalShell>
      </div>
    );
  }

  // ==================== TOGETHER LOBBY ====================
  const isInvitedToRoom = (r: (typeof rooms)[number]) =>
    r.hostUid !== currentUser.uid &&
    Array.isArray(r.invitedUids) &&
    r.invitedUids.includes(currentUser.uid);
  const isInvitedToGame = (g: (typeof games)[number]) =>
    g.hostUid !== currentUser.uid &&
    Array.isArray(g.invitedUids) &&
    g.invitedUids.includes(currentUser.uid);
  const sortedRooms = rooms
    .slice()
    .sort((a, b) => Number(isInvitedToRoom(b)) - Number(isInvitedToRoom(a)) || b.createdAt - a.createdAt);
  const sortedGames = games
    .slice()
    .sort((a, b) => Number(isInvitedToGame(b)) - Number(isInvitedToGame(a)) || b.createdAt - a.createdAt);
  const invitedRoomsCount = sortedRooms.filter(isInvitedToRoom).length;
  const invitedGamesCount = sortedGames.filter(isInvitedToGame).length;

  return (
    <div className="pb-28" style={{ paddingBottom: 'calc(7rem + env(safe-area-inset-bottom, 0px))' }}>
      <header
        className="flex items-center justify-between px-4 py-3 border-b"
        style={{
          paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        <div>
          <h1 className="text-xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
            Rocket Together
          </h1>
        </div>
        <button
          type="button"
          onClick={() =>
            togetherTab === 'games' ? openCreateGameModal('tictactoe') : openCreateModal('youtube')
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold text-white cursor-pointer"
          style={{ backgroundColor: 'var(--rk-accent)' }}
        >
          <Plus size={15} /> {togetherTab === 'games' ? 'New Game' : 'New Party'}
        </button>
      </header>

      {/* Watch vs Games Switcher */}
      <div className="px-4 pt-3">
        <div
          className="grid grid-cols-2 p-1 rounded-2xl border"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => setTogetherTab('watch')}
            className="h-9 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            style={{
              backgroundColor: togetherTab === 'watch' ? 'var(--rk-surface)' : 'transparent',
              color: togetherTab === 'watch' ? 'var(--rk-text)' : 'var(--rk-text-muted)',
            }}
          >
            <Film size={14} /> Watch Parties
            {invitedRoomsCount > 0 ? (
              <span
                className="px-1.5 py-0.5 rounded-full text-[10px] font-black text-white"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                {invitedRoomsCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setTogetherTab('games')}
            className="h-9 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            style={{
              backgroundColor: togetherTab === 'games' ? 'var(--rk-surface)' : 'transparent',
              color: togetherTab === 'games' ? 'var(--rk-text)' : 'var(--rk-text-muted)',
            }}
          >
            <Gamepad2 size={14} /> Games
            {invitedGamesCount > 0 ? (
              <span
                className="px-1.5 py-0.5 rounded-full text-[10px] font-black text-white"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                {invitedGamesCount} invited
              </span>
            ) : games.length > 0 ? (
              <span
                className="px-1.5 py-0.5 rounded-full text-[10px] font-black text-white"
                style={{ backgroundColor: '#10B981' }}
              >
                {games.length}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      <div className="p-4 space-y-6">
        {connectionError ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-amber-200">{connectionError}</span>
            <button
              type="button"
              onClick={retryConnection}
              className="px-3 py-1 rounded-full text-[11px] font-bold text-white bg-amber-500/80 cursor-pointer shrink-0"
            >
              Retry
            </button>
          </div>
        ) : null}

        {togetherTab === 'watch' ? (
          <>
            {/* Hero + Join by Room Code */}
            <section
          className="rounded-2xl border p-4 space-y-3"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="space-y-1">
            <div
              className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase"
              style={{ color: 'var(--rk-accent)' }}
            >
              <Sparkles size={14} /> WATCH TOGETHER IN REAL TIME
            </div>
            <h2 className="text-lg font-extrabold" style={{ color: 'var(--rk-text)' }}>
              Watch Anything With Friends
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
              Sync YouTube, local video files, direct streams, or share your Netflix/Prime/Hotstar tab live with real-time playback sync, voice chat, and reactions.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!joinCodeInput.trim()) return;
              joinRoom({ code: joinCodeInput.trim().toUpperCase() });
              setJoinCodeInput('');
            }}
            className="flex items-center gap-2 pt-1"
          >
            <div
              className="flex-1 flex items-center gap-2 rounded-full border px-3.5 h-10"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border)',
              }}
            >
              <Hash size={14} style={{ color: 'var(--rk-text-muted)' }} />
              <input
                type="text"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase().slice(0, 8))}
                placeholder="Enter 6-character room code"
                className="flex-1 bg-transparent text-xs font-mono font-bold uppercase outline-none"
                style={{ color: 'var(--rk-text)' }}
              />
            </div>
            <button
              type="submit"
              disabled={!joinCodeInput.trim()}
              className="px-4 h-10 rounded-full text-xs font-bold text-white cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Join
            </button>
          </form>
        </section>

        {/* Active Watch Parties (Live from Server) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              Active Watch Parties
            </h3>
            <span
              className="text-xs font-bold px-2.5 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              {rooms.length}
            </span>
          </div>

          {rooms.length === 0 ? (
            <div
              className="rounded-2xl border p-6 text-center space-y-2"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <Film size={30} className="mx-auto" style={{ color: 'var(--rk-text-muted)' }} />
              <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
                No active parties yet
              </div>
              <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
                Start a room below and invite your friends to watch together!
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {sortedRooms.map((room) => {
                const conf = WATCH_SOURCE_CONFIG[room.sourceType] || WATCH_SOURCE_CONFIG.youtube;
                const isHost = room.hostUid === currentUser.uid;
                const isInvited = isInvitedToRoom(room);
                return (
                  <div
                    key={room.id}
                    className="rounded-2xl border p-4 space-y-3"
                    style={{
                      backgroundColor: 'var(--rk-surface)',
                      borderColor: isInvited ? 'rgba(112, 82, 255, 0.55)' : 'var(--rk-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold"
                          style={{
                            backgroundColor: `${conf.badgeColor}22`,
                            color: conf.badgeColor,
                          }}
                        >
                          <SourceIcon type={room.sourceType} color={conf.badgeColor} size={13} />
                          {conf.name}
                        </span>
                        <span
                          className="text-[11px] font-mono font-bold px-2 py-0.5 rounded"
                          style={{
                            backgroundColor: 'var(--rk-surface-secondary)',
                            color: 'var(--rk-text-muted)',
                          }}
                        >
                          {room.code}
                        </span>
                        {isInvited ? (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white"
                            style={{ backgroundColor: 'var(--rk-accent)' }}
                          >
                            <UserPlus size={10} /> Invited
                          </span>
                        ) : null}
                      </div>

                      <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#10B981]">
                        <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
                        LIVE
                      </span>
                    </div>

                    <div>
                      <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
                        {room.title}
                      </div>
                      <div className="text-xs mt-0.5" style={{ color: 'var(--rk-text-muted)' }}>
                        {room.mediaTitle} · {room.controllerMode === 'everyone' ? 'Everyone can control' : 'Host controls'}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <div className="flex items-center gap-2.5">
                        <RocketAvatar uid={room.hostUid} name={room.hostName} size={32} />
                        <div className="text-xs">
                          <div
                            style={{
                              color: isInvited ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                              fontWeight: isInvited ? 700 : 400,
                            }}
                          >
                            {isHost
                              ? 'Hosted by You'
                              : isInvited
                                ? `Invited by ${room.hostName}`
                                : `Hosted by ${room.hostName}`}
                          </div>
                          <div style={{ color: 'var(--rk-text-muted)' }}>
                            {room.participantCount === 0
                              ? 'Open · Join to start watching'
                              : `${room.participantCount} watching now`}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => joinRoom({ roomId: room.id })}
                        className="px-4 py-2 rounded-full text-xs font-bold text-white cursor-pointer"
                        style={{ backgroundColor: 'var(--rk-accent)' }}
                      >
                        Join Party
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Choose What to Watch Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              Start a Watch Party
            </h3>
            <span className="text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
              All sources synced
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {SOURCE_KEYS.map((key) => {
              const conf = WATCH_SOURCE_CONFIG[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => openCreateModal(key)}
                  className="rounded-2xl border p-3.5 text-left space-y-1.5 cursor-pointer transition-transform active:scale-[0.98]"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border-subtle)',
                  }}
                >
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center mb-1"
                    style={{ backgroundColor: `${conf.badgeColor}22` }}
                  >
                    <SourceIcon type={key} color={conf.badgeColor} />
                  </div>
                  <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
                    {conf.name}
                  </div>
                  <p className="text-[11px] leading-snug line-clamp-2" style={{ color: 'var(--rk-text-muted)' }}>
                    {conf.description}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
          </>
        ) : (
          <>
            {/* Hero + Join by Game Code */}
            <section
              className="rounded-2xl border p-4 space-y-3"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <div className="space-y-1">
                <div
                  className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase"
                  style={{ color: '#10B981' }}
                >
                  <Gamepad2 size={14} /> LIVE 2-PLAYER MINI-GAMES
                </div>
                <h2 className="text-lg font-extrabold" style={{ color: 'var(--rk-text)' }}>
                  Challenge Friends on Rocket
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                  Start a quick match of Tic Tac Toe, Connect 4, Rock Paper Scissors, or Word Guess and invite friends with a live popup or room code.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!gameCodeInput.trim()) return;
                  joinGame({ code: gameCodeInput.trim().toUpperCase() });
                  setGameCodeInput('');
                }}
                className="flex items-center gap-2 pt-1"
              >
                <div
                  className="flex-1 flex items-center gap-2 rounded-full border px-3.5 h-10"
                  style={{
                    backgroundColor: 'var(--rk-surface)',
                    borderColor: 'var(--rk-border)',
                  }}
                >
                  <Hash size={14} style={{ color: 'var(--rk-text-muted)' }} />
                  <input
                    type="text"
                    value={gameCodeInput}
                    onChange={(e) => setGameCodeInput(e.target.value.toUpperCase().slice(0, 8))}
                    placeholder="Enter 6-character game code"
                    className="flex-1 bg-transparent text-xs font-mono font-bold uppercase outline-none"
                    style={{ color: 'var(--rk-text)' }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={!gameCodeInput.trim()}
                  className="px-4 h-10 rounded-full text-xs font-bold text-white cursor-pointer disabled:opacity-40"
                  style={{ backgroundColor: '#10B981' }}
                >
                  Join
                </button>
              </form>
            </section>

            {/* Live Active Games */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
                  Active Games
                </h3>
                <span
                  className="text-xs font-bold px-2.5 py-0.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text-secondary)',
                  }}
                >
                  {games.length}
                </span>
              </div>

              {games.length === 0 ? (
                <div
                  className="rounded-2xl border p-6 text-center space-y-2"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border-subtle)',
                  }}
                >
                  <Gamepad2 size={30} className="mx-auto" style={{ color: 'var(--rk-text-muted)' }} />
                  <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
                    No active games yet
                  </div>
                  <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
                    Pick a mini-game below and invite a friend to play live!
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {sortedGames.map((g) => {
                    const gConf = GAME_CONFIG[g.gameType];
                    const isHost = g.hostUid === currentUser.uid;
                    const isInvited = isInvitedToGame(g);
                    const isFull = g.seatedCount >= 2;
                    const spectators = Math.max(0, g.playerCount - g.seatedCount);
                    const statusColor =
                      g.status === 'playing'
                        ? '#10B981'
                        : g.status === 'waiting'
                          ? '#F59E0B'
                          : 'var(--rk-text-muted)';
                    const statusLabel =
                      g.status === 'playing'
                        ? 'LIVE'
                        : g.status === 'waiting'
                          ? 'WAITING'
                          : 'FINISHED';

                    return (
                      <div
                        key={g.id}
                        className="rounded-2xl border p-4 space-y-3"
                        style={{
                          backgroundColor: 'var(--rk-surface)',
                          borderColor: isInvited ? 'rgba(112, 82, 255, 0.55)' : 'var(--rk-border-subtle)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold"
                              style={{
                                backgroundColor: `${gConf.accent}22`,
                                color: gConf.accent,
                              }}
                            >
                              <span>{gConf.emoji}</span>
                              {gConf.name}
                            </span>
                            <span
                              className="text-[11px] font-mono font-bold px-2 py-0.5 rounded"
                              style={{
                                backgroundColor: 'var(--rk-surface-secondary)',
                                color: 'var(--rk-text-muted)',
                              }}
                            >
                              {g.code}
                            </span>
                            {isInvited ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white"
                                style={{ backgroundColor: 'var(--rk-accent)' }}
                              >
                                <UserPlus size={10} /> Invited
                              </span>
                            ) : null}
                          </div>

                          <span
                            className="inline-flex items-center gap-1.5 text-[11px] font-extrabold"
                            style={{ color: statusColor }}
                          >
                            {g.status === 'playing' ? (
                              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
                            ) : null}
                            {statusLabel}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-base truncate" style={{ color: 'var(--rk-text)' }}>
                              {g.title}
                            </div>
                            <div className="text-xs mt-0.5 truncate" style={{ color: 'var(--rk-text-muted)' }}>
                              {g.seatedCount < 2
                                ? `${g.hostName} · Waiting for opponent`
                                : '2 players in match'}
                            </div>
                          </div>
                          <div
                            className="text-xs font-mono font-black px-2.5 py-1 rounded-lg shrink-0"
                            style={{
                              backgroundColor: 'var(--rk-surface-secondary)',
                              color: 'var(--rk-text)',
                            }}
                          >
                            {g.scores[0]} : {g.scores[1]}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 pt-1">
                          <div className="flex items-center gap-2.5">
                            <RocketAvatar uid={g.hostUid} name={g.hostName} size={32} />
                            <div className="text-xs">
                              <div
                                style={{
                                  color: isInvited ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                                  fontWeight: isInvited ? 700 : 400,
                                }}
                              >
                                {isHost
                                  ? 'Created by You'
                                  : isInvited
                                    ? `Invited by ${g.hostName}`
                                    : `Host: ${g.hostName}`}
                              </div>
                              <div style={{ color: 'var(--rk-text-muted)' }}>
                                {g.seatedCount}/2 players{spectators > 0 ? ` · ${spectators} watching` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {isHost ? (
                              <button
                                type="button"
                                onClick={() => setDeleteConfirmGame({ id: g.id, title: g.title })}
                                className="w-8 h-8 rounded-full flex items-center justify-center border cursor-pointer text-red-400 border-red-500/30 bg-red-500/10"
                                title="Delete game room"
                                aria-label="Delete game room"
                              >
                                <Trash2 size={14} />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => joinGame({ gameId: g.id })}
                              className="px-4 py-2 rounded-full text-xs font-bold text-white cursor-pointer"
                              style={{ backgroundColor: gConf.accent }}
                            >
                              {isFull && !isHost ? 'Spectate' : 'Play'}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Start a Mini-Game Grid */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
                  Start a Mini-Game
                </h3>
                <span className="text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                  Live turn sync
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {GAME_KEYS.map((key) => {
                  const gConf = GAME_CONFIG[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => openCreateGameModal(key)}
                      className="rounded-2xl border p-3.5 text-left space-y-1.5 cursor-pointer transition-transform active:scale-[0.98]"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: 'var(--rk-border-subtle)',
                      }}
                    >
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center mb-1 text-xl"
                        style={{ backgroundColor: `${gConf.accent}22` }}
                      >
                        {gConf.emoji}
                      </div>
                      <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
                        {gConf.name}
                      </div>
                      <p className="text-[11px] leading-snug line-clamp-2" style={{ color: 'var(--rk-text-muted)' }}>
                        {gConf.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>

      {/* Create Watch Party Modal */}
      <ModalShell
        open={modalOpen}
        onClose={() => !submitting && setModalOpen(false)}
        title={`New ${WATCH_SOURCE_CONFIG[selectedSource].name} Party`}
      >
        <form onSubmit={(e) => void handleLaunch(e)} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              PARTY TITLE
            </label>
            <input
              type="text"
              value={roomTitle}
              onChange={(e) => setRoomTitle(e.target.value)}
              placeholder="e.g. Movie Night with Friends"
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          {selectedSource === 'screen_share' ? (
            <div
              className="rounded-xl border p-3.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--rk-highlight-subtle)',
                borderColor: 'rgba(255, 62, 131, 0.3)',
                color: 'var(--rk-text)',
              }}
            >
              {canCaptureScreen()
                ? 'Right after creating the room, tap Start / Allow to share your screen live with all friends who join.'
                : 'Update to the latest Rocket APK or open Chrome/Edge on a desktop browser to share your screen live into this room.'}
            </div>
          ) : selectedSource === 'local_file' ? (
            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                UPLOAD VIDEO FOR EVERYONE IN ROOM
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*,.mkv"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setLocalFile(file);
                  if (file) {
                    setRoomTitle(file.name.replace(/\.[^.]+$/, ''));
                    setModalError('');
                  }
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => {
                  if (fileInputRef.current) fileInputRef.current.value = '';
                  fileInputRef.current?.click();
                }}
                className="w-full flex items-center gap-2.5 rounded-xl px-3.5 py-3 text-sm border cursor-pointer"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              >
                <FolderOpen size={18} style={{ color: 'var(--rk-accent)' }} />
                <span className="truncate">
                  {localFile
                    ? `${localFile.name} (${(localFile.size / (1024 * 1024)).toFixed(1)} MB)`
                    : 'Choose MP4 / MKV / WebM / MOV video (up to 200MB)'}
                </span>
              </button>
              {uploadProgress !== null ? (
                <div className="space-y-1">
                  <div className="h-2 rounded-full overflow-hidden bg-white/10">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${uploadProgress}%`,
                        backgroundColor: 'var(--rk-accent)',
                      }}
                    />
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--rk-text-secondary)' }}>
                    Uploading video for synchronized streaming... {uploadProgress}%
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                VIDEO LINK / STREAMING URL
              </label>
              <input
                type="text"
                value={mediaUrl}
                onChange={(e) => {
                  setMediaUrl(e.target.value);
                  if (modalError) setModalError('');
                }}
                placeholder={WATCH_SOURCE_CONFIG[selectedSource].placeholder}
                className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              />

              {/* Per-user Google Drive connection card + live video picker */}
              {selectedSource === 'drive' ? (
                <div
                  className="rounded-xl p-3 border space-y-2.5"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border)',
                  }}
                >
                  {driveAuth.connected ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <GoogleLogoMark size={15} />
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                              Google Drive connected
                            </div>
                            {driveAuth.email ? (
                              <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                                {driveAuth.email}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setDriveFiles([]);
                            setDriveFilesError(null);
                            void disconnectGoogleDrive();
                          }}
                          className="px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer shrink-0"
                          style={{
                            borderColor: 'var(--rk-border)',
                            color: 'var(--rk-text-secondary)',
                          }}
                        >
                          Disconnect
                        </button>
                      </div>

                      {/* Search & refresh bar */}
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0">
                          <Search
                            size={13}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            style={{ color: 'var(--rk-text-muted)' }}
                          />
                          <input
                            type="text"
                            value={driveSearch}
                            onChange={(e) => setDriveSearch(e.target.value)}
                            placeholder="Search your Drive videos..."
                            className="w-full rounded-lg pl-7 pr-2.5 py-1.5 text-xs border outline-none"
                            style={{
                              backgroundColor: 'var(--rk-surface)',
                              borderColor: 'var(--rk-border)',
                              color: 'var(--rk-text)',
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={driveFilesLoading}
                          onClick={() => void fetchUserDriveVideos(driveSearch)}
                          title="Refresh Drive videos"
                          className="w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                          style={{
                            backgroundColor: 'var(--rk-surface)',
                            borderColor: 'var(--rk-border)',
                            color: 'var(--rk-text-secondary)',
                          }}
                        >
                          <RefreshCw size={12} className={driveFilesLoading ? 'animate-spin' : ''} />
                        </button>
                      </div>

                      {/* Scrollable Drive video list */}
                      {driveFilesLoading && driveFiles.length === 0 ? (
                        <div className="flex items-center justify-center gap-2 py-4 text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                          <Loader2 size={14} className="animate-spin" style={{ color: 'var(--rk-accent)' }} />
                          Loading your Google Drive videos...
                        </div>
                      ) : driveFilesError ? (
                        <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-2.5 py-2 text-[11px] text-red-300">
                          {driveFilesError}
                        </div>
                      ) : driveFiles.length === 0 ? (
                        <div className="text-center py-3 text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                          {driveSearch.trim()
                            ? 'No matching videos found in your Google Drive.'
                            : 'No video files found in your Google Drive yet. Upload one or paste a link above.'}
                        </div>
                      ) : (
                        <div className="max-h-44 overflow-y-auto space-y-1 pr-0.5">
                          {driveFiles.map((file) => {
                            const fileUrl = `https://drive.google.com/file/d/${file.id}/view`;
                            const selected = mediaUrl.includes(file.id);
                            const sizeLabel =
                              file.size && file.size > 0
                                ? file.size >= 1024 * 1024 * 1024
                                  ? `${(file.size / (1024 * 1024 * 1024)).toFixed(2)} GB`
                                  : `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                                : '';
                            return (
                              <button
                                key={file.id}
                                type="button"
                                onClick={() => {
                                  setMediaUrl(fileUrl);
                                  const cleanTitle = file.name.replace(/\.[^/.]+$/, '').trim();
                                  if (cleanTitle) setRoomTitle(cleanTitle);
                                  setModalError('');
                                }}
                                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left border cursor-pointer transition-colors"
                                style={{
                                  backgroundColor: selected ? 'var(--rk-accent-subtle)' : 'var(--rk-surface)',
                                  borderColor: selected ? 'var(--rk-accent)' : 'var(--rk-border)',
                                }}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <Film
                                    size={14}
                                    style={{ color: selected ? 'var(--rk-accent)' : 'var(--rk-text-secondary)' }}
                                    className="shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold truncate" style={{ color: 'var(--rk-text)' }}>
                                      {file.name}
                                    </div>
                                    {sizeLabel ? (
                                      <div className="text-[10px]" style={{ color: 'var(--rk-text-muted)' }}>
                                        {sizeLabel}
                                      </div>
                                    ) : null}
                                  </div>
                                </div>
                                {selected ? (
                                  <Check size={14} style={{ color: 'var(--rk-accent)' }} className="shrink-0" />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <p className="text-[10px] leading-snug" style={{ color: 'var(--rk-text-muted)' }}>
                        Only you can see this list. To let friends watch smoothly too, share the file as &ldquo;Anyone with the link — Viewer&rdquo;.
                      </p>
                    </>
                  ) : (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={() => {
                          setDriveBusy(true);
                          setModalError('');
                          void connectGoogleDrive()
                            .then((res) => {
                              if (!res.ok) setModalError(res.error);
                              else showToast('Google Drive connected for streaming!');
                            })
                            .finally(() => setDriveBusy(false));
                        }}
                        className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold text-[#1F1F1F] bg-white border border-[#DADCE0] hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                      >
                        <GoogleLogoMark size={15} />
                        {driveBusy ? 'Connecting...' : 'Connect Google Drive'}
                      </button>
                      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                        Optional: browse your own Drive videos and bypass Google&apos;s 24h anonymous download limit. Friends never see your files.
                      </p>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Quick picks for YouTube & Direct Video */}
              {selectedSource === 'youtube' || selectedSource === 'video_url' ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {TOGETHER_QUICK_PICKS.filter((p) => p.sourceType === selectedSource).map(
                    (pick) => (
                      <button
                        key={pick.title}
                        type="button"
                        onClick={() => {
                          setMediaUrl(pick.mediaUrl);
                          setRoomTitle(pick.title);
                          setModalError('');
                        }}
                        className="px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--rk-surface-secondary)',
                          borderColor: 'var(--rk-border)',
                          color: 'var(--rk-text-secondary)',
                        }}
                      >
                        ✦ {pick.title}
                      </button>
                    ),
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Controller Mode */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              WHO CAN CONTROL PLAYBACK?
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setControllerMode('everyone')}
                className="py-2.5 rounded-xl text-xs font-bold cursor-pointer"
                style={{
                  backgroundColor:
                    controllerMode === 'everyone'
                      ? 'var(--rk-accent)'
                      : 'var(--rk-surface-secondary)',
                  color: controllerMode === 'everyone' ? '#FFFFFF' : 'var(--rk-text-secondary)',
                }}
              >
                👥 Anyone in Room
              </button>
              <button
                type="button"
                onClick={() => setControllerMode('host_only')}
                className="py-2.5 rounded-xl text-xs font-bold cursor-pointer"
                style={{
                  backgroundColor:
                    controllerMode === 'host_only'
                      ? 'var(--rk-accent)'
                      : 'var(--rk-surface-secondary)',
                  color: controllerMode === 'host_only' ? '#FFFFFF' : 'var(--rk-text-secondary)',
                }}
              >
                👑 Host Only
              </button>
            </div>
          </div>

          {/* Invite Friends */}
          <div className="space-y-1.5">
            <label
              className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <Users size={13} /> INVITE FRIENDS ({selectedFriends.length})
            </label>
            <div className="flex flex-wrap gap-2">
              {friendIds.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                  You can share the room code or link after launching.
                </p>
              ) : (
                friendIds.map((uid) => {
                  const f = users[uid];
                  if (!f) return null;
                  const active = selectedFriends.includes(uid);
                  return (
                    <button
                      key={uid}
                      type="button"
                      onClick={() =>
                        setSelectedFriends((prev) =>
                          prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: active
                          ? 'var(--rk-accent-subtle)'
                          : 'var(--rk-surface-secondary)',
                        borderColor: active ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                        color: active ? 'var(--rk-text)' : 'var(--rk-text-secondary)',
                      }}
                    >
                      {active ? <Check size={12} style={{ color: 'var(--rk-accent)' }} /> : null}
                      {f.displayName.split(' ')[0]}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {modalError ? <p className="text-xs text-red-400">{modalError}</p> : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            {submitting ? 'Preparing Watch Party...' : 'Launch Watch Party'}
          </button>
        </form>
      </ModalShell>

      {/* Create & Invite Game Modal */}
      <ModalShell
        open={gameModalOpen}
        onClose={() => setGameModalOpen(false)}
        title={`Start ${GAME_CONFIG[selectedGameType].name}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createGame({
              gameType: selectedGameType,
              title: gameTitleInput.trim() || GAME_CONFIG[selectedGameType].name,
              invitedUids: gameInviteSelection,
            });
            setGameModalOpen(false);
          }}
          className="p-5 space-y-4"
        >
          <div
            className="rounded-xl border p-3.5 flex items-start gap-3"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div
              className="w-11 h-11 rounded-2xl flex items-center justify-center text-2xl shrink-0"
              style={{ backgroundColor: `${GAME_CONFIG[selectedGameType].accent}22` }}
            >
              {GAME_CONFIG[selectedGameType].emoji}
            </div>
            <div className="space-y-0.5 min-w-0">
              <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
                {GAME_CONFIG[selectedGameType].name}
              </div>
              <p className="text-xs leading-snug" style={{ color: 'var(--rk-text-secondary)' }}>
                {GAME_CONFIG[selectedGameType].description}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              className="text-[11px] font-bold uppercase tracking-wider"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              Game Title (Optional)
            </label>
            <input
              type="text"
              value={gameTitleInput}
              onChange={(e) => setGameTitleInput(e.target.value)}
              placeholder={GAME_CONFIG[selectedGameType].name}
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-2">
            <label
              className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <Users size={13} /> Invite Friends ({gameInviteSelection.length})
            </label>

            {friendIds.length === 0 ? (
              <div
                className="rounded-xl border p-3.5 text-xs text-center"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text-secondary)',
                }}
              >
                No friends added yet. You can still start the game and share the 6-character code or link!
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                {friendIds.map((uid) => {
                  const f = users[uid];
                  if (!f) return null;
                  const checked = gameInviteSelection.includes(uid);
                  return (
                    <button
                      key={uid}
                      type="button"
                      onClick={() =>
                        setGameInviteSelection((prev) =>
                          prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
                        )
                      }
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border cursor-pointer"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: checked
                          ? GAME_CONFIG[selectedGameType].accent
                          : 'var(--rk-border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-2.5">
                        <RocketAvatar uid={uid} name={f.displayName} size={32} online={f.online} />
                        <div className="text-left">
                          <div className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                            {f.displayName}
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                            @{f.username}
                          </div>
                        </div>
                      </div>
                      <div
                        className="w-5 h-5 rounded-md border flex items-center justify-center"
                        style={{
                          backgroundColor: checked ? GAME_CONFIG[selectedGameType].accent : 'transparent',
                          borderColor: checked ? GAME_CONFIG[selectedGameType].accent : 'var(--rk-border)',
                          color: '#FFFFFF',
                        }}
                      >
                        {checked ? <Check size={12} /> : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer"
            style={{ backgroundColor: GAME_CONFIG[selectedGameType].accent }}
          >
            {gameInviteSelection.length > 0
              ? `Start & Invite (${gameInviteSelection.length})`
              : 'Start Game'}
          </button>
        </form>
      </ModalShell>

      <ModalShell
        open={Boolean(deleteConfirmGame)}
        onClose={() => setDeleteConfirmGame(null)}
        title="Delete Game Room?"
      >
        <div className="p-5 space-y-4">
          <p className="text-sm" style={{ color: 'var(--rk-text-secondary)' }}>
            Delete <span className="font-bold" style={{ color: 'var(--rk-text)' }}>{deleteConfirmGame?.title}</span>? Everyone inside will be disconnected and the room will be removed.
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setDeleteConfirmGame(null)}
              className="py-2.5 rounded-full text-xs font-bold border cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (deleteConfirmGame) {
                  deleteGame(deleteConfirmGame.id);
                  setDeleteConfirmGame(null);
                }
              }}
              className="py-2.5 rounded-full text-xs font-bold text-white bg-red-500 cursor-pointer"
            >
              Delete Room
            </button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
