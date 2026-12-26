import React from 'react';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import rocketFirebaseConfig from '../../rocket-firebase-config.json';
import { apiUrl } from './config';
import { getIdTokenOrNull } from './firebase';
import { canSilentRefreshNativeDriveToken, requestSilentNativeDriveToken } from './native-player';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

const DRIVE_APP_NAME = 'rocket-drive-oauth';
// Fallback TTL slightly shorter than Google's 1-hour expiry when tokeninfo is unreachable.
const TOKEN_TTL_MS = 50 * 60 * 1000;
const MIN_VALID_REMAINING_SEC = 90;

export interface DriveAuthState {
  connected: boolean;
  email: string | null;
  expiresAt: number;
}

// Strictly in-memory token cache — never persist Google OAuth tokens to storage or Firestore.
let cachedAccessToken: string | null = null;
let cachedEmail: string | null = null;
let cachedExpiresAt = 0;
let lastFailedToken: string | null = null;
let silentRefreshPromise: Promise<{ ok: true; expiresAt: number } | { ok: false; needsInteractive: boolean }> | null = null;

const listeners = new Set<(state: DriveAuthState) => void>();

/**
 * Checks Google's tokeninfo endpoint so we know the REAL remaining lifetime of an access token
 * instead of assuming a cached Android Play Services token still has 55 minutes left.
 */
async function probeDriveTokenValidity(
  accessToken: string,
): Promise<{ valid: boolean; expiresInSec: number; email: string | null; unreachable?: boolean }> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
      { method: 'GET', signal: controller.signal },
    );
    window.clearTimeout(timer);
    if (resp.status === 400 || resp.status === 401) {
      return { valid: false, expiresInSec: 0, email: null };
    }
    if (!resp.ok) {
      return { valid: true, expiresInSec: Math.floor(TOKEN_TTL_MS / 1000), email: null, unreachable: true };
    }
    const data = (await resp.json().catch(() => null)) as {
      expires_in?: string | number;
      email?: string;
    } | null;
    const rawExp = Number(data?.expires_in);
    const expiresInSec = Number.isFinite(rawExp) && rawExp > 0 ? Math.floor(rawExp) : 0;
    const email = typeof data?.email === 'string' && data.email.includes('@') ? data.email : null;
    return { valid: expiresInSec >= MIN_VALID_REMAINING_SEC, expiresInSec, email };
  } catch {
    // Offline / CORS / transient network error: keep using the token with conservative fallback TTL.
    return { valid: true, expiresInSec: Math.floor(TOKEN_TTL_MS / 1000), email: null, unreachable: true };
  }
}

function computeSafeExpiresAt(expiresInSec: number): number {
  const bufferedSec = Math.max(60, expiresInSec - 90);
  return Date.now() + Math.min(bufferedSec * 1000, 56 * 60 * 1000);
}

function decodeEmailFromJwt(idToken?: string | null): string | null {
  if (!idToken) return null;
  try {
    const parts = idToken.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = JSON.parse(atob(padded)) as { email?: unknown };
    return typeof json.email === 'string' && json.email.includes('@') ? json.email : null;
  } catch {
    return null;
  }
}

function getDriveAuthInstance() {
  const existing = getApps().find((a) => a.name === DRIVE_APP_NAME);
  const app = existing ? getApp(DRIVE_APP_NAME) : initializeApp(rocketFirebaseConfig, DRIVE_APP_NAME);
  return getAuth(app);
}

function getValidState(): DriveAuthState {
  if (cachedAccessToken && Date.now() < cachedExpiresAt) {
    return {
      connected: true,
      email: cachedEmail,
      expiresAt: cachedExpiresAt,
    };
  }
  if (cachedAccessToken || cachedEmail || cachedExpiresAt) {
    cachedAccessToken = null;
    cachedEmail = null;
    cachedExpiresAt = 0;
  }
  return {
    connected: false,
    email: null,
    expiresAt: 0,
  };
}

