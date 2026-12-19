import React, { useState } from 'react';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from './usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-white cursor-pointer'
            : 'w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left cursor-pointer transition-colors'
        }
        style={
          compact
            ? { backgroundColor: 'var(--rk-accent)' }
            : {
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-accent)',
              }
        }
      >
        {compact ? (
          <>
            <Download size={13} /> Install App
          </>
        ) : (
          <>
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--rk-text)' }}>
                <Smartphone size={15} style={{ color: 'var(--rk-accent)' }} />
                Install Rocket App
              </div>
              <p className="text-[11px]" style={{ color: 'var(--rk-text-secondary)' }}>
                Add Rocket to your home screen for a full-screen app experience.
              </p>
            </div>
            <span
              className="px-3 py-1.5 rounded-full text-xs font-bold text-white shrink-0"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Install
            </span>
          </>
        )}
      </button>
    );
  }

  // iOS Safari (or fallback manual install guide inside Settings)
  if (isIOS || !compact) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={
            compact
              ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border cursor-pointer'
              : 'w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left cursor-pointer'
          }
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
            color: 'var(--rk-text)',
          }}
        >
          {compact ? (
            <>
              <Download size={13} /> Install
            </>
          ) : (
            <>
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--rk-text)' }}>
                  <Smartphone size={15} style={{ color: 'var(--rk-accent)' }} />
                  Install Rocket App
                </div>
                <p className="text-[11px]" style={{ color: 'var(--rk-text-secondary)' }}>
                  {isIOS
                    ? 'Add Rocket to your iPhone or iPad home screen.'
                    : 'Install Rocket from your browser menu onto your device.'}
                </p>
              </div>
              <Download size={16} style={{ color: 'var(--rk-text-secondary)' }} className="shrink-0" />
            </>
          )}
        </button>

        {showGuide ? (
          <div className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div
              className="w-full max-w-sm rounded-2xl border p-5 space-y-4 shadow-2xl"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold" style={{ color: 'var(--rk-text)' }}>
                  {isIOS ? 'Install on iPhone / iPad' : 'Install Rocket'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text-secondary)',
                  }}
                >
                  <X size={16} />
                </button>
              </div>
              {isIOS ? (
                <div className="text-xs leading-relaxed space-y-2" style={{ color: 'var(--rk-text-secondary)' }}>
                  <p className="flex items-center gap-2">
                    <span className="font-bold text-white">1.</span> Tap the <Share size={13} className="inline text-[#38BDF8]" /> <strong>Share</strong> button in Safari.
                  </p>
                  <p>
                    <span className="font-bold text-white">2.</span> Scroll down and tap <strong>Add to Home Screen</strong>.
                  </p>
                </div>
              ) : (
                <div className="text-xs leading-relaxed space-y-2" style={{ color: 'var(--rk-text-secondary)' }}>
                  <p>
                    <span className="font-bold text-white">1.</span> Open your browser menu (<strong>⋮</strong> in Chrome/Edge).
                  </p>
                  <p>
                    <span className="font-bold text-white">2.</span> Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 rounded-full text-xs font-bold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                Got it
              </button>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[65] flex items-center gap-2 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-lg">
      <WifiOff size={13} />
      Offline mode — cached data shown
    </div>
  );
}
