interface NativeSecurityBridge {
  isSupported?: () => boolean;
  setSecureScreen?: (enabled: boolean) => void;
}

type WindowWithSecurityBridge = Window & {
  RocketNativeSecurity?: NativeSecurityBridge;
};

function getSecurityBridge(): NativeSecurityBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as WindowWithSecurityBridge).RocketNativeSecurity;
  return bridge || null;
}

export function isNativeSecureScreenSupported(): boolean {
  const bridge = getSecurityBridge();
  if (!bridge || typeof bridge.setSecureScreen !== 'function') return false;
  if (typeof bridge.isSupported === 'function') {
    try {
      return Boolean(bridge.isSupported());
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Enables/disables Android OS-level FLAG_SECURE so screenshots, screen recordings,
 * and Recents thumbnails are blocked while viewing sensitive media (e.g., View-Once).
 * No-op on standard web browsers.
 */
export function setNativeSecureScreen(enabled: boolean): boolean {
  const bridge = getSecurityBridge();
  if (!bridge || typeof bridge.setSecureScreen !== 'function') return false;
  try {
    bridge.setSecureScreen(Boolean(enabled));
    return true;
  } catch {
    return false;
  }
}