function emitChange() {
  const snapshot = getValidState();
  listeners.forEach((cb) => cb(snapshot));
}

export function getDriveAuthState(): DriveAuthState {
  return getValidState();
}

export function subscribeDriveAuth(cb: (state: DriveAuthState) => void): () => void {
  listeners.add(cb);
  cb(getValidState());
  return () => {
    listeners.delete(cb);
  };
}

export function getDriveAccessToken(): string | null {
  const state = getValidState();
  return state.connected ? cachedAccessToken : null;
}

export function invalidateDriveToken(failedToken?: string | null): void {
  const tokenToMark = failedToken || cachedAccessToken;
  if (tokenToMark) {
    lastFailedToken = tokenToMark;
  }
  if (!cachedAccessToken && !cachedEmail && !cachedExpiresAt) return;
  cachedAccessToken = null;
  cachedEmail = null;
  cachedExpiresAt = 0;
  emitChange();
}

/**
 * Attempts to renew the Google Drive access token silently without popping up an account picker.
 * Deduplicated so concurrent 401/timer handlers share a single refresh attempt.
 */
export async function refreshGoogleDriveTokenSilent(): Promise<
  { ok: true; expiresAt: number } | { ok: false; needsInteractive: boolean }
> {
  if (silentRefreshPromise) {
    return silentRefreshPromise;
  }
  silentRefreshPromise = (async () => {
    try {
      if (!Capacitor.isNativePlatform() || !canSilentRefreshNativeDriveToken()) {
        // On web or older APKs without native silent refresh, check if existing cached token is still valid.
        if (cachedAccessToken && cachedAccessToken !== lastFailedToken) {
          const check = await probeDriveTokenValidity(cachedAccessToken);
          if (check.valid && check.expiresInSec >= 180) {
            cachedExpiresAt = computeSafeExpiresAt(check.expiresInSec);
            if (check.email && !cachedEmail) cachedEmail = check.email;
            emitChange();
            return { ok: true as const, expiresAt: cachedExpiresAt };
          }
        }
        return { ok: false as const, needsInteractive: true };
      }

      const nativeRes = await requestSilentNativeDriveToken(DRIVE_SCOPES);
      if (!nativeRes.ok) {
        return { ok: false as const, needsInteractive: nativeRes.needsInteractive };
      }
      const nextToken = nativeRes.accessToken;
      if (lastFailedToken && nextToken === lastFailedToken) {
        return { ok: false as const, needsInteractive: true };
      }
      const info = await probeDriveTokenValidity(nextToken);
      if (!info.valid) {
        lastFailedToken = nextToken;
        return { ok: false as const, needsInteractive: true };
      }
      lastFailedToken = null;
      cachedAccessToken = nextToken;
      if (info.email) cachedEmail = info.email;
      cachedExpiresAt = computeSafeExpiresAt(info.expiresInSec);
      emitChange();
      return { ok: true as const, expiresAt: cachedExpiresAt };
    } finally {
      silentRefreshPromise = null;
    }
  })();
  return silentRefreshPromise;
}

export async function connectGoogleDrive(): Promise<
  | {
      ok: true;
      email: string | null;
    }
  | {
      ok: false;
      error: string;
    }
