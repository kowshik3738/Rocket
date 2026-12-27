import { apiUrl } from './config';
import { getIdTokenOrNull } from './firebase';

export interface AdminUserEntry {
  uid: string;
  email: string;
  displayName: string;
  username: string;
  photoUrl: string;
  disabled: boolean;
  disabledReason: string;
  disabledAt: number;
  isAdmin: boolean;
  hasPasswordProvider: boolean;
  providers: string[];
  appLockEnabled: boolean;
  pinLength: 4 | 6;
  resetRequested: boolean;
  createdAt: number;
  lastLoginAt: number;
}

export async function fetchAdminUsers(): Promise<{
  ok: boolean;
  users: AdminUserEntry[];
  error?: string;
}> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, users: [], error: 'Not signed in.' };
    const resp = await fetch(apiUrl('/api/admin/users'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await resp.json().catch(() => ({}))) as {
      users?: AdminUserEntry[];
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, users: [], error: data.error || `Request failed (${resp.status})` };
    }
    return { ok: true, users: Array.isArray(data.users) ? data.users : [] };
  } catch {
    return { ok: false, users: [], error: 'Could not reach server.' };
  }
}

export async function adminSendPasswordReset(uid: string): Promise<{
  ok: boolean;
  email?: string;
  message?: string;
  error?: string;
}> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, error: 'Not signed in.' };
    const resp = await fetch(apiUrl('/api/admin/users/reset-password'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ uid }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      email?: string;
      message?: string;
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: data.error || 'Could not send password reset link.' };
    }
    return { ok: true, email: data.email, message: data.message };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function adminUpdateUserEmail(
  uid: string,
  email: string,
): Promise<{ ok: boolean; email?: string; message?: string; error?: string }> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, error: 'Not signed in.' };
    const resp = await fetch(apiUrl('/api/admin/users/update-email'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ uid, email: email.trim().toLowerCase() }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      email?: string;
      message?: string;
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: data.error || 'Could not update email address.' };
    }
    return { ok: true, email: data.email, message: data.message };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function requestPasswordReset(
  identifier: string,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const resp = await fetch(apiUrl('/api/auth/forgot-password'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: identifier.trim() }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      message?: string;
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: data.error || 'Could not request password reset.' };
    }
    return { ok: true, message: data.message };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function adminSetUserLocked(
  uid: string,
  locked: boolean,
  reason?: string,
): Promise<{ ok: boolean; disabled?: boolean; error?: string }> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, error: 'Not signed in.' };
    const resp = await fetch(apiUrl('/api/admin/users/set-locked'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ uid, locked, reason: (reason || '').trim().slice(0, 200) }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      disabled?: boolean;
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: data.error || 'Could not update account status.' };
    }
    return { ok: true, disabled: Boolean(data.disabled) };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function adminDeleteUser(
  uid: string,
  confirmUsername?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, error: 'Not signed in.' };
    const resp = await fetch(apiUrl('/api/admin/users/delete'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ uid, confirmUsername: (confirmUsername || '').trim() }),
    });
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    if (!resp.ok) {
      return { ok: false, error: data.error || 'Could not delete account.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function checkCurrentAccountLocked(): Promise<{
  locked: boolean;
  reason?: string;
}> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { locked: false };
    const resp = await fetch(apiUrl('/api/app-lock/status'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (resp.status === 403) {
      const data = (await resp.json().catch(() => ({}))) as { reason?: string; error?: string };
      if (data.reason === 'account_locked') {
        return { locked: true, reason: data.error };
      }
    }
    if (!resp.ok) return { locked: false };
    const data = (await resp.json().catch(() => ({}))) as {
      accountLocked?: boolean;
      accountLockedReason?: string;
    };
    if (data.accountLocked) {
      return {
        locked: true,
        reason:
          data.accountLockedReason ||
          'Your account has been locked by the app admin. Contact rocketapp.contact@gmail.com for help.',
      };
    }
    return { locked: false };
  } catch {
    return { locked: false };
  }
}
