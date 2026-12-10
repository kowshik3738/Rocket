import React, { useState } from 'react';
import { useRocket } from '../store';
import { RocketBrand } from '../components/ui';

export function AuthScreen() {
  const { signIn } = useRocket();
  const [mode, setMode] = useState<'welcome' | 'signin'>('welcome');
  const [email, setEmail] = useState('kowshik@rocket.app');
  const [displayName, setDisplayName] = useState('Kowshik Reddy');

  if (mode === 'welcome') {
    return (
      <div
        className="min-h-screen flex flex-col justify-between px-6 py-12 max-w-md mx-auto"
        style={{ backgroundColor: 'var(--rk-bg)' }}
      >
        <div className="flex flex-col items-center text-center pt-8">
          <RocketBrand showSpark />

          <div
            className="w-40 h-40 rounded-full flex items-center justify-center mt-14 mb-8 border shadow-2xl"
            style={{
              backgroundColor: 'var(--rk-surface-selected)',
              borderColor: 'var(--rk-border)',
              boxShadow: '0 0 60px rgba(112, 82, 255, 0.22)',
            }}
          >
            <span
              className="text-7xl font-black select-none -rotate-8"
              style={{ color: 'var(--rk-accent)' }}
            >
              R
            </span>
          </div>

          <h1
            className="text-4xl font-black leading-[1.08] tracking-tight"
            style={{ color: 'var(--rk-text)' }}
          >
            Your people.
            <br />
            Your orbit.
          </h1>

          <p
            className="text-sm leading-relaxed max-w-[290px] mt-4"
            style={{ color: 'var(--rk-text-secondary)' }}
          >
            A quieter place to share what matters and stay close to the people who matter.
          </p>
        </div>

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setMode('signin')}
            className="w-full py-3.5 rounded-full text-sm font-bold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            Continue to sign in
          </button>
          <p className="text-center text-xs" style={{ color: 'var(--rk-text-muted)' }}>
            Private by design · Built for real connections
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen flex flex-col justify-center px-6 py-12 max-w-md mx-auto"
      style={{ backgroundColor: 'var(--rk-bg)' }}
    >
      <div className="mb-8 flex flex-col items-center text-center gap-3">
        <RocketBrand showSpark />
        <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
          Enter your orbit
        </h1>
        <p className="text-sm" style={{ color: 'var(--rk-text-secondary)' }}>
          Sign in locally to explore Rocket on the web.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          signIn(email, displayName);
        }}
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
            onChange={(e) => setDisplayName(e.target.value)}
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
            Email or Username
          </label>
          <input
            type="text"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="w-full rounded-xl px-4 py-3 text-sm border outline-none"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border)',
              color: 'var(--rk-text)',
            }}
          />
        </div>

        <button
          type="submit"
          className="w-full py-3.5 rounded-full text-sm font-bold text-white cursor-pointer mt-2"
          style={{ backgroundColor: 'var(--rk-accent)' }}
        >
          Sign in to Rocket
        </button>

        <button
          type="button"
          onClick={() => setMode('welcome')}
          className="w-full py-2 text-xs font-semibold cursor-pointer"
          style={{ color: 'var(--rk-text-secondary)' }}
        >
          ← Back to welcome
        </button>
      </form>
    </div>
  );
}
