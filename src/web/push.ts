import { Capacitor } from '@capacitor/core';
import {
  PushNotifications,
  type ActionPerformed,
  type PushNotificationSchema,
  type Token,
} from '@capacitor/push-notifications';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { SERVER_URL, apiUrl, isMissingNativeServerUrl } from './config';
import { auth, db, getIdTokenOrNull } from './firebase';
import { consumeNativePendingCallAction, type NativeCallActionPayload } from './call-audio';
import type { DirectCallKind } from './types';

export const PUSH_CHANNEL_MESSAGES = 'messages';
export const PUSH_CHANNEL_CALLS = 'calls';

const DEVICE_ID_STORAGE_KEY = 'rocket_push_device_id_v1';
const LAST_TOKEN_STORAGE_KEY = 'rocket_push_last_token_v1';
const HIDE_NOTIF_CONTENT_KEY = 'rocket_hide_notif_content_v1';

export function getHideNotificationContentLocal(): boolean {
  try {
    return window.localStorage.getItem(HIDE_NOTIF_CONTENT_KEY) === '1';
  } catch {
    return false;
  }
}

export async function syncHideNotificationContentPref(enabled: boolean): Promise<boolean> {
  try {
    window.localStorage.setItem(HIDE_NOTIF_CONTENT_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  if (isMissingNativeServerUrl) return false;
  try {
    const idToken = await getIdTokenOrNull(false);
    if (!idToken) return false;
    const resp = await fetch(apiUrl('/api/push/preferences'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ hideContent: Boolean(enabled) }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export interface PushChatPayload {
  chatId: string;
  isGroup: boolean;
  senderUid?: string;
  senderName?: string;
}

export interface PushIncomingMessagePayload {
  chatId: string;
  isGroup: boolean;
  senderUid: string;
  senderName: string;
  chatTitle?: string;
  preview: string;
  hidden?: boolean;
}

export interface PushIncomingCallPayload {
  callId: string;
  kind: DirectCallKind;
  peerUid: string;
  peerName: string;
  peerPhotoUrl: string | null;
  autoAction?: 'answer' | 'decline';
}

export interface PushHandlers {
  getActiveChat: () => { id: string; isGroup: boolean } | null;
  onOpenChat: (payload: PushChatPayload) => void;
  onIncomingMessagePush?: (payload: PushIncomingMessagePayload) => void;
  onOpenIncomingCall: (payload: PushIncomingCallPayload) => void;
  onForegroundToast: (message: string) => void;
}

let listenersAttached = false;
let currentHandlers: PushHandlers | null = null;
let currentUserUid: string | null = null;
let cachedDeviceToken: string | null = null;
let lastRegistrationError: string | null = null;
let lastBackendReachableError: string | null = null;

export interface PushDiagnostics {
  isNative: boolean;
  permission: 'granted' | 'denied' | 'prompt' | 'unsupported';
  hasDeviceToken: boolean;
  serverUrl: string;
  missingServerUrl: boolean;
  serverReachable: boolean;
  fcmEnabled: boolean;
  registeredDevices: number;
  issue: string | null;
}

function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,120}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const id = `dev_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    return id;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

async function parseJsonApiResponse<T>(resp: Response): Promise<{ ok: boolean; data: T | null; issue: string | null }> {
  const ctype = (resp.headers.get('content-type') || '').toLowerCase();
  if (!ctype.includes('application/json')) {
    return {
      ok: false,
      data: null,
      issue:
        resp.status === 404
          ? 'Push server URL returned 404 (not published yet). Publish the app and update VITE_SERVER_URL.'
          : 'Push server returned a login/HTML page instead of API JSON. Publish the app and use the public Cloud Run URL in VITE_SERVER_URL.',
    };
  }
  const data = (await resp.json().catch(() => null)) as T | null;
  if (!resp.ok) {
    return {
      ok: false,
      data,
      issue: `Push server error (HTTP ${resp.status}).`,
    };
  }
  return { ok: true, data, issue: null };
}

async function syncTokenToBackendAndFirestore(token: string): Promise<void> {
  if (!token || !currentUserUid) return;
  const deviceId = getOrCreateDeviceId();
  cachedDeviceToken = token;
  lastRegistrationError = null;
  try {
    window.localStorage.setItem(LAST_TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage quota errors
  }

  // 1. Register on Rocket server (supports BOTH Google Sign-In and username/password accounts)
  if (!isMissingNativeServerUrl) {
    try {
      const idToken = await getIdTokenOrNull(false);
      if (idToken) {
        const resp = await fetch(apiUrl('/api/push/register'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            deviceId,
            token,
            platform: Capacitor.getPlatform() === 'ios' ? 'ios' : 'android',
          }),
        });
        const parsed = await parseJsonApiResponse<{ ok?: boolean }>(resp);
        lastBackendReachableError = parsed.issue;
      }
    } catch {
      lastBackendReachableError = 'Could not reach Rocket push server.';
    }
  }

  // 2. Also mirror to Firestore users/{uid}/pushTokens/{deviceId} when emailVerified matches rules
  const fbUser = auth.currentUser;
  if (fbUser && fbUser.uid === currentUserUid && fbUser.emailVerified) {
    const platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android';
    void setDoc(doc(db, 'users', fbUser.uid, 'pushTokens', deviceId), {
      token,
      platform,
      updatedAt: serverTimestamp(),
      preferences: {
        messages: true,
        calls: true,
        social: true,
      },
    }).catch(() => undefined);
  }
}

async function ensureAndroidChannels(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;
  try {
    await PushNotifications.createChannel({
      id: PUSH_CHANNEL_MESSAGES,
      name: 'Messages',
      description: 'Direct and group chat messages',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#7052FF',
    });
    await PushNotifications.createChannel({
      id: PUSH_CHANNEL_CALLS,
      name: 'Incoming Calls',
      description: 'Voice and video call alerts and missed calls',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#10B981',
    });
  } catch {
    // older Android versions do not require notification channels
  }
}

function handleNotificationDataAction(data: Record<string, unknown>): void {
  const handlers = currentHandlers;
  if (!handlers) return;
  const type = typeof data.type === 'string' ? data.type : '';

  if (type === 'chat') {
    const chatId = typeof data.chatId === 'string' ? data.chatId : '';
    if (!chatId) return;
    const isGroup = data.isGroup === true || data.isGroup === '1' || data.isGroup === 'true';
    handlers.onOpenChat({
      chatId,
      isGroup,
      senderUid: typeof data.senderUid === 'string' ? data.senderUid : undefined,
      senderName: typeof data.senderName === 'string' ? data.senderName : undefined,
    });
    return;
  }

  if (type === 'call') {
    const callId = typeof data.callId === 'string' ? data.callId : '';
    if (!callId) return;
    const peerUid = typeof data.callerUid === 'string' ? data.callerUid : '';
    const peerName =
      typeof data.callerName === 'string' && data.callerName.trim()
        ? data.callerName.trim()
        : 'Friend';
    const rawPhoto = typeof data.callerPhotoUrl === 'string' ? data.callerPhotoUrl : '';
    const peerPhotoUrl = rawPhoto.startsWith('https://') ? rawPhoto : null;
    const kind: DirectCallKind = data.kind === 'video' ? 'video' : 'voice';

    // Missed call notification opens the chat thread directly instead of answering overlay
    if (data.subtype === 'missed') {
      const chatId = typeof data.chatId === 'string' ? data.chatId : '';
      if (chatId) {
        handlers.onOpenChat({ chatId, isGroup: false, senderUid: peerUid, senderName: peerName });
      }
      return;
    }

    const rawAction =
      data.rocketCallAction === 'answer' || data.rocketCallAction === 'decline'
        ? data.rocketCallAction
        : undefined;

    handlers.onOpenIncomingCall({
      callId,
      kind,
      peerUid,
      peerName,
      peerPhotoUrl,
      autoAction: rawAction,
    });
  }
}

function handleNativeCallActionPayload(payload: NativeCallActionPayload): void {
  const handlers = currentHandlers;
  if (!handlers) return;
  handlers.onOpenIncomingCall({
    callId: payload.callId,
    kind: payload.kind,
    peerUid: payload.callerUid,
    peerName: payload.callerName,
    peerPhotoUrl: payload.callerPhotoUrl,
    autoAction: payload.action === 'answer' || payload.action === 'decline' ? payload.action : undefined,
  });
}

export function consumeNativePendingChatAction(): PushChatPayload | null {
  if (typeof window === 'undefined') return null;
  const raw = window.RocketNativeCall?.consumePendingChatAction?.();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Omit<Partial<PushChatPayload>, 'isGroup'> & {
      isGroup?: boolean | string;
    };
    const chatId = typeof parsed.chatId === 'string' ? parsed.chatId.trim() : '';
    if (!chatId) return null;
    const isGroup =
      parsed.isGroup === true || parsed.isGroup === '1' || parsed.isGroup === 'true';
    return {
      chatId,
      isGroup,
      senderUid: typeof parsed.senderUid === 'string' ? parsed.senderUid : undefined,
      senderName: typeof parsed.senderName === 'string' ? parsed.senderName : undefined,
    };
  } catch {
    return null;
  }
}

export function clearNativeChatNotification(chatId: string): void {
  if (typeof window === 'undefined' || !chatId) return;
  try {
    window.RocketNativeCall?.clearChatNotification?.(chatId);
  } catch {
    // ignore native bridge errors
  }
}

export function setPushHandlers(handlers: PushHandlers | null): void {
  currentHandlers = handlers;
  if (handlers) {
    const pendingCall = consumeNativePendingCallAction();
    if (pendingCall) {
      handleNativeCallActionPayload(pendingCall);
    }
    const pendingChat = consumeNativePendingChatAction();
    if (pendingChat) {
      handlers.onOpenChat(pendingChat);
    }
  }
}

export async function initPushNotifications(uid: string): Promise<void> {
  currentUserUid = uid;

  // Web/PWA fallback: silently check/request browser notifications only if already prompted or on user action
  if (!Capacitor.isNativePlatform()) {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      // Do not spam auto-prompt inside iframes; wait for explicit permission or allow silently if granted
    }
    return;
  }

  try {
    await ensureAndroidChannels();

    if (!listenersAttached) {
      listenersAttached = true;

      await PushNotifications.addListener('registration', (token: Token) => {
        if (token?.value) {
          void syncTokenToBackendAndFirestore(token.value);
        }
      });

      await PushNotifications.addListener('registrationError', (err) => {
        lastRegistrationError =
          err?.error || 'FCM device registration failed. Check google-services.json in APK.';
      });

      await PushNotifications.addListener(
        'pushNotificationReceived',
        (notification: PushNotificationSchema) => {
          const handlers = currentHandlers;
          if (!handlers) return;
          const data = (notification.data || {}) as Record<string, unknown>;
          if (data.type === 'chat') {
            const chatId = typeof data.chatId === 'string' ? data.chatId : '';
            const isGroup = data.isGroup === true || data.isGroup === '1' || data.isGroup === 'true';
            const active = handlers.getActiveChat();
            if (active && chatId && active.id === chatId && active.isGroup === isGroup) {
              return;
            }
            const hidden =
              data.hidden === '1' || data.hidden === true || getHideNotificationContentLocal();
            const senderUid = typeof data.senderUid === 'string' ? data.senderUid : '';
            const senderName =
              typeof data.senderName === 'string' && data.senderName.trim()
                ? data.senderName.trim()
                : notification.title || 'New message';
            const chatTitle = typeof data.chatTitle === 'string' ? data.chatTitle : '';
            const preview =
              typeof data.preview === 'string' && data.preview.trim()
                ? data.preview.trim()
                : notification.body || 'New message';
            if (chatId && handlers.onIncomingMessagePush) {
              handlers.onIncomingMessagePush({
                chatId,
                isGroup,
                senderUid,
                senderName,
                chatTitle,
                preview,
                hidden,
              });
              return;
            }
          }
          if (data.type === 'call' && data.subtype !== 'missed') {
            handleNotificationDataAction(data);
            return;
          }
          if (getHideNotificationContentLocal()) {
            handlers.onForegroundToast('Rocket: Content hidden');
            return;
          }
          const title = notification.title || '';
          const body = notification.body || '';
          const text = title && body ? `${title}: ${body}` : title || body;
          if (text) handlers.onForegroundToast(text);
        },
      );

      await PushNotifications.addListener(
        'pushNotificationActionPerformed',
        (action: ActionPerformed) => {
          const data = (action.notification?.data || {}) as Record<string, unknown>;
          handleNotificationDataAction(data);
        },
      );

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && currentUserUid && cachedDeviceToken) {
          void syncTokenToBackendAndFirestore(cachedDeviceToken);
        }
      });

      window.addEventListener('rocket-call-action', (evt: Event) => {
        const detail = (evt as CustomEvent<NativeCallActionPayload>).detail;
        if (detail && detail.callId) {
          handleNativeCallActionPayload(detail);
        }
      });

      window.addEventListener('rocket-chat-action', (evt: Event) => {
        const detail = (
          evt as CustomEvent<Omit<PushChatPayload, 'isGroup'> & { isGroup?: boolean | string }>
        ).detail;
        const handlers = currentHandlers;
        if (!handlers || !detail?.chatId) return;
        const isGroup =
          detail.isGroup === true || detail.isGroup === '1' || detail.isGroup === 'true';
        handlers.onOpenChat({
          chatId: detail.chatId,
          isGroup,
          senderUid: typeof detail.senderUid === 'string' ? detail.senderUid : undefined,
          senderName: typeof detail.senderName === 'string' ? detail.senderName : undefined,
        });
      });
    }

    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') return;

    await PushNotifications.register();

    // If we already have a cached token from an earlier registration event, sync it immediately
    const stored =
      cachedDeviceToken ||
      (() => {
        try {
          return window.localStorage.getItem(LAST_TOKEN_STORAGE_KEY);
        } catch {
          return null;
        }
      })();
    if (stored) {
      void syncTokenToBackendAndFirestore(stored);
    }
  } catch {
    // Native push plugin unavailable or misconfigured — fail gracefully without breaking app
  }
}

export async function requestNotificationPermission(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (Capacitor.isNativePlatform()) {
    try {
      await ensureAndroidChannels();
      const perm = await PushNotifications.requestPermissions();
      if (perm.receive === 'granted') {
        await PushNotifications.register();
        return 'granted';
      }
      return 'denied';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const res = await Notification.requestPermission();
    return res === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

export async function unregisterPushNotifications(): Promise<void> {
  const deviceId = getOrCreateDeviceId();
  cachedDeviceToken = null;
  currentUserUid = null;
  if (!isMissingNativeServerUrl) {
    try {
      const idToken = await getIdTokenOrNull(false);
      if (idToken) {
        await fetch(apiUrl('/api/push/unregister'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ deviceId }),
        });
      }
    } catch {
      // ignore sign-out cleanup network failures
    }
  }
}

export function notifyServerOfMessage(input: {
  chatId: string;
  isGroup: boolean;
  recipientIds: string[];
  senderName: string;
  chatTitle?: string;
  preview: string;
  isCallLog?: boolean;
}): void {
  if (isMissingNativeServerUrl || input.isCallLog) return;
  const targets = Array.from(new Set(input.recipientIds.filter(Boolean))).slice(0, 30);
  if (targets.length === 0) return;

  void (async () => {
    try {
      const idToken = await getIdTokenOrNull(false);
      if (!idToken) return;
      await fetch(apiUrl('/api/push/message'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chatId: input.chatId,
          isGroup: input.isGroup,
          recipientIds: targets,
          senderName: input.senderName.slice(0, 60),
          chatTitle: (input.chatTitle || '').slice(0, 80),
          preview: input.preview.slice(0, 180),
        }),
      });
    } catch {
      // fire-and-forget notification trigger
    }
  })();
}

export function notifyServerOfCall(input: {
  callId: string;
  calleeUid: string;
  kind: DirectCallKind;
  callerName: string;
  callerPhotoUrl?: string | null;
}): void {
  if (isMissingNativeServerUrl || !input.callId || !input.calleeUid) return;
  void (async () => {
    try {
      const idToken = await getIdTokenOrNull(false);
      if (!idToken) return;
      await fetch(apiUrl('/api/push/call'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          callId: input.callId,
          calleeUid: input.calleeUid,
          kind: input.kind,
          callerName: input.callerName.slice(0, 60),
          callerPhotoUrl: input.callerPhotoUrl || '',
        }),
      });
    } catch {
      // fire-and-forget call push trigger
    }
  })();
}

export async function checkPushDiagnostics(): Promise<PushDiagnostics> {
  const isNative = Capacitor.isNativePlatform();
  let permission: PushDiagnostics['permission'] = 'unsupported';

  if (isNative) {
    try {
      const perm = await PushNotifications.checkPermissions();
      permission =
        perm.receive === 'granted'
          ? 'granted'
          : perm.receive === 'denied'
            ? 'denied'
            : 'prompt';
    } catch {
      permission = 'unsupported';
    }
  } else if (typeof window !== 'undefined' && 'Notification' in window) {
    permission =
      Notification.permission === 'granted'
        ? 'granted'
        : Notification.permission === 'denied'
          ? 'denied'
          : 'prompt';
  }

  let savedToken = cachedDeviceToken;
  if (!savedToken) {
    try {
      savedToken = window.localStorage.getItem(LAST_TOKEN_STORAGE_KEY);
    } catch {
      savedToken = null;
    }
  }

  if (isMissingNativeServerUrl) {
    return {
      isNative,
      permission,
      hasDeviceToken: Boolean(savedToken),
      serverUrl: SERVER_URL,
      missingServerUrl: true,
      serverReachable: false,
      fcmEnabled: false,
      registeredDevices: 0,
      issue: 'APK was built without VITE_SERVER_URL. Publish the backend and set VITE_SERVER_URL in GitHub Secrets.',
    };
  }

  let serverReachable = false;
  let fcmEnabled = false;
  let registeredDevices = 0;
  let issue: string | null = lastRegistrationError || lastBackendReachableError;

  try {
    const idToken = await getIdTokenOrNull(false);
    if (idToken) {
      const resp = await fetch(apiUrl('/api/push/status'), {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const parsed = await parseJsonApiResponse<{
        enabled?: boolean;
        registeredDevices?: number;
      }>(resp);
      if (parsed.ok && parsed.data) {
        serverReachable = true;
        fcmEnabled = Boolean(parsed.data.enabled);
        registeredDevices =
          typeof parsed.data.registeredDevices === 'number' ? parsed.data.registeredDevices : 0;
        if (!fcmEnabled) {
          issue = 'FIREBASE_SERVICE_ACCOUNT_JSON is not active on the server yet.';
        } else if (isNative && registeredDevices === 0 && !savedToken) {
          issue =
            lastRegistrationError ||
            'Waiting for Android FCM token (ensure notifications are Allowed and APK has google-services.json).';
        } else {
          issue = null;
        }
      } else {
        issue = parsed.issue;
      }
    }
  } catch {
    issue = 'Cannot reach Rocket server. Check internet or published VITE_SERVER_URL.';
  }

  return {
    isNative,
    permission,
    hasDeviceToken: Boolean(savedToken),
    serverUrl: SERVER_URL || (typeof window !== 'undefined' ? window.location.origin : ''),
    missingServerUrl: false,
    serverReachable,
    fcmEnabled,
    registeredDevices,
    issue,
  };
}

export async function sendTestPushNotification(
  delayMs = 3000,
): Promise<{ ok: boolean; message: string }> {
  if (isMissingNativeServerUrl) {
    return {
      ok: false,
      message: 'APK has no public VITE_SERVER_URL configured yet.',
    };
  }
  const idToken = await getIdTokenOrNull(false);
  if (!idToken) {
    return { ok: false, message: 'Sign in first to test notifications.' };
  }
  try {
    const resp = await fetch(apiUrl('/api/push/test'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ delayMs }),
    });
    const parsed = await parseJsonApiResponse<{
      ok?: boolean;
      sent?: number;
      reason?: string;
    }>(resp);
    if (!parsed.ok || !parsed.data) {
      return { ok: false, message: parsed.issue || 'Push server unavailable.' };
    }
    if (parsed.data.ok && (parsed.data.sent || 0) > 0) {
      return { ok: true, message: 'Test push sent! Check your phone notification shade.' };
    }
    if (parsed.data.reason === 'fcm_not_configured') {
      return { ok: false, message: 'Server is missing FIREBASE_SERVICE_ACCOUNT_JSON.' };
    }
    if (parsed.data.reason === 'no_device_token') {
      return {
        ok: false,
        message: 'No Android FCM device token registered for this account yet.',
      };
    }
    return {
      ok: false,
      message: 'FCM could not deliver to this device token yet.',
    };
  } catch {
    return { ok: false, message: 'Network error reaching Rocket push server.' };
  }
}

export function showWebNotification(
  title: string,
  body: string,
  onClick?: () => void,
): void {
  if (Capacitor.isNativePlatform()) return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible') return;
  try {
    const hide = getHideNotificationContentLocal();
    const n = new Notification(hide ? 'Rocket' : title, {
      body: hide ? 'Content hidden' : body,
      icon: '/pwa-192x192.png',
    });
    if (onClick) {
      n.onclick = () => {
        window.focus();
        n.close();
        onClick();
      };
    }
  } catch {
    // ignore environments where direct Notification constructor is blocked
  }
}
