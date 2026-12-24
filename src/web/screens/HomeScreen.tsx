import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Heart,
  ImagePlus,
  MessageCircle,
  Plus,
  Send,
  Sparkles,
  Star,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { resolveMediaUrl } from '../config';
import { uploadMediaFile } from '../media-upload';
import { useRocket } from '../store';
import { formatRelativeTime, Story, StoryTheme, StoryTier, StoryViewer } from '../types';
import { PostCard } from '../components/PostCard';
import { ModalShell, RocketAvatar, RocketBrand } from '../components/ui';
import { PWAInstallButton } from '../components/PWAUI';

const STORY_THEMES: Record<StoryTheme, { label: string; gradient: string }> = {
  classic: {
    label: 'Cosmic',
    gradient: 'linear-gradient(135deg, #1E1B4B 0%, #7052FF 100%)',
  },
  neon: {
    label: 'Neon Spark',
    gradient: 'linear-gradient(135deg, #7052FF 0%, #FF3E83 100%)',
  },
  modern: {
    label: 'Orbit Blue',
    gradient: 'linear-gradient(135deg, #0F172A 0%, #38BDF8 100%)',
  },
  mono: {
    label: 'Obsidian',
    gradient: 'linear-gradient(135deg, #111625 0%, #232E47 100%)',
  },
};

