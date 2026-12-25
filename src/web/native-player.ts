interface NativePlayerBridge {
  isSupported?: () => boolean;
  openPlayer?: (
    url: string,
    title: string,
    authToken: string,
    startMs: number,
    isPlaying: boolean,
    playbackRate: number,
    canControl: boolean,
  ) => void;
  syncState?: (isPlaying: boolean, currentMs: number, playbackRate: number) => void;
  closePlayer?: () => void;
}

export interface NativePlayerEvent {
  type: 'play' | 'pause' | 'seek' | 'rate' | 'closed' | 'error';
  currentTimeSec: number;
  playbackRate: number;
  isPlaying: boolean;
  error?: string;
}

type WindowWithPlayerBridge = Window & {
  RocketNativePlayer?: NativePlayerBridge;
};

function getPlayerBridge(): NativePlayerBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as WindowWithPlayerBridge).RocketNativePlayer;
  if (!bridge || typeof bridge.openPlayer !== 'function') return null;
  return bridge;
}

export function isNativePlayerSupported(): boolean {
  const bridge = getPlayerBridge();
  if (!bridge) return false;
  if (typeof bridge.isSupported === 'function') {
    try {
      return Boolean(bridge.isSupported());
    } catch {
      return false;
    }
  }
  return true;
}

export function openNativePlayer(opts: {
  url: string;
  title?: string;
  authToken?: string | null;
  startSec?: number;
  isPlaying?: boolean;
  playbackRate?: number;
  canControl?: boolean;
}): boolean {
  const bridge = getPlayerBridge();
  if (!bridge?.openPlayer || !opts.url) return false;
  try {
    const startMs = Math.max(0, Math.round((opts.startSec || 0) * 1000));
    const rate = Number.isFinite(opts.playbackRate) && (opts.playbackRate || 0) > 0 ? opts.playbackRate! : 1;
    bridge.openPlayer(
      opts.url,
      opts.title || 'Rocket Player',
      opts.authToken || '',
      startMs,
      Boolean(opts.isPlaying),
      rate,
      opts.canControl !== false,
    );
    return true;
  } catch {
    return false;
  }
}

export function syncNativePlayer(state: {
  isPlaying: boolean;
  currentTimeSec: number;
  playbackRate: number;
}): void {
  const bridge = getPlayerBridge();
  if (!bridge?.syncState) return;
  try {
    const currentMs = Math.max(0, Math.round((state.currentTimeSec || 0) * 1000));
    bridge.syncState(Boolean(state.isPlaying), currentMs, state.playbackRate || 1);
  } catch {
    // ignore if player activity is closed
  }
}

export function closeNativePlayer(): void {
  const bridge = getPlayerBridge();
  if (!bridge?.closePlayer) return;
  try {
    bridge.closePlayer();
  } catch {
    // ignore
  }
}

export function subscribeNativePlayerEvents(cb: (event: NativePlayerEvent) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<Record<string, unknown>>).detail;
    if (!detail || typeof detail.type !== 'string') return;
    const type = detail.type;
    if (
      type !== 'play' &&
      type !== 'pause' &&
      type !== 'seek' &&
      type !== 'rate' &&
      type !== 'closed' &&
      type !== 'error'
    ) {
      return;
    }
    const rawMs = typeof detail.positionMs === 'number' ? detail.positionMs : 0;
    const rate = typeof detail.playbackRate === 'number' && detail.playbackRate > 0 ? detail.playbackRate : 1;
    cb({
      type,
      currentTimeSec: Math.max(0, rawMs / 1000),
      playbackRate: rate,
      isPlaying: Boolean(detail.isPlaying),
      error: typeof detail.error === 'string' ? detail.error : undefined,
    });
  };
  window.addEventListener('rocket-native-player-event', handler);
  return () => window.removeEventListener('rocket-native-player-event', handler);
}
