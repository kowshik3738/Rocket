import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  KeyRound,
  Lock,
  Mail,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  adminDeleteUser,
  adminSendPasswordReset,
  adminSetUserLocked,
  adminUpdateUserEmail,
  AdminUserEntry,
  fetchAdminUsers,
} from '../admin-api';
import {
  AdminAppLockEntry,
  adminResetUserAppLock,
  APP_LOCK_ADMIN_EMAIL,
  disableAppLock,
  fetchAdminAppLockList,
} from '../app-lock';
import { ModalShell, RocketAvatar } from './ui';

type AdminTab = 'reset_pass' | 'lock_account' | 'app_locks' | 'delete_account';

interface AdminOptionsModalProps {
  open: boolean;
  onClose: () => void;
  currentUserUid: string;
  onShowToast: (msg: string) => void;
  onSelfAppLockReset: () => void;
  onAppLocksChanged?: (pendingCount: number) => void;
}

export function AdminOptionsModal({
  open,
  onClose,
  currentUserUid,
  onShowToast,
  onSelfAppLockReset,
  onAppLocksChanged,
}: AdminOptionsModalProps) {
  const [tab, setTab] = useState<AdminTab>('reset_pass');
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<AdminUserEntry[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');

  const [appLocks, setAppLocks] = useState<AdminAppLockEntry[]>([]);
  const [appLocksLoading, setAppLocksLoading] = useState(false);

  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [resetSentUids, setResetSentUids] = useState<Record<string, boolean>>({});

  // Inline lock-reason prompt state (avoids browser prompt/alert dialogs)
  const [lockTarget, setLockTarget] = useState<AdminUserEntry | null>(null);
  const [lockReason, setLockReason] = useState('');

  // Inline permanent delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<AdminUserEntry | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // Inline edit/link email state
  const [emailTarget, setEmailTarget] = useState<AdminUserEntry | null>(null);
  const [emailInput, setEmailInput] = useState('');

  const loadUsers = async () => {
    setUsersLoading(true);
    setUsersError('');
    try {
      const res = await fetchAdminUsers();
      if (res.ok) {
        setUsers(res.users);
      } else {
        setUsersError(res.error || 'Could not load users.');
      }
    } finally {
      setUsersLoading(false);
    }
  };

  const loadAppLocks = async () => {
    setAppLocksLoading(true);
    try {
      const res = await fetchAdminAppLockList();
      if (res.ok) {
        setAppLocks(res.items);
        const pending = res.items.filter((x) => x.resetRequested).length;
        onAppLocksChanged?.(pending);
      }
    } finally {
      setAppLocksLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setLockTarget(null);
    setLockReason('');
    setDeleteTarget(null);
    setDeleteConfirmText('');
    setEmailTarget(null);
    setEmailInput('');
    void loadUsers();
    void loadAppLocks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const query = search.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    if (!query) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(query) ||
        u.username.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query),
    );
  }, [users, query]);

  const filteredAppLocks = useMemo(() => {
    if (!query) return appLocks;
    return appLocks.filter(
      (u) =>
        u.displayName.toLowerCase().includes(query) ||
        u.username.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query),
    );
  }, [appLocks, query]);

  const pendingAppLockCount = appLocks.filter((a) => a.resetRequested).length;
  const lockedAccountCount = users.filter((u) => u.disabled).length;
  const userPhotoByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      if (u.uid && u.photoUrl) map.set(u.uid, u.photoUrl);
    }
    return map;
  }, [users]);

  const handleSendResetLink = async (user: AdminUserEntry) => {
    setBusyUid(user.uid);
    try {
      const res = await adminSendPasswordReset(user.uid);
      if (res.ok) {
        setResetSentUids((prev) => ({ ...prev, [user.uid]: true }));
        onShowToast(res.message || `Password reset link sent to ${user.email || user.displayName}`);
      } else {
        onShowToast(res.error || 'Could not send reset link');
      }
    } finally {
      setBusyUid(null);
    }
  };

  const handleSaveUserEmail = async () => {
    if (!emailTarget) return;
    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.endsWith('@users.rocket.app')) {
      onShowToast('Enter a valid real email address (e.g. name@gmail.com).');
      return;
    }
    setBusyUid(emailTarget.uid);
    try {
      const res = await adminUpdateUserEmail(emailTarget.uid, cleanEmail);
      if (res.ok) {
        onShowToast(
          res.message || `Email updated to ${cleanEmail} for ${emailTarget.displayName}`,
        );
        setResetSentUids((prev) => ({ ...prev, [emailTarget.uid]: false }));
        setEmailTarget(null);
        setEmailInput('');
        await Promise.all([loadUsers(), loadAppLocks()]);
      } else {
        onShowToast(res.error || 'Could not update email address.');
      }
    } finally {
      setBusyUid(null);
    }
  };

  const handleConfirmLock = async () => {
    if (!lockTarget) return;
    setBusyUid(lockTarget.uid);
    try {
      const res = await adminSetUserLocked(lockTarget.uid, true, lockReason);
      if (res.ok) {
        onShowToast(`Account locked for ${lockTarget.displayName}`);
        setLockTarget(null);
        setLockReason('');
        await loadUsers();
      } else {
        onShowToast(res.error || 'Could not lock account');
      }
    } finally {
      setBusyUid(null);
    }
  };

  const handleUnlockAccount = async (user: AdminUserEntry) => {
    setBusyUid(user.uid);
    try {
      const res = await adminSetUserLocked(user.uid, false);
      if (res.ok) {
        onShowToast(`Account unlocked for ${user.displayName}`);
        await loadUsers();
      } else {
        onShowToast(res.error || 'Could not unlock account');
      }
    } finally {
      setBusyUid(null);
    }
  };

  const handleResetAppLock = async (entry: AdminAppLockEntry) => {
    setBusyUid(entry.uid);
    try {
      const res = await adminResetUserAppLock(entry.uid);
      if (res.ok) {
        onShowToast(`App Lock reset for ${entry.displayName || 'user'}`);
        if (entry.uid === currentUserUid) {
          disableAppLock();
          onSelfAppLockReset();
        }
        await Promise.all([loadAppLocks(), loadUsers()]);
      } else {
        onShowToast(res.error || 'Could not reset App Lock');
      }
    } finally {
      setBusyUid(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyUid(deleteTarget.uid);
    try {
      const res = await adminDeleteUser(deleteTarget.uid, deleteConfirmText);
      if (res.ok) {
        onShowToast(`Account permanently deleted: ${deleteTarget.displayName}`);
        setDeleteTarget(null);
        setDeleteConfirmText('');
        await Promise.all([loadUsers(), loadAppLocks()]);
      } else {
        onShowToast(res.error || 'Could not delete account');
      }
    } finally {
      setBusyUid(null);
    }
  };

  const tabs: Array<{ id: AdminTab; label: string; badge?: number; danger?: boolean }> = [
    { id: 'reset_pass', label: 'Reset Pass' },
    { id: 'lock_account', label: 'Lock Accounts', badge: lockedAccountCount || undefined },
    { id: 'app_locks', label: 'App Locks', badge: pendingAppLockCount || undefined },
    { id: 'delete_account', label: 'Delete', danger: true },
  ];

  const requiredDeleteKeyword = deleteTarget?.username
    ? deleteTarget.username.replace(/^@+/, '').toLowerCase()
    : 'delete';
  const canConfirmDelete =
    deleteTarget !== null && deleteConfirmText.trim().replace(/^@+/, '').toLowerCase() === requiredDeleteKeyword;

  return (
    <ModalShell open={open} onClose={onClose} title="Admin Options">
      <div className="p-4 space-y-4">
        {/* Official Contact Note */}
        <div
          className="rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-2 text-[11px]"
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.08)',
            borderColor: 'rgba(245, 158, 11, 0.28)',
            color: 'var(--rk-text-secondary)',
          }}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <ShieldCheck size={14} className="text-amber-400 shrink-0" />
            <span className="truncate">
              Public contact: <strong style={{ color: 'var(--rk-text)' }}>{APP_LOCK_ADMIN_EMAIL}</strong>
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              void loadUsers();
              void loadAppLocks();
            }}
            className="inline-flex items-center gap-1 font-semibold shrink-0 cursor-pointer text-amber-400"
          >
            <RefreshCw size={12} className={usersLoading || appLocksLoading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="grid grid-cols-4 gap-1.5">
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setLockTarget(null);
                  setDeleteTarget(null);
                  setDeleteConfirmText('');
                  setEmailTarget(null);
                  setEmailInput('');
                }}
                className="relative px-2 py-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer truncate"
                style={{
                  backgroundColor: active
                    ? item.danger
                      ? 'rgba(239, 68, 68, 0.16)'
                      : 'var(--rk-accent-subtle)'
                    : 'var(--rk-surface-secondary)',
                  borderColor: active
                    ? item.danger
                      ? 'rgba(239, 68, 68, 0.5)'
                      : 'var(--rk-accent)'
                    : 'var(--rk-border-subtle)',
                  color: active
                    ? item.danger
                      ? '#F87171'
                      : 'var(--rk-text)'
                    : 'var(--rk-text-secondary)',
                }}
              >
                {item.label}
                {item.badge ? (
                  <span
                    className="ml-1 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-black text-white"
                    style={{ backgroundColor: item.id === 'app_locks' ? '#F59E0B' : '#EF4444' }}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Search Input */}
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-2"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <Search size={14} style={{ color: 'var(--rk-text-muted)' }} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, @username, or email..."
            className="w-full bg-transparent text-xs outline-none"
            style={{ color: 'var(--rk-text)' }}
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="cursor-pointer"
              style={{ color: 'var(--rk-text-muted)' }}
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          ) : null}
        </div>

        {/* Error notice */}
        {usersError && tab !== 'app_locks' ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
            {usersError}
          </div>
        ) : null}

        {/* Inline Lock Account Confirmation */}
        {tab === 'lock_account' && lockTarget ? (
          <div
            className="rounded-2xl border p-3.5 space-y-2.5"
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              borderColor: 'rgba(239, 68, 68, 0.35)',
            }}
          >
            <div className="flex items-center gap-2 text-xs font-bold text-red-300">
              <ShieldAlert size={15} />
              Lock account for {lockTarget.displayName}?
            </div>
            <p className="text-[11px]" style={{ color: 'var(--rk-text-secondary)' }}>
              They will be immediately signed out and blocked from accessing Rocket until you unlock their account.
            </p>
            <input
              type="text"
              value={lockReason}
              onChange={(e) => setLockReason(e.target.value)}
              placeholder="Optional reason (e.g., Suspicious activity)"
              maxLength={200}
              className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setLockTarget(null);
                  setLockReason('');
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                style={{ color: 'var(--rk-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyUid === lockTarget.uid}
                onClick={() => void handleConfirmLock()}
                className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-700 cursor-pointer disabled:opacity-60"
              >
                {busyUid === lockTarget.uid ? 'Locking...' : 'Confirm Lock'}
              </button>
            </div>
          </div>
        ) : null}

        {/* Inline Permanent Delete Confirmation */}
        {tab === 'delete_account' && deleteTarget ? (
          <div
            className="rounded-2xl border p-3.5 space-y-2.5"
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.1)',
              borderColor: 'rgba(239, 68, 68, 0.45)',
            }}
          >
            <div className="flex items-center gap-2 text-xs font-bold text-red-400">
              <Trash2 size={15} />
              Permanently delete {deleteTarget.displayName}?
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
              This permanently removes their login, profile, username, and privacy list. This action cannot be undone.
              Type <strong style={{ color: 'var(--rk-text)' }}>{requiredDeleteKeyword}</strong> to confirm.
            </p>
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder={`Type "${requiredDeleteKeyword}"`}
              className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'rgba(239, 68, 68, 0.45)',
                color: 'var(--rk-text)',
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmText('');
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                style={{ color: 'var(--rk-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canConfirmDelete || busyUid === deleteTarget.uid}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-700 cursor-pointer disabled:opacity-40"
              >
                {busyUid === deleteTarget.uid ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        ) : null}

        {/* TAB 1: RESET PASSWORD & LINK / EDIT EMAIL */}
        {tab === 'reset_pass' ? (
          <div className="space-y-2.5">
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-muted)' }}>
              Tap <strong style={{ color: 'var(--rk-text-secondary)' }}>Edit Email</strong> to link or change a user&apos;s email (enables <strong>Continue with Google</strong> &amp; keeps all their data), or <strong style={{ color: 'var(--rk-text-secondary)' }}>Send Link</strong> to email a password reset link.
            </p>

            {/* Inline Edit / Link Email Card */}
            {emailTarget ? (
              <div
                className="rounded-2xl border p-3.5 space-y-2.5"
                style={{
                  backgroundColor: 'rgba(112, 82, 255, 0.08)',
                  borderColor: 'rgba(112, 82, 255, 0.42)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                    <Pencil size={13} style={{ color: 'var(--rk-accent)' }} />
                    {!emailTarget.email || emailTarget.email.endsWith('@users.rocket.app')
                      ? `Link real email for ${emailTarget.displayName}`
                      : `Update email for ${emailTarget.displayName}`}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailTarget(null);
                      setEmailInput('');
                    }}
                    className="cursor-pointer"
                    style={{ color: 'var(--rk-text-muted)' }}
                    aria-label="Close email editor"
                  >
                    <X size={14} />
                  </button>
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                  Current: <strong style={{ color: 'var(--rk-text)' }}>{emailTarget.email || 'None'}</strong>. After saving, they can sign in using <strong>Continue with Google</strong> with this exact email and keep all their posts, chats, and friends.
                </p>
                <input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="Enter user's real email (e.g. friend@gmail.com)"
                  autoFocus
                  className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--rk-surface)',
                    borderColor: 'var(--rk-border)',
                    color: 'var(--rk-text)',
                  }}
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEmailTarget(null);
                      setEmailInput('');
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                    style={{ color: 'var(--rk-text-secondary)' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busyUid === emailTarget.uid || !emailInput.trim()}
                    onClick={() => void handleSaveUserEmail()}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: 'var(--rk-accent)' }}
                  >
                    {busyUid === emailTarget.uid ? 'Saving...' : 'Save Email'}
                  </button>
                </div>
              </div>
            ) : null}

            {filteredUsers.length === 0 ? (
              <div
                className="rounded-2xl border p-4 text-center text-xs"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text-muted)',
                }}
              >
                {usersLoading ? 'Loading users...' : 'No matching users found.'}
              </div>
            ) : (
              <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
                {filteredUsers.map((u) => {
                  const sent = Boolean(resetSentUids[u.uid]);
                  const noRealEmail = !u.email || u.email.endsWith('@users.rocket.app');
                  const isSelf = u.uid === currentUserUid;
                  return (
                    <div
                      key={u.uid}
                      className="rounded-2xl border p-3 flex flex-col gap-2.5"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: noRealEmail
                          ? 'rgba(245, 158, 11, 0.45)'
                          : 'var(--rk-border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <RocketAvatar uid={u.uid} name={u.displayName} photoUrl={u.photoUrl} size={34} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                              {u.displayName}
                            </span>
                            {noRealEmail ? (
                              <span
                                className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full"
                                style={{ backgroundColor: 'rgba(245, 158, 11, 0.2)', color: '#F59E0B' }}
                              >
                                Needs email
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                            {u.username ? `@${u.username} · ` : ''}
                            {u.email || 'No email'}
                          </div>
                          <div className="text-[10px]" style={{ color: 'var(--rk-text-muted)' }}>
                            {u.hasPasswordProvider ? 'Email & Password' : u.providers.includes('google.com') ? 'Google sign-in' : 'Member'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        {!u.isAdmin && !isSelf ? (
                          <button
                            type="button"
                            disabled={busyUid === u.uid}
                            onClick={() => {
                              setEmailTarget(u);
                              setEmailInput(noRealEmail ? '' : u.email);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer disabled:opacity-45"
                            style={{
                              borderColor: noRealEmail
                                ? 'rgba(245, 158, 11, 0.5)'
                                : 'var(--rk-border)',
                              backgroundColor: noRealEmail
                                ? 'rgba(245, 158, 11, 0.14)'
                                : 'var(--rk-surface)',
                              color: noRealEmail ? '#F59E0B' : 'var(--rk-text-secondary)',
                            }}
                          >
                            <Pencil size={11} />
                            {noRealEmail ? 'Link Email' : 'Edit Email'}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busyUid === u.uid || noRealEmail}
                          onClick={() => void handleSendResetLink(u)}
                          className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold text-white cursor-pointer disabled:opacity-45"
                          style={{ backgroundColor: sent ? '#10B981' : 'var(--rk-accent)' }}
                        >
                          {sent ? <Check size={12} /> : <Mail size={12} />}
                          {busyUid === u.uid ? 'Sending...' : sent ? 'Sent' : 'Send Link'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* TAB 2: LOCK / UNLOCK ACCOUNTS */}
        {tab === 'lock_account' ? (
          <div className="space-y-2">
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-muted)' }}>
              Lock any suspicious account to block sign-in and revoke active access immediately until you unlock it.
            </p>
            {filteredUsers.length === 0 ? (
              <div
                className="rounded-2xl border p-4 text-center text-xs"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text-muted)',
                }}
              >
                {usersLoading ? 'Loading users...' : 'No matching users found.'}
              </div>
            ) : (
              <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
                {filteredUsers.map((u) => {
                  const isSelf = u.uid === currentUserUid;
                  return (
                    <div
                      key={u.uid}
                      className="rounded-2xl border p-3 flex items-center justify-between gap-2.5"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: u.disabled
                          ? 'rgba(239, 68, 68, 0.5)'
                          : 'var(--rk-border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <RocketAvatar uid={u.uid} name={u.displayName} photoUrl={u.photoUrl} size={34} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                              {u.displayName}
                            </span>
                            {u.isAdmin ? (
                              <span
                                className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full"
                                style={{ backgroundColor: 'rgba(112, 82, 255, 0.2)', color: '#A78BFA' }}
                              >
                                Admin
                              </span>
                            ) : u.disabled ? (
                              <span
                                className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full"
                                style={{ backgroundColor: 'rgba(239, 68, 68, 0.2)', color: '#F87171' }}
                              >
                                Locked
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                            {u.username ? `@${u.username} · ` : ''}
                            {u.email || 'No email'}
                          </div>
                          {u.disabled && u.disabledReason ? (
                            <div className="text-[10px] text-red-300 truncate">
                              Reason: {u.disabledReason}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      {u.isAdmin || isSelf ? (
                        <span className="text-[10px] font-semibold shrink-0" style={{ color: 'var(--rk-text-muted)' }}>
                          Protected
                        </span>
                      ) : u.disabled ? (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => void handleUnlockAccount(u)}
                          className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer disabled:opacity-60"
                        >
                          <Unlock size={12} />
                          {busyUid === u.uid ? 'Updating...' : 'Unlock'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => {
                            setLockTarget(u);
                            setLockReason('');
                          }}
                          className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold text-white bg-red-600 hover:bg-red-700 cursor-pointer disabled:opacity-60"
                        >
                          <Lock size={12} />
                          Lock
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* TAB 3: APP LOCK PIN RESETS */}
        {tab === 'app_locks' ? (
          <div className="space-y-2">
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--rk-text-muted)' }}>
              PINs are securely hashed and never stored in plain text. Reset any user&apos;s App Lock passcode below.
            </p>
            {filteredAppLocks.length === 0 ? (
              <div
                className="rounded-2xl border p-4 text-center text-xs"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text-muted)',
                }}
              >
                {appLocksLoading ? 'Loading App Locks...' : 'No users have App Lock enabled yet.'}
              </div>
            ) : (
              <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
                {filteredAppLocks.map((entry) => (
                  <div
                    key={entry.uid}
                    className="rounded-2xl border p-3 flex items-center justify-between gap-2.5"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: entry.resetRequested
                        ? 'rgba(245, 158, 11, 0.5)'
                        : 'var(--rk-border-subtle)',
                    }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <RocketAvatar
                        uid={entry.uid}
                        name={entry.displayName || 'Member'}
                        photoUrl={userPhotoByUid.get(entry.uid)}
                        size={32}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                            {entry.displayName || 'Member'}
                          </span>
                          {entry.resetRequested ? (
                            <span
                              className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full"
                              style={{ backgroundColor: 'rgba(245, 158, 11, 0.2)', color: '#F59E0B' }}
                            >
                              Reset requested
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                          {entry.username ? `@${entry.username}` : entry.email}
                        </div>
                        <div className="text-[10px] mt-0.5 flex items-center gap-1" style={{ color: 'var(--rk-text-muted)' }}>
                          <KeyRound size={10} />
                          {entry.enabled
                            ? `Locked (${entry.pinLength}-digit PIN)`
                            : 'Reset · Unlocked'}
                        </div>
                      </div>
                    </div>
                    {entry.enabled || entry.resetRequested ? (
                      <button
                        type="button"
                        disabled={busyUid === entry.uid}
                        onClick={() => void handleResetAppLock(entry)}
                        className="shrink-0 px-3 py-1.5 rounded-xl text-[11px] font-bold text-white bg-amber-500 hover:bg-amber-600 cursor-pointer disabled:opacity-60"
                      >
                        {busyUid === entry.uid ? 'Resetting...' : 'Reset'}
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* TAB 4: PERMANENTLY DELETE ACCOUNTS */}
        {tab === 'delete_account' ? (
          <div className="space-y-2">
            <p className="text-[11px] leading-relaxed text-red-300/90">
              Permanently deleting an account removes their Firebase login, profile, and username forever. This cannot be undone.
            </p>
            {filteredUsers.length === 0 ? (
              <div
                className="rounded-2xl border p-4 text-center text-xs"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text-muted)',
                }}
              >
                {usersLoading ? 'Loading users...' : 'No matching users found.'}
              </div>
            ) : (
              <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
                {filteredUsers.map((u) => {
                  const isSelf = u.uid === currentUserUid;
                  return (
                    <div
                      key={u.uid}
                      className="rounded-2xl border p-3 flex items-center justify-between gap-2.5"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: 'var(--rk-border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <RocketAvatar uid={u.uid} name={u.displayName} photoUrl={u.photoUrl} size={34} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                            {u.displayName}
                          </div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                            {u.username ? `@${u.username} · ` : ''}
                            {u.email || 'No email'}
                          </div>
                        </div>
                      </div>
                      {u.isAdmin || isSelf ? (
                        <span className="text-[10px] font-semibold shrink-0" style={{ color: 'var(--rk-text-muted)' }}>
                          Protected
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => {
                            setDeleteTarget(u);
                            setDeleteConfirmText('');
                          }}
                          className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold text-red-400 border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 size={12} />
                          Delete
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
}
