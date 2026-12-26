import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Delete, Lock, Mail, RefreshCw, ShieldCheck, Unlock, X } from 'lucide-react';
import {
  APP_LOCK_ADMIN_EMAIL,
  checkAdminAppLockReset,
  getAppLockConfig,
  getAppLockLockoutSeconds,
  PinLength,
  requestAdminAppLockReset,
  setAppLockPin,
  verifyAppLockPin,
} from '../app-lock';

export type AppLockMode = 'unlock' | 'setup' | 'change' | 'disable';

const KEYPAD_ROWS: Array<Array<string | 'left' | 'delete'>> = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['left', '0', 'delete'],
];

function tapHaptic(kind: 'tap' | 'error' | 'success') {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    if (kind === 'tap') navigator.vibrate(10);
    else if (kind === 'error') navigator.vibrate([35, 35, 35]);
    else navigator.vibrate([15, 25, 20]);
  } catch {
    // ignore unsupported vibration API
  }
}

export function AppLockScreen({
  mode,
  userName,
  username,
  onSuccess,
  onCancel,
  onAdminReset,
}: {
  mode: AppLockMode;
  userName?: string;
  username?: string;
  onSuccess: (info?: { pinLength?: PinLength }) => void;
  onCancel?: () => void;
  onAdminReset?: () => void;
}) {
  const existingCfg = getAppLockConfig();
  const initialPinLen: PinLength =
    mode === 'setup' ? 4 : existingCfg?.pinLength === 6 ? 6 : 4;

  // Step state:
  // - unlock:   'verify'
  // - disable:  'verify_disable'
  // - setup:    'create' -> 'confirm'
  // - change:   'verify_current' -> 'create' -> 'confirm'
  const [step, setStep] = useState<
    'verify' | 'verify_disable' | 'verify_current' | 'create' | 'confirm'
  >(
    mode === 'unlock'
      ? 'verify'
      : mode === 'disable'
        ? 'verify_disable'
        : mode === 'change'
          ? 'verify_current'
          : 'create',
  );

  const [pinLength, setPinLength] = useState<PinLength>(initialPinLen);
  const [digits, setDigits] = useState('');
  const [draftPin, setDraftPin] = useState('');
  const [errorText, setErrorText] = useState('');
  const [shakeTick, setShakeTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [unlockedFlash, setUnlockedFlash] = useState(false);
  const [lockoutSec, setLockoutSec] = useState(() =>
    mode === 'unlock' || mode === 'disable' || mode === 'change'
      ? getAppLockLockoutSeconds()
      : 0,
  );
  const [showForgotSheet, setShowForgotSheet] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState('');
  const processingRef = useRef(false);

  const checkRemoteReset = useCallback(
    async (manual = false) => {
      if (mode !== 'unlock') return;
      if (manual) {
        setResetBusy(true);
        setResetNotice('');
      }
      try {
        const res = await checkAdminAppLockReset();
        if (res.wasReset) {
          tapHaptic('success');
          setUnlockedFlash(true);
          window.setTimeout(() => {
            if (onAdminReset) onAdminReset();
            else onSuccess();
          }, 280);
          return;
        }
        if (res.resetRequested) setResetRequested(true);
        if (manual) {
          setResetNotice('App Lock is still active. Please wait for the app admin to reset it.');
        }
      } finally {
        if (manual) setResetBusy(false);
      }
    },
    [mode, onAdminReset, onSuccess],
  );

  // Check if the app admin remotely cleared this user's lock when the lock screen opens or regains focus
  useEffect(() => {
    if (mode !== 'unlock') return;
    void checkRemoteReset(false);
    const onFocus = () => {
      if (document.visibilityState === 'visible') void checkRemoteReset(false);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [checkRemoteReset, mode]);

  // Live cooldown countdown
  useEffect(() => {
    if (lockoutSec <= 0) return;
    const id = window.setInterval(() => {
      const next = getAppLockLockoutSeconds();
      setLockoutSec(next);
      if (next <= 0) setErrorText('');
    }, 500);
    return () => window.clearInterval(id);
  }, [lockoutSec]);

  const activeLength: PinLength =
    step === 'verify' || step === 'verify_disable' || step === 'verify_current'
      ? existingCfg?.pinLength === 6
        ? 6
        : 4
      : pinLength;

  const triggerError = useCallback((msg: string) => {
    tapHaptic('error');
    setErrorText(msg);
    setShakeTick((n) => n + 1);
    setDigits('');
  }, []);

  const finishSuccess = useCallback(
    (info?: { pinLength?: PinLength }) => {
      tapHaptic('success');
      setUnlockedFlash(true);
      window.setTimeout(() => {
        onSuccess(info);
      }, 280);
    },
    [onSuccess],
  );

  const submitPin = useCallback(
    async (entered: string) => {
      if (processingRef.current) return;
      processingRef.current = true;
      setBusy(true);
      try {
        if (step === 'verify' || step === 'verify_disable' || step === 'verify_current') {
          const result = await verifyAppLockPin(entered);
          if (!result.ok) {
            if (result.lockoutSeconds && result.lockoutSeconds > 0) {
              setLockoutSec(result.lockoutSeconds);
              triggerError(`Too many attempts. Wait ${result.lockoutSeconds}s`);
            } else {
              triggerError(
                typeof result.remainingAttempts === 'number'
                  ? `Incorrect passcode · ${result.remainingAttempts} left`
                  : 'Incorrect passcode',
              );
            }
            return;
          }
          setErrorText('');
          if (step === 'verify' || step === 'verify_disable') {
            finishSuccess();
          } else {
            // change -> move to choosing new PIN
            setDigits('');
            setStep('create');
          }
          return;
        }

        if (step === 'create') {
          setDraftPin(entered);
          setDigits('');
          setErrorText('');
          setStep('confirm');
          return;
        }

        if (step === 'confirm') {
          if (entered !== draftPin) {
            triggerError("Passcodes didn't match. Try again.");
            setDraftPin('');
            setStep('create');
            return;
          }
          await setAppLockPin(entered, pinLength);
          finishSuccess({ pinLength });
        }
      } finally {
        setBusy(false);
        processingRef.current = false;
      }
    },
    [draftPin, finishSuccess, pinLength, step, triggerError],
  );

  const handleDigit = useCallback(
    (d: string) => {
      if (busy || unlockedFlash || lockoutSec > 0 || showForgotSheet) return;
      if (digits.length >= activeLength) return;
      tapHaptic('tap');
      setErrorText('');
      const next = digits + d;
      setDigits(next);
      if (next.length === activeLength) {
        window.setTimeout(() => {
          void submitPin(next);
        }, 90);
      }
    },
    [activeLength, busy, digits, lockoutSec, showForgotSheet, submitPin, unlockedFlash],
  );

  const handleDelete = useCallback(() => {
    if (busy || unlockedFlash || showForgotSheet) return;
    if (!digits.length) return;
    tapHaptic('tap');
    setDigits((prev) => prev.slice(0, -1));
    setErrorText('');
  }, [busy, digits.length, showForgotSheet, unlockedFlash]);

  const handleSwitchLength = (nextLen: PinLength) => {
    if (busy || unlockedFlash || step !== 'create' || nextLen === pinLength) return;
    tapHaptic('tap');
    setPinLength(nextLen);
    setDigits('');
    setDraftPin('');
    setErrorText('');
  };

  // Physical keyboard support for desktop & tablets
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showForgotSheet) {
        if (e.key === 'Escape') setShowForgotSheet(false);
        return;
      }
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleDelete();
      } else if (e.key === 'Escape' && onCancel && mode !== 'unlock') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDelete, handleDigit, mode, onCancel, showForgotSheet]);

  const heading =
    unlockedFlash
      ? step === 'confirm'
        ? 'Passcode set'
        : step === 'verify_disable'
          ? 'App Lock off'
          : 'Unlocked'
      : step === 'verify'
        ? 'Enter passcode'
        : step === 'verify_disable'
          ? 'Turn off App Lock'
          : step === 'verify_current'
            ? 'Current passcode'
            : step === 'create'
              ? mode === 'change'
                ? 'New passcode'
                : 'Create passcode'
              : 'Confirm passcode';

  const subtitle =
    unlockedFlash
      ? 'Welcome back to your orbit'
      : lockoutSec > 0
        ? `Locked for ${lockoutSec}s due to failed attempts`
        : errorText
          ? errorText
          : step === 'verify'
            ? userName
              ? `Locked for ${userName}`
              : 'Enter your PIN to unlock Rocket'
            : step === 'verify_disable'
              ? 'Verify your current PIN to disable lock'
              : step === 'verify_current'
                ? 'Enter your existing PIN to continue'
                : step === 'create'
                  ? `Choose a ${pinLength}-digit PIN to protect Rocket`
                  : `Re-enter your ${pinLength}-digit PIN`;

  const isError = Boolean(errorText || lockoutSec > 0) && !unlockedFlash;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      className="fixed inset-0 z-[120] flex flex-col items-center justify-between px-6 select-none overflow-hidden animate-rocket-lock-in"
      style={{
        backgroundColor: 'var(--rk-bg)',
        paddingTop: 'calc(2.5rem + env(safe-area-inset-top, 0px))',
        paddingBottom: 'calc(2rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      {/* Subtle Ambient Aura */}
      <div
        className="pointer-events-none fixed -top-24 left-1/2 -translate-x-1/2 w-[420px] h-[340px] rounded-full blur-[95px] opacity-30"
        style={{
          background: unlockedFlash
            ? 'radial-gradient(circle, #10B981 0%, transparent 70%)'
            : isError
              ? 'radial-gradient(circle, #EF4444 0%, transparent 70%)'
              : 'radial-gradient(circle, #7052FF 0%, transparent 70%)',
          transition: 'background 320ms ease',
        }}
      />
      <div
        className="pointer-events-none fixed -bottom-32 -right-24 w-[320px] h-[320px] rounded-full blur-[100px] opacity-20"
        style={{
          background: 'radial-gradient(circle, #38BDF8 0%, transparent 70%)',
        }}
      />

      {/* Top Bar (Close button for settings modals; minimal brand mark for unlock) */}
      <div className="relative z-10 w-full max-w-[360px] flex items-center justify-between min-h-[32px]">
        <div className="w-9" />
        <div
          className="text-[10px] font-bold uppercase tracking-[0.28em]"
          style={{ color: 'var(--rk-text-muted)' }}
        >
          Rocket
        </div>
        {onCancel && mode !== 'unlock' ? (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
            style={{ color: 'var(--rk-text-secondary)' }}
          >
            <X size={20} />
          </button>
        ) : (
          <div className="w-9" />
        )}
      </div>

      {/* Center Emblem + Title + PIN Dots */}
      <div className="relative z-10 w-full max-w-[360px] flex flex-col items-center text-center my-auto pt-2 pb-4">
        <div
          className="relative mb-6 w-[68px] h-[68px] rounded-[24px] flex items-center justify-center border shadow-2xl transition-all duration-300"
          style={{
            background: unlockedFlash
              ? 'linear-gradient(145deg, rgba(16,185,129,0.22), rgba(16,185,129,0.06))'
              : isError
                ? 'linear-gradient(145deg, rgba(239,68,68,0.2), rgba(239,68,68,0.06))'
                : 'linear-gradient(145deg, rgba(112,82,255,0.24), rgba(56,189,248,0.06))',
            borderColor: unlockedFlash
              ? 'rgba(16,185,129,0.45)'
              : isError
                ? 'rgba(239,68,68,0.45)'
                : 'rgba(112,82,255,0.38)',
            boxShadow: unlockedFlash
              ? '0 18px 42px rgba(16, 185, 129, 0.24)'
              : isError
                ? '0 18px 42px rgba(239, 68, 68, 0.2)'
                : '0 18px 42px rgba(112, 82, 255, 0.22)',
          }}
        >
          {unlockedFlash ? (
            step === 'confirm' ? (
              <ShieldCheck size={30} style={{ color: '#10B981' }} strokeWidth={2} />
            ) : (
              <Unlock size={28} style={{ color: '#10B981' }} strokeWidth={2} />
            )
          ) : (
            <Lock
              size={27}
              strokeWidth={1.9}
              style={{ color: isError ? '#EF4444' : 'var(--rk-text)' }}
            />
          )}
        </div>

        <h1
          className="text-[22px] font-semibold tracking-tight"
          style={{ color: 'var(--rk-text)' }}
        >
          {heading}
        </h1>

        <p
          className="mt-1.5 text-xs min-h-[18px] transition-colors duration-200 px-3"
          style={{
            color: unlockedFlash
              ? '#10B981'
              : isError
                ? '#F87171'
                : 'var(--rk-text-secondary)',
          }}
        >
          {subtitle}
        </p>

        {/* Classy 4 / 6 Digit Segmented Selector during setup/change */}
        {step === 'create' ? (
          <div
            className="mt-5 inline-flex items-center p-1 rounded-full border"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            {([4, 6] as PinLength[]).map((len) => {
              const active = pinLength === len;
              return (
                <button
                  key={len}
                  type="button"
                  onClick={() => handleSwitchLength(len)}
                  className="px-4 py-1.5 rounded-full text-[11px] font-semibold tracking-wide transition-all cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--rk-accent)' : 'transparent',
                    color: active ? '#FFFFFF' : 'var(--rk-text-secondary)',
                  }}
                >
                  {len} digits
                </button>
              );
            })}
          </div>
        ) : (
          <div className="h-[38px]" />
        )}

        {/* Luminous Dot Indicators */}
        <div
          key={shakeTick}
          className={`mt-6 flex items-center justify-center ${
            activeLength === 6 ? 'gap-4' : 'gap-5'
          } ${shakeTick > 0 && isError ? 'animate-rocket-pin-shake' : ''}`}
          aria-label={`${digits.length} of ${activeLength} digits entered`}
        >
          {Array.from({ length: activeLength }).map((_, idx) => {
            const filled = unlockedFlash || idx < digits.length;
            return (
              <span
                key={idx}
                className={`relative flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-all duration-150 ${
                  filled ? 'animate-rocket-dot-pop' : ''
                }`}
                style={{
                  borderColor: unlockedFlash
                    ? '#10B981'
                    : isError
                      ? 'rgba(239, 68, 68, 0.55)'
                      : filled
                        ? 'var(--rk-accent)'
                        : 'var(--rk-text-muted)',
                  backgroundColor: unlockedFlash
                    ? '#10B981'
                    : filled
                      ? 'var(--rk-accent)'
                      : 'transparent',
                  boxShadow: unlockedFlash
                    ? '0 0 14px rgba(16, 185, 129, 0.7)'
                    : filled
                      ? '0 0 14px rgba(112, 82, 255, 0.65)'
                      : 'none',
                }}
              />
            );
          })}
        </div>
      </div>

      {/* Refined Circular Glass Keypad */}
      <div className="relative z-10 w-full max-w-[300px] space-y-4">
        {KEYPAD_ROWS.map((row, rowIdx) => (
          <div key={rowIdx} className="grid grid-cols-3 gap-x-5 items-center justify-items-center">
            {row.map((key) => {
              if (key === 'left') {
                if (mode === 'unlock') {
                  return (
                    <button
                      key="left"
                      type="button"
                      onClick={() => {
                        setResetNotice('');
                        setShowForgotSheet(true);
                      }}
                      className="w-[72px] h-[72px] rounded-full flex items-center justify-center text-[11px] font-semibold tracking-wide cursor-pointer transition-opacity hover:opacity-80 active:opacity-60"
                      style={{ color: 'var(--rk-text-secondary)' }}
                    >
                      Forgot?
                    </button>
                  );
                }
                if (step === 'confirm') {
                  return (
                    <button
                      key="left"
                      type="button"
                      onClick={() => {
                        setDigits('');
                        setDraftPin('');
                        setErrorText('');
                        setStep('create');
                      }}
                      className="w-[72px] h-[72px] rounded-full flex items-center justify-center text-[11px] font-semibold tracking-wide cursor-pointer transition-opacity hover:opacity-80"
                      style={{ color: 'var(--rk-text-secondary)' }}
                    >
                      Back
                    </button>
                  );
                }
                return <div key="left" className="w-[72px] h-[72px]" />;
              }

              if (key === 'delete') {
                return (
                  <button
                    key="delete"
                    type="button"
                    onClick={handleDelete}
                    disabled={digits.length === 0 || busy || unlockedFlash}
                    aria-label="Delete digit"
                    className="w-[72px] h-[72px] rounded-full flex items-center justify-center cursor-pointer transition-all active:scale-90 disabled:opacity-25"
                    style={{ color: 'var(--rk-text-secondary)' }}
                  >
                    <Delete size={22} strokeWidth={1.8} />
                  </button>
                );
              }

              return (
                <button
                  key={key}
                  type="button"
                  disabled={busy || unlockedFlash || lockoutSec > 0}
                  onClick={() => handleDigit(key)}
                  className="w-[72px] h-[72px] rounded-full border flex items-center justify-center text-[28px] font-light tabular-nums cursor-pointer backdrop-blur-md transition-all duration-100 active:scale-92 disabled:opacity-35 hover:border-[rgba(112,82,255,0.4)] active:bg-[rgba(112,82,255,0.22)]"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--rk-surface) 78%, transparent)',
                    borderColor: 'var(--rk-border)',
                    color: 'var(--rk-text)',
                    boxShadow: '0 6px 20px rgba(0, 0, 0, 0.14)',
                  }}
                >
                  {key}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/* Tiny Footer Indicator */}
      <div className="relative z-10 h-6 mt-3 flex items-center justify-center">
        {unlockedFlash ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#10B981]">
            <Check size={13} strokeWidth={2.5} /> Verified
          </span>
        ) : null}
      </div>

      {/* Forgot Passcode — Contact App Admin (No Sign-Out Bypass) */}
      {showForgotSheet ? (
        <div
          className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-sm flex items-center justify-center p-5"
          onClick={() => setShowForgotSheet(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[336px] rounded-3xl border p-5 space-y-4 shadow-2xl"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border)',
            }}
          >
            <div className="space-y-1.5 text-center">
              <div
                className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center mb-2"
                style={{ backgroundColor: 'rgba(112, 82, 255, 0.16)', color: 'var(--rk-accent)' }}
              >
                <Mail size={20} />
              </div>
              <h2 className="text-base font-bold" style={{ color: 'var(--rk-text)' }}>
                Forgot passcode?
              </h2>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                Please contact the app admin to reset your App Lock.
              </p>
              <div
                className="mt-2 inline-block px-3 py-1.5 rounded-xl text-[11px] font-semibold border select-all"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text)',
                }}
              >
                {APP_LOCK_ADMIN_EMAIL}
              </div>
            </div>

            {resetNotice ? (
              <p className="text-[11px] text-center leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                {resetNotice}
              </p>
            ) : null}

            <div className="space-y-2">
              {resetRequested ? (
                <div
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-center border"
                  style={{
                    backgroundColor: 'rgba(16, 185, 129, 0.12)',
                    borderColor: 'rgba(16, 185, 129, 0.35)',
                    color: '#10B981',
                  }}
                >
                  Reset request sent to admin
                </div>
              ) : (
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => {
                    void (async () => {
                      setResetBusy(true);
                      setResetNotice('');
                      const res = await requestAdminAppLockReset({
                        displayName: userName,
                        username,
                      });
                      setResetBusy(false);
                      if (res.ok) {
                        setResetRequested(true);
                        setResetNotice('Your request has been flagged for the app admin.');
                      } else {
                        setResetNotice(res.error || 'Could not send request. Please contact the admin.');
                      }
                    })();
                  }}
                  className="w-full py-2.5 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-60 transition-opacity"
                  style={{ backgroundColor: 'var(--rk-accent)' }}
                >
                  {resetBusy ? 'Sending request...' : 'Request admin reset'}
                </button>
              )}

              <button
                type="button"
                disabled={resetBusy}
                onClick={() => void checkRemoteReset(true)}
                className="w-full py-2.5 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                style={{
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                  backgroundColor: 'var(--rk-surface-secondary)',
                }}
              >
                <RefreshCw size={12} className={resetBusy ? 'animate-spin' : ''} />
                Check if admin reset
              </button>

              <button
                type="button"
                onClick={() => setShowForgotSheet(false)}
                className="w-full py-2 rounded-xl text-xs font-semibold cursor-pointer"
                style={{ color: 'var(--rk-text-secondary)' }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
