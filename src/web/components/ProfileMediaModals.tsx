import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Send, Star } from 'lucide-react';
import { useRocket } from '../store';
import {
  formatRelativeTime,
  getProfileColor,
  getProfileInitials,
  Story,
  StoryTheme,
  UserProfile,
} from '../types';
import { RocketAvatar } from './ui';

export const STORY_THEMES: Record<StoryTheme, { label: string; gradient: string }> = {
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

export function StoryViewerModal({
  stories,
  initialIndex = 0,
  onClose,
}: {
  stories: Story[];
  initialIndex?: number;
  onClose: () => void;
}) {
  const {
    currentUser,
    users,
    markStoryViewed,
    openOrCreateConversation,
    sendDirectMessage,
    showToast,
  } = useRocket();

  const [index, setIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, stories.length - 1)),
  );
  const [reply, setReply] = useState('');

  const activeStory = stories[index];

  useEffect(() => {
    if (activeStory && !activeStory.viewedByMe) {
      markStoryViewed(activeStory.id);
    }
  }, [activeStory, markStoryViewed]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        setIndex((i) => (i + 1 < stories.length ? i + 1 : i));
      }
      if (e.key === 'ArrowLeft') {
        setIndex((i) => (i > 0 ? i - 1 : 0));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, stories.length]);

  if (!activeStory) return null;

  const author = users[activeStory.authorUid];

  const handlePrev = () => {
    if (index > 0) setIndex(index - 1);
  };

  const handleNext = () => {
    if (index + 1 < stories.length) {
      setIndex(index + 1);
    } else {
      onClose();
    }
  };

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim() || activeStory.authorUid === currentUser.uid) return;
    const convId = openOrCreateConversation(activeStory.authorUid);
    sendDirectMessage(convId, `Replied to your story: "${reply.trim()}"`);
    showToast('Reply sent');
    setReply('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm h-[640px] max-h-[86vh] rounded-3xl overflow-hidden flex flex-col justify-between p-5 relative shadow-2xl select-none"
        style={{ background: STORY_THEMES[activeStory.theme].gradient }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Background media if photo story */}
        {activeStory.mediaUrl ? (
          <img
            src={activeStory.mediaUrl}
            alt="Story"
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          />
        ) : null}

        {/* Progress Bars & Header */}
        <div className="space-y-3 relative z-10">
          <div className="flex items-center gap-1.5">
            {stories.map((item, i) => (
              <div
                key={item.id}
                className="h-1 flex-1 rounded-full bg-white/30 overflow-hidden"
              >
                <div
                  className="h-full bg-white rounded-full transition-all"
                  style={{ width: i <= index ? '100%' : '0%' }}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <RocketAvatar
                uid={activeStory.authorUid}
                name={author?.displayName || 'Friend'}
                photoUrl={author?.photoUrl}
                size={36}
              />
              <div>
                <div className="text-sm font-bold text-white flex items-center gap-1.5">
                  {author?.displayName || 'Friend'}
                  {activeStory.tier === 'closeFriends' ? (
                    <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full bg-[#10B981] text-white font-bold">
                      <Star size={9} fill="currentColor" /> Close
                    </span>
                  ) : null}
                </div>
                <div className="text-[11px] text-white/80">
                  {formatRelativeTime(activeStory.createdAt)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close story"
              className="w-8 h-8 rounded-full bg-black/35 text-white text-sm font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Story Body with Previous / Next Navigation Zones */}
        <div className="flex-1 flex items-center justify-center px-4 text-center relative z-10">
          {stories.length > 1 ? (
            <>
              <button
                type="button"
                onClick={handlePrev}
                disabled={index === 0}
                aria-label="Previous story"
                className="absolute left-0 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/25 text-white flex items-center justify-center cursor-pointer disabled:opacity-0"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label="Next story"
                className="absolute right-0 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/25 text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronRight size={18} />
              </button>
            </>
          ) : null}
          {activeStory.text ? (
            <p className="text-2xl font-extrabold text-white leading-snug drop-shadow px-4">
              {activeStory.text}
            </p>
          ) : null}
        </div>

        {/* Reply Input */}
        <div className="relative z-10">
          {activeStory.authorUid !== currentUser.uid ? (
            <form onSubmit={handleSendReply} className="flex items-center gap-2">
              <input
                type="text"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                placeholder={`Reply to ${author?.displayName.split(' ')[0] || 'friend'}...`}
                className="flex-1 rounded-full bg-black/40 border border-white/25 px-4 py-2.5 text-sm text-white placeholder:text-white/70 outline-none"
              />
              <button
                type="submit"
                aria-label="Send reply"
                className="w-10 h-10 rounded-full bg-white text-[#080A11] flex items-center justify-center cursor-pointer shrink-0"
              >
                <Send size={16} />
              </button>
            </form>
          ) : (
            <div className="text-center text-xs text-white/80">
              Shared with {activeStory.tier === 'closeFriends' ? 'Close Friends' : 'Your Orbit'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ProfilePhotoModal({
  user,
  onClose,
}: {
  user: UserProfile;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const bg = getProfileColor(user.uid);
  const initials = getProfileInitials(user.displayName);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex flex-col items-center justify-center p-6 animate-fade-in"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close profile photo"
        className="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/15 text-white text-sm font-bold flex items-center justify-center cursor-pointer hover:bg-white/25"
      >
        ✕
      </button>

      <div
        className="flex flex-col items-center gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="w-60 h-60 sm:w-72 sm:h-72 rounded-full overflow-hidden shadow-2xl ring-4 ring-white/15 flex items-center justify-center"
          style={{ backgroundColor: bg }}
        >
          {user.photoUrl ? (
            <img
              src={user.photoUrl}
              alt={`${user.displayName} profile photo`}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-7xl font-extrabold text-white select-none tracking-tight">
              {initials}
            </span>
          )}
        </div>

        <div className="text-center space-y-0.5">
          <div className="text-lg font-extrabold text-white">{user.displayName}</div>
          <div className="text-xs font-medium text-white/65">@{user.username}</div>
        </div>
      </div>
    </div>
  );
}

const LONG_PRESS_MS = 420;

export function InteractiveProfileAvatar({
  user,
  size = 80,
  showOnline = false,
  canViewStories = true,
  emptyStoryHint,
}: {
  user: UserProfile;
  size?: number;
  showOnline?: boolean;
  canViewStories?: boolean;
  emptyStoryHint?: string;
}) {
  const { stories, showToast } = useRocket();

  const [storyViewerOpen, setStoryViewerOpen] = useState(false);
  const [photoViewerOpen, setPhotoViewerOpen] = useState(false);
  const [pressing, setPressing] = useState(false);

  const timerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);

  const userStories = useMemo(
    () =>
      canViewStories
        ? stories
            .filter((s) => s.authorUid === user.uid)
            .sort((a, b) => a.createdAt - b.createdAt)
        : [],
    [stories, user.uid, canViewStories],
  );

  const hasStory = userStories.length > 0;
  const hasCloseFriendStory = userStories.some((s) => s.tier === 'closeFriends');
  const hasUnviewedStory = userStories.some((s) => !s.viewedByMe);
  const initialStoryIndex = useMemo(() => {
    const firstUnviewed = userStories.findIndex((s) => !s.viewedByMe);
    return firstUnviewed >= 0 ? firstUnviewed : 0;
  }, [userStories]);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPressing(false);
  };

  useEffect(() => clearTimer, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    longPressTriggeredRef.current = false;
    startPosRef.current = { x: e.clientX, y: e.clientY };
    setPressing(true);

    clearTimer();
    setPressing(true);
    timerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      setPressing(false);
      timerRef.current = null;
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(15);
        } catch {
          // ignore
        }
      }
      setPhotoViewerOpen(true);
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!startPosRef.current || timerRef.current === null) return;
    const dx = e.clientX - startPosRef.current.x;
    const dy = e.clientY - startPosRef.current.y;
    if (Math.hypot(dx, dy) > 10) {
      clearTimer();
    }
  };

  const handlePointerUpOrCancel = () => {
    clearTimer();
  };

  const handleClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (hasStory) {
      setStoryViewerOpen(true);
    } else if (!canViewStories) {
      showToast('This account is private · Connect to view stories, or hold DP to view photo');
    } else {
      showToast(
        emptyStoryHint ||
          `No active story from ${user.displayName.split(' ')[0]} right now · Hold DP to view photo`,
      );
    }
  };

  return (
    <>
      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerLeave={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onContextMenu={(e) => e.preventDefault()}
        onClick={handleClick}
        aria-label={
          hasStory
            ? `Tap to view ${user.displayName}'s story, or press and hold to view profile photo`
            : `Press and hold to view ${user.displayName}'s profile photo`
        }
        title={hasStory ? 'Tap to view story · Hold to view profile photo' : 'Hold to view profile photo'}
        className={`relative rounded-full cursor-pointer select-none transition-transform duration-150 focus:outline-none ${
          pressing ? 'scale-92' : 'hover:scale-[1.03]'
        }`}
        style={{
          WebkitTouchCallout: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        <div
          className={
            hasStory && !hasUnviewedStory && !hasCloseFriendStory
              ? 'rounded-full p-[2.5px] bg-slate-500/50'
              : ''
          }
        >
          <div
            className={
              hasStory && !hasUnviewedStory && !hasCloseFriendStory
                ? 'rounded-full p-[2px]'
                : ''
            }
            style={
              hasStory && !hasUnviewedStory && !hasCloseFriendStory
                ? { backgroundColor: 'var(--rk-bg)' }
                : undefined
            }
          >
            <RocketAvatar
              uid={user.uid}
              name={user.displayName}
              photoUrl={user.photoUrl}
              size={size}
              online={showOnline ? user.online : false}
              orbitRing={hasStory && hasUnviewedStory && !hasCloseFriendStory}
              closeFriendRing={hasStory && hasCloseFriendStory}
            />
          </div>
        </div>
      </button>

      {storyViewerOpen && userStories.length > 0 ? (
        <StoryViewerModal
          stories={userStories}
          initialIndex={initialStoryIndex}
          onClose={() => setStoryViewerOpen(false)}
        />
      ) : null}

      {photoViewerOpen ? (
        <ProfilePhotoModal user={user} onClose={() => setPhotoViewerOpen(false)} />
      ) : null}
    </>
  );
}