export function HomeScreen({
  onOpenChats,
  onOpenFriends,
  onOpenCreatePost,
  onOpenDirectChat,
  backHandlerRef,
  onOverlayChange,
}: {
  onOpenChats: () => void;
  onOpenFriends: () => void;
  onOpenCreatePost: () => void;
  onOpenDirectChat: (uid: string) => void;
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
  onOverlayChange?: (open: boolean) => void;
}) {
  const {
    currentUser,
    users,
    friendIds,
    closeFriendIds,
    incomingRequestIds,
    posts,
    stories,
    createStory,
    deleteStory,
    markStoryViewed,
    subscribeStoryViewers,
    sendDirectMessage,
    openOrCreateConversation,
    showToast,
  } = useRocket();

  const topRef = useRef<HTMLDivElement>(null);
  const storyDragStartYRef = useRef<number | null>(null);
  const storyDragYRef = useRef(0);
  const sheetDragStartYRef = useRef<number | null>(null);
  const sheetDragYRef = useRef(0);
  const viewersListRef = useRef<HTMLDivElement>(null);
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [confirmDeleteStory, setConfirmDeleteStory] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [storyViewers, setStoryViewers] = useState<StoryViewer[]>([]);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [storyDragY, setStoryDragY] = useState(0);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [storyReply, setStoryReply] = useState('');
  const [createStoryOpen, setCreateStoryOpen] = useState(false);
  const [storyText, setStoryText] = useState('');
  const [storyTheme, setStoryTheme] = useState<StoryTheme>('neon');
  const [storyTier, setStoryTier] = useState<StoryTier>('friends');
  const [storyMediaUrl, setStoryMediaUrl] = useState<string | null>(null);
  const [storyMediaType, setStoryMediaType] = useState<'image' | 'video' | null>(null);
  const [storyUploading, setStoryUploading] = useState(false);
  const [storyUploadPct, setStoryUploadPct] = useState(0);
  const [storyUploadError, setStoryUploadError] = useState('');
  const [storyVideoMuted, setStoryVideoMuted] = useState(false);
  const storyFileInputRef = useRef<HTMLInputElement>(null);

  const isViewingOwnStory = Boolean(activeStory && activeStory.authorUid === currentUser.uid);
  const activeStoryId = activeStory?.id || '';

  useEffect(() => {
    onOverlayChange?.(Boolean(createStoryOpen || activeStory || viewersOpen || confirmDeleteStory));
  }, [createStoryOpen, activeStory, viewersOpen, confirmDeleteStory, onOverlayChange]);

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (confirmDeleteStory) {
        setConfirmDeleteStory(false);
        return true;
      }
      if (viewersOpen) {
        setViewersOpen(false);
        return true;
      }
      if (activeStory) {
        setActiveStory(null);
        setViewersOpen(false);
        setStoryReply('');
        return true;
      }
      if (createStoryOpen) {
        setCreateStoryOpen(false);
        setStoryUploadError('');
        return true;
      }
      return false;
    };
    return () => {
      backHandlerRef.current = null;
    };
  }, [backHandlerRef, confirmDeleteStory, viewersOpen, activeStory, createStoryOpen]);

  useEffect(() => {
    if (!activeStoryId || !isViewingOwnStory) {
      setStoryViewers([]);
      setViewersLoading(false);
      return;
    }
    setViewersLoading(true);
    const unsub = subscribeStoryViewers(
      activeStoryId,
      (list) => {
        setStoryViewers(list);
        setViewersLoading(false);
      },
      () => {
        setViewersLoading(false);
      },
    );
    return unsub;
  }, [activeStoryId, isViewingOwnStory, subscribeStoryViewers]);

  const visibleAuthorUids = useMemo(
    () => new Set([currentUser.uid, ...friendIds]),
    [currentUser.uid, friendIds],
  );

  const feedPosts = useMemo(
    () =>
      posts
        .filter((p) => visibleAuthorUids.has(p.authorUid))
        .sort((a, b) => b.createdAt - a.createdAt),
    [posts, visibleAuthorUids],
  );

  const storyGroups = useMemo(() => {
    const byAuthor = new Map<string, Story[]>();
    for (const s of stories) {
      if (!visibleAuthorUids.has(s.authorUid)) continue;
      const list = byAuthor.get(s.authorUid) || [];
      list.push(s);
      byAuthor.set(s.authorUid, list);
    }
    return Array.from(byAuthor.entries()).map(([uid, items]) => ({
      uid,
      user: users[uid],
      latest: items[0],
      hasUnviewed: items.some((i) => !i.viewedByMe),
    }));
  }, [stories, users, visibleAuthorUids]);

  const handleOpenStory = (story: Story) => {
    markStoryViewed(story.id);
    setConfirmDeleteStory(false);
    setViewersOpen(false);
    setStoryDragY(0);
    setSheetDragY(0);
    setActiveStory(story);
    setStoryReply('');
  };

  const closeStoryViewer = () => {
    setConfirmDeleteStory(false);
    setViewersOpen(false);
    setStoryDragY(0);
    setSheetDragY(0);
    setActiveStory(null);
  };

  const handleConfirmDeleteStory = () => {
    if (!activeStory || activeStory.authorUid !== currentUser.uid) return;
    deleteStory(activeStory.id);
    closeStoryViewer();
  };

  const handleStoryPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (viewersOpen) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, form, a')) return;
    storyDragStartYRef.current = e.clientY;
    storyDragYRef.current = 0;
    setStoryDragY(0);
  };

  const handleStoryPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (storyDragStartYRef.current === null || viewersOpen) return;
    const deltaY = e.clientY - storyDragStartYRef.current;
    // Slight resistance for pulls so the interaction feels snappy and tactile
    if (!isViewingOwnStory && deltaY < 0) {
      storyDragYRef.current = 0;
      setStoryDragY(0);
      return;
    }
    const clamped = Math.max(-120, Math.min(180, deltaY));
    storyDragYRef.current = clamped;
    setStoryDragY(clamped);
  };

  const handleStoryPointerEnd = () => {
    if (storyDragStartYRef.current === null) return;
    const deltaY = storyDragYRef.current;
    storyDragStartYRef.current = null;
    storyDragYRef.current = 0;
    setStoryDragY(0);
    if (isViewingOwnStory && deltaY < -42) {
      setViewersOpen(true);
      setConfirmDeleteStory(false);
    } else if (deltaY > 90) {
      closeStoryViewer();
    }
  };

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    if (viewersListRef.current && viewersListRef.current.scrollTop > 0) return;
    sheetDragStartYRef.current = e.clientY;
    sheetDragYRef.current = 0;
    setSheetDragY(0);
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sheetDragStartYRef.current === null) return;
    const deltaY = e.clientY - sheetDragStartYRef.current;
    const clamped = deltaY > 0 ? Math.min(260, deltaY) : 0;
    sheetDragYRef.current = clamped;
    setSheetDragY(clamped);
  };

  const handleSheetPointerEnd = () => {
    if (sheetDragStartYRef.current === null) return;
    const deltaY = sheetDragYRef.current;
    sheetDragStartYRef.current = null;
    sheetDragYRef.current = 0;
    setSheetDragY(0);
    if (deltaY > 48) {
      setViewersOpen(false);
    }
  };

  const resetStoryDraft = () => {
    setStoryText('');
    setStoryMediaUrl(null);
    setStoryMediaType(null);
    setStoryUploadError('');
    setStoryUploadPct(0);
    setStoryUploading(false);
    if (storyFileInputRef.current) storyFileInputRef.current.value = '';
  };

  const handleStoryMediaChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    const isImage = file.type.startsWith('image/');
    if (!isImage && !isVideo) {
      setStoryUploadError('Please pick a photo or video file.');
      return;
    }
    setStoryUploading(true);
    setStoryUploadPct(0);
    setStoryUploadError('');
    try {
      const uploaded = await uploadMediaFile(file, {
        compressImage: isImage,
        maxBytes: 45 * 1024 * 1024,
        onProgress: (pct) => setStoryUploadPct(pct),
      });
      setStoryMediaUrl(uploaded.url);
      setStoryMediaType(isVideo ? 'video' : 'image');
    } catch (err) {
      setStoryUploadError(err instanceof Error ? err.message : 'Failed to upload story media.');
    } finally {
      setStoryUploading(false);
      setStoryUploadPct(0);
      if (storyFileInputRef.current) storyFileInputRef.current.value = '';
    }
  };

  const handleCreateStory = (e: React.FormEvent) => {
    e.preventDefault();
    if (storyUploading) return;
    if (!storyText.trim() && !storyMediaUrl) return;
    if (storyTier === 'closeFriends' && closeFriendIds.length === 0) {
      showToast('No Close Friends added yet — only you will see this until you add friends in Profile.');
    }
    createStory(storyText, storyTheme, storyTier, storyMediaUrl, storyMediaType ?? undefined);
    resetStoryDraft();
    setCreateStoryOpen(false);
  };

  const handleSendStoryReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStory || !storyReply.trim()) return;
    if (activeStory.authorUid === currentUser.uid) {
      setStoryReply('');
      return;
    }
    const convId = openOrCreateConversation(activeStory.authorUid);
    sendDirectMessage(convId, `Replied to your story: "${storyReply.trim()}"`);
    showToast('Reply sent');
    setStoryReply('');
    setActiveStory(null);
  };

  return (
    <div ref={topRef} className="pb-28" style={{ paddingBottom: 'calc(7rem + env(safe-area-inset-bottom, 0px))' }}>
      {/* Top Bar */}
      <header
        className="sticky top-0 z-20 flex items-center justify-between px-4 py-3 backdrop-blur-md border-b"
        style={{
          paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))',
          backgroundColor: 'color-mix(in srgb, var(--rk-bg) 88%, transparent)',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        <RocketBrand
          compact
          showSpark
          onClick={() => topRef.current?.scrollIntoView({ behavior: 'smooth' })}
        />

        <div className="flex items-center gap-2.5">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onOpenFriends}
            aria-label="Activity and friend requests"
            className="relative w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
              color: 'var(--rk-text)',
            }}
          >
            <Heart size={18} />
            {incomingRequestIds.length > 0 ? (
              <span
                className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full text-[10px] font-bold text-white flex items-center justify-center"
                style={{ backgroundColor: 'var(--rk-highlight)' }}
              >
                {incomingRequestIds.length}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={onOpenChats}
            aria-label="Direct messages"
            className="w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
              color: 'var(--rk-text)',
            }}
          >
            <Send size={17} />
          </button>
        </div>
      </header>

      {/* Stories Rail */}
      <section
        className="px-4 py-3.5 border-b overflow-x-auto no-scrollbar"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        <div className="flex items-center gap-4 min-w-max">
          {/* Add Story */}
          <button
            type="button"
            onClick={() => setCreateStoryOpen(true)}
            className="flex flex-col items-center gap-1.5 w-16 cursor-pointer group"
          >
            <div className="relative">
              <RocketAvatar
                uid={currentUser.uid}
                name={currentUser.displayName}
                photoUrl={currentUser.photoUrl}
                size={58}
              />
              <span
                className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full border-2 flex items-center justify-center text-white"
                style={{
                  backgroundColor: 'var(--rk-accent)',
                  borderColor: 'var(--rk-bg)',
                }}
              >
                <Plus size={14} strokeWidth={3} />
              </span>
            </div>
            <span
              className="text-[11px] font-medium truncate w-full text-center"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              Your story
            </span>
          </button>

          {storyGroups.map(({ uid, user, latest, hasUnviewed }) => (
            <button
              key={uid}
              type="button"
              onClick={() => handleOpenStory(latest)}
              className="flex flex-col items-center gap-1.5 w-16 cursor-pointer group"
            >
              <RocketAvatar
                uid={uid}
                name={user?.displayName || 'Friend'}
                photoUrl={user?.photoUrl}
                size={58}
                orbitRing={hasUnviewed && latest.tier !== 'closeFriends'}
                closeFriendRing={latest.tier === 'closeFriends'}
              />
              <span
                className="text-[11px] font-medium truncate w-full text-center"
                style={{ color: hasUnviewed ? 'var(--rk-text)' : 'var(--rk-text-muted)' }}
              >
                {uid === currentUser.uid ? 'You' : user?.displayName.split(' ')[0] || 'Friend'}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Feed List */}
      {feedPosts.length === 0 ? (
        <div className="px-6 py-16 text-center space-y-4">
          <div className="text-lg font-bold" style={{ color: 'var(--rk-text)' }}>
            Your orbit is quiet
          </div>
          <p className="text-sm max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
            Share a photo or thought, or connect with friends to see their updates here.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onOpenCreatePost}
              className="px-5 py-2.5 rounded-full text-sm font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Share a post
            </button>
            <button
              type="button"
              onClick={onOpenFriends}
              className="px-5 py-2.5 rounded-full text-sm font-semibold border cursor-pointer"
              style={{
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            >
              Find friends
            </button>
          </div>
        </div>
      ) : (
        <div>
          {feedPosts.map((post) => (
            <PostCard
              key={post.postId}
              post={post}
              onSelectUser={(uid) => {
                if (uid !== currentUser.uid) onOpenDirectChat(uid);
              }}
            />
          ))}

          <div className="flex items-center justify-center gap-2 py-8">
            <Sparkles size={15} style={{ color: 'var(--rk-accent)' }} />
            <span className="text-xs font-medium" style={{ color: 'var(--rk-text-muted)' }}>
              You&apos;re all caught up in orbit
            </span>
          </div>
        </div>
      )}

      {/* Story Viewer Modal */}
      {activeStory ? (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={closeStoryViewer}
        >
          <div
            className="w-full max-w-sm h-[640px] max-h-[86vh] rounded-3xl overflow-hidden flex flex-col justify-between p-5 relative shadow-2xl select-none"
            style={{
              background:
                activeStory.mediaUrl && (activeStory.type === 'image' || activeStory.type === 'video')
                  ? '#000000'
                  : STORY_THEMES[activeStory.theme].gradient,
              transform:
                storyDragY > 0
                  ? `translateY(${storyDragY}px) scale(${Math.max(0.92, 1 - storyDragY / 1800)})`
                  : storyDragY < 0
                    ? `translateY(${storyDragY * 0.25}px)`
                    : 'translateY(0)',
              transition: storyDragStartYRef.current !== null ? 'none' : 'transform 220ms ease',
              touchAction: viewersOpen ? 'auto' : 'none',
            }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={handleStoryPointerDown}
            onPointerMove={handleStoryPointerMove}
            onPointerUp={handleStoryPointerEnd}
            onPointerCancel={handleStoryPointerEnd}
          >
            {/* Full-bleed Photo or Video Story Background */}
            {activeStory.type === 'image' && activeStory.mediaUrl ? (
              <>
                <img
                  src={resolveMediaUrl(activeStory.mediaUrl)}
                  alt="Story"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/65 pointer-events-none" />
              </>
            ) : activeStory.type === 'video' && activeStory.mediaUrl ? (
              <>
                <video
                  src={resolveMediaUrl(activeStory.mediaUrl)}
                  autoPlay
                  loop
                  playsInline
                  muted={storyVideoMuted}
                  className="absolute inset-0 w-full h-full object-cover bg-black"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/65 pointer-events-none" />
              </>
            ) : null}

            {/* Progress & Header */}
            <div className="space-y-3 relative z-10">
              <div className="h-1 w-full rounded-full bg-white/30 overflow-hidden">
                <div className="h-full w-full bg-white rounded-full" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <RocketAvatar
                    uid={activeStory.authorUid}
                    name={users[activeStory.authorUid]?.displayName || 'Friend'}
                    size={36}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white flex items-center gap-1.5 truncate">
                      {users[activeStory.authorUid]?.displayName || 'Friend'}
                      {activeStory.tier === 'closeFriends' ? (
                        <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full bg-[#10B981] text-white font-bold shrink-0">
                          <Star size={9} fill="currentColor" /> Close
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-white/75">
                      {formatRelativeTime(activeStory.createdAt)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {activeStory.type === 'video' && activeStory.mediaUrl ? (
                    <button
                      type="button"
                      onClick={() => setStoryVideoMuted((prev) => !prev)}
                      aria-label={storyVideoMuted ? 'Unmute story video' : 'Mute story video'}
                      className="w-8 h-8 rounded-full bg-black/35 text-white cursor-pointer flex items-center justify-center"
                    >
                      {storyVideoMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                    </button>
                  ) : null}
                  {activeStory.authorUid === currentUser.uid ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteStory((prev) => !prev)}
                      aria-label="Delete story"
                      title="Delete story"
                      className={`h-8 px-2.5 rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer transition ${
                        confirmDeleteStory
                          ? 'bg-[#EF4444] text-white'
                          : 'bg-black/35 text-white hover:bg-[#EF4444]/85'
                      }`}
                    >
                      <Trash2 size={14} />
                      <span>Delete</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={closeStoryViewer}
                    aria-label="Close story"
                    className="w-8 h-8 rounded-full bg-black/30 text-white text-sm font-bold cursor-pointer flex items-center justify-center"
                  >
                    ✕
                  </button>
                </div>
              </div>
              {confirmDeleteStory && activeStory.authorUid === currentUser.uid ? (
                <div className="flex items-center justify-between gap-2 rounded-2xl bg-black/55 backdrop-blur-md border border-white/20 px-3 py-2">
                  <span className="text-xs font-medium text-white">Delete this story?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteStory(false)}
                      className="px-2.5 py-1 rounded-full text-xs font-semibold text-white/85 bg-white/15 hover:bg-white/25 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDeleteStory}
                      className="px-3 py-1 rounded-full text-xs font-bold text-white bg-[#EF4444] hover:bg-[#DC2626] cursor-pointer"
                    >
                      Confirm
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Body */}
            <div
              className={`flex-1 flex px-4 text-center relative z-10 ${
                activeStory.mediaUrl ? 'items-end justify-center pb-3' : 'items-center justify-center'
              }`}
            >
              {activeStory.text ? (
                <p
                  className={
                    activeStory.mediaUrl
                      ? 'text-sm font-semibold text-white bg-black/45 backdrop-blur-sm rounded-2xl px-3.5 py-2 drop-shadow max-w-full'
                      : 'text-2xl font-extrabold text-white leading-snug drop-shadow'
                  }
                >
                  {activeStory.text}
                </p>
              ) : null}
            </div>

            {/* Reply Input or Owner Viewers Bar */}
            {activeStory.authorUid !== currentUser.uid ? (
              <form onSubmit={handleSendStoryReply} noValidate className="flex items-center gap-2 relative z-10">
                <input
                  type="text"
                  name="rocket_story_reply"
                  autoComplete="on"
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  spellCheck={true}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-form-type="other"
                  enterKeyHint="send"
                  value={storyReply}
                  onChange={(e) => setStoryReply(e.target.value)}
                  placeholder={`Reply to ${users[activeStory.authorUid]?.displayName.split(' ')[0]}...`}
                  className="flex-1 rounded-full bg-black/35 border border-white/25 px-4 py-2.5 text-sm text-white placeholder:text-white/70 outline-none"
                />
                <button
                  type="submit"
                  className="w-10 h-10 rounded-full bg-white text-[#080A11] flex items-center justify-center cursor-pointer"
                >
                  <Send size={16} />
                </button>
              </form>
            ) : (
              <div className="relative z-10 space-y-2">
                <button
                  type="button"
                  onClick={() => setViewersOpen(true)}
                  className="w-full rounded-2xl bg-black/35 hover:bg-black/50 backdrop-blur-md border border-white/20 px-3.5 py-2.5 flex items-center justify-between gap-2 text-white cursor-pointer transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {storyViewers.length > 0 ? (
                      <div className="flex items-center -space-x-2 shrink-0">
                        {storyViewers.slice(0, 3).map((v) => (
                          <div
                            key={v.viewerUid}
                            className="rounded-full ring-2 ring-black/40"
                          >
                            <RocketAvatar
                              uid={v.viewerUid}
                              name={users[v.viewerUid]?.displayName || 'Friend'}
                              size={24}
                            />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="w-7 h-7 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                        <Eye size={14} />
                      </span>
                    )}
                    <div className="text-left min-w-0">
                      <div className="text-xs font-bold leading-tight truncate">
                        {viewersLoading
                          ? 'Loading views...'
                          : storyViewers.length === 0
                            ? 'No views yet'
                            : `Seen by ${storyViewers.length}`}
                      </div>
                      <div className="text-[10px] text-white/70 leading-tight">
                        Swipe up or tap to view
                      </div>
                    </div>
                  </div>
                  <ChevronUp size={18} className="text-white/85 shrink-0" />
                </button>
                <div className="text-center text-[11px] text-white/70">
                  Shared with {activeStory.tier === 'closeFriends' ? 'Close Friends' : 'Your Orbit'}
                </div>
              </div>
            )}

            {/* Instagram-style Slide-Up Story Viewers Drawer */}
            {isViewingOwnStory && viewersOpen ? (
              <div
                className="absolute inset-0 z-20 bg-black/45 flex flex-col justify-end"
                onClick={() => setViewersOpen(false)}
              >
                <div
                  className="bg-[#0F1320] text-white rounded-t-3xl border-t border-white/15 max-h-[68%] flex flex-col shadow-2xl"
                  style={{
                    transform: sheetDragY > 0 ? `translateY(${sheetDragY}px)` : 'translateY(0)',
                    transition: sheetDragStartYRef.current !== null ? 'none' : 'transform 220ms ease',
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Drag Handle + Header */}
                  <div
                    className="px-4 pt-2.5 pb-3 border-b border-white/10 shrink-0 cursor-grab active:cursor-grabbing"
                    style={{ touchAction: 'none' }}
                    onPointerDown={handleSheetPointerDown}
                    onPointerMove={handleSheetPointerMove}
                    onPointerUp={handleSheetPointerEnd}
                    onPointerCancel={handleSheetPointerEnd}
                  >
                    <div className="w-10 h-1 rounded-full bg-white/30 mx-auto mb-3" />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center">
                          <Eye size={16} />
                        </span>
                        <div>
                          <div className="text-sm font-bold leading-tight">
                            {storyViewers.length}{' '}
                            {storyViewers.length === 1 ? 'Viewer' : 'Viewers'}
                          </div>
                          <div className="text-[11px] text-white/60 leading-tight">
                            Swipe down to close
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setViewersOpen(false)}
                        aria-label="Close viewers"
                        className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronDown size={16} />
                      </button>
                    </div>
                  </div>

                  {/* Viewer List */}
                  <div
                    ref={viewersListRef}
                    className="overflow-y-auto px-4 py-3 space-y-2.5 min-h-[140px]"
                    style={{ touchAction: 'pan-y' }}
                  >
                    {viewersLoading ? (
                      <div className="py-8 text-center text-xs text-white/60">
                        Loading viewers...
                      </div>
                    ) : storyViewers.length === 0 ? (
                      <div className="py-8 text-center space-y-1.5">
                        <div className="w-10 h-10 rounded-full bg-white/10 mx-auto flex items-center justify-center text-white/70">
                          <Eye size={18} />
                        </div>
                        <div className="text-sm font-semibold text-white">No views yet</div>
                        <div className="text-xs text-white/55">
                          People who watch your story will appear here.
                        </div>
                      </div>
                    ) : (
                      storyViewers.map((viewer) => {
                        const profile = users[viewer.viewerUid];
                        const name = profile?.displayName || 'Rocket User';
                        const username = profile?.username || '';
                        return (
                          <div
                            key={viewer.viewerUid}
                            className="flex items-center justify-between gap-3 py-1"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <RocketAvatar uid={viewer.viewerUid} name={name} size={40} />
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-white truncate">
                                  {name}
                                </div>
                                <div className="text-[11px] text-white/60 truncate">
                                  {username ? `@${username} · ` : ''}
                                  {formatRelativeTime(viewer.viewedAt)}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                closeStoryViewer();
                                onOpenDirectChat(viewer.viewerUid);
                              }}
                              aria-label={`Message ${name}`}
                              title={`Message ${name}`}
                              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <MessageCircle size={15} />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Create Story Modal */}
      <ModalShell
        open={createStoryOpen}
        onClose={() => {
          setCreateStoryOpen(false);
          resetStoryDraft();
        }}
        title="Add to your story"
      >
        <form onSubmit={handleCreateStory} className="p-5 space-y-4">
          <input
            ref={storyFileInputRef}
            type="file"
            accept="image/*,video/*"
            onChange={handleStoryMediaChange}
            className="hidden"
          />

          {storyMediaUrl ? (
            <div className="relative rounded-2xl overflow-hidden bg-black min-h-[220px] max-h-[300px] flex items-center justify-center">
              {storyMediaType === 'video' ? (
                <video
                  src={resolveMediaUrl(storyMediaUrl)}
                  controls
                  playsInline
                  muted
                  className="w-full max-h-[300px] object-contain bg-black"
                />
              ) : (
                <img
                  src={resolveMediaUrl(storyMediaUrl)}
                  alt="Story preview"
                  className="w-full max-h-[300px] object-cover"
                />
              )}
              <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => storyFileInputRef.current?.click()}
                  className="px-2.5 py-1 rounded-full text-[11px] font-bold text-white bg-black/70 border border-white/20 cursor-pointer"
                >
                  Change
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStoryMediaUrl(null);
                    setStoryMediaType(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold text-red-300 bg-black/75 border border-red-500/30 cursor-pointer"
                >
                  <Trash2 size={11} /> Remove
                </button>
              </div>
            </div>
          ) : (
            <div
              className="rounded-2xl p-6 min-h-[190px] flex items-center justify-center"
              style={{ background: STORY_THEMES[storyTheme].gradient }}
            >
              <textarea
                value={storyText}
                onChange={(e) => setStoryText(e.target.value.slice(0, 220))}
                placeholder="Share a quick moment with your orbit..."
                rows={3}
                className="w-full bg-transparent text-center text-xl font-bold text-white placeholder:text-white/65 outline-none resize-none"
              />
            </div>
          )}

          {/* Media Picker + Optional Caption */}
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={storyUploading}
              onClick={() => storyFileInputRef.current?.click()}
              className="w-full py-2.5 px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            >
              <ImagePlus size={16} style={{ color: 'var(--rk-accent)' }} />
              {storyUploading
                ? `Uploading ${storyUploadPct}%...`
                : storyMediaUrl
                  ? 'Replace Photo / Video'
                  : 'Add Photo or Video'}
            </button>

            {storyMediaUrl ? (
              <input
                type="text"
                value={storyText}
                onChange={(e) => setStoryText(e.target.value.slice(0, 220))}
                placeholder="Add an optional caption..."
                className="w-full rounded-xl px-3.5 py-2 text-sm border outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              />
            ) : null}

            {storyUploadError ? (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                {storyUploadError}
              </div>
            ) : null}
          </div>

          {!storyMediaUrl ? (
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                Theme
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(Object.keys(STORY_THEMES) as StoryTheme[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStoryTheme(key)}
                    className={`py-2 rounded-xl text-xs font-bold text-white cursor-pointer border-2 ${
                      storyTheme === key ? 'border-white scale-[1.02]' : 'border-transparent opacity-80'
                    }`}
                    style={{ background: STORY_THEMES[key].gradient }}
                  >
                    {STORY_THEMES[key].label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              Share With
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStoryTier('friends')}
                className="py-2.5 rounded-xl text-xs font-bold border cursor-pointer"
                style={{
                  backgroundColor:
                    storyTier === 'friends' ? 'var(--rk-accent)' : 'var(--rk-surface-secondary)',
                  borderColor:
                    storyTier === 'friends' ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                  color: storyTier === 'friends' ? '#FFFFFF' : 'var(--rk-text-secondary)',
                }}
              >
                Your Story ({friendIds.length})
              </button>
              <button
                type="button"
                onClick={() => setStoryTier('closeFriends')}
                className="py-2.5 rounded-xl text-xs font-bold border cursor-pointer"
                style={{
                  backgroundColor:
                    storyTier === 'closeFriends' ? '#10B981' : 'var(--rk-surface-secondary)',
                  borderColor:
                    storyTier === 'closeFriends' ? '#10B981' : 'var(--rk-border-subtle)',
                  color: storyTier === 'closeFriends' ? '#FFFFFF' : 'var(--rk-text-secondary)',
                }}
              >
                ★ Close Friends ({closeFriendIds.length})
              </button>
            </div>
            {storyTier === 'closeFriends' && closeFriendIds.length === 0 ? (
              <p className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                Manage your Close Friends list in Profile → Close Friends so selected friends see this green-ring story.
              </p>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={(!storyText.trim() && !storyMediaUrl) || storyUploading}
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-40"
            style={{ backgroundColor: storyTier === 'closeFriends' ? '#10B981' : 'var(--rk-accent)' }}
          >
            {storyUploading
              ? `Uploading ${storyUploadPct}%...`
              : storyTier === 'closeFriends'
                ? 'Share to Close Friends'
                : 'Share Story'}
          </button>
        </form>
      </ModalShell>
    </div>
  );
}
