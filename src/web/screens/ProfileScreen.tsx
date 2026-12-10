import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Camera,
  Grid3X3,
  List,
  LogOut,
  MessageSquareText,
  Moon,
  RotateCcw,
  Settings,
  Star,
  Sun,
} from 'lucide-react';
import { useRocket } from '../store';
import { PostCard } from '../components/PostCard';
import { ModalShell, RocketAvatar } from '../components/ui';

type ViewMode = 'grid' | 'feed' | 'saved';

export function ProfileScreen({
  onOpenFriends,
  onOpenCreatePost,
}: {
  onOpenFriends: () => void;
  onOpenCreatePost: () => void;
}) {
  const {
    currentUser,
    users,
    friendIds,
    closeFriendIds,
    posts,
    savedPostIds,
    theme,
    setTheme,
    updateProfile,
    toggleCloseFriend,
    signOut,
    resetDemoData,
    showToast,
  } = useRocket();

  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [editOpen, setEditOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [photoViewerUrl, setPhotoViewerUrl] = useState<string | null>(null);

  const [editName, setEditName] = useState(currentUser.displayName);
  const [editUsername, setEditUsername] = useState(currentUser.username);
  const [editBio, setEditBio] = useState(currentUser.bio);

  const myPosts = useMemo(
    () =>
      posts
        .filter((p) => p.authorUid === currentUser.uid)
        .sort((a, b) => b.createdAt - a.createdAt),
    [posts, currentUser.uid],
  );

  const savedPosts = useMemo(
    () => posts.filter((p) => savedPostIds.includes(p.postId)),
    [posts, savedPostIds],
  );

  const openEditModal = () => {
    setEditName(currentUser.displayName);
    setEditUsername(currentUser.username);
    setEditBio(currentUser.bio);
    setEditOpen(true);
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfile(editName, editUsername, editBio);
    setEditOpen(false);
  };

  const handleShareProfile = () => {
    const text = `Connect with ${currentUser.displayName} (@${currentUser.username}) on Rocket!`;
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    showToast('Profile link copied to clipboard');
  };

  return (
    <div className="pb-28">
      {/* Top Bar */}
      <header className="flex items-center justify-between px-4 pt-3 pb-2">
        <h1 className="text-xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
          {currentUser.username}
        </h1>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            color: 'var(--rk-text)',
          }}
          aria-label="Settings"
        >
          <Settings size={19} />
        </button>
      </header>

      {/* Profile Hero */}
      <section className="px-4 py-4 space-y-4">
        <div className="flex items-center gap-6">
          <RocketAvatar
            uid={currentUser.uid}
            name={currentUser.displayName}
            photoUrl={currentUser.photoUrl}
            size={80}
            orbitRing
          />

          <div className="flex-1 flex items-center justify-around">
            <div className="text-center">
              <div className="text-xl font-extrabold" style={{ color: 'var(--rk-text)' }}>
                {myPosts.length}
              </div>
              <div className="text-xs font-medium" style={{ color: 'var(--rk-text-secondary)' }}>
                Posts
              </div>
            </div>

            <button type="button" onClick={onOpenFriends} className="text-center cursor-pointer">
              <div className="text-xl font-extrabold" style={{ color: 'var(--rk-text)' }}>
                {friendIds.length}
              </div>
              <div className="text-xs font-medium" style={{ color: 'var(--rk-text-secondary)' }}>
                Friends
              </div>
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
            {currentUser.displayName}
          </div>
          <div className="text-xs font-medium" style={{ color: 'var(--rk-text-muted)' }}>
            @{currentUser.username}
          </div>
          {currentUser.bio ? (
            <p className="text-sm leading-relaxed pt-1" style={{ color: 'var(--rk-text-secondary)' }}>
              {currentUser.bio}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={openEditModal}
            className="py-2 rounded-xl text-xs font-bold border cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
              color: 'var(--rk-text)',
            }}
          >
            Edit profile
          </button>
          <button
            type="button"
            onClick={handleShareProfile}
            className="py-2 rounded-xl text-xs font-bold border cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
              color: 'var(--rk-text)',
            }}
          >
            Share profile
          </button>
        </div>
      </section>

      {/* View Switcher */}
      <div
        className="grid grid-cols-3 border-b"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        {(
          [
            { id: 'grid', icon: Grid3X3, label: 'Grid' },
            { id: 'feed', icon: List, label: 'Feed' },
            { id: 'saved', icon: Bookmark, label: 'Saved' },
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

      {/* Content */}
      {viewMode === 'grid' ? (
        myPosts.length === 0 ? (
          <div className="px-6 py-14 text-center space-y-3">
            <div
              className="w-16 h-16 rounded-full mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--rk-surface-secondary)' }}
            >
              <Camera size={28} style={{ color: 'var(--rk-text)' }} />
            </div>
            <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              Share Photos & Thoughts
            </div>
            <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
              When you share photos and thoughts, they will appear here on your profile.
            </p>
            <button
              type="button"
              onClick={onOpenCreatePost}
              className="px-5 py-2.5 rounded-full text-xs font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Share your first post
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-0.5 pt-0.5">
            {myPosts.map((post) =>
              post.imageUrl ? (
                <button
                  key={post.postId}
                  type="button"
                  onClick={() => setPhotoViewerUrl(post.imageUrl)}
                  className="aspect-square overflow-hidden cursor-pointer"
                >
                  <img
                    src={post.imageUrl}
                    alt={post.text || 'Post'}
                    className="w-full h-full object-cover"
                  />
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
        )
      ) : viewMode === 'feed' ? (
        myPosts.length === 0 ? (
          <div className="py-14 text-center text-sm" style={{ color: 'var(--rk-text-muted)' }}>
            No posts yet.
          </div>
        ) : (
          myPosts.map((post) => <PostCard key={post.postId} post={post} />)
        )
      ) : savedPosts.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-3">
          <div
            className="w-16 h-16 rounded-full mx-auto flex items-center justify-center"
            style={{ backgroundColor: 'var(--rk-surface-secondary)' }}
          >
            <Bookmark size={26} style={{ color: 'var(--rk-text)' }} />
          </div>
          <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
            No Saved Posts Yet
          </div>
          <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
            Save posts to your personal collection by tapping the bookmark icon below any post in your feed.
          </p>
        </div>
      ) : (
        savedPosts.map((post) => <PostCard key={post.postId} post={post} />)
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
          <img
            src={photoViewerUrl}
            alt="Full view"
            className="max-w-full max-h-[85vh] object-contain rounded-xl"
          />
        </div>
      ) : null}

      {/* Edit Profile Modal */}
      <ModalShell open={editOpen} onClose={() => setEditOpen(false)} title="Edit profile">
        <form onSubmit={handleSaveProfile} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Display name
            </label>
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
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
              Username
            </label>
            <input
              type="text"
              value={editUsername}
              onChange={(e) => setEditUsername(e.target.value)}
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
              Bio ({editBio.length}/150)
            </label>
            <textarea
              value={editBio}
              onChange={(e) => setEditBio(e.target.value.slice(0, 150))}
              rows={3}
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none resize-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <button
            type="submit"
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            Save changes
          </button>
        </form>
      </ModalShell>

      {/* Settings Modal */}
      <ModalShell open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Settings">
        <div className="p-5 space-y-5">
          {/* Theme */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              Appearance
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold border cursor-pointer"
                style={{
                  backgroundColor:
                    theme === 'dark' ? 'var(--rk-accent)' : 'var(--rk-surface-secondary)',
                  borderColor: theme === 'dark' ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                  color: theme === 'dark' ? '#FFFFFF' : 'var(--rk-text)',
                }}
              >
                <Moon size={14} /> Orbit Dark
              </button>
              <button
                type="button"
                onClick={() => setTheme('light')}
                className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold border cursor-pointer"
                style={{
                  backgroundColor:
                    theme === 'light' ? 'var(--rk-accent)' : 'var(--rk-surface-secondary)',
                  borderColor: theme === 'light' ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                  color: theme === 'light' ? '#FFFFFF' : 'var(--rk-text)',
                }}
              >
                <Sun size={14} /> Orbit Light
              </button>
            </div>
          </div>

          {/* Story Privacy / Close Friends */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--rk-text-muted)' }}>
              <Star size={12} className="text-[#10B981]" /> Close Friends ({closeFriendIds.length})
            </div>
            <div className="space-y-1.5">
              {friendIds.map((uid) => {
                const friend = users[uid];
                if (!friend) return null;
                const isClose = closeFriendIds.includes(uid);
                return (
                  <button
                    key={uid}
                    type="button"
                    onClick={() => toggleCloseFriend(uid)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl border cursor-pointer"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border-subtle)',
                    }}
                  >
                    <div className="flex items-center gap-2.5">
                      <RocketAvatar uid={uid} name={friend.displayName} size={30} />
                      <span className="text-xs font-semibold" style={{ color: 'var(--rk-text)' }}>
                        {friend.displayName}
                      </span>
                    </div>
                    <span
                      className="text-[11px] font-bold px-2.5 py-0.5 rounded-full"
                      style={{
                        backgroundColor: isClose ? 'rgba(16, 185, 129, 0.2)' : 'transparent',
                        color: isClose ? '#10B981' : 'var(--rk-text-muted)',
                      }}
                    >
                      {isClose ? '★ Close' : 'Add'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Account Actions */}
          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--rk-border-subtle)' }}>
            <button
              type="button"
              onClick={() => {
                resetDemoData();
                setSettingsOpen(false);
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold border cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text)',
              }}
            >
              <RotateCcw size={14} /> Reset local demo data
            </button>

            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                signOut();
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold text-red-400 border border-red-500/30 bg-red-500/10 cursor-pointer"
            >
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
