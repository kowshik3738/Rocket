import { Capacitor } from '@capacitor/core';
import {
  PushNotifications,
  type ActionPerformed,
  type PushNotificationSchema,
  type Token,
} from '@capacitor/push-notifications';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { apiUrl, isMissingNativeServerUrl } from './config';
import { auth, db, getIdTokenOrNull } from './firebase';
import type { DirectCallKind } from './types';

export const PUSH_CHANNEL_MESSAGES = 'messages';
export const PUSH_CHANNEL_CALLS = 'calls';

const DEVICE_ID_STORAGE_KEY = 'rocket_push_device_id_v1';
const LAST_TOKEN_STORAGE_KEY = 'rocket_push_last_token_v1';

export interface PushChatPayload {
  chatId: string;
  isGroup: boolean;
  senderUid?: string;
  senderName?: string;
}

export interface PushIncomingCallPayload {
  callId: string;
  kind: DirectCallKind;
  peerUid: string;
  peerName: string;
  peerPhotoUrl: string | null;
}

export interface PushHandlers {
  getActiveChat: () => { id: string; isGroup: boolean } | null;
  onOpenChat: (payload: PushChatPayload) => void;
  onOpenIncomingCall: (payload: PushIncomingCallPayload) => void;
  onForegroundToast: (message: string) => void;
}

let listenersAttached = false;
let currentHandlers: PushHandlers | null = null;
let currentUserUid: string | null = null;
let cachedDeviceToken: string | null = null;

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

async function syncTokenToBackendAndFirestore(token: string): Promise<void> {
  if (!token || !currentUserUid) return;
  const deviceId = getOrCreateDeviceId();
  cachedDeviceToken = token;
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
        await fetch(apiUrl('/api/push/register'), {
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
      }
    } catch {
      // ignore transient network failures; next foreground/login retries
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

    handlers.onOpenIncomingCall({
      callId,
      kind,
      peerUid,
      peerName,
      peerPhotoUrl,
    });
  }
}

export function setPushHandlers(handlers: PushHandlers | null): void {
  currentHandlers = handlers;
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

      await PushNotifications.addListener('registrationError', () => {
        // Fails gracefully if google-services.json isn't configured yet
      });

      await PushNotifications.addListener(
        'pushNotificationReceived',
        (notification: PushNotificationSchema) => {
          const handlers = currentHandlers;
          if (!handlers) return;
          const data = (notification.data || {}) as Record<string, unknown>;
          if (data.type === 'chat') {
            const active = handlers.getActiveChat();
            if (active && typeof data.chatId === 'string' && active.id === data.chatId) {
              return;
            }
          }
          if (data.type === 'call' && data.subtype !== 'missed') {
            handleNotificationDataAction(data);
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
    const n = new Notification(title, {
      body,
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
