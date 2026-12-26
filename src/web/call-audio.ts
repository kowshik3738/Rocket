import { Capacitor } from '@capacitor/core';

export interface NativeCallActionPayload {
  action: 'answer' | 'decline' | 'open';
  callId: string;
  kind: 'voice' | 'video';
  callerUid: string;
  callerName: string;
  callerPhotoUrl: string | null;
}

interface RocketNativeCallBridge {
  startRinging?: (callId: string, callerName: string, kind: string) => void;
  stopRinging?: () => void;
  silence?: () => void;
  consumePendingCallAction?: () => string | null;
  consumePendingChatAction?: () => string | null;
  clearChatNotification?: (chatId: string) => void;
  setCallPipActive?: (active: boolean, isVideo: boolean) => void;
}

declare global {
  interface Window {
    RocketNativeCall?: RocketNativeCallBridge;
  }
}

let audioCtx: AudioContext | null = null;
let incomingToneTimer: number | null = null;
let incomingVibrateTimer: number | null = null;
let outgoingToneTimer: number | null = null;
let currentIncomingCallId: string | null = null;
let incomingSilenced = false;
const silenceListeners = new Set<(silenced: boolean) => void>();

function notifySilenceListeners() {
  for (const cb of silenceListeners) {
    try {
      cb(incomingSilenced);
    } catch {
      // ignore listener errors
    }
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

function playToneBurst(frequencies: number[], startOffsetSec: number, durationSec: number, gainPeak: number) {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const startAt = ctx.currentTime + startOffsetSec;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, startAt);
    masterGain.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.025);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);
    masterGain.connect(ctx.destination);

    for (const freq of frequencies) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startAt);
      osc.connect(masterGain);
      osc.start(startAt);
      osc.stop(startAt + durationSec + 0.02);
    }
  } catch {
    // ignore WebAudio autoplay restrictions until user interacts
  }
}

function playIncomingChime() {
  if (incomingSilenced) return;
  // Soft modern double-chime ringtone pattern
  playToneBurst([523.25, 659.25], 0, 0.35, 0.14);
  playToneBurst([659.25, 783.99], 0.38, 0.45, 0.14);
}

function playOutgoingRingback() {
  playToneBurst([440, 480], 0, 0.9, 0.05);
}

function stopWebTimers() {
  if (incomingToneTimer !== null) {
    window.clearInterval(incomingToneTimer);
    incomingToneTimer = null;
  }
  if (incomingVibrateTimer !== null) {
    window.clearInterval(incomingVibrateTimer);
    incomingVibrateTimer = null;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

export function subscribeIncomingSilence(cb: (silenced: boolean) => void): () => void {
  silenceListeners.add(cb);
  cb(incomingSilenced);
  return () => {
    silenceListeners.delete(cb);
  };
}

export function startIncomingCallAlert(callId: string, callerName: string, kind: 'voice' | 'video'): void {
  if (currentIncomingCallId === callId) return;
  stopIncomingCallAlert();
  currentIncomingCallId = callId;
  incomingSilenced = false;
  notifySilenceListeners();

  const nativeBridge = typeof window !== 'undefined' ? window.RocketNativeCall : undefined;
  if (Capacitor.isNativePlatform() && nativeBridge?.startRinging) {
    try {
      nativeBridge.startRinging(callId, callerName, kind);
      return;
    } catch {
      // fall back to web audio + vibration below
    }
  }

  playIncomingChime();
  incomingToneTimer = window.setInterval(() => {
    playIncomingChime();
  }, 2200);

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const pulse = () => {
      if (incomingSilenced) return;
      try {
        navigator.vibrate([800, 600, 800, 600]);
      } catch {
        // ignore vibration permission blocks
      }
    };
    pulse();
    incomingVibrateTimer = window.setInterval(pulse, 2900);
  }
}

export function silenceIncomingCallAlert(): void {
  if (!currentIncomingCallId && !(typeof window !== 'undefined' && window.RocketNativeCall)) {
    return;
  }
  if (incomingSilenced) return;
  incomingSilenced = true;
  notifySilenceListeners();
  stopWebTimers();

  const nativeBridge = typeof window !== 'undefined' ? window.RocketNativeCall : undefined;
  if (nativeBridge?.silence) {
    try {
      nativeBridge.silence();
    } catch {
      // ignore
    }
  }
}

export function stopIncomingCallAlert(): void {
  currentIncomingCallId = null;
  incomingSilenced = false;
  notifySilenceListeners();
  stopWebTimers();

  const nativeBridge = typeof window !== 'undefined' ? window.RocketNativeCall : undefined;
  if (nativeBridge?.stopRinging) {
    try {
      nativeBridge.stopRinging();
    } catch {
      // ignore
    }
  }
}

export function startOutgoingRingback(): void {
  stopOutgoingRingback();
  playOutgoingRingback();
  outgoingToneTimer = window.setInterval(() => {
    playOutgoingRingback();
  }, 3400);
}

export function stopOutgoingRingback(): void {
  if (outgoingToneTimer !== null) {
    window.clearInterval(outgoingToneTimer);
    outgoingToneTimer = null;
  }
}

export function consumeNativePendingCallAction(): NativeCallActionPayload | null {
  if (typeof window === 'undefined') return null;
  const raw = window.RocketNativeCall?.consumePendingCallAction?.();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<NativeCallActionPayload>;
    if (!parsed.callId) return null;
    const action =
      parsed.action === 'answer' || parsed.action === 'decline' ? parsed.action : 'open';
    return {
      action,
      callId: String(parsed.callId),
      kind: parsed.kind === 'video' ? 'video' : 'voice',
      callerUid: String(parsed.callerUid || ''),
      callerName: String(parsed.callerName || 'Friend'),
      callerPhotoUrl:
        typeof parsed.callerPhotoUrl === 'string' && parsed.callerPhotoUrl.startsWith('https://')
          ? parsed.callerPhotoUrl
          : null,
    };
  } catch {
    return null;
  }
}

let lastMessageChimeAt = 0;

export function playMessageNotificationChime(): void {
  const now = Date.now();
  if (now - lastMessageChimeAt < 1200) return;
  lastMessageChimeAt = now;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([35, 30, 35]);
    }
  } catch {
    // ignore vibration errors
  }

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const t0 = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.08, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(660, t0);
    osc1.frequency.setValueAtTime(880, t0 + 0.09);
    osc1.connect(gain);
    osc1.start(t0);
    osc1.stop(t0 + 0.36);
  } catch {
    // ignore audio autoplay restrictions
  }
}
