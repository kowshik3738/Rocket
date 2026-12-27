import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Film,
  Globe,
  HardDrive,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { useRocket } from '../store';
import { requestPasswordReset } from '../admin-api';
import { apiUrl } from '../config';
import { AccountPrivacy } from '../types';
import { RocketBrand } from '../components/ui';
import {
  AUTH_PROVIDERS_CONSOLE_URL,
  isValidUsernameFormat,
  normalizeUsername,
} from '../firebase';

function isValidRealEmailInput(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  if (clean.length < 5 || clean.length > 254 || clean.endsWith('@users.rocket.app')) return false;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    clean,
  );
}

export function AuthScreen() {
  const {
    needsProfileSetup,
    pendingAuthUser,
    signInWithCredentials,
    signUpWithCredentials,
    signInWithGoogle,
    completeProfileSetup,
    signOut,
  } = useRocket();

  const [tab, setTab] = useState<'signin' | 'signup'>('signin');
  const [signupStep, setSignupStep] = useState<'details' | 'otp'>('details');

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Sign-up / onboarding fields
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState(pendingAuthUser?.displayName || '');
  const [username, setUsername] = useState(() =>
    pendingAuthUser?.email ? normalizeUsername(pendingAuthUser.email.split('@')[0]) : '',
  );
  const [accountPrivacy, setAccountPrivacy] = useState<AccountPrivacy>('public');

  // OTP state
  const [otpCode, setOtpCode] = useState('');
  const [resendSeconds, setResendSeconds] = useState(0);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [showPasswordProviderHelp, setShowPasswordProviderHelp] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotIdentifier, setForgotIdentifier] = useState('');

  // Sync Google profile defaults whenever a brand-new Google user lands on onboarding
  useEffect(() => {
    if (needsProfileSetup && pendingAuthUser) {
      setDisplayName(pendingAuthUser.displayName || '');
      setUsername(
        pendingAuthUser.email ? normalizeUsername(pendingAuthUser.email.split('@')[0]) : '',
      );
      setPassword('');
      setConfirmPassword('');
      setError('');
      setInfoMsg('');
    }
  }, [needsProfileSetup, pendingAuthUser?.uid]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const t = window.setTimeout(() => setResendSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [resendSeconds]);

  const handleAuthError = (err: unknown) => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const msg = err instanceof Error ? err.message : String(err);

    if (code === 'auth/operation-not-allowed' || msg.includes('PASSWORD_LOGIN_DISABLED')) {
      setShowPasswordProviderHelp(true);
      setError(
        'Email/Password sign-in is currently turned off in your Firebase project. Enable it in Firebase Console (1 click below), or continue with Google right now.',
      );
      return;
    }
    setShowPasswordProviderHelp(false);

    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    ) {
      setError('Invalid username/email or password. Double-check your details or create an account.');
    } else if (code === 'auth/email-already-in-use') {
      setError(
        'An account with this email already exists. Try signing in with Google or your password instead.',
      );
    } else if (code === 'auth/weak-password') {
      setError('Password must be at least 6 characters long.');
    } else if (code === 'auth/requires-recent-login') {
      setError('Please sign in with Google again before setting your password.');
    } else if (code === 'auth/popup-closed-by-user' || msg.toLowerCase().includes('cancel')) {
      setError('Google sign-in was closed before finishing.');
    } else if (
      msg.includes('google-services.json') ||
      msg.includes('default_web_client_id') ||
      msg.includes('No credentials available') ||
      msg.includes('10:')
    ) {
      setError(
        'Native Google Sign-In needs google-services.json and your APK SHA-1 added in Firebase Console for kowshik.rocket. You can sign in with email/username and password right now.',
      );
    } else if (code === 'auth/too-many-requests') {
      setError('Too many attempts. Please wait a moment and try again.');
    } else {
      setError(msg || 'Authentication failed. Please try again.');
    }
  };

  const requestOtpCode = async (targetEmail: string, targetUsername: string) => {
    const resp = await fetch(apiUrl('/api/auth/otp/send'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: targetEmail,
        username: targetUsername,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      waitSec?: number;
      resendCooldownSec?: number;
    };
    if (!resp.ok || !data.ok) {
      if (typeof data.waitSec === 'number') setResendSeconds(data.waitSec);
      throw new Error(data.error || 'Could not send verification code. Please try again.');
    }
    setResendSeconds(typeof data.resendCooldownSec === 'number' ? data.resendCooldownSec : 45);
  };

  // ==================== NEW GOOGLE ACCOUNT ONBOARDING ====================
  if (needsProfileSetup && pendingAuthUser) {
    const normalized = normalizeUsername(username);
    const validHandle = isValidUsernameFormat(normalized);

    const handleCompleteSetup = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!displayName.trim()) {
        setError('Please enter your display name.');
        return;
      }
      if (!validHandle) {
        setError('Username must be 3–24 characters using lowercase letters, numbers, _ or .');
        return;
      }
      if (password.length < 6) {
        setError('Set a password of at least 6 characters so you can also sign in with your username.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setBusy(true);
      setError('');
      try {
        await completeProfileSetup({
          displayName: displayName.trim(),
          username: normalized,
          password,
          accountPrivacy,
        });
      } catch (err) {
        handleAuthError(err);
      } finally {
        setBusy(false);
      }
    };

    return (
      <div
        className="min-h-screen flex flex-col justify-center px-6 py-10 max-w-md mx-auto"
        style={{
          backgroundColor: 'var(--rk-bg)',
          paddingTop: 'calc(2.5rem + env(safe-area-inset-top, 0px))',
          paddingBottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="mb-6 flex flex-col items-center text-center gap-2.5">
          <RocketBrand showSpark />
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
            Complete your account
          </h1>
          <p className="text-xs max-w-xs" style={{ color: 'var(--rk-text-secondary)' }}>
            Pick your name, @username, and password. Next time you can sign in with Google or your username &amp; password.
          </p>
        </div>

        <form
          onSubmit={handleCompleteSetup}
          className="rounded-3xl border p-6 space-y-4"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border)',
          }}
        >
          {pendingAuthUser.email ? (
            <div
              className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs border"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              <Mail size={14} style={{ color: 'var(--rk-accent)' }} />
              <span className="truncate font-medium">{pendingAuthUser.email}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Display Name
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value.slice(0, 60))}
              placeholder="Your name"
              required
              autoComplete="name"
              className="w-full rounded-xl px-4 py-3 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Username
            </label>
            <div
              className="flex items-center rounded-xl px-4 py-3 border"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
              }}
            >
              <span className="text-sm font-bold mr-1" style={{ color: 'var(--rk-text-muted)' }}>
                @
              </span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(normalizeUsername(e.target.value))}
                placeholder="your_handle"
                required
                autoComplete="username"
                className="flex-1 bg-transparent text-sm outline-none"
                style={{ color: 'var(--rk-text)' }}
              />
            </div>
            <p className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
              3–24 chars · lowercase letters, numbers, underscores, or dots
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Set Password
            </label>
            <div
              className="flex items-center rounded-xl px-4 py-3 border gap-2"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
              }}
            >
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                required
                minLength={6}
                autoComplete="new-password"
                className="flex-1 bg-transparent text-sm outline-none"
                style={{ color: 'var(--rk-text)' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="cursor-pointer"
                style={{ color: 'var(--rk-text-muted)' }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Confirm Password
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              required
              minLength={6}
              autoComplete="new-password"
              className="w-full rounded-xl px-4 py-3 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Account Type
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'public', label: 'Public', desc: 'Direct friends', icon: Globe },
                  { id: 'private', label: 'Private', desc: 'Approve requests', icon: Lock },
                ] as const
              ).map(({ id, label, desc, icon: Icon }) => {
                const active = accountPrivacy === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setAccountPrivacy(id)}
                    className="rounded-xl border p-3 text-left cursor-pointer transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--rk-accent-subtle)' : 'var(--rk-surface-secondary)',
                      borderColor: active ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                      <Icon size={13} style={{ color: active ? 'var(--rk-accent)' : 'var(--rk-text-muted)' }} />
                      {label}
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--rk-text-secondary)' }}>
                      {desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-400">
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3.5 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            {busy ? 'Saving account...' : 'Enter Rocket Orbit'}
          </button>

          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            style={{ color: 'var(--rk-text-secondary)' }}
          >
            <LogOut size={13} /> Use a different account
          </button>
        </form>
      </div>
    );
  }

  // ==================== SIGN UP STEP 2: EMAIL OTP VERIFICATION ====================
  if (tab === 'signup' && signupStep === 'otp') {
    const cleanEmail = email.trim().toLowerCase();
    const cleanHandle = normalizeUsername(username);

    const handleVerifyOtpAndCreate = async (e: React.FormEvent) => {
      e.preventDefault();
      const digits = otpCode.replace(/\D/g, '').slice(0, 6);
      if (digits.length !== 6) {
        setError('Enter the 6-digit verification code sent to your email.');
        return;
      }
      setBusy(true);
      setError('');
      setInfoMsg('');
      try {
        const verifyRes = await fetch(apiUrl('/api/auth/otp/verify'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail, code: digits }),
        });
        const verifyData = (await verifyRes.json().catch(() => ({}))) as {
          ok?: boolean;
          emailVerifyToken?: string;
          error?: string;
        };
        if (!verifyRes.ok || !verifyData.emailVerifyToken) {
          throw new Error(verifyData.error || 'Invalid or expired code. Please try again.');
        }

        await signUpWithCredentials({
          displayName: displayName.trim(),
          username: cleanHandle,
          email: cleanEmail,
          password,
          accountPrivacy,
          emailVerifyToken: verifyData.emailVerifyToken,
        });
      } catch (err) {
        handleAuthError(err);
      } finally {
        setBusy(false);
      }
    };

    const handleResend = async () => {
      if (resendSeconds > 0 || busy) return;
      setBusy(true);
      setError('');
      setInfoMsg('');
      try {
        await requestOtpCode(cleanEmail, cleanHandle);
        setOtpCode('');
        setInfoMsg(`A fresh 6-digit code was sent to ${cleanEmail}.`);
      } catch (err) {
        handleAuthError(err);
      } finally {
        setBusy(false);
      }
    };

    return (
      <div
        className="min-h-screen flex flex-col justify-center px-6 py-10 max-w-md mx-auto"
        style={{
          backgroundColor: 'var(--rk-bg)',
          paddingTop: 'calc(2.5rem + env(safe-area-inset-top, 0px))',
          paddingBottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="mb-6 flex flex-col items-center text-center gap-2.5">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center"
            style={{ backgroundColor: 'var(--rk-accent-subtle)' }}
          >
            <ShieldCheck size={24} style={{ color: 'var(--rk-accent)' }} />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
            Verify your email
          </h1>
          <p className="text-xs max-w-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
            Enter the 6-digit code we sent to <strong style={{ color: 'var(--rk-text)' }}>{cleanEmail}</strong>. Check spam/junk if you don&apos;t see it.
          </p>
        </div>

        <form
          onSubmit={handleVerifyOtpAndCreate}
          className="rounded-3xl border p-6 space-y-4"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border)',
          }}
        >
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              6-Digit Code
            </label>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              required
              autoFocus
              className="w-full rounded-2xl px-4 py-4 text-center text-2xl font-mono font-black tracking-[0.45em] border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <p className="text-[11px] text-center leading-relaxed" style={{ color: 'var(--rk-text-muted)' }}>
            After verifying, you can sign in anytime with <strong>@{cleanHandle}</strong> &amp; password or <strong>Continue with Google</strong> using this same email.
          </p>

          {infoMsg ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              {infoMsg}
            </div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy || otpCode.length !== 6}
            className="w-full py-3.5 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            {busy ? 'Verifying & creating account...' : 'Verify & Create Account'}
          </button>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setSignupStep('details');
                setOtpCode('');
                setError('');
                setInfoMsg('');
              }}
              className="text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              <ArrowLeft size={13} /> Change email
            </button>
            <button
              type="button"
              disabled={busy || resendSeconds > 0}
              onClick={() => void handleResend()}
              className="text-xs font-bold cursor-pointer disabled:opacity-50"
              style={{ color: 'var(--rk-accent)' }}
            >
              {resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend code'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ==================== FORGOT PASSWORD SCREEN ====================
  if (forgotMode) {
    const handleSendForgotReset = async (e: React.FormEvent) => {
      e.preventDefault();
      const value = forgotIdentifier.trim();
      if (!value) {
        setError('Enter your registered email address or username.');
        return;
      }
      setBusy(true);
      setError('');
      setInfoMsg('');
      try {
        const res = await requestPasswordReset(value);
        if (res.ok) {
          setInfoMsg(
            res.message ||
              'If an account matches that email or username, we sent a password reset link. Check your inbox and spam folder.',
          );
        } else {
          setError(res.error || 'Could not send password reset link.');
        }
      } finally {
        setBusy(false);
      }
    };

    return (
      <div
        className="min-h-screen flex flex-col justify-center px-6 py-10 max-w-md mx-auto"
        style={{
          backgroundColor: 'var(--rk-bg)',
          paddingTop: 'calc(2.5rem + env(safe-area-inset-top, 0px))',
          paddingBottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="mb-6 flex flex-col items-center text-center gap-2.5">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center"
            style={{ backgroundColor: 'var(--rk-accent-subtle)' }}
          >
            <Mail size={24} style={{ color: 'var(--rk-accent)' }} />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
            Reset your password
          </h1>
          <p className="text-xs max-w-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
            Enter your email address or <strong>@username</strong> and we&apos;ll send a password reset link to your registered email.
          </p>
        </div>

        <form
          onSubmit={handleSendForgotReset}
          className="rounded-3xl border p-6 space-y-4"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border)',
          }}
        >
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Email or Username
            </label>
            <input
              type="text"
              value={forgotIdentifier}
              onChange={(e) => setForgotIdentifier(e.target.value)}
              placeholder="you@gmail.com or @username"
              required
              autoFocus
              autoComplete="username"
              className="w-full rounded-xl px-4 py-3 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          {infoMsg ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300 leading-relaxed">
              {infoMsg}
            </div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3.5 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            {busy ? 'Sending reset link...' : 'Send Reset Link'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setForgotMode(false);
              setError('');
              setInfoMsg('');
            }}
            className="w-full py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            style={{ color: 'var(--rk-text-secondary)' }}
          >
            <ArrowLeft size={13} /> Back to Sign In
          </button>
        </form>
      </div>
    );
  }

  // ==================== SIGN IN & CREATE ACCOUNT (STEP 1) ====================
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setShowPasswordProviderHelp(false);

    if (tab === 'signin') {
      if (!identifier.trim() || !password) {
        setError('Enter both your username/email and password.');
        return;
      }
      setBusy(true);
      try {
        await signInWithCredentials(identifier.trim(), password);
      } catch (err) {
        handleAuthError(err);
      } finally {
        setBusy(false);
      }
      return;
    }

    // Sign up Step 1: validate and send email OTP
    const cleanHandle = normalizeUsername(username);
    const cleanEmail = email.trim().toLowerCase();
    if (!displayName.trim()) {
      setError('Enter your display name.');
      return;
    }
    if (!isValidUsernameFormat(cleanHandle)) {
      setError('Username must be 3–24 characters using lowercase letters, numbers, _ or .');
      return;
    }
    if (!isValidRealEmailInput(cleanEmail)) {
      setError('Enter a valid email address so we can send your verification code.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      await requestOtpCode(cleanEmail, cleanHandle);
      setOtpCode('');
      setSignupStep('otp');
    } catch (err) {
      handleAuthError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setInfoMsg('');
    setShowPasswordProviderHelp(false);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      handleAuthError(err);
    } finally {
      setBusy(false);
    }
  };

  const featureHighlights = [
    {
      icon: Users,
      title: 'Private-first social orbit',
      desc: 'Share posts, photos, and stories with real friends. Choose a public profile or require approval for every request.',
    },
    {
      icon: MessageCircle,
      title: 'Live chat & HD calls',
      desc: 'Real-time direct and group messaging, reactions, and encrypted one-on-one audio and video calls.',
    },
    {
      icon: Film,
      title: 'Together Party watch rooms',
      desc: 'Watch YouTube or stream videos you select from your Google Drive in real-time sync with friends.',
    },
    {
      icon: ShieldCheck,
      title: 'Built for privacy & control',
      desc: 'Email verification, password recovery, optional App Lock, and read-only Google Drive access kept in memory only.',
    },
  ];

  return (
    <div
      className="min-h-screen w-full"
      style={{
        backgroundColor: 'var(--rk-bg)',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      {/* Top public navigation bar */}
      <header
        className="w-full border-b"
        style={{
          borderColor: 'var(--rk-border-subtle)',
          backgroundColor: 'var(--rk-bg)',
        }}
      >
        <div className="max-w-5xl mx-auto px-5 py-3.5 flex items-center justify-between gap-4">
          <RocketBrand showSpark />
          <nav aria-label="Public links" className="flex items-center gap-4 text-xs font-semibold">
            <a
              href="#about-rocket"
              className="hidden sm:inline transition-opacity hover:opacity-100 opacity-80"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              Features
            </a>
            <a
              href="/privacy"
              className="transition-opacity hover:opacity-100 opacity-85"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              className="transition-opacity hover:opacity-100 opacity-85"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              Terms
            </a>
          </nav>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-5 py-8 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Sign In / Create Account Column (first on mobile for effortless returning login, right on desktop) */}
        <section
          aria-label="Sign in or create an account"
          className="order-1 lg:order-2 lg:col-span-5 w-full max-w-md mx-auto lg:max-w-none"
        >
          <div className="mb-5 lg:hidden flex flex-col items-center text-center gap-2">
            <h1 className="text-3xl font-black tracking-tight" style={{ color: 'var(--rk-text)' }}>
              Your people. Your orbit.
            </h1>
            <p className="text-xs max-w-[300px] leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
              A quieter place to share moments, chat live, call in HD, and watch videos together with friends.
            </p>
          </div>

          <div
            className="rounded-3xl border p-5 space-y-4"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border)',
            }}
      >
        {/* Mode Tabs */}
        <div
          className="grid grid-cols-2 p-1 rounded-2xl border"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => {
              setTab('signin');
              setSignupStep('details');
              setError('');
            }}
            className="py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors"
            style={{
              backgroundColor: tab === 'signin' ? 'var(--rk-accent)' : 'transparent',
              color: tab === 'signin' ? '#FFFFFF' : 'var(--rk-text-secondary)',
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('signup');
              setSignupStep('details');
              setError('');
            }}
            className="py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors inline-flex items-center justify-center gap-1"
            style={{
              backgroundColor: tab === 'signup' ? 'var(--rk-accent)' : 'transparent',
              color: tab === 'signup' ? '#FFFFFF' : 'var(--rk-text-secondary)',
            }}
          >
            <UserPlus size={13} /> Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {tab === 'signup' ? (
            <>
              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                  Full Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value.slice(0, 60))}
                  placeholder="e.g. Kowshik Reddy"
                  required
                  autoComplete="name"
                  className="w-full rounded-xl px-4 py-3 text-sm border outline-none"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border)',
                    color: 'var(--rk-text)',
                  }}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                  Username
                </label>
                <div
                  className="flex items-center rounded-xl px-4 py-3 border"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border)',
                  }}
                >
                  <span className="text-sm font-bold mr-1" style={{ color: 'var(--rk-text-muted)' }}>
                    @
                  </span>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(normalizeUsername(e.target.value))}
                    placeholder="choose_username"
                    required
                    autoComplete="username"
                    className="flex-1 bg-transparent text-sm outline-none"
                    style={{ color: 'var(--rk-text)' }}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                  Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  required
                  autoComplete="email"
                  className="w-full rounded-xl px-4 py-3 text-sm border outline-none"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border)',
                    color: 'var(--rk-text)',
                  }}
                />
                <p className="text-[10px]" style={{ color: 'var(--rk-text-muted)' }}>
                  We&apos;ll send a 6-digit OTP to verify it. Also lets you sign in with Google.
                </p>
              </div>
            </>
          ) : (
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                Username or Email
              </label>
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="your_username or email"
                required
                autoComplete="username"
                className="w-full rounded-xl px-4 py-3 text-sm border outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border)',
                  color: 'var(--rk-text)',
                }}
              />
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                Password
              </label>
              {tab === 'signin' ? (
                <button
                  type="button"
                  onClick={() => {
                    setForgotIdentifier(identifier.trim());
                    setForgotMode(true);
                    setError('');
                    setInfoMsg('');
                  }}
                  className="text-[11px] font-bold cursor-pointer hover:underline"
                  style={{ color: 'var(--rk-accent)' }}
                >
                  Forgot password?
                </button>
              ) : null}
            </div>
            <div
              className="flex items-center rounded-xl px-4 py-3 border gap-2"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
              }}
            >
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={tab === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                required
                minLength={6}
                autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
                className="flex-1 bg-transparent text-sm outline-none"
                style={{ color: 'var(--rk-text)' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="cursor-pointer"
                style={{ color: 'var(--rk-text-muted)' }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {tab === 'signup' ? (
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
                Account Privacy
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'public', label: 'Public', desc: 'Instant friends', icon: Globe },
                    { id: 'private', label: 'Private', desc: 'Approve requests', icon: Lock },
                  ] as const
                ).map(({ id, label, desc, icon: Icon }) => {
                  const active = accountPrivacy === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setAccountPrivacy(id)}
                      className="rounded-xl border p-2.5 text-left cursor-pointer transition-colors"
                      style={{
                        backgroundColor: active
                          ? 'var(--rk-accent-subtle)'
                          : 'var(--rk-surface-secondary)',
                        borderColor: active ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                      }}
                    >
                      <div
                        className="flex items-center gap-1.5 text-xs font-bold"
                        style={{ color: 'var(--rk-text)' }}
                      >
                        <Icon
                          size={12}
                          style={{ color: active ? 'var(--rk-accent)' : 'var(--rk-text-muted)' }}
                        />
                        {label}
                      </div>
                      <div className="text-[10px] mt-0.5" style={{ color: 'var(--rk-text-secondary)' }}>
                        {desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 space-y-2">
              <p className="leading-relaxed">{error}</p>
              {showPasswordProviderHelp ? (
                <div className="pt-1 border-t border-red-500/20 text-[11px] text-slate-300 space-y-1">
                  <div className="font-bold text-white">Enable Username &amp; Password in 10 seconds:</div>
                  <div>
                    1. Open{' '}
                    <a
                      href={AUTH_PROVIDERS_CONSOLE_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="underline text-[#38BDF8] font-semibold"
                    >
                      Firebase Authentication Providers
                    </a>
                  </div>
                  <div>
                    2. Click <strong>Email/Password</strong> → toggle <strong>Enable</strong> → <strong>Save</strong>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3.5 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            {busy
              ? tab === 'signin'
                ? 'Signing in...'
                : 'Sending verification code...'
              : tab === 'signin'
                ? 'Sign In'
                : 'Send Verification Code'}
          </button>
        </form>

        <div className="flex items-center gap-3 py-1">
          <div className="h-px flex-1" style={{ backgroundColor: 'var(--rk-border-subtle)' }} />
          <span className="text-[11px] font-semibold" style={{ color: 'var(--rk-text-muted)' }}>
            OR
          </span>
          <div className="h-px flex-1" style={{ backgroundColor: 'var(--rk-border-subtle)' }} />
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleGoogleSignIn}
          className="w-full py-3 rounded-full text-sm font-bold border inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border)',
            color: 'var(--rk-text)',
          }}
        >
          <Sparkles size={15} style={{ color: 'var(--rk-accent)' }} />
          Continue with Google
        </button>
      </div>

          <p className="text-center text-[11px] mt-4 leading-relaxed" style={{ color: 'var(--rk-text-muted)' }}>
            By continuing, you agree to Rocket&apos;s{' '}
            <a href="/terms" className="underline hover:opacity-100" style={{ color: 'var(--rk-text-secondary)' }}>
              Terms of Service
            </a>{' '}
            and{' '}
            <a href="/privacy" className="underline hover:opacity-100" style={{ color: 'var(--rk-text-secondary)' }}>
              Privacy Policy
            </a>
            .
          </p>
        </section>

        {/* Public App Information Column (accessible to all visitors without signing in) */}
        <section
          id="about-rocket"
          className="order-2 lg:order-1 lg:col-span-7 space-y-7 pt-2 lg:pt-4"
        >
          <div className="space-y-3">
            <h1
              className="hidden lg:block text-4xl xl:text-5xl font-black tracking-tight leading-[1.08]"
              style={{ color: 'var(--rk-text)' }}
            >
              Your people. Your orbit.
            </h1>
            <h2
              className="lg:hidden text-xl font-extrabold tracking-tight"
              style={{ color: 'var(--rk-text)' }}
            >
              What is Rocket?
            </h2>
            <p
              className="text-sm lg:text-base leading-relaxed max-w-xl"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              Rocket is a social app designed for real friends—not noisy feeds. Share posts and
              stories, talk through live chat and encrypted audio/video calls, and host synchronized{' '}
              <strong style={{ color: 'var(--rk-text)' }}>Together Party</strong> watch rooms from
              web or Android.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {featureHighlights.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-2xl border p-4 space-y-1.5"
                style={{
                  backgroundColor: 'var(--rk-surface)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <div className="flex items-center gap-2">
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--rk-accent-subtle)' }}
                  >
                    <Icon size={16} style={{ color: 'var(--rk-accent)' }} />
                  </div>
                  <h3 className="text-sm font-bold" style={{ color: 'var(--rk-text)' }}>
                    {title}
                  </h3>
                </div>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
                  {desc}
                </p>
              </div>
            ))}
          </div>

          {/* Transparent Google Sign-In & Drive Data Usage notice */}
          <div
            className="rounded-2xl border p-4 space-y-2"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="flex items-center gap-2">
              <HardDrive size={15} style={{ color: 'var(--rk-accent)' }} />
              <h3 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--rk-text)' }}>
                How Rocket Uses Google Sign-In &amp; Google Drive
              </h3>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
              Google Sign-In is used solely to verify your identity and sync your name, email, and
              avatar. If you choose to stream a movie in Together Party, Rocket requests{' '}
              <strong style={{ color: 'var(--rk-text)' }}>read-only</strong> Google Drive access to
              play only the video file you select. OAuth tokens remain strictly in memory during
              your active session and are never saved to disk or sold to third parties.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs font-semibold">
              <a href="/privacy" className="underline" style={{ color: 'var(--rk-accent)' }}>
                Read our Privacy Policy
              </a>
              <a href="/terms" className="underline" style={{ color: 'var(--rk-text-secondary)' }}>
                Terms of Service
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer
        className="w-full border-t mt-8"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        <div
          className="max-w-5xl mx-auto px-5 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs"
          style={{ color: 'var(--rk-text-muted)' }}
        >
          <div>© 2026 Rocket App. All rights reserved.</div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <a href="/privacy" className="hover:underline" style={{ color: 'var(--rk-text-secondary)' }}>
              Privacy Policy
            </a>
            <a href="/terms" className="hover:underline" style={{ color: 'var(--rk-text-secondary)' }}>
              Terms of Service
            </a>
            <a
              href="mailto:rocketapp.contact@gmail.com"
              className="hover:underline"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              rocketapp.contact@gmail.com
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
