import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Film,
  FolderOpen,
  Globe,
  Pause,
  Play,
  Plus,
  Send,
  Sparkles,
  Tv,
  Users,
  Youtube,
} from 'lucide-react';
import { useRocket } from '../store';
import {
  ControllerMode,
  extractYouTubeId,
  WATCH_SOURCE_CONFIG,
  WatchSourceType,
} from '../types';
import { ModalShell, RocketAvatar } from '../components/ui';

const SOURCE_KEYS: WatchSourceType[] = [
  'youtube',
  'netflix',
  'prime',
  'hotstar',
  'drive',
  'local_file',
  'video_url',
];

const ROOM_REACTIONS = ['🔥', '😂', '❤️', '🍿', '🤯', '🚀'];

function SourceIcon({ type, color }: { type: WatchSourceType; color: string }) {
  switch (type) {
    case 'youtube':
      return <Youtube size={22} style={{ color }} />;
    case 'netflix':
    case 'prime':
    case 'hotstar':
      return <Film size={22} style={{ color }} />;
    case 'local_file':
      return <FolderOpen size={22} style={{ color }} />;
    case 'drive':
      return <Tv size={22} style={{ color }} />;
    default:
      return <Globe size={22} style={{ color }} />;
  }
}

export function TogetherScreen() {
  const {
    currentUser,
    users,
    friendIds,
    watchRooms,
    createWatchRoom,
    sendWatchRoomMessage,
    sendWatchRoomReaction,
    toggleWatchRoomPlay,
    leaveWatchRoom,
  } = useRocket();

  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedSource, setSelectedSource] = useState<WatchSourceType>('youtube');
  const [roomTitle, setRoomTitle] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [localFileName, setLocalFileName] = useState('');
  const [controllerMode, setControllerMode] = useState<ControllerMode>('host_only');
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [modalError, setModalError] = useState('');
  const [chatInput, setChatInput] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const openCreateModal = (source: WatchSourceType) => {
    const conf = WATCH_SOURCE_CONFIG[source];
    setSelectedSource(source);
    setRoomTitle(`${conf.name} Party 🍿`);
    setMediaUrl(conf.portalUrl || '');
    setLocalFileName('');
    setSelectedFriends([]);
    setModalError('');
    setModalOpen(true);
  };

  const handleLocalFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobUrl = URL.createObjectURL(file);
    setMediaUrl(blobUrl);
    setLocalFileName(file.name);
    setModalError('');
  };

  const handleLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = mediaUrl.trim();
    if (selectedSource === 'youtube') {
      if (!extractYouTubeId(trimmed)) {
        setModalError('Please enter a valid YouTube video URL or 11-character ID.');
        return;
      }
    } else if (!trimmed) {
      setModalError(
        selectedSource === 'local_file'
          ? 'Please pick a video file from your device first.'
          : 'Please provide a valid video link or streaming URL.',
      );
      return;
    }

    const conf = WATCH_SOURCE_CONFIG[selectedSource];
    const id = createWatchRoom({
      title: roomTitle.trim() || `${conf.name} Watch Party`,
      sourceType: selectedSource,
      mediaUrl: trimmed,
      mediaTitle: localFileName || conf.name,
      controllerMode,
      invitedUids: selectedFriends,
    });
    setModalOpen(false);
    setActiveRoomId(id);
  };

  // Active Watch Room View
  const activeRoom = activeRoomId ? watchRooms.find((r) => r.id === activeRoomId) : null;
  if (activeRoom) {
    const conf = WATCH_SOURCE_CONFIG[activeRoom.sourceType];
    const ytId =
      activeRoom.sourceType === 'youtube' ? extractYouTubeId(activeRoom.mediaUrl) : null;
    const isDirectVideo =
      activeRoom.sourceType === 'local_file' || activeRoom.sourceType === 'video_url';

    const handleSendRoomMsg = (e: React.FormEvent) => {
      e.preventDefault();
      if (!chatInput.trim()) return;
      sendWatchRoomMessage(activeRoom.id, chatInput);
      setChatInput('');
    };

    const handleTogglePlay = () => {
      toggleWatchRoomPlay(activeRoom.id);
      if (videoRef.current) {
        if (activeRoom.isPlaying) videoRef.current.pause();
        else void videoRef.current.play().catch(() => undefined);
      }
    };

    return (
      <div className="flex flex-col h-[calc(100vh-84px)]">
        {/* Room Header */}
        <header
          className="flex items-center justify-between px-4 py-3 border-b shrink-0"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveRoomId(null)}
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              style={{ color: 'var(--rk-text)' }}
            >
              <ArrowLeft size={20} />
            </button>
            <div className="min-w-0">
              <div className="font-bold text-sm truncate" style={{ color: 'var(--rk-text)' }}>
                {activeRoom.title}
              </div>
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                <span className="inline-flex items-center gap-1 font-bold text-[#10B981]">
                  ● LIVE
                </span>
                <span>· {activeRoom.participantUids.length} watching</span>
                <span>· {conf.name}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              leaveWatchRoom(activeRoom.id);
              setActiveRoomId(null);
            }}
            className="px-3 py-1.5 rounded-full text-xs font-bold text-red-400 border border-red-500/30 bg-red-500/10 cursor-pointer"
          >
            Leave
          </button>
        </header>

        {/* Player Stage */}
        <div className="bg-black aspect-video w-full shrink-0 relative flex items-center justify-center">
          {ytId ? (
            <iframe
              className="w-full h-full"
              src={`https://www.youtube.com/embed/${ytId}?autoplay=${activeRoom.isPlaying ? 1 : 0}&rel=0`}
              title={activeRoom.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : isDirectVideo ? (
            <video
              ref={videoRef}
              src={activeRoom.mediaUrl}
              controls
              autoPlay={activeRoom.isPlaying}
              className="w-full h-full"
            />
          ) : (
            <div className="p-6 text-center space-y-3">
              <div
                className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
                style={{ backgroundColor: `${conf.badgeColor}28` }}
              >
                <SourceIcon type={activeRoom.sourceType} color={conf.badgeColor} />
              </div>
              <div className="text-white font-bold text-sm">{activeRoom.mediaTitle}</div>
              <p className="text-xs text-slate-400 max-w-xs mx-auto">
                External streaming portals open in your own signed-in tab while playback state and room chat stay synced here.
              </p>
              <a
                href={activeRoom.mediaUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-white"
                style={{ backgroundColor: conf.badgeColor }}
              >
                Open {conf.name} <ExternalLink size={13} />
              </a>
            </div>
          )}
        </div>

        {/* Sync Controls & Reactions Bar */}
        <div
          className="flex items-center justify-between gap-2 px-4 py-2.5 border-b shrink-0 overflow-x-auto no-scrollbar"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={handleTogglePlay}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-white cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            {activeRoom.isPlaying ? <Pause size={13} /> : <Play size={13} />}
            {activeRoom.isPlaying ? 'Synced · Playing' : 'Paused'}
          </button>

          <div className="flex items-center gap-1.5">
            {ROOM_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => sendWatchRoomReaction(activeRoom.id, emoji)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-sm cursor-pointer transition-transform active:scale-125"
                style={{ backgroundColor: 'var(--rk-surface-secondary)' }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>

        {/* Room Chat */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
          {activeRoom.messages.map((m) => (
            <div key={m.id} className="text-sm">
              {m.type === 'system' ? (
                <div className="text-center text-xs py-1" style={{ color: 'var(--rk-text-muted)' }}>
                  ✦ {m.senderName} {m.text}
                </div>
              ) : m.type === 'reaction' ? (
                <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                  <span className="font-bold" style={{ color: 'var(--rk-text)' }}>
                    {m.senderName}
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
                    <span className="font-bold text-xs mr-1.5" style={{ color: 'var(--rk-accent)' }}>
                      {m.senderName.split(' ')[0]}
                    </span>
                    <span>{m.text}</span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          onSubmit={handleSendRoomMsg}
          className="flex items-center gap-2 px-3 py-2.5 border-t shrink-0"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Chat with the watch party..."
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
    );
  }

  return (
    <div className="pb-28">
      {/* Header */}
      <header
        className="flex items-center justify-between px-4 py-3 border-b"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        <h1 className="text-xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
          Rocket Together
        </h1>
        <button
          type="button"
          onClick={() => openCreateModal('youtube')}
          className="w-9 h-9 rounded-full flex items-center justify-center text-white cursor-pointer"
          style={{ backgroundColor: 'var(--rk-accent)' }}
          aria-label="Create watch room"
        >
          <Plus size={20} />
        </button>
      </header>

      <div className="p-4 space-y-6">
        {/* Hero Banner */}
        <section
          className="rounded-2xl border p-4 space-y-1.5"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase" style={{ color: 'var(--rk-accent)' }}>
            <Sparkles size={14} /> WATCH TOGETHER
          </div>
          <h2 className="text-lg font-extrabold" style={{ color: 'var(--rk-text)' }}>
            Stream & Talk in Real Time
          </h2>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
            Watch movies, shows, and streams with friends. Playback stays in sync while you talk and react in live room chat.
          </p>
        </section>

        {/* Choose What to Watch */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              Choose What to Watch
            </h3>
            <span className="text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
              Pick a source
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

        {/* Active Watch Parties */}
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
              {watchRooms.length}
            </span>
          </div>

          {watchRooms.length === 0 ? (
            <div
              className="rounded-2xl border p-6 text-center space-y-2"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <Film size={32} className="mx-auto" style={{ color: 'var(--rk-text-muted)' }} />
              <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
                No active parties right now
              </div>
              <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
                Pick YouTube, Netflix, or a video file above to start the first party with your friends!
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {watchRooms.map((room) => {
                const conf = WATCH_SOURCE_CONFIG[room.sourceType];
                const host = users[room.hostUid];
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
                    <div className="flex items-center justify-between">
                      <span
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold"
                        style={{
                          backgroundColor: `${conf.badgeColor}22`,
                          color: conf.badgeColor,
                        }}
                      >
                        {conf.name}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#10B981]">
                        <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
                        LIVE
                      </span>
                    </div>

                    <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
                      {room.title}
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <RocketAvatar
                          uid={room.hostUid}
                          name={host?.displayName || 'Host'}
                          size={32}
                        />
                        <div className="text-xs">
                          <div style={{ color: 'var(--rk-text-secondary)' }}>
                            {isHost ? 'Hosted by You' : `Hosted by ${host?.displayName || 'Friend'}`}
                          </div>
                          <div style={{ color: 'var(--rk-text-muted)' }}>
                            {room.participantUids.length} in room
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveRoomId(room.id)}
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
      </div>

      {/* Create Watch Room Modal */}
      <ModalShell
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={`New ${WATCH_SOURCE_CONFIG[selectedSource].name} Party`}
      >
        <form onSubmit={handleLaunch} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              PARTY TITLE
            </label>
            <input
              type="text"
              value={roomTitle}
              onChange={(e) => setRoomTitle(e.target.value)}
              placeholder="e.g. Movie Night with Friends 🍿"
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              {selectedSource === 'local_file' ? 'SELECT VIDEO FILE' : 'VIDEO LINK / PORTAL URL'}
            </label>
            {selectedSource === 'local_file' ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*"
                  onChange={handleLocalFilePick}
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
                  <span className="truncate">{localFileName || 'Choose video from device'}</span>
                </button>
              </>
            ) : (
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
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              WHO CAN CONTROL PLAYBACK?
            </label>
            <div className="grid grid-cols-2 gap-2">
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
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--rk-text-muted)' }}>
                <Users size={13} /> INVITE FRIENDS ({selectedFriends.length})
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {friendIds.map((uid) => {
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
              })}
            </div>
          </div>

          {modalError ? <p className="text-xs text-red-400">{modalError}</p> : null}

          <button
            type="submit"
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            Start Watch Party 🍿
          </button>
        </form>
      </ModalShell>
    </div>
  );
}
