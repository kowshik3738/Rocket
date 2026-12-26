interface NativePlayerBridge {
  isInlineSupported?: () => boolean;
  mountInline?: (
    url: string,
    authToken: string,
    startMs: number,
    isPlaying: boolean,
    playbackRate: number,
  ) => void;
  updateBounds?: (x: number, y: number, width: number, height: number, visible: boolean) => void;
  syncInline?: (isPlaying: boolean, currentMs: number, playbackRate: number, forceSeek: boolean) => void;
  selectAudioTrack?: (groupIndex: number, trackIndex: number) => void;
  selectSubtitleTrack?: (groupIndex: number, trackIndex: number) => void;
  setMuted?: (muted: boolean) => void;
  setFullscreen?: (fullscreen: boolean) => void;
  destroyInline?: () => void;
  silentRefreshDriveToken?: (scopesCsv: string) => void;
}

export interface NativeInlineTrack {
  groupIndex: number;
  trackIndex: number;
  language: string;
  title: string;
  codec: string;
  channels?: number;
  label: string;
  selected: boolean;
}

export type NativeInlineEvent =
  | {
      type: 'state';
      positionSec: number;
      durationSec: number;
      isPlaying: boolean;
      isBuffering: boolean;
      playbackRate: number;
    }
  | {
      type: 'tracks';
      audioTracks: NativeInlineTrack[];
      subtitleTracks: NativeInlineTrack[];
    }
  | {
      type: 'ended';
      positionSec: number;
      durationSec: number;
    }
  | {
      type: 'error';
      error: string;
      httpStatus?: number;
    };

type WindowWithPlayerBridge = Window & {
  RocketNativePlayer?: NativePlayerBridge;
};

function getPlayerBridge(): NativePlayerBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as WindowWithPlayerBridge).RocketNativePlayer;
  return bridge || null;
}

export function isInlineNativePlayerSupported(): boolean {
  const bridge = getPlayerBridge();
  if (!bridge || typeof bridge.mountInline !== 'function') return false;
  if (typeof bridge.isInlineSupported === 'function') {
    try {
      return Boolean(bridge.isInlineSupported());
    } catch {
      return false;
    }
  }
  return false;
}

export function mountInlinePlayer(opts: {
  url: string;
  authToken?: string | null;
  startSec?: number;
  isPlaying?: boolean;
  playbackRate?: number;
}): boolean {
  const bridge = getPlayerBridge();
  if (!bridge?.mountInline || !opts.url) return false;
  try {
    const startMs = Math.max(0, Math.round((opts.startSec || 0) * 1000));
    const rate =
      Number.isFinite(opts.playbackRate) && (opts.playbackRate || 0) > 0 ? opts.playbackRate! : 1;
    bridge.mountInline(opts.url, opts.authToken || '', startMs, Boolean(opts.isPlaying), rate);
    return true;
  } catch {
    return false;
  }
}

export function updateInlinePlayerBounds(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
  visible: boolean;
}): void {
  const bridge = getPlayerBridge();
  if (!bridge?.updateBounds) return;
  try {
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
    const x = Math.round(rect.left * dpr);
    const y = Math.round(rect.top * dpr);
    const w = Math.max(0, Math.round(rect.width * dpr));
    const h = Math.max(0, Math.round(rect.height * dpr));
    bridge.updateBounds(x, y, w, h, Boolean(rect.visible && w > 0 && h > 0));
  } catch {
    // ignore
  }
}

export function syncInlinePlayer(opts: {
  isPlaying: boolean;
  currentTimeSec: number;
  playbackRate: number;
  forceSeek?: boolean;
}): void {
  const bridge = getPlayerBridge();
  if (!bridge?.syncInline) return;
  try {
    const currentMs = Math.max(0, Math.round((opts.currentTimeSec || 0) * 1000));
    const rate =
      Number.isFinite(opts.playbackRate) && opts.playbackRate > 0 ? opts.playbackRate : 1;
    bridge.syncInline(Boolean(opts.isPlaying), currentMs, rate, Boolean(opts.forceSeek));
  } catch {
    // ignore
  }
}

export function selectInlineAudioTrack(groupIndex: number, trackIndex: number): void {
  const bridge = getPlayerBridge();
  if (!bridge?.selectAudioTrack) return;
  try {
    bridge.selectAudioTrack(groupIndex, trackIndex);
  } catch {
    // ignore
  }
}

export function selectInlineSubtitleTrack(groupIndex: number, trackIndex: number): void {
  const bridge = getPlayerBridge();
  if (!bridge?.selectSubtitleTrack) return;
  try {
    bridge.selectSubtitleTrack(groupIndex, trackIndex);
  } catch {
    // ignore
  }
}

export function setInlinePlayerMuted(muted: boolean): void {
  const bridge = getPlayerBridge();
  if (!bridge?.setMuted) return;
  try {
    bridge.setMuted(Boolean(muted));
  } catch {
    // ignore
  }
}