> {
  try {
    if (Capacitor.isNativePlatform()) {
      // First try silent native authorization (no forceCodeForRefreshToken) so returning users
      // skip Google's forced consent / unverified-app screen whenever Drive access is already granted.
      let accessToken: string | undefined;
      let emailFromLogin: string | null = null;

      if (canSilentRefreshNativeDriveToken()) {
        const silent = await requestSilentNativeDriveToken(DRIVE_SCOPES, 6000);
        if (silent.ok && (!lastFailedToken || silent.accessToken !== lastFailedToken)) {
          const silentInfo = await probeDriveTokenValidity(silent.accessToken);
          if (silentInfo.valid) {
            lastFailedToken = null;
            cachedAccessToken = silent.accessToken;
            cachedEmail = silentInfo.email || cachedEmail;
            cachedExpiresAt = computeSafeExpiresAt(silentInfo.expiresInSec);
            emitChange();
            return { ok: true, email: cachedEmail };
          }
          lastFailedToken = silent.accessToken;
        }
      }

      const result = await FirebaseAuthentication.signInWithGoogle({
        scopes: DRIVE_SCOPES,
      });
      accessToken = result.credential?.accessToken;
      emailFromLogin = result.user?.email || decodeEmailFromJwt(result.credential?.idToken) || null;

      if (!accessToken) {
        return {
          ok: false,
          error: 'Google did not return Drive access permission. Please try again and allow read-only access.',
        };
      }

      // Verify the token is genuinely live (Play Services can return a cached near-expired token after 1 hour).
      const info = await probeDriveTokenValidity(accessToken);
      if (!info.valid) {
        lastFailedToken = accessToken;
        return {
          ok: false,
          error:
            'Google returned an expired cached session. Wait a moment and tap Connect Google Drive again (or pick another account).',
        };
      }
      if (lastFailedToken && accessToken === lastFailedToken && !info.unreachable && info.expiresInSec < 240) {
        return {
          ok: false,
          error:
            'Google returned the previous expiring session. Please wait about a minute and tap Connect Google Drive again.',
        };
      }

      lastFailedToken = null;
      cachedAccessToken = accessToken;
      cachedEmail = info.email || emailFromLogin;
      cachedExpiresAt = computeSafeExpiresAt(info.expiresInSec);
      emitChange();

      return { ok: true, email: cachedEmail };
    }

    const driveAuth = getDriveAuthInstance();
    const provider = new GoogleAuthProvider();
    DRIVE_SCOPES.forEach((scope) => provider.addScope(scope));
    provider.setCustomParameters({ prompt: 'select_account' });

    const result = await signInWithPopup(driveAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;

    if (!accessToken) {
      return {
        ok: false,
        error: 'Google did not return Drive access permission. Please try again and allow read-only access.',
      };
    }

    const info = await probeDriveTokenValidity(accessToken);
    if (!info.valid) {
      lastFailedToken = accessToken;
      return {
        ok: false,
        error: 'Google returned an expired session. Please tap Connect Google Drive again.',
      };
    }

    lastFailedToken = null;
    cachedAccessToken = accessToken;
    cachedEmail = info.email || result.user?.email || null;
    cachedExpiresAt = computeSafeExpiresAt(info.expiresInSec);
    emitChange();

    return { ok: true, email: cachedEmail };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const msg =
      typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message || '')
        : '';
    const lower = `${code} ${msg}`.toLowerCase();

    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      lower.includes('cancel')
    ) {
      return { ok: false, error: 'Google sign-in was cancelled.' };
    }
    if (code === 'auth/popup-blocked') {
      return {
        ok: false,
        error: 'Popup was blocked. Allow popups for this site or open this room in your browser to connect Google Drive.',
      };
    }
    if (code === 'auth/unauthorized-domain') {
      return {
        ok: false,
        error: 'This domain is not yet authorized for Google Drive sign-in.',
      };
    }
    return {
      ok: false,
      error: msg && msg.length < 140
        ? `Could not connect Google Drive: ${msg}`
        : 'Could not connect Google Drive right now. Please try again.',
    };
  }
}

export async function disconnectGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  cachedEmail = null;
  cachedExpiresAt = 0;
  emitChange();
  try {
    if (getApps().some((a) => a.name === DRIVE_APP_NAME)) {
      await firebaseSignOut(getAuth(getApp(DRIVE_APP_NAME)));
    }
  } catch {
    // Ignore secondary sign-out errors
  }
}

export interface DriveVideoItem {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  modifiedTime: string | null;
}

export async function listDriveVideos(searchQuery?: string): Promise<
  | {
      ok: true;
      files: DriveVideoItem[];
    }
  | {
      ok: false;
      code: 'no_token' | 'drive_auth_expired' | 'api_disabled' | 'error';
      error: string;
    }
