import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  Camera,
  ChevronRight,
  Download,
  Globe,
  Grid3X3,
  HardDrive,
  KeyRound,
  List,
  Loader2,
  Lock,
  LogOut,
  MessageSquareText,
  Moon,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
  Star,
  Sun,
  Trash2,
} from 'lucide-react';
import { resolveMediaUrl } from '../config';
import {
  fetchStorageStats,
  runStorageCleanupNow,
  StorageStatsResponse,
  uploadMediaFile,
} from '../media-upload';
import { useRocket } from '../store';
import { isVideoPostUrl } from '../types';
import {
  disableAppLock,
  fetchAdminAppLockList,
  getAppLockConfig,
  isAppLockAdminEmail,
  PinLength,
  syncAppLockToServer,
} from '../app-lock';
import { AdminOptionsModal } from '../components/AdminOptionsModal';
import { AppLockMode, AppLockScreen } from '../components/AppLockScreen';
import {
  checkPushDiagnostics,
  initPushNotifications,
  requestNotificationPermission,
  sendTestPushNotification,
  type PushDiagnostics,
} from '../push';
import { PostCard } from '../components/PostCard';
import { ModalShell, RocketAvatar } from '../components/ui';
import { InteractiveProfileAvatar } from '../components/ProfileMediaModals';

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
    saveMediaToDevice,
    setSaveMediaToDevice,
    hideNotificationContent,
    setHideNotificationContent,
    setAccountPrivacy,
    updateProfile,
    toggleCloseFriend,
    signOut,
    showToast,
  } = useRocket();

  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [editOpen, setEditOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [photoViewerUrl, setPhotoViewerUrl] = useState<string | null>(null);
  const [pushDiag, setPushDiag] = useState<PushDiagnostics | null>(null);
  const [pushChecking, setPushChecking] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const [appLockMeta, setAppLockMeta] = useState<{ enabled: boolean; pinLength: PinLength }>(() => {
    const cfg = getAppLockConfig();
    return { enabled: Boolean(cfg?.enabled), pinLength: cfg?.pinLength === 6 ? 6 : 4 };
  });
  const [appLockModalMode, setAppLockModalMode] = useState<Exclude<AppLockMode, 'unlock'> | null>(null);
  const isAppAdmin = isAppLockAdminEmail(currentUser.email);
  const [adminOptionsOpen, setAdminOptionsOpen] = useState(false);
  const [pendingAdminResets, setPendingAdminResets] = useState(0);
  const [storageStats, setStorageStats] = useState<StorageStatsResponse | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [cleaningNow, setCleaningNow] = useState(false);

  const refreshAppLockState = () => {
    const cfg = getAppLockConfig();
    setAppLockMeta({ enabled: Boolean(cfg?.enabled), pinLength: cfg?.pinLength === 6 ? 6 : 4 });
  };

  const refreshPendingAdminResets = async () => {
    if (!isAppAdmin) return;
    try {
      const res = await fetchAdminAppLockList();
      if (res.ok) {
        setPendingAdminResets(res.items.filter((entry) => entry.resetRequested).length);
      }
    } catch {
      // ignore badge fetch errors
    }
  };

  const refreshPushDiagnostics = async () => {
    setPushChecking(true);
    try {
      const diag = await checkPushDiagnostics();
      setPushDiag(diag);
    } finally {
      setPushChecking(false);
    }
  };

  const refreshStorageStats = async (force = false) => {
    setStorageLoading(true);
    try {
      const data = await fetchStorageStats(force);
      if (data) setStorageStats(data);
    } finally {
      setStorageLoading(false);
    }
  };

  const handleRunCleanupNow = async () => {
    if (cleaningNow) return;
    setCleaningNow(true);
    try {
      const res = await runStorageCleanupNow();
      if (!res?.ok) {
        showToast('Could not run storage cleanup right now.');
        return;
      }
      const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(1);
      showToast(
        res.deletedCount > 0
          ? `Cleaned ${res.deletedCount} expired item${res.deletedCount === 1 ? '' : 's'} (${freedMb} MB freed)`
          : 'Cloud storage is already clean!',
      );
      await refreshStorageStats(true);
    } finally {
      setCleaningNow(false);
    }
  };

  useEffect(() => {
    if (settingsOpen) {
      void refreshPushDiagnostics();
      refreshAppLockState();
      void refreshStorageStats(false);
      if (isAppAdmin) void refreshPendingAdminResets();
    }
  }, [settingsOpen, isAppAdmin]);

  const [editName, setEditName] = useState(currentUser.displayName);
  const [editUsername, setEditUsername] = useState(currentUser.username);
  const [editBio, setEditBio] = useState(currentUser.bio);
  const [editPhotoUrl, setEditPhotoUrl] = useState<string | null>(currentUser.photoUrl || null);
  const [editPhotoChanged, setEditPhotoChanged] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoUploadPct, setPhotoUploadPct] = useState(0);
  const [savingProfile, setSavingProfile] = useState(false);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);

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
    setEditPhotoUrl(currentUser.photoUrl || null);
    setEditPhotoChanged(false);
    setPhotoUploading(false);
    setPhotoUploadPct(0);
    setSavingProfile(false);
    setEditOpen(true);
  };

  const handlePickProfilePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name)) {
      showToast('Please select an image file (JPG, PNG, or WebP).');
      return;
    }
    setPhotoUploading(true);
    setPhotoUploadPct(0);
    try {
      const uploaded = await uploadMediaFile(file, {
        compressImage: true,
        maxBytes: 12 * 1024 * 1024,
        category: 'profile',
        onProgress: (pct) => setPhotoUploadPct(pct),
      });
      if (!uploaded.url || !uploaded.url.startsWith('https://res.cloudinary.com/')) {
        showToast('Cloud photo storage is not configured on this server yet.');
        return;
      }
      setEditPhotoUrl(uploaded.url);
      setEditPhotoChanged(true);
      showToast('Photo uploaded — tap Save changes');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not upload profile photo.');
    } finally {
      setPhotoUploading(false);
      setPhotoUploadPct(0);
    }
  };

  const handleRemoveProfilePhoto = () => {
    if (!editPhotoUrl || photoUploading) return;
    setEditPhotoUrl(null);
    setEditPhotoChanged(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (photoUploading || savingProfile) return;
    setSavingProfile(true);
    try {
      await updateProfile(
        editName,
        editUsername,
        editBio,
        editPhotoChanged ? editPhotoUrl : undefined,
      );
      setEditOpen(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleShareProfile = () => {
    const text = `Connect with ${currentUser.displayName} (@${currentUser.username}) on Rocket!`;
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    showToast('Profile link copied to clipboard');
  };

  return (
    <div className="pb-28" style={{ paddingBottom: 'calc(7rem + env(safe-area-inset-bottom, 0px))' }}>
      {/* Top Bar */}
      <header
        className="flex items-center justify-between px-4 pt-3 pb-2"
        style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {currentUser.accountPrivacy === 'private' ? (
            <Lock size={15} style={{ color: 'var(--rk-text-secondary)' }} className="shrink-0" />
          ) : (
            <Globe size={15} style={{ color: 'var(--rk-accent)' }} className="shrink-0" />
          )}
          <h1 className="text-xl font-extrabold tracking-tight truncate" style={{ color: 'var(--rk-text)' }}>
            {currentUser.username}
          </h1>
          <span
            className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              color: 'var(--rk-text-secondary)',
            }}
          >
            {currentUser.accountPrivacy === 'private' ? 'Private' : 'Public'}
          </span>
        </div>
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
          <InteractiveProfileAvatar
            user={currentUser}
            size={80}
            emptyStoryHint="You haven't posted a story yet · Hold DP to view photo"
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
              Share Photos, Videos & Thoughts
            </div>
            <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
              When you share photos, videos, and thoughts, they will appear here on your profile.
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

      {/* Edit Profile Modal */}
      <ModalShell open={editOpen} onClose={() => setEditOpen(false)} title="Edit profile">
        <form onSubmit={handleSaveProfile} className="p-5 space-y-4">
          {/* Profile Picture Editor */}
          <div className="flex flex-col items-center gap-3 pb-2">
            <input
              ref={avatarFileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handlePickProfilePhoto(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={photoUploading}
              onClick={() => avatarFileInputRef.current?.click()}
              className="relative rounded-full cursor-pointer group disabled:cursor-wait"
              aria-label={editPhotoUrl ? 'Change profile picture' : 'Add profile picture'}
            >
              <RocketAvatar
                uid={currentUser.uid}
                name={editName || currentUser.displayName}
                photoUrl={editPhotoUrl}
                size={88}
              />
              <span
                className="absolute bottom-0 right-0 w-7 h-7 rounded-full flex items-center justify-center border-2 text-white shadow-md"
                style={{
                  backgroundColor: 'var(--rk-accent)',
                  borderColor: 'var(--rk-surface)',
                }}
              >
                <Camera size={13} />
              </span>
              {photoUploading ? (
                <span className="absolute inset-0 rounded-full bg-black/65 flex flex-col items-center justify-center text-white">
                  <Loader2 size={18} className="animate-spin" />
                  <span className="text-[10px] font-bold mt-0.5">{photoUploadPct}%</span>
                </span>
              ) : null}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={photoUploading}
                onClick={() => avatarFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              >
                <Camera size={13} style={{ color: 'var(--rk-accent)' }} />
                {editPhotoUrl ? 'Change photo' : 'Add photo'}
              </button>
              {editPhotoUrl ? (
                <button
                  type="button"
                  disabled={photoUploading}
                  onClick={handleRemoveProfilePhoto}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border border-red-500/35 bg-red-500/10 text-red-400 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 size={13} />
                  Delete
                </button>
              ) : null}
            </div>
          </div>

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
            disabled={photoUploading || savingProfile}
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            {photoUploading
              ? 'Uploading photo...'
              : savingProfile
                ? 'Saving...'
                : 'Save changes'}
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

          {/* Account Privacy — Public vs Private */}
          <div className="space-y-2">
            <div
              className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              {currentUser.accountPrivacy === 'private' ? (
                <Lock size={12} style={{ color: 'var(--rk-accent)' }} />
              ) : (
                <Globe size={12} style={{ color: '#10B981' }} />
              )}
              Account Privacy
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={currentUser.accountPrivacy === 'private'}
              onClick={() =>
                setAccountPrivacy(currentUser.accountPrivacy === 'private' ? 'public' : 'private')
              }
              className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor:
                  currentUser.accountPrivacy === 'private'
                    ? 'var(--rk-accent)'
                    : '#10B981',
              }}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--rk-text)' }}>
                  Private account
                  <span
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor:
                        currentUser.accountPrivacy === 'private'
                          ? 'rgba(112, 82, 255, 0.2)'
                          : 'rgba(16, 185, 129, 0.18)',
                      color:
                        currentUser.accountPrivacy === 'private'
                          ? 'var(--rk-accent)'
                          : '#10B981',
                    }}
                  >
                    {currentUser.accountPrivacy === 'private' ? 'Private' : 'Public'}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                  {currentUser.accountPrivacy === 'private'
                    ? 'Private: People must send a friend request and wait for you to accept before connecting or seeing your posts.'
                    : 'Public: Anyone can connect with you directly and view, like, and comment on your posts. Stories stay friends-only.'}
                </p>
              </div>
              <div
                className="w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center"
                style={{
                  backgroundColor:
                    currentUser.accountPrivacy === 'private'
                      ? 'var(--rk-accent)'
                      : '#10B981',
                }}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                    currentUser.accountPrivacy === 'private' ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </div>
            </button>
          </div>

          {/* Media & Storage — Save Media to Device */}
          <div className="space-y-2">
            <div
              className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <Download size={12} style={{ color: 'var(--rk-accent)' }} /> Media &amp; Storage
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={saveMediaToDevice}
              onClick={() => setSaveMediaToDevice(!saveMediaToDevice)}
              className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: saveMediaToDevice ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
              }}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--rk-text)' }}>
                  Save media to device
                  <span
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: saveMediaToDevice
                        ? 'rgba(112, 82, 255, 0.2)'
                        : 'rgba(148, 163, 184, 0.16)',
                      color: saveMediaToDevice ? 'var(--rk-accent)' : 'var(--rk-text-muted)',
                    }}
                  >
                    {saveMediaToDevice ? 'ON' : 'OFF'}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                  Auto-save chat photos, videos, and files to your device (excludes voice notes). When off, files only save when you tap Save file in chat.
                </p>
              </div>
              <div
                className="w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center"
                style={{
                  backgroundColor: saveMediaToDevice ? 'var(--rk-accent)' : 'rgba(148, 163, 184, 0.3)',
                }}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                    saveMediaToDevice ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </div>
            </button>

            {/* Automatic Cloud Storage Cleanup & 25 GB Saver */}
            <div
              className="rounded-2xl border p-3.5 space-y-2.5"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div
                    className="text-sm font-bold flex items-center gap-1.5"
                    style={{ color: 'var(--rk-text)' }}
                  >
                    <HardDrive size={14} style={{ color: '#10B981' }} />
                    Auto-Cleanup
                    <span
                      className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                      style={{
                        backgroundColor: 'rgba(16, 185, 129, 0.16)',
                        color: '#10B981',
                      }}
                    >
                      ACTIVE
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                    Stories auto-delete from the cloud after 24h. View-once photos &amp; videos delete immediately after opening.
                  </p>
                </div>
                {storageStats?.isAdmin ? (
                  <button
                    type="button"
                    disabled={cleaningNow}
                    onClick={() => void handleRunCleanupNow()}
                    className="px-2.5 py-1.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: 'rgba(112, 82, 255, 0.16)',
                      color: 'var(--rk-accent)',
                    }}
                  >
                    {cleaningNow ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <RefreshCw size={12} />
                    )}
                    Clean Now
                  </button>
                ) : null}
              </div>

              {storageStats?.isAdmin && storageStats.cloud ? (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold">
                    <span style={{ color: 'var(--rk-text-secondary)' }}>
                      Cloud storage used
                    </span>
                    <span style={{ color: 'var(--rk-text)' }}>
                      {(storageStats.cloud.usedBytes / (1024 * 1024 * 1024)).toFixed(2)} GB /{' '}
                      {(storageStats.cloud.limitBytes / (1024 * 1024 * 1024)).toFixed(0)} GB (
                      {storageStats.cloud.usedPercent.toFixed(1)}%)
                    </span>
                  </div>
                  <div
                    className="w-full h-2 rounded-full overflow-hidden"
                    style={{ backgroundColor: 'rgba(148, 163, 184, 0.2)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, Math.max(1, storageStats.cloud.usedPercent))}%`,
                        backgroundColor:
                          storageStats.cloud.usedPercent >= 80
                            ? '#EF4444'
                            : storageStats.cloud.usedPercent >= 60
                              ? '#F59E0B'
                              : '#10B981',
                      }}
                    />
                  </div>
                  <div
                    className="flex items-center justify-between text-[10px]"
                    style={{ color: 'var(--rk-text-muted)' }}
                  >
                    <span>{storageStats.cloud.objectsCount} cloud files</span>
                    <span>
                      Freed: {storageStats.cleanupStats.totalDeletedCount} files (
                      {(storageStats.cleanupStats.totalDeletedBytes / (1024 * 1024)).toFixed(1)} MB)
                    </span>
                  </div>
                </div>
              ) : storageLoading ? (
                <div
                  className="text-[11px] flex items-center gap-1.5"
                  style={{ color: 'var(--rk-text-muted)' }}
                >
                  <Loader2 size={11} className="animate-spin" /> Checking storage status...
                </div>
              ) : storageStats ? (
                <div className="text-[10px]" style={{ color: 'var(--rk-text-muted)' }}>
                  Auto-freed {storageStats.cleanupStats.totalDeletedCount} expired file
                  {storageStats.cleanupStats.totalDeletedCount === 1 ? '' : 's'} so far
                </div>
              ) : null}
            </div>
          </div>

          {/* Security · App Lock */}
          <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--rk-border-subtle)' }}>
            <div
              className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <ShieldCheck size={12} style={{ color: 'var(--rk-accent)' }} /> App Lock
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={appLockMeta.enabled}
              onClick={() => setAppLockModalMode(appLockMeta.enabled ? 'disable' : 'setup')}
              className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: appLockMeta.enabled ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
              }}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--rk-text)' }}>
                  Passcode lock
                  <span
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: appLockMeta.enabled
                        ? 'rgba(112, 82, 255, 0.2)'
                        : 'rgba(148, 163, 184, 0.16)',
                      color: appLockMeta.enabled ? 'var(--rk-accent)' : 'var(--rk-text-muted)',
                    }}
                  >
                    {appLockMeta.enabled ? `${appLockMeta.pinLength}-DIGIT` : 'OFF'}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                  {appLockMeta.enabled
                    ? 'Ask for your PIN whenever you open Rocket on this device.'
                    : 'Protect Rocket with a 4 or 6-digit PIN every time you open the app.'}
                </p>
              </div>
              <div
                className="w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center"
                style={{
                  backgroundColor: appLockMeta.enabled ? 'var(--rk-accent)' : 'rgba(148, 163, 184, 0.3)',
                }}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                    appLockMeta.enabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </div>
            </button>

            {appLockMeta.enabled ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAppLockModalMode('change')}
                  className="py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border-subtle)',
                    color: 'var(--rk-text)',
                  }}
                >
                  <KeyRound size={13} style={{ color: 'var(--rk-accent)' }} />
                  Change PIN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    window.dispatchEvent(new Event('rocket-lock-now'));
                  }}
                  className="py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: 'rgba(112, 82, 255, 0.12)',
                    borderColor: 'rgba(112, 82, 255, 0.35)',
                    color: 'var(--rk-accent)',
                  }}
                >
                  <Lock size={13} />
                  Lock now
                </button>
              </div>
            ) : null}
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

          {/* Notifications & Push Status */}
          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--rk-border-subtle)' }}>
            <div className="flex items-center justify-between">
              <div
                className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
                style={{ color: 'var(--rk-text-muted)' }}
              >
                <Bell size={12} style={{ color: '#10B981' }} /> Notifications &amp; Calls
              </div>
              <button
                type="button"
                onClick={() => void refreshPushDiagnostics()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                style={{ color: 'var(--rk-text-secondary)' }}
              >
                <RefreshCw size={11} className={pushChecking ? 'animate-spin' : ''} />
                Refresh
              </button>
            </div>

            <div
              className="rounded-2xl border p-3.5 space-y-2.5"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--rk-text-secondary)' }}>Permission</span>
                <span
                  className="font-bold"
                  style={{
                    color: pushDiag?.permission === 'granted' ? '#10B981' : '#F59E0B',
                  }}
                >
                  {pushDiag?.permission === 'granted'
                    ? 'Allowed'
                    : pushDiag?.permission === 'denied'
                      ? 'Blocked in phone settings'
                      : pushDiag?.permission === 'prompt'
                        ? 'Not enabled yet'
                        : 'Checking...'}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--rk-text-secondary)' }}>Push Server</span>
                <span
                  className="font-bold"
                  style={{
                    color:
                      pushDiag?.serverReachable && pushDiag?.fcmEnabled
                        ? '#10B981'
                        : '#F59E0B',
                  }}
                >
                  {pushDiag
                    ? pushDiag.serverReachable
                      ? pushDiag.fcmEnabled
                        ? `Connected · ${pushDiag.registeredDevices} device(s)`
                        : 'Connected (Admin key missing)'
                      : 'Unreachable'
                    : 'Checking...'}
                </span>
              </div>

              {pushDiag?.issue ? (
                <p className="text-[11px] leading-relaxed text-amber-400">
                  {pushDiag.issue}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-1">
                {pushDiag?.permission !== 'granted' ? (
                  <button
                    type="button"
                    onClick={() => {
                      void requestNotificationPermission().then(async (res) => {
                        if (res === 'granted' && currentUser.uid) {
                          await initPushNotifications(currentUser.uid);
                          showToast('Notifications enabled');
                        } else if (res === 'denied') {
                          showToast('Allow Rocket notifications in phone Settings');
                        }
                        await refreshPushDiagnostics();
                      });
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--rk-accent)' }}
                  >
                    Enable Notifications
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={pushTesting}
                  onClick={() => {
                    setPushTesting(true);
                    showToast('Sending test push in 3s — minimize Rocket now to test');
                    void sendTestPushNotification(3000).then((res) => {
                      setPushTesting(false);
                      showToast(res.message);
                      void refreshPushDiagnostics();
                    });
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: 'rgba(16, 185, 129, 0.14)',
                    borderColor: 'rgba(16, 185, 129, 0.35)',
                    color: '#10B981',
                  }}
                >
                  {pushTesting ? 'Sending in 3s...' : 'Test Push (3s)'}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setHideNotificationContent(!hideNotificationContent)}
              className="w-full flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-left cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: hideNotificationContent
                  ? 'rgba(112, 82, 255, 0.45)'
                  : 'var(--rk-border-subtle)',
              }}
            >
              <div className="min-w-0">
                <div className="text-xs font-bold" style={{ color: 'var(--rk-text-primary)' }}>
                  Hide notification content
                </div>
                <div className="text-[11px] leading-snug mt-0.5" style={{ color: 'var(--rk-text-muted)' }}>
                  Alerts show only &ldquo;Rocket&rdquo; and &ldquo;Content hidden&rdquo;
                </div>
              </div>
              <span
                className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
                style={{
                  backgroundColor: hideNotificationContent ? '#7052FF' : 'rgba(148, 163, 184, 0.35)',
                }}
              >
                <span
                  className="inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: hideNotificationContent ? 'translateX(22px)' : 'translateX(3px)',
                  }}
                />
              </span>
            </button>
          </div>

          {/* Admin Options (visible exclusively to kkowshikreddy19@gmail.com) */}
          {isAppAdmin ? (
            <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--rk-border-subtle)' }}>
              <div
                className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
                style={{ color: 'var(--rk-text-muted)' }}
              >
                <ShieldCheck size={12} style={{ color: '#F59E0B' }} /> Administration
              </div>
              <button
                type="button"
                onClick={() => setAdminOptionsOpen(true)}
                className="w-full flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-left cursor-pointer transition-colors hover:border-amber-500/50"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor:
                    pendingAdminResets > 0
                      ? 'rgba(245, 158, 11, 0.55)'
                      : 'var(--rk-border-subtle)',
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'rgba(245, 158, 11, 0.16)', color: '#F59E0B' }}
                  >
                    <ShieldCheck size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold" style={{ color: 'var(--rk-text-primary)' }}>
                        Admin Options
                      </span>
                      {pendingAdminResets > 0 ? (
                        <span
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                          style={{ backgroundColor: 'rgba(245, 158, 11, 0.2)', color: '#F59E0B' }}
                        >
                          {pendingAdminResets} pending
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] leading-snug mt-0.5" style={{ color: 'var(--rk-text-muted)' }}>
                      Reset passwords, lock/unlock accounts, App Locks &amp; delete accounts
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} className="shrink-0" style={{ color: 'var(--rk-text-muted)' }} />
              </button>
            </div>
          ) : null}

          {/* Account Actions */}
          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--rk-border-subtle)' }}>
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                void signOut();
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold text-red-400 border border-red-500/30 bg-red-500/10 cursor-pointer"
            >
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
      </ModalShell>

      {appLockModalMode ? (
        <AppLockScreen
          mode={appLockModalMode}
          onCancel={() => setAppLockModalMode(null)}
          onSuccess={(info) => {
            if (appLockModalMode === 'disable') {
              disableAppLock();
              refreshAppLockState();
              void syncAppLockToServer({
                enabled: false,
                pinLength: appLockMeta.pinLength,
                displayName: currentUser.displayName,
                username: currentUser.username,
              }).then(() => {
                if (isAppAdmin) void refreshPendingAdminResets();
              });
              showToast('App Lock turned off');
            } else if (appLockModalMode === 'change') {
              const nextLen = info?.pinLength || 4;
              refreshAppLockState();
              void syncAppLockToServer({
                enabled: true,
                pinLength: nextLen,
                displayName: currentUser.displayName,
                username: currentUser.username,
              }).then(() => {
                if (isAppAdmin) void refreshPendingAdminResets();
              });
              showToast(`Passcode updated (${nextLen}-digit PIN)`);
            } else {
              const nextLen = info?.pinLength || 4;
              refreshAppLockState();
              void syncAppLockToServer({
                enabled: true,
                pinLength: nextLen,
                displayName: currentUser.displayName,
                username: currentUser.username,
              }).then(() => {
                if (isAppAdmin) void refreshPendingAdminResets();
              });
              showToast(`App Lock enabled (${nextLen}-digit PIN)`);
            }
            setAppLockModalMode(null);
          }}
        />
      ) : null}

      {isAppAdmin ? (
        <AdminOptionsModal
          open={adminOptionsOpen}
          onClose={() => setAdminOptionsOpen(false)}
          currentUserUid={currentUser.uid}
          onShowToast={showToast}
          onSelfAppLockReset={refreshAppLockState}
          onAppLocksChanged={setPendingAdminResets}
        />
      ) : null}
    </div>
  );
}
