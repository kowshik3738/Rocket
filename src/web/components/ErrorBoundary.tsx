import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = 'Something went wrong while syncing with Rocket.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string };
      if (parsed?.error) {
        friendly = parsed.error.includes('Quota exceeded')
          ? 'Daily database quota exceeded. Quota resets tomorrow at midnight Pacific.'
          : `Sync error (${parsed.path || 'database'}): ${parsed.error}`;
      }
    } catch {
      if (error?.message) friendly = error.message;
    }
    return { hasError: true, message: friendly };
  }

  componentDidCatch(error: Error) {
    console.error('Rocket ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-screen flex items-center justify-center p-6"
          style={{ backgroundColor: 'var(--rk-bg)', color: 'var(--rk-text)' }}
        >
          <div
            className="max-w-sm w-full rounded-3xl border p-6 text-center space-y-4"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border)',
            }}
          >
            <h2 className="text-lg font-extrabold">Connection interrupted</h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-full text-xs font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Reload Rocket
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
