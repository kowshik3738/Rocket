import { apiUrl } from './config';
import { getIdTokenOrNull } from './firebase';

export type PinLength = 4 | 6;
// Public official contact email shown everywhere to users
export const APP_LOCK_ADMIN_EMAIL = 'rocketapp.contact@gmail.com';
// Private admin account email that unlocks Admin Options in Settings
export const ADMIN_ACCESS_EMAIL = 'kkowshikreddy19@gmail.com';

export interface AppLockConfig {
  enabled: boolean;
  pinLength: PinLength;
  salt: string;
  hash: string;
  failedAttempts: number;
  lockoutUntil: number;
  resetVersion: number;
  updatedAt: number;
}

export interface AdminAppLockEntry {
  uid: string;
  displayName: string;
  username: string;
  email: string;
  enabled: boolean;
  pinLength: PinLength;
  resetRequested: boolean;
  resetRequestedAt: number;
  adminResetAt: number;
  updatedAt: number;
}

const STORAGE_KEY = 'rocket_app_lock_v1';
const MAX_FREE_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 30_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function generateSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytesToHex(bytes);
}

async function hashPinWithSalt(pin: string, salt: string): Promise<string> {
  const payload = `rocket-lock-v1:${salt}:${pin}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(payload);
    // Double round with salt separation for slightly stronger offline hash stretching
    const first = await crypto.subtle.digest('SHA-256', data);
    const secondInput = new TextEncoder().encode(`${bytesToHex(new Uint8Array(first))}:${salt}`);
    const second = await crypto.subtle.digest('SHA-256', secondInput);
    return `s256:${bytesToHex(new Uint8Array(second))}`;
  }
  let h1 = 0xdeadbeef ^ salt.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fb:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getAppLockConfig(): AppLockConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppLockConfig>;
    if (
      !parsed ||
      parsed.enabled !== true ||
      (parsed.pinLength !== 4 && parsed.pinLength !== 6) ||
      typeof parsed.salt !== 'string' ||
      !parsed.salt ||
      typeof parsed.hash !== 'string' ||
      !parsed.hash
    ) {
      return null;
    }
    return {
      enabled: true,
      pinLength: parsed.pinLength,
      salt: parsed.salt,
      hash: parsed.hash,
      failedAttempts:
        typeof parsed.failedAttempts === 'number' && Number.isFinite(parsed.failedAttempts)
          ? parsed.failedAttempts
          : 0,
      lockoutUntil:
        typeof parsed.lockoutUntil === 'number' && Number.isFinite(parsed.lockoutUntil)
          ? parsed.lockoutUntil
          : 0,
      resetVersion:
        typeof parsed.resetVersion === 'number' && Number.isFinite(parsed.resetVersion)
          ? parsed.resetVersion
          : 0,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function saveConfig(config: AppLockConfig | null): void {
  try {
    if (!config) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function isAppLockEnabled(): boolean {
  return Boolean(getAppLockConfig()?.enabled);
}

export function isAppLockAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === ADMIN_ACCESS_EMAIL;
}

export function getAppLockLockoutSeconds(): number {
  const cfg = getAppLockConfig();
  if (!cfg || !cfg.lockoutUntil) return 0;
  const remaining = cfg.lockoutUntil - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

export async function setAppLockPin(pin: string, pinLength: PinLength): Promise<AppLockConfig> {
  if (!new RegExp(`^\\d{${pinLength}}$`).test(pin)) {
    throw new Error(`Please enter a ${pinLength}-digit PIN.`);
  }
  const existing = getAppLockConfig();
  const salt = generateSalt();
  const hash = await hashPinWithSalt(pin, salt);
  const cfg: AppLockConfig = {
    enabled: true,
    pinLength,
    salt,
    hash,
    failedAttempts: 0,
    lockoutUntil: 0,
    resetVersion: existing?.resetVersion || 0,
    updatedAt: Date.now(),
  };
  saveConfig(cfg);
  return cfg;
}

export async function verifyAppLockPin(pin: string): Promise<{
  ok: boolean;
  remainingAttempts?: number;
  lockoutSeconds?: number;
}> {
  const cfg = getAppLockConfig();
  if (!cfg) return { ok: true };

  const now = Date.now();
  if (cfg.lockoutUntil > now) {
    return { ok: false, lockoutSeconds: Math.ceil((cfg.lockoutUntil - now) / 1000) };
  }

  const candidate = await hashPinWithSalt(pin, cfg.salt);
  if (timingSafeEqual(candidate, cfg.hash)) {
    if (cfg.failedAttempts > 0 || cfg.lockoutUntil > 0) {
      saveConfig({ ...cfg, failedAttempts: 0, lockoutUntil: 0 });
    }
    return { ok: true };
  }

  const nextAttempts = cfg.failedAttempts + 1;
  if (nextAttempts >= MAX_FREE_ATTEMPTS) {
    const lockoutUntil = now + LOCKOUT_DURATION_MS;
    saveConfig({ ...cfg, failedAttempts: 0, lockoutUntil });
    return { ok: false, lockoutSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000) };
  }

  saveConfig({ ...cfg, failedAttempts: nextAttempts, lockoutUntil: 0 });
  return { ok: false, remainingAttempts: MAX_FREE_ATTEMPTS - nextAttempts };
}

export function disableAppLock(): void {
  saveConfig(null);
}

/** Sync only non-secret lock metadata (never the PIN or hash) so the admin can see status and trigger remote resets. */
export async function syncAppLockToServer(profile?: {
  displayName?: string;
  username?: string;
  enabled?: boolean;
  pinLength?: PinLength;
}): Promise<void> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return;
    const cfg = getAppLockConfig();
    const enabled = profile?.enabled ?? Boolean(cfg?.enabled);
    const pinLength: PinLength = profile?.pinLength ?? (cfg?.pinLength === 6 ? 6 : 4);
    const resp = await fetch(apiUrl('/api/app-lock/sync'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        enabled,
        pinLength,
        displayName: profile?.displayName || '',
        username: profile?.username || '',
      }),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as { resetVersion?: number };
    if (cfg && typeof data.resetVersion === 'number' && data.resetVersion > cfg.resetVersion) {
      saveConfig({ ...cfg, resetVersion: data.resetVersion });
    }
  } catch {
    // non-fatal when offline
  }
}

/** Check if the app admin has remotely reset this user's App Lock. */
export async function checkAdminAppLockReset(): Promise<{
  wasReset: boolean;
  resetRequested: boolean;
}> {
  const cfg = getAppLockConfig();
  if (!cfg) return { wasReset: false, resetRequested: false };
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { wasReset: false, resetRequested: false };
    const resp = await fetch(apiUrl('/api/app-lock/status'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return { wasReset: false, resetRequested: false };
    const data = (await resp.json()) as {
      enabled?: boolean;
      resetVersion?: number;
      adminResetAt?: number;
      resetRequested?: boolean;
    };
    const remoteVersion = typeof data.resetVersion === 'number' ? data.resetVersion : 0;
    const remoteResetAt = typeof data.adminResetAt === 'number' ? data.adminResetAt : 0;
    if (
      remoteVersion > cfg.resetVersion ||
      (remoteResetAt > 0 && remoteResetAt > cfg.updatedAt)
    ) {
      disableAppLock();
      return { wasReset: true, resetRequested: false };
    }
    return { wasReset: false, resetRequested: Boolean(data.resetRequested) };
  } catch {
    return { wasReset: false, resetRequested: false };
  }
}

export async function requestAdminAppLockReset(profile?: {
  displayName?: string;
  username?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, error: 'Unable to reach server. Please try again.' };
    const resp = await fetch(apiUrl('/api/app-lock/request-reset'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        displayName: profile?.displayName || '',
        username: profile?.username || '',
      }),
    });
    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errData.error || 'Could not send reset request.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please check your connection and try again.' };
  }
}

export async function fetchAdminAppLockList(): Promise<{
  ok: boolean;
  items: AdminAppLockEntry[];
  error?: string;
}> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, items: [], error: 'Not signed in.' };
    const resp = await fetch(apiUrl('/api/admin/app-locks'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await resp.json().catch(() => ({}))) as {
      items?: AdminAppLockEntry[];
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, items: [], error: data.error || `Failed (HTTP ${resp.status})` };
    }
    return { ok: true, items: Array.isArray(data.items) ? data.items : [] };
  } catch {
    return { ok: false, items: [], error: 'Could not reach server.' };
  }
}

export async function adminResetUserAppLock(uid: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const token = await getIdTokenOrNull();
    if (!token) return { ok: false, error: 'Not signed in.' };
    const resp = await fetch(apiUrl('/api/admin/app-locks/reset'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ uid }),
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: data.error || 'Failed to reset App Lock.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error.' };
  }
}
