import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Globe,
  Grid3X3,
  List,
  Lock,
  MessageCircle,
  MessageSquareText,
  Play,
  Star,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { resolveMediaUrl } from '../config';
import { useRocket } from '../store';
import { formatLastSeen, isVideoPostUrl } from '../types';
import { PostCard } from '../components/PostCard';
import { InteractiveProfileAvatar } from '../components/ProfileMediaModals';

type ProfileViewMode = 'grid' | 'feed';

export function UserProfileScreen({
  uid,
  onBack,
  onStartChat,
}: {
  uid: string;
  onBack: () => void;
  onStartChat: (uid: string) => void;
}) {
  const {
    users,
    friendIds,
    incomingRequestIds,
    outgoingRequestIds,
    closeFriendIds,
    posts,
    acceptFriendRequest,
    declineFriendRequest,
    addFriend,
    cancelFriendRequest,
    removeFriend,
    toggleCloseFriend,
  } = useRocket();

  const [viewMode, setViewMode] = useState<ProfileViewMode>('grid');
  const [photoViewerUrl, setPhotoViewerUrl] = useState<string | null>(null);

  const user = users[uid];

  const userPosts = useMemo(
    () =>
      posts
        .filter((p) => p.authorUid === uid)
        .sort((a, b) => b.createdAt - a.createdAt),
    [posts, uid],
  );

  if (!user) {
    return (
      <div className="pb-28">
        <header
          className="flex items-center gap-3 px-4 py-3 border-b"
          style={{ borderColor: 'var(--rk-border-subtle)' }}
        >
          <button
            type="button"
            onClick={onBack}
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--rk-text)' }}
            aria-label="Back"
          >
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-lg font-extrabold" style={{ color: 'var(--rk-text)' }}>
            Profile
          </h1>
        </header>
        <div className="px-6 py-16 text-center text-sm" style={{ color: 'var(--rk-text-secondary)' }}>
          This profile is no longer available.
        </div>
      </div>
    );
  }

  const isFriend = friendIds.includes(user.uid);
  const isIncomingRequest = incomingRequestIds.includes(user.uid);
  const isOutgoingRequest = outgoingRequestIds.includes(user.uid);
  const isCloseFriend = closeFriendIds.includes(user.uid);
  const isPrivateAccount = user.accountPrivacy === 'private';
  const isPrivateLocked = isPrivateAccount && !isFriend;

  return (
    <div className="pb-28" style={{ paddingBottom: 'calc(7rem + env(safe-area-inset-bottom, 0px))' }}>
      {/* Top Bar */}
      <header
        className="flex items-center justify-between gap-3 px-4 py-3 border-b"
        style={{
          paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              color: 'var(--rk-text)',
            }}
            aria-label="Back"
          >
            <ArrowLeft size={19} />
          </button>
          <div className="flex items-center gap-1.5 min-w-0">
            {isPrivateAccount ? (
              <Lock size={14} style={{ color: 'var(--rk-text-secondary)' }} className="shrink-0" />
            ) : (
              <Globe size={14} style={{ color: '#10B981' }} className="shrink-0" />
            )}
            <h1 className="text-lg font-extrabold tracking-tight truncate" style={{ color: 'var(--rk-text)' }}>
              @{user.username}
            </h1>
          </div>
        </div>

        {isFriend ? (
          <button
            type="button"
            onClick={() => toggleCloseFriend(user.uid)}
            className="px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1 border cursor-pointer shrink-0"
            style={{
              backgroundColor: isCloseFriend ? 'rgba(16, 185, 129, 0.16)' : 'var(--rk-surface-secondary)',
              borderColor: isCloseFriend ? 'rgba(16, 185, 129, 0.45)' : 'var(--rk-border-subtle)',
              color: isCloseFriend ? '#10B981' : 'var(--rk-text-secondary)',
            }}
          >
            <Star size={13} fill={isCloseFriend ? 'currentColor' : 'none'} />
            {isCloseFriend ? 'Close Friend' : 'Close'}
          </button>
        ) : null}
      </header>

      {/* Incoming Friend Request Callout Banner */}
      {isIncomingRequest ? (
        <div
          className="mx-4 mt-4 p-3.5 rounded-2xl border flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--rk-accent-subtle)',
            borderColor: 'var(--rk-border)',
          }}
        >
          <div className="min-w-0">
            <div className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
              {user.displayName} sent you a friend request
            </div>
            <div className="text-[11px]" style={{ color: 'var(--rk-text-secondary)' }}>
              Accept to add them to your Orbit and message anytime.
            </div>
          </div>
        </div>
      ) : null}

      {/* Profile Hero */}
      <section className="px-4 py-4 space-y-4">
        <div className="flex items-center gap-6">
          <InteractiveProfileAvatar
            user={user}
            size={80}
            showOnline={isFriend}
            canViewStories={!isPrivateLocked || isIncomingRequest}
          />

          <div className="flex-1 flex items-center justify-around">
            <div className="text-center">
              <div className="text-xl font-extrabold" style={{ color: 'var(--rk-text)' }}>
                {userPosts.length}
              </div>
              <div className="text-xs font-medium" style={{ color: 'var(--rk-text-secondary)' }}>
                Posts
              </div>
            </div>

            <div className="text-center">
              <div
                className="text-sm font-extrabold"
                style={{
                  color: isFriend
                    ? '#10B981'
                    : isIncomingRequest || isOutgoingRequest
                      ? 'var(--rk-accent)'
                      : 'var(--rk-text-secondary)',
                }}
              >
                {isFriend
                  ? 'In Orbit'
                  : isIncomingRequest
                    ? 'Requested You'
                    : isOutgoingRequest
                      ? 'Requested'
                      : isPrivateAccount
                        ? 'Private'
                        : 'Public'}
              </div>
              {isFriend ? (
                <div
                  className="text-xs font-medium"
                  style={{ color: user.online ? 'var(--rk-success)' : 'var(--rk-text-secondary)' }}
                >
                  {user.online ? 'Online' : formatLastSeen(user.lastSeen)}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              {user.displayName}
            </span>
            <span
              className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: isPrivateAccount ? 'var(--rk-text-secondary)' : '#10B981',
              }}
            >
              {isPrivateAccount ? <Lock size={10} /> : <Globe size={10} />}
              {isPrivateAccount ? 'Private account' : 'Public account'}
            </span>
          </div>
          <div className="text-xs font-medium" style={{ color: 'var(--rk-text-muted)' }}>
            @{user.username}
          </div>
          {user.bio ? (
            <p className="text-sm leading-relaxed pt-1" style={{ color: 'var(--rk-text-secondary)' }}>
              {user.bio}
            </p>
          ) : null}
        </div>

        {/* Context-Aware Action Buttons */}
        {isIncomingRequest ? (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => acceptFriendRequest(user.uid)}
              className="py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              <Check size={15} /> Accept Request
            </button>
            <button
              type="button"
              onClick={() => {
                declineFriendRequest(user.uid);
                onBack();
              }}
              className="py-2.5 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text)',
              }}
            >
              <X size={15} /> Decline
            </button>
          </div>
        ) : isFriend ? (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onStartChat(user.uid)}
              className="py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              <MessageCircle size={15} /> Message
            </button>
            <button
              type="button"
              onClick={() => removeFriend(user.uid)}
              className="py-2.5 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              <UserMinus size={15} /> Remove Friend
            </button>
          </div>
        ) : isOutgoingRequest ? (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => cancelFriendRequest(user.uid)}
              className="py-2.5 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-accent)',
                color: 'var(--rk-text)',
              }}
            >
              <Clock size={15} /> Requested (Cancel)
            </button>
            <button
              type="button"
              onClick={() => onStartChat(user.uid)}
              className="py-2.5 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text)',
              }}
            >
              <MessageCircle size={15} /> Message
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => addFriend(user.uid)}
              className="py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              <UserPlus size={15} /> {isPrivateAccount ? 'Request Friend' : 'Add Friend'}
            </button>
            <button
              type="button"
              onClick={() => onStartChat(user.uid)}
              className="py-2.5 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text)',
              }}
            >
              <MessageCircle size={15} /> Message
            </button>
          </div>
        )}
      </section>

      {/* Private Account Lock Gate OR Posts */}
      {isPrivateLocked ? (
        <div
          className="mx-4 mt-2 p-8 rounded-3xl border text-center space-y-3"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div
            className="w-14 h-14 rounded-full mx-auto flex items-center justify-center border"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border)',
              color: 'var(--rk-text)',
            }}
          >
            <Lock size={24} />
          </div>
          <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
            This account is private
          </div>
          <p className="text-xs max-w-xs mx-auto leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
            {isOutgoingRequest
              ? `Your friend request to ${user.displayName} is pending. Once they accept, you'll be able to see their posts and stories.`
              : `Send a friend request to ${user.displayName} and wait for their approval to see their posts and stories.`}
          </p>
        </div>
      ) : (
        <>

      {/* View Switcher */}
      <div
        className="grid grid-cols-2 border-b"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        {(
          [
            { id: 'grid', icon: Grid3X3, label: 'Grid' },
            { id: 'feed', icon: List, label: 'Feed' },
          ] as const
        ).map(({ id, icon: Icon, label }) => {
          const active = viewMode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setViewMode(id)}
              aria-label={label}
              className="h-12 flex items-center justify-center border-b-2 cursor-pointer transition-colors"
              style={{
                borderColor: active ? 'var(--rk-text)' : 'transparent',
                color: active ? 'var(--rk-text)' : 'var(--rk-text-muted)',
              }}
            >
              <Icon size={20} />
            </button>
          );
        })}
      </div>

      {/* Posts Content */}
      {userPosts.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
            No posts yet
          </div>
          <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
            When {user.displayName.split(' ')[0]} shares photos, videos, or thoughts, they will appear here.
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-3 gap-0.5 pt-0.5">
          {userPosts.map((post) =>
            post.imageUrl ? (
              <button
                key={post.postId}
                type="button"
                onClick={() => setPhotoViewerUrl(post.imageUrl)}
                className="aspect-square overflow-hidden cursor-pointer relative bg-black"
              >
                {isVideoPostUrl(post.imageUrl) ? (
                  <>
                    <video
                      src={resolveMediaUrl(post.imageUrl)}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center backdrop-blur-sm">
                      <Play size={12} fill="currentColor" className="ml-0.5" />
                    </span>
                  </>
                ) : (
                  <img
                    src={resolveMediaUrl(post.imageUrl)}
                    alt={post.text || 'Post'}
                    className="w-full h-full object-cover"
                  />
                )}
              </button>
            ) : (
              <button
                key={post.postId}
                type="button"
                onClick={() => setViewMode('feed')}
                className="aspect-square p-2.5 flex flex-col justify-between text-left cursor-pointer"
                style={{ backgroundColor: 'var(--rk-surface-secondary)' }}
              >
                <MessageSquareText size={16} style={{ color: 'var(--rk-accent)' }} />
                <p
                  className="text-[11px] leading-snug line-clamp-4"
                  style={{ color: 'var(--rk-text-secondary)' }}
                >
                  {post.text}
                </p>
              </button>
            ),
          )}
        </div>
      ) : (
        userPosts.map((post) => <PostCard key={post.postId} post={post} />)
      )}
        </>
      )}

      {/* Fullscreen Photo Viewer */}
      {photoViewerUrl ? (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setPhotoViewerUrl(null)}
        >
          <button
            type="button"
            onClick={() => setPhotoViewerUrl(null)}
            className="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/15 text-white font-bold cursor-pointer"
          >
            ✕
          </button>
          {isVideoPostUrl(photoViewerUrl) ? (
            <video
              src={resolveMediaUrl(photoViewerUrl)}
              controls
              autoPlay
              playsInline
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[85vh] rounded-xl bg-black"
            />
          ) : (
            <img
              src={resolveMediaUrl(photoViewerUrl)}
              alt="Full view"
              className="max-w-full max-h-[85vh] object-contain rounded-xl"
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
