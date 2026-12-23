interface NativeScreenBridge {
  isSupported?: () => boolean;
  startScreenShare?: () => void;
  stopScreenShare?: () => void;
  ackFrame?: () => void;
}

type WindowWithScreenBridge = Window & {
  RocketNativeScreen?: NativeScreenBridge;
  __rocketOnNativeScreenStarted?: () => void;
  __rocketOnNativeScreenFrame?: (base64Jpeg: string, width?: number, height?: number) => void;
  __rocketOnNativeScreenStopped?: (reason?: string) => void;
  __rocketOnNativeScreenError?: (message?: string) => void;
};

export interface NativeScreenShareSession {
  stream: MediaStream;
  stop: () => void;
}

export function isNativeScreenShareSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as WindowWithScreenBridge).RocketNativeScreen;
  if (!bridge || typeof bridge.startScreenShare !== 'function') return false;
  if (typeof bridge.isSupported === 'function') {
    try {
      return Boolean(bridge.isSupported());
    } catch {
      return false;
    }
  }
  return true;
}

export function canCaptureScreen(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function') {
    return true;
  }
  return isNativeScreenShareSupported();
}

function getScreenBridge(): NativeScreenBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as WindowWithScreenBridge).RocketNativeScreen;
  if (!bridge || typeof bridge.startScreenShare !== 'function') return null;
  return bridge;
}

export async function startNativeScreenShare(opts: {
  onStopped: (reason?: string) => void;
}): Promise<NativeScreenShareSession> {
  const bridge = getScreenBridge();
  if (!bridge?.startScreenShare) {
    throw new Error('Native screen sharing is unavailable on this device.');
  }

  const win = window as WindowWithScreenBridge;
  const canvas = document.createElement('canvas');
  canvas.width = 540;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('Canvas streaming is unavailable in this WebView.');
  }

  // Paint an initial frame so WebRTC always receives a live video track immediately
  ctx.fillStyle = '#080B14';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Starting screen share...', canvas.width / 2, canvas.height / 2);

  let active = true;
  let decoding = false;
  let keepAliveTimer: number | null = null;
  let lastDrawAt = 0;

  const stream = canvas.captureStream(12);

  const drawFrame = (base64Jpeg: string, width?: number, height?: number) => {
    if (!active || !base64Jpeg || decoding) {
      bridge.ackFrame?.();
      return;
    }
    decoding = true;
    const img = new Image();
    img.onload = () => {
      try {
        if (!active) return;
        const targetW = width && width > 0 ? width : img.naturalWidth || canvas.width;
        const targetH = height && height > 0 ? height : img.naturalHeight || canvas.height;
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        lastDrawAt = Date.now();
      } finally {
        decoding = false;
        bridge.ackFrame?.();
      }
    };
    img.onerror = () => {
      decoding = false;
      bridge.ackFrame?.();
    };
    img.src = `data:image/jpeg;base64,${base64Jpeg}`;
  };

  const cleanupCallbacks = () => {
    if (keepAliveTimer !== null) {
      window.clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
    if (win.__rocketOnNativeScreenFrame === drawFrame) {
      delete win.__rocketOnNativeScreenFrame;
    }
    delete win.__rocketOnNativeScreenStarted;
    delete win.__rocketOnNativeScreenStopped;
    delete win.__rocketOnNativeScreenError;
  };

  const stopInternal = (notifyNative: boolean, reason?: string) => {
    if (!active) return;
    active = false;
    cleanupCallbacks();
    for (const track of stream.getTracks()) {
      track.stop();
    }
    if (notifyNative) {
      try {
        bridge.stopScreenShare?.();
      } catch {
        // ignore
      }
    }
    opts.onStopped(reason);
  };

  // Wait for user to approve Android's MediaProjection permission dialog
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      stopInternal(true);
      reject(new Error('Screen share permission timed out.'));
    }, 60_000);

    win.__rocketOnNativeScreenStarted = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      win.__rocketOnNativeScreenFrame = drawFrame;
      // Keep canvas frame clock ticking gently on static screens so WebRTC doesn't freeze on some decoders
      keepAliveTimer = window.setInterval(() => {
        if (!active || Date.now() - lastDrawAt < 1200) return;
        ctx.fillStyle = 'rgba(0,0,0,0.004)';
        ctx.fillRect(0, 0, 1, 1);
      }, 1500);
      resolve();
    };

    win.__rocketOnNativeScreenError = (message?: string) => {
      if (settled) {
        stopInternal(false, message || 'Screen share stopped');
        return;
      }
      settled = true;
      window.clearTimeout(timeout);
      stopInternal(false);
      reject(new Error(message || 'Screen share cancelled'));
    };

    win.__rocketOnNativeScreenStopped = (reason?: string) => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timeout);
        stopInternal(false);
        reject(new Error(reason || 'Screen share cancelled'));
        return;
      }
      stopInternal(false, reason);
    };

    try {
      bridge.startScreenShare?.();
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timeout);
        stopInternal(false);
        reject(err instanceof Error ? err : new Error('Could not start screen sharing.'));
      }
    }
  });

  return {
    stream,
    stop: () => stopInternal(true),
  };
}
