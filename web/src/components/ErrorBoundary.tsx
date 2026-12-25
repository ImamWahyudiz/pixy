import React from 'react';

/** Keeps the rest of the app usable when a tool crashes or its code cannot be downloaded. */
export class ErrorBoundary extends React.Component<
  { title: string; retryLabel: string; children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm flex flex-col items-center gap-3">
        <p className="font-medium">{this.props.title}</p>
        <code className="text-xs text-[var(--text-muted)] break-all">{error.message}</code>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium cursor-pointer"
        >
          {this.props.retryLabel}
        </button>
      </div>
    );
  }
}
