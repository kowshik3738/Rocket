import React, { useState } from 'react';
import { Eye, EyeOff, Globe, Lock, LogOut, Sparkles, UserPlus } from 'lucide-react';
import { useRocket } from '../store';
import { AccountPrivacy } from '../types';
import { RocketBrand } from '../components/ui';
import {
  AUTH_PROVIDERS_CONSOLE_URL,
  isValidUsernameFormat,
  normalizeUsername,
} from '../firebase';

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
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Sign-up / onboarding fields
  const [displayName, setDisplayName] = useState(pendingAuthUser?.displayName || '');
  const [username, setUsername] = useState(() =>
    pendingAuthUser?.email ? normalizeUsername(pendingAuthUser.email.split('@')[0]) : '',
  );
  const [accountPrivacy, setAccountPrivacy] = useState<AccountPrivacy>('public');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPasswordProviderHelp, setShowPasswordProviderHelp] = useState(false);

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
      setError('Invalid username or password. Double-check your credentials or create an account.');
    } else if (code === 'auth/email-already-in-use') {
      setError('That username is already taken. Try a different @username or sign in.');
    } else if (code === 'auth/weak-password') {
      setError('Password must be at least 6 characters long.');
    } else if (code === 'auth/popup-closed-by-user' || msg.toLowerCase().includes('cancel')) {
      setError('Google sign-in was closed before finishing.');
    } else if (
      msg.includes('google-services.json') ||
      msg.includes('default_web_client_id') ||
      msg.includes('No credentials available') ||
      msg.includes('10:')
    ) {
      setError(
        'Native Google Sign-In needs google-services.json and your APK SHA-1 added in Firebase Console for kowshik.rocket. You can sign in with username/password right now.',
      );
    } else if (code === 'auth/too-many-requests') {
      setError('Too many attempts. Please wait a moment and try again.');
    } else {
      setError(msg || 'Authentication failed. Please try again.');
    }
  };

  // One-time username onboarding after Google Sign-In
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
      setBusy(true);
      setError('');
      try {
        await completeProfileSetup({
          displayName: displayName.trim(),
          username: normalized,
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
            Claim your @username
          </h1>
          <p className="text-xs max-w-xs" style={{ color: 'var(--rk-text-secondary)' }}>
            Choose how friends find and connect with you on Rocket.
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
            {busy ? 'Creating profile...' : 'Enter Rocket Orbit'}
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setShowPasswordProviderHelp(false);

    if (tab === 'signin') {
      if (!identifier.trim() || !password) {
        setError('Enter both your username and password.');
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

    // Sign up
    const cleanHandle = normalizeUsername(username);
    if (!displayName.trim()) {
      setError('Enter your display name.');
      return;
    }
    if (!isValidUsernameFormat(cleanHandle)) {
      setError('Username must be 3–24 characters using lowercase letters, numbers, _ or .');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      await signUpWithCredentials({
        displayName: displayName.trim(),
        username: cleanHandle,
        password,
        accountPrivacy,
      });
    } catch (err) {
      handleAuthError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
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

  return (
    <div
      className="min-h-screen flex flex-col justify-center px-6 py-10 max-w-md mx-auto"
      style={{
        backgroundColor: 'var(--rk-bg)',
        paddingTop: 'calc(2.5rem + env(safe-area-inset-top, 0px))',
        paddingBottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div className="mb-7 flex flex-col items-center text-center gap-2.5">
        <RocketBrand showSpark />
        <h1 className="text-3xl font-black tracking-tight mt-1" style={{ color: 'var(--rk-text)' }}>
          Your people. Your orbit.
        </h1>
        <p className="text-xs max-w-[290px]" style={{ color: 'var(--rk-text-secondary)' }}>
          Sign in or create your own account to add real friends, chat live, share stories, and watch together.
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
                placeholder="your_username"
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
            <label className="text-[11px] font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Password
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
                  <div>2. Click <strong>Email/Password</strong> → toggle <strong>Enable</strong> → <strong>Save</strong></div>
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
                : 'Creating account...'
              : tab === 'signin'
                ? 'Sign In'
                : 'Create Account'}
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

      <p className="text-center text-[11px] mt-5" style={{ color: 'var(--rk-text-muted)' }}>
        Powered by real multi-user accounts &amp; live cloud sync
      </p>
    </div>
  );
}