export function setInlinePlayerFullscreen(fullscreen: boolean): void {
  const bridge = getPlayerBridge();
  if (!bridge?.setFullscreen) return;
  try {
    bridge.setFullscreen(Boolean(fullscreen));
  } catch {
    // ignore
  }
}

export function destroyInlinePlayer(): void {
  const bridge = getPlayerBridge();
  if (!bridge?.destroyInline) return;
  try {
    bridge.destroyInline();
  } catch {
    // ignore
  }
}

export function canSilentRefreshNativeDriveToken(): boolean {
  const bridge = getPlayerBridge();
  return Boolean(bridge && typeof bridge.silentRefreshDriveToken === 'function');
}

export function requestSilentNativeDriveToken(
  scopes: string[],
  timeoutMs = 10_000,
): Promise<{ ok: true; accessToken: string } | { ok: false; needsInteractive: boolean }> {
  const bridge = getPlayerBridge();
  if (!bridge || typeof bridge.silentRefreshDriveToken !== 'function') {
    return Promise.resolve({ ok: false, needsInteractive: true });
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { ok: true; accessToken: string } | { ok: false; needsInteractive: boolean }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('rocket-drive-token-event', handler);
      resolve(res);
    };
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<Record<string, unknown>>).detail;
      if (!detail) return;
      if (detail.ok && typeof detail.accessToken === 'string' && detail.accessToken.length >= 20) {
        finish({ ok: true, accessToken: detail.accessToken });
      } else {
        finish({ ok: false, needsInteractive: Boolean(detail.needsInteractive) });
      }
    };
    const timer = window.setTimeout(() => {
      finish({ ok: false, needsInteractive: true });
    }, timeoutMs);
    window.addEventListener('rocket-drive-token-event', handler);
    try {
      bridge.silentRefreshDriveToken!(scopes.join(','));
    } catch {
      finish({ ok: false, needsInteractive: true });
    }
  });
}

function parseTrackArray(raw: unknown): NativeInlineTrack[] {
  if (!Array.isArray(raw)) return [];
  const out: NativeInlineTrack[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const groupIndex = typeof rec.groupIndex === 'number' ? rec.groupIndex : -1;
    const trackIndex = typeof rec.trackIndex === 'number' ? rec.trackIndex : -1;
    if (groupIndex < 0 || trackIndex < 0) continue;
    out.push({
      groupIndex,
      trackIndex,
      language: typeof rec.language === 'string' ? rec.language : '',
      title: typeof rec.title === 'string' ? rec.title : '',
      codec: typeof rec.codec === 'string' ? rec.codec : '',
      channels: typeof rec.channels === 'number' ? rec.channels : undefined,
      label: typeof rec.label === 'string' && rec.label ? rec.label : `Track ${out.length + 1}`,
      selected: Boolean(rec.selected),
    });
  }
  return out;
}

export function subscribeNativeInlineEvents(cb: (event: NativeInlineEvent) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<Record<string, unknown>>).detail;
    if (!detail || typeof detail.type !== 'string') return;
    if (detail.type === 'state') {
      const posMs = typeof detail.positionMs === 'number' ? detail.positionMs : 0;
      const durMs = typeof detail.durationMs === 'number' ? detail.durationMs : 0;
      const rate = typeof detail.playbackRate === 'number' && detail.playbackRate > 0 ? detail.playbackRate : 1;
      cb({
        type: 'state',
        positionSec: Math.max(0, posMs / 1000),
        durationSec: Math.max(0, durMs / 1000),
        isPlaying: Boolean(detail.isPlaying),
        isBuffering: Boolean(detail.isBuffering),
        playbackRate: rate,
      });
    } else if (detail.type === 'tracks') {
      cb({
        type: 'tracks',
        audioTracks: parseTrackArray(detail.audioTracks),
        subtitleTracks: parseTrackArray(detail.subtitleTracks),
      });
    } else if (detail.type === 'ended') {
      const posMs = typeof detail.positionMs === 'number' ? detail.positionMs : 0;
      const durMs = typeof detail.durationMs === 'number' ? detail.durationMs : 0;
      cb({
        type: 'ended',
        positionSec: Math.max(0, posMs / 1000),
        durationSec: Math.max(0, durMs / 1000),
      });
    } else if (detail.type === 'error') {
      cb({
        type: 'error',
        error: typeof detail.error === 'string' && detail.error ? detail.error : 'Could not play this video.',
        httpStatus: typeof detail.httpStatus === 'number' && detail.httpStatus > 0 ? detail.httpStatus : undefined,
      });
    }
  };
  window.addEventListener('rocket-inline-player-event', handler);
  return () => window.removeEventListener('rocket-inline-player-event', handler);
}
