import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary] Uncaught component error:', error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
    window.location.hash = '#/';
  };

  private handleReload = () => {
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '100vh',
            padding: 32,
            background: 'var(--bg, #08070d)',
            color: 'var(--text, #fff)',
            textAlign: 'center',
            gap: 18,
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#ef4444',
            }}
          >
            <AlertTriangle size={32} />
          </div>

          <h2 style={{ fontSize: '1.4rem', fontWeight: 600, margin: 0 }}>
            Playback or View Error
          </h2>

          <p
            style={{
              fontSize: '0.95rem',
              color: 'var(--muted, rgba(255, 255, 255, 0.6))',
              maxWidth: 480,
              margin: 0,
              lineHeight: 1.5,
            }}
          >
            {this.state.error?.message || 'An unexpected error occurred while rendering the page.'}
          </p>

          <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
            <button
              onClick={this.handleReset}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 20px',
                borderRadius: 14,
                background: 'var(--accent, #8b5cf6)',
                color: '#fff',
                border: 'none',
                fontWeight: 600,
                fontSize: 14,
                cursor: 'pointer',
              }}
            >
              <Home size={16} /> Return to Home
            </button>
            <button
              onClick={this.handleReload}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 20px',
                borderRadius: 14,
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
                color: '#fff',
                fontWeight: 500,
                fontSize: 14,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={16} /> Reload App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