> {
  const token = getDriveAccessToken();
  if (!token) {
    return { ok: false, code: 'no_token', error: 'Connect Google Drive to browse your videos.' };
  }

  const trimmed = (searchQuery || '').trim().replace(/['\\]/g, '');
  const qParts = ["mimeType contains 'video/'", 'trashed = false'];
  if (trimmed) {
    qParts.push(`name contains '${trimmed}'`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    pageSize: '30',
    orderBy: 'modifiedTime desc',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  try {
    const resp = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
    if (resp.status === 401) {
      invalidateDriveToken();
      return {
        ok: false,
        code: 'drive_auth_expired',
        error: 'Your Google Drive connection expired. Tap Connect Google Drive again.',
      };
    }
    const data = (await resp.json().catch(() => null)) as {
      files?: Array<{
        id?: string;
        name?: string;
        mimeType?: string;
        size?: string;
        modifiedTime?: string;
      }>;
      error?: {
        message?: string;
        errors?: Array<{ reason?: string }>;
      };
    } | null;

    if (!resp.ok) {
      const reasons = (data?.error?.errors || []).map((e) => (e.reason || '').toLowerCase());
      if (reasons.some((r) => r.includes('accessnotconfigured'))) {
        return {
          ok: false,
          code: 'api_disabled',
          error:
            'Google Drive API is not enabled on rocket-87c6a yet. Enable it in Google Cloud Console and refresh.',
        };
      }
      return {
        ok: false,
        code: 'error',
        error: data?.error?.message || 'Could not load your Google Drive videos right now.',
      };
    }

    const files: DriveVideoItem[] = Array.isArray(data?.files)
      ? data.files
          .filter((f): f is { id: string; name?: string; mimeType?: string; size?: string; modifiedTime?: string } =>
            typeof f?.id === 'string' && f.id.length > 0,
          )
          .map((f) => ({
            id: f.id,
            name: f.name || 'Untitled video',
            mimeType: f.mimeType || 'video/mp4',
            size: f.size && /^\d+$/.test(f.size) ? Number(f.size) : null,
            modifiedTime: typeof f.modifiedTime === 'string' ? f.modifiedTime : null,
          }))
      : [];

    return { ok: true, files };
  } catch {
    return { ok: false, code: 'error', error: 'Could not reach Google Drive. Check your connection.' };
  }
}

/**
 * Exchanges the in-memory Google Drive access token (sent via header, never URL)
 * for a short-lived opaque server ticket scoped to a single Drive fileId.
 * HTML5 <video src="..."> cannot send custom Authorization headers directly.
 */
export async function createDriveStreamTicket(fileId: string): Promise<
  | {
      ok: true;
      ticket: string;
    }
  | {
      ok: false;
      code: 'no_token' | 'drive_auth_expired' | 'error';
      error?: string;
    }
> {
  const token = getDriveAccessToken();
  if (!token) {
    return { ok: false, code: 'no_token' };
  }

  try {
    const idToken = await getIdTokenOrNull().catch(() => null);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Drive-Token': token,
    };
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }

    const resp = await fetch(apiUrl('/api/together/drive-session'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ fileId }),
    });
    const data = (await resp.json().catch(() => null)) as {
      ok?: boolean;
      ticket?: string;
      errorCode?: string;
      error?: string;
    } | null;

    if (resp.status === 401 || data?.errorCode === 'drive_auth_expired') {
      invalidateDriveToken();
      return {
        ok: false,
        code: 'drive_auth_expired',
        error: data?.error || 'Your Google Drive connection expired. Connect again to stream.',
      };
    }
    if (!resp.ok || !data?.ticket) {
      return { ok: false, code: 'error', error: data?.error };
    }
    return { ok: true, ticket: data.ticket };
  } catch {
    return { ok: false, code: 'error' };
  }
}

export const GoogleLogoMark: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
    />
  </svg>
);
