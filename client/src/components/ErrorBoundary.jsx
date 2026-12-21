import { Component } from 'react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected interface error occurred.'
    };
  }

  componentDidCatch(error) {
    if (typeof console !== 'undefined') {
      console.error('ORBINETRA UI ErrorBoundary:', error?.message || error);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            background: '#07111e',
            color: '#ecfdf5',
            fontFamily: 'system-ui, -apple-system, sans-serif'
          }}
          role="alert"
        >
          <div style={{ maxWidth: 460, textAlign: 'center', padding: 32, borderRadius: 16, border: '1px solid rgba(110,231,183,0.28)', background: 'rgba(10,22,40,0.92)' }}>
            <p style={{ margin: '0 0 8px', fontSize: 11, letterSpacing: '0.2em', textTransform: 'uppercase', color: '#6ee7b7' }}>
              ORBINETRA · RECOVERY
            </p>
            <h1 style={{ margin: '0 0 12px', fontSize: 24 }}>Something went wrong</h1>
            <p style={{ margin: '0 0 22px', fontSize: 14, lineHeight: 1.6, color: '#b7ccc3' }}>
              {this.state.message}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{ padding: '10px 18px', borderRadius: 10, border: 'none', background: '#10b981', color: '#052e16', fontWeight: 700, cursor: 'pointer' }}
              >
                Reload page
              </button>
              <a
                href="/"
                style={{ padding: '10px 18px', borderRadius: 10, border: '1px solid rgba(110,231,183,0.4)', color: '#ecfdf5', textDecoration: 'none', fontWeight: 600 }}
              >
                Return home
              </a>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
