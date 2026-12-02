import { Component, ErrorInfo, ReactNode } from 'react';

interface State {
  error: Error | null;
}

/** If anything in the UI crashes, show what happened instead of a blank page. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('P2P Chat crashed', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="join">
        <div className="join-card" role="alert">
          <h1>Something went wrong</h1>
          <p className="muted">The chat hit an unexpected error. Reloading usually fixes it.</p>
          <p className="error mono">{this.state.error.message}</p>
          <button onClick={() => window.location.reload()}>Reload</button>
        </div>
      </main>
    );
  }
}
