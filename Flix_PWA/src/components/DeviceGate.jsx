import { useState, useEffect, useCallback } from 'react';
import { getDocument, setDocument, mergeDocument } from '../api/firestoreRest';

/**
 * Detect if iOS/iPadOS Safari or Mac.
 * iPadOS 13+ reports as Mac, so check for multi-touch support.
 */
function isSupportedDevice() {
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const isMac = /Macintosh|Mac OS X/i.test(ua);
  return isIOS || isIPadOS || isMac;
}

function isStandalone() {
  return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * Generate a persistent device ID stored in localStorage.
 */
function getDeviceId() {
  let id = localStorage.getItem('flix-pwa-device-id');
  if (!id) {
    id = 'web_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    localStorage.setItem('flix-pwa-device-id', id);
  }
  return id;
}

// ─── Gate States ─────────────────────────────────────────────────────────────

function NonIOSGate() {
  return (
    <div style={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(145deg, #07060D, #0F0E1A)',
      padding: '40px 32px', textAlign: 'center',
    }}>
      <div style={{ fontSize: 72, marginBottom: 24 }}>📱</div>
      <h1 style={{
        fontFamily: "'DM Serif Display', serif",
        fontSize: 28, color: '#EEEAF8', marginBottom: 12,
      }}>Apple Devices Only</h1>
      <p style={{
        fontSize: 16, color: '#7A7690', lineHeight: 1.6,
        maxWidth: 320, marginBottom: 32,
      }}>
        This app is designed exclusively for iPhone, iPad, and Mac.
        Please open this page on a supported Apple device to continue.
      </p>
      <div style={{
        padding: '14px 32px', borderRadius: 30,
        background: 'rgba(240,201,58,0.08)',
        border: '1.5px solid rgba(240,201,58,0.2)',
        color: '#F0C93A', fontSize: 14, fontWeight: 700,
      }}>
        Open on iPhone, iPad, or Mac
      </div>
    </div>
  );
}

function AddToHomeScreenGate() {
  const isMac = /Macintosh|Mac OS X/i.test(navigator.userAgent);

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(145deg, #07060D, #0F0E1A)',
      padding: '40px 24px', textAlign: 'center',
    }}>
      <div style={{ fontSize: 64, marginBottom: 20 }}>✨</div>
      <h1 style={{
        fontFamily: "'DM Serif Display', serif",
        fontSize: 26, color: '#EEEAF8', marginBottom: 12,
      }}>{isMac ? "Install App" : "Add to Home Screen"}</h1>
      <p style={{
        fontSize: 15, color: '#7A7690', lineHeight: 1.6,
        maxWidth: 300, marginBottom: 36,
      }}>
        {isMac 
          ? "For the best experience, install FantasyFlix using the install button in your browser's address bar or menu."
          : "For the best experience, add FantasyFlix to your home screen and launch it from there."}
      </p>

      {/* Step-by-step instructions */}
      {!isMac && (
        <>
          <div style={{
            display: 'flex', flexDirection: 'column', gap: 20,
            width: '100%', maxWidth: 320,
          }}>
            {[
              { step: '1', icon: '↑', text: 'Tap the Share button in Safari', sub: 'The square with an arrow at the bottom' },
              { step: '2', icon: '➕', text: 'Tap "Add to Home Screen"', sub: 'Scroll down in the share menu' },
              { step: '3', icon: '✅', text: 'Tap "Add" to confirm', sub: 'Then open the app from your home screen' },
            ].map(item => (
              <div key={item.step} style={{
                display: 'flex', alignItems: 'flex-start', gap: 16,
                padding: '16px 20px', borderRadius: 16,
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.06)',
                textAlign: 'left',
              }}>
                <div style={{
                  width: 40, height: 40, borderRadius: 12,
                  background: 'rgba(240,201,58,0.1)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 20, flexShrink: 0,
                  color: '#F0C93A',
                }}>{item.icon}</div>
                <div>
                  <div style={{ color: '#EEEAF8', fontSize: 15, fontWeight: 700, marginBottom: 3 }}>
                    {item.text}
                  </div>
                  <div style={{ color: '#7A7690', fontSize: 12 }}>{item.sub}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Pulsing arrow pointing to share button */}
          <div style={{
            position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)',
            animation: 'pulse 2s infinite',
          }}>
            <div style={{
              padding: '8px 20px', borderRadius: 20,
              background: 'rgba(240,201,58,0.1)',
              color: '#F0C93A', fontSize: 13, fontWeight: 600,
            }}>
              ↓ Tap Share below ↓
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function DeviceAuthGate({ onAuthorized }) {
  const [status, setStatus] = useState('checking'); // checking | name_entry | pending | denied | error
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const deviceId = getDeviceId();

  const checkAuth = useCallback(async () => {
    try {
      const result = await getDocument('devices', deviceId);
      if (!result.exists || !result.data) {
        if (result.networkError) {
          setStatus('error');
          return;
        }
        setStatus('name_entry');
        return;
      }

      const data = result.data;
      if (data.status === 'allowed' || data.status === true) {
        onAuthorized();
        return;
      }
      if (data.status === 'denied') {
        setStatus('denied');
        return;
      }
      setStatus('pending');
    } catch {
      setStatus('error');
    }
  }, [deviceId, onAuthorized]);

  useEffect(() => {
    checkAuth();
    const interval = setInterval(checkAuth, 10000);
    return () => clearInterval(interval);
  }, [checkAuth]);

  const handleSubmit = async () => {
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await setDocument('devices', deviceId, {
        name: name.trim(),
        platform: 'web-pwa',
        status: 'pending',
        createdAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
      });
      setStatus('pending');
    } catch {
      setStatus('error');
    }
    setSubmitting(false);
  };

  if (status === 'checking') {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#07060D',
      }}>
        <div className="spinner" style={{ color: '#F0C93A', width: 32, height: 32 }} />
      </div>
    );
  }

  if (status === 'name_entry') {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        background: 'linear-gradient(145deg, #07060D, #0F0E1A)',
        padding: '40px 32px',
      }}>
        <div style={{ fontSize: 56, marginBottom: 20 }}>👋</div>
        <h1 style={{
          fontFamily: "'DM Serif Display', serif",
          fontSize: 28, color: '#EEEAF8', marginBottom: 8, textAlign: 'center',
        }}>Welcome to FantasyFlix</h1>
        <p style={{ fontSize: 15, color: '#7A7690', marginBottom: 32, textAlign: 'center' }}>
          Enter your name to request access
        </p>
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Your name"
          onKeyDown={e => e.key === 'Enter' && handleSubmit()}
          style={{
            width: '100%', maxWidth: 300,
            padding: '16px 20px', borderRadius: 16,
            background: 'rgba(255,255,255,0.04)',
            border: '1.5px solid rgba(255,255,255,0.08)',
            color: '#EEEAF8', fontSize: 16,
            outline: 'none', textAlign: 'center',
            marginBottom: 16,
          }}
        />
        <button
          onClick={handleSubmit}
          disabled={submitting || !name.trim()}
          style={{
            padding: '16px 48px', borderRadius: 30,
            background: name.trim() ? '#F0C93A' : 'rgba(255,255,255,0.06)',
            color: name.trim() ? '#07060D' : '#7A7690',
            fontSize: 16, fontWeight: 700,
            cursor: name.trim() ? 'pointer' : 'default',
            transition: 'all 0.2s',
          }}
        >
          {submitting ? 'Submitting...' : 'Request Access'}
        </button>
      </div>
    );
  }

  if (status === 'pending') {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        background: 'linear-gradient(145deg, #07060D, #0F0E1A)',
        padding: '40px 32px', textAlign: 'center',
      }}>
        <div style={{ fontSize: 56, marginBottom: 20 }}>⏳</div>
        <h1 style={{
          fontFamily: "'DM Serif Display', serif",
          fontSize: 26, color: '#EEEAF8', marginBottom: 12,
        }}>Access Pending</h1>
        <p style={{ fontSize: 15, color: '#7A7690', lineHeight: 1.6, maxWidth: 300 }}>
          Your access request has been submitted. You'll be automatically let in once approved.
        </p>
        <div className="spinner" style={{ color: '#F0C93A', marginTop: 32, width: 24, height: 24 }} />
      </div>
    );
  }

  if (status === 'denied') {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        background: 'linear-gradient(145deg, #07060D, #0F0E1A)',
        padding: '40px 32px', textAlign: 'center',
      }}>
        <div style={{ fontSize: 56, marginBottom: 20 }}>🚫</div>
        <h1 style={{
          fontFamily: "'DM Serif Display', serif",
          fontSize: 26, color: '#FF453A', marginBottom: 12,
        }}>Access Denied</h1>
        <p style={{ fontSize: 15, color: '#7A7690', lineHeight: 1.6, maxWidth: 300 }}>
          Your device has not been authorized. Contact the admin for access.
        </p>
      </div>
    );
  }

  // Error / retry
  return (
    <div style={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(145deg, #07060D, #0F0E1A)',
      padding: '40px 32px', textAlign: 'center',
    }}>
      <div style={{ fontSize: 56, marginBottom: 20 }}>⚡</div>
      <h1 style={{ fontSize: 22, color: '#EEEAF8', marginBottom: 12 }}>Connection Error</h1>
      <p style={{ fontSize: 14, color: '#7A7690', marginBottom: 24 }}>
        Unable to verify your device. Check your connection and try again.
      </p>
      <button onClick={checkAuth} style={{
        padding: '14px 36px', borderRadius: 30,
        background: '#F0C93A', color: '#07060D',
        fontSize: 15, fontWeight: 700,
      }}>Retry</button>
    </div>
  );
}

// ─── Main DeviceGate ─────────────────────────────────────────────────────────

export function DeviceGate({ children }) {
  const [gate, setGate] = useState('loading'); // loading | non_ios | a2hs | auth | app

  useEffect(() => {
    if (!isSupportedDevice()) {
      setGate('non_ios');
    } else if (!isStandalone()) {
      setGate('a2hs');
    } else {
      setGate('auth');
    }
  }, []);

  if (gate === 'loading') {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#07060D',
      }}>
        <div className="spinner" style={{ color: '#F0C93A', width: 32, height: 32 }} />
      </div>
    );
  }

  if (gate === 'non_ios') return <NonIOSGate />;
  if (gate === 'a2hs') return <AddToHomeScreenGate />;
  if (gate === 'auth') return <DeviceAuthGate onAuthorized={() => setGate('app')} />;

  return children;
}
