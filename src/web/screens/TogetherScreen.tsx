import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Crown,
  Film,
  FolderOpen,
  Globe,
  Hash,
  ListVideo,
  MessageCircle,
  Mic,
  MicOff,
  MonitorPlay,
  Play,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Tv,
  UserPlus,
  Users,
  Youtube,
} from 'lucide-react';
import { useRocket } from '../store';
import { useTogether } from '../together-client';
import {
  ControllerMode,
  extractGoogleDriveEmbedUrl,
  extractYouTubeId,
  isValidSafeUrl,
  TOGETHER_QUICK_PICKS,
  WATCH_SOURCE_CONFIG,
  WatchSourceType,
} from '../types';
import { TogetherPlayer } from '../components/TogetherPlayer';
import { ModalShell, RocketAvatar } from '../components/ui';

const SOURCE_KEYS: WatchSourceType[] = [
  'youtube',
  'screen_share',
  'local_file',
  'video_url',
  'netflix',
  'prime',
  'hotstar',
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
    addToQueue,
    playQueueItem,
    removeQueueItem,
    sendRoomChat,
    sendRoomReaction,
    inviteFriendsToRoom,
    startScreenShare,
    stopScreenShare,
    toggleMic,
    uploadLocalVideo,
  } = useTogether();

  // Lobby join-by-code
  const [joinCodeInput, setJoinCodeInput] = useState('');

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

  // Inside-room tabs & modals
  const [roomPanel, setRoomPanel] = useState<'chat' | 'queue' | 'switch'>('chat');
  const [chatInput, setChatInput] = useState('');
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteSelection, setInviteSelection] = useState<string[]>([]);
  const [queueUrl, setQueueUrl] = useState('');
  const [queueTitle, setQueueTitle] = useState('');
  const [switchUrl, setSwitchUrl] = useState('');
  const [switchTitle, setSwitchTitle] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const switchFileRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeRoom?.messages.length]);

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
      if (!extractYouTubeId(finalUrl)) {
        setModalError('Enter a valid YouTube link or 11-character video ID.');
        return;
      }
      mediaTitle = roomTitle.trim() || 'YouTube Video';
    } else if (selectedSource === 'drive') {
      if (!extractGoogleDriveEmbedUrl(finalUrl)) {
        setModalError('Enter a valid Google Drive share link (drive.google.com/file/d/...).');
        return;
      }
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
      if (!isValidSafeUrl(finalUrl)) {
        setModalError('Provide a valid https:// video link or streaming URL.');
        return;
      }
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

    if (selectedSource === 'screen_share') {
      window.setTimeout(() => {
        void startScreenShare();
      }, 450);
    }
  };

  const handleCopyInvite = () => {
    if (!activeRoom) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${activeRoom.code}`;
    const text = `Join my Rocket Watch Party "${activeRoom.title}" (Code: ${activeRoom.code}) — ${url}`;
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(url).catch(() => undefined);
    }
    showToast(`Invite link copied! Code: ${activeRoom.code}`);
    void text;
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
      sendRoomChat(chatInput);
      setChatInput('');
    };

    const handleAddQueue = (e: React.FormEvent) => {
      e.preventDefault();
      const src = inferSourceFromUrl(queueUrl);
      if (!src) {
        showToast('Paste a valid YouTube, Google Drive, or MP4 link.');
        return;
      }
      addToQueue(
        queueTitle.trim() || WATCH_SOURCE_CONFIG[src].name,
        src,
        queueUrl.trim(),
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
      switchRoomSource(src, switchUrl.trim(), switchTitle.trim() || WATCH_SOURCE_CONFIG[src].name);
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
      <div className="flex flex-col h-[calc(100vh-84px)]">
        {/* Room Header */}
        <header
          className="flex items-center justify-between gap-2 px-3 py-2.5 border-b shrink-0"
          style={{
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
        />

        {/* Active Watchers & Controller Mode Strip */}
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

        {/* Panel Body */}
        {roomPanel === 'chat' ? (
          <>
            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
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
                    <div className="flex items-start gap-2">
                      <RocketAvatar uid={m.senderUid} name={m.senderName} size={26} />
                      <div
                        className="rounded-2xl px-3 py-1.5 text-sm"
                        style={{
                          backgroundColor: 'var(--rk-surface-secondary)',
                          color: 'var(--rk-text)',
                        }}
                      >
                        <span
                          className="font-bold text-xs mr-1.5"
                          style={{ color: 'var(--rk-accent)' }}
                        >
                          {m.senderName.split(' ')[0]}
                        </span>
                        <span>{m.text}</span>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>

            {/* Quick Reactions + Chat Input */}
            <div
              className="px-3 pt-2 pb-2.5 border-t space-y-2 shrink-0"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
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

              <form onSubmit={handleSendChat} className="flex items-center gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value.slice(0, 500))}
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
                  className="w-9 h-9 rounded-full flex items-center justify-center text-white cursor-pointer disabled:opacity-40"
                  style={{ backgroundColor: 'var(--rk-accent)' }}
                >
                  <Send size={15} />
                </button>
              </form>
            </div>
          </>
        ) : roomPanel === 'queue' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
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
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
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
                    accept="video/mp4,video/webm,video/ogg,video/quicktime"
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
                    onClick={() => void startScreenShare()}
                    className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    style={{ backgroundColor: '#FF3E83' }}
                  >
                    <MonitorPlay size={14} /> Share Tab Live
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

  // ==================== TOGETHER LOBBY ====================
  return (
    <div className="pb-28">
      <header
        className="flex items-center justify-between px-4 py-3 border-b"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        <div>
          <h1 className="text-xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
            Rocket Together
          </h1>
        </div>
        <button
          type="button"
          onClick={() => openCreateModal('youtube')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold text-white cursor-pointer"
          style={{ backgroundColor: 'var(--rk-accent)' }}
        >
          <Plus size={15} /> New Party
        </button>
      </header>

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
              {rooms.map((room) => {
                const conf = WATCH_SOURCE_CONFIG[room.sourceType] || WATCH_SOURCE_CONFIG.youtube;
                const isHost = room.hostUid === currentUser.uid;
                return (
                  <div
                    key={room.id}
                    className="rounded-2xl border p-4 space-y-3"
                    style={{
                      backgroundColor: 'var(--rk-surface)',
                      borderColor: 'var(--rk-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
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
                          <div style={{ color: 'var(--rk-text-secondary)' }}>
                            {isHost ? 'Hosted by You' : `Hosted by ${room.hostName}`}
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
              Right after creating the room, pick your Netflix, Prime Video, Hotstar, or movie tab to stream live with audio to all friends who join.
            </div>
          ) : selectedSource === 'local_file' ? (
            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                UPLOAD VIDEO FOR EVERYONE IN ROOM
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/ogg,video/quicktime"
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
                onClick={() => fileInputRef.current?.click()}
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
                    : 'Choose MP4 / WebM / MOV video (up to 80MB)'}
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
                onChange={(e) => setMediaUrl(e.target.value)}
                placeholder={WATCH_SOURCE_CONFIG[selectedSource].placeholder}
                className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              />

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
    </div>
  );
}
