export type CallAudioRoute = 'earpiece' | 'speaker' | 'bluetooth' | 'wired';

export interface CallAudioRouteState {
  route: CallAudioRoute;
  available: CallAudioRoute[];
  bluetoothName?: string | null;
  nativeSupported: boolean;
}

interface NativeAudioBridge {
  enterCallAudioMode?: (preferSpeaker: boolean) => string | void;
  exitCallAudioMode?: () => void;
  setCallAudioRoute?: (route: string) => string | void;
  getCallAudioRouteState?: () => string | null;
}

type WindowWithAudioBridge = Window & {
  RocketNativeCall?: NativeAudioBridge;
};

type AudioElementWithSinkId = HTMLMediaElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

const ALL_ROUTES: CallAudioRoute[] = ['bluetooth', 'wired', 'speaker', 'earpiece'];

function getNativeBridge(): NativeAudioBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as WindowWithAudioBridge).RocketNativeCall;
  if (!bridge || typeof bridge.setCallAudioRoute !== 'function') return null;
  return bridge;
}

export function isNativeCallAudioRoutingSupported(): boolean {
  return Boolean(getNativeBridge());
}

function normalizeRoute(raw: unknown, fallback: CallAudioRoute = 'earpiece'): CallAudioRoute {
  if (raw === 'bluetooth' || raw === 'wired' || raw === 'speaker' || raw === 'earpiece') {
    return raw;
  }
  return fallback;
}

function parseNativeState(raw: string | void | null, fallbackRoute: CallAudioRoute): CallAudioRouteState {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as {
        route?: string;
        available?: string[];
        bluetoothName?: string | null;
      };
      const available = Array.isArray(parsed.available)
        ? ALL_ROUTES.filter((r) => parsed.available!.includes(r))
        : [];
      const uniqueAvailable: CallAudioRoute[] =
        available.length > 0 ? available : ['earpiece', 'speaker'];
      const route = normalizeRoute(
        parsed.route,
        uniqueAvailable.includes(fallbackRoute) ? fallbackRoute : uniqueAvailable[0],
      );
      return {
        route,
        available: uniqueAvailable,
        bluetoothName: typeof parsed.bluetoothName === 'string' && parsed.bluetoothName.trim()
          ? parsed.bluetoothName.trim()
          : null,
        nativeSupported: true,
      };
    } catch {
      // fall through to default
    }
  }
  return {
    route: fallbackRoute,
    available: ['earpiece', 'speaker'],
    bluetoothName: null,
    nativeSupported: true,
  };
}

export function enterNativeCallAudio(preferSpeaker: boolean): CallAudioRouteState {
  const fallback: CallAudioRoute = preferSpeaker ? 'speaker' : 'earpiece';
  const bridge = getNativeBridge();
  if (!bridge?.enterCallAudioMode) {
    return {
      route: fallback,
      available: ['earpiece', 'speaker'],
      bluetoothName: null,
      nativeSupported: false,
    };
  }
  try {
    const raw = bridge.enterCallAudioMode(preferSpeaker);
    return parseNativeState(raw, fallback);
  } catch {
    return {
      route: fallback,
      available: ['earpiece', 'speaker'],
      bluetoothName: null,
      nativeSupported: true,
    };
  }
}

export function exitNativeCallAudio(): void {
  const bridge = getNativeBridge();
  if (!bridge?.exitCallAudioMode) return;
  try {
    bridge.exitCallAudioMode();
  } catch {
    // ignore
  }
}

export function getNativeCallAudioState(fallbackRoute: CallAudioRoute = 'earpiece'): CallAudioRouteState {
  const bridge = getNativeBridge();
  if (!bridge?.getCallAudioRouteState) {
    return {
      route: fallbackRoute,
      available: ['earpiece', 'speaker'],
      bluetoothName: null,
      nativeSupported: false,
    };
  }
  try {
    const raw = bridge.getCallAudioRouteState();
    return parseNativeState(raw, fallbackRoute);
  } catch {
    return {
      route: fallbackRoute,
      available: ['earpiece', 'speaker'],
      bluetoothName: null,
      nativeSupported: true,
    };
  }
}

export function applyNativeCallAudioRoute(route: CallAudioRoute): CallAudioRouteState {
  const bridge = getNativeBridge();
  if (!bridge?.setCallAudioRoute) {
    return {
      route,
      available: ['earpiece', 'speaker'],
      bluetoothName: null,
      nativeSupported: false,
    };
  }
  try {
    const raw = bridge.setCallAudioRoute(route);
    return parseNativeState(raw, route);
  } catch {
    return {
      route,
      available: ['earpiece', 'speaker'],
      bluetoothName: null,
      nativeSupported: true,
    };
  }
}

export function subscribeNativeCallAudioRoute(
  listener: (state: CallAudioRouteState) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onChange = (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown>>).detail;
    if (!detail || typeof detail !== 'object') return;
    listener(parseNativeState(JSON.stringify(detail), 'earpiece'));
  };
  window.addEventListener('rocket-audio-route-change', onChange);
  return () => {
    window.removeEventListener('rocket-audio-route-change', onChange);
  };
}

/**
 * Best-effort audio output routing for desktop/mobile browsers that support HTMLMediaElement.setSinkId.
 */
export async function applyWebAudioOutputRoute(
  audioEl: HTMLMediaElement | null,
  route: CallAudioRoute,
): Promise<boolean> {
  if (!audioEl) return false;
  const sinkEl = audioEl as AudioElementWithSinkId;
  if (typeof sinkEl.setSinkId !== 'function' || !navigator.mediaDevices?.enumerateDevices) {
    return false;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === 'audiooutput');
    if (outputs.length === 0) return false;

    const match = (() => {
      if (route === 'bluetooth') {
        return outputs.find((d) => /bluetooth|airpods|buds|headset|wireless|bt\b/i.test(d.label));
      }
      if (route === 'wired') {
        return outputs.find((d) => /wired|headphone|usb audio|aux|3\.5/i.test(d.label));
      }
      if (route === 'speaker') {
        return (
          outputs.find((d) => /speaker/i.test(d.label)) ||
          outputs.find((d) => d.deviceId === 'default') ||
          outputs[0]
        );
      }
      return (
        outputs.find((d) => /earpiece|handset|receiver|communications/i.test(d.label)) ||
        outputs.find((d) => d.deviceId === 'communications') ||
        outputs.find((d) => d.deviceId === 'default') ||
        outputs[0]
      );
    })();

    if (!match) return false;
    await sinkEl.setSinkId(match.deviceId);
    return true;
  } catch {
    return false;
  }
}

export async function detectWebAudioRoutes(): Promise<CallAudioRoute[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return ['earpiece', 'speaker'];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === 'audiooutput');
    const available: CallAudioRoute[] = ['speaker', 'earpiece'];
    if (outputs.some((d) => /bluetooth|airpods|buds|headset|wireless|bt\b/i.test(d.label))) {
      available.unshift('bluetooth');
    }
    if (outputs.some((d) => /wired|headphone|usb audio|aux|3\.5/i.test(d.label))) {
      available.splice(available.includes('bluetooth') ? 1 : 0, 0, 'wired');
    }
    return available;
  } catch {
    return ['earpiece', 'speaker'];
  }
}
