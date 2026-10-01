import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Database, Globe, ShieldAlert, ArrowRight, Check, UserCheck } from 'lucide-react';
import { buttonPressProps } from '../../utils/animations';
import appLogo from '../../assets/app-logo.png';

const STORAGE_KEY = 'fantasyflix_disclaimer_accepted_v1';

export function FirstTimeDisclaimerModal() {
  const [isOpen, setIsOpen] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(false);

  useEffect(() => {
    try {
      const accepted = localStorage.getItem(STORAGE_KEY);
      if (!accepted) {
        setIsOpen(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleAccept = () => {
    try {
      localStorage.setItem(STORAGE_KEY, 'true');
    } catch {
      // Ignore storage errors
    }
    setIsOpen(false);
  };

  const isComplete = ageConfirmed && disclaimerAccepted;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99998,
            background: 'rgba(5, 4, 10, 0.9)',
            backdropFilter: 'blur(20px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            style={{
              width: '100%',
              maxWidth: 580,
              maxHeight: '92vh',
              overflowY: 'auto',
              background: 'linear-gradient(135deg, rgba(22, 18, 33, 0.97) 0%, rgba(13, 11, 20, 0.99) 100%)',
              border: '1px solid rgba(139, 92, 247, 0.3)',
              borderRadius: 24,
              padding: '28px 32px',
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8), 0 0 32px rgba(139, 92, 247, 0.15)',
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
              position: 'relative',
            }}
          >
            {/* Top decorative ambient glow */}
            <div
              style={{
                position: 'absolute',
                top: -60,
                left: '50%',
                transform: 'translateX(-50%)',
                width: 320,
                height: 120,
                background: 'radial-gradient(ellipse at center, rgba(139, 92, 247, 0.25), transparent)',
                pointerEvents: 'none',
              }}
            />

            {/* Header with App Logo */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <div
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 15,
                  background: 'var(--raised)',
                  border: '1px solid rgba(139, 92, 247, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  boxShadow: '0 4px 18px rgba(139, 92, 247, 0.3)',
                  flexShrink: 0,
                }}
              >
                <img
                  src={appLogo}
                  alt="FantasyFlix"
                  style={{ width: 38, height: 38, objectFit: 'contain' }}
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = './app-logo.png';
                  }}
                />
              </div>

              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h2
                    style={{
                      margin: 0,
                      fontSize: 19,
                      fontWeight: 800,
                      letterSpacing: '-0.02em',
                      color: 'var(--text)',
                    }}
                  >
                    Important Notice &amp; Disclaimer
                  </h2>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 7px',
                      borderRadius: 10,
                      background: 'rgba(239, 68, 68, 0.18)',
                      color: '#f87171',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                    }}
                  >
                    18+
                  </span>
                </div>
                <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
                  Please review and confirm the terms below before proceeding
                </p>
              </div>
            </div>

            {/* Disclaimer & Age Requirement Points */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Point 1: Age Verification */}
              <div
                style={{
                  background: 'rgba(239, 68, 68, 0.04)',
                  border: '1px solid rgba(239, 68, 68, 0.18)',
                  borderRadius: 14,
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.28)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                >
                  <UserCheck size={16} color="#f87171" />
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 2 }}>
                    Age Requirement (18+)
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>
                    You must be at least 18 years of age (or the legal age of majority in your jurisdiction) to access FantasyFlix and its content.
                  </div>
                </div>
              </div>

              {/* Point 2: No Storage */}
              <div
                style={{
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  borderRadius: 14,
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(139, 92, 247, 0.12)',
                    border: '1px solid rgba(139, 92, 247, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                >
                  <Database size={16} color="#c4b5fd" />
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 2 }}>
                    Zero Content Storage
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>
                    FantasyFlix does not host, upload, store, or manage any movies, TV series, or multimedia files in its database or on its servers.
                  </div>
                </div>
              </div>

              {/* Point 3: Medium Only */}
              <div
                style={{
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  borderRadius: 14,
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(139, 92, 247, 0.12)',
                    border: '1px solid rgba(139, 92, 247, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                >
                  <Globe size={16} color="#c4b5fd" />
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 2 }}>
                    Independent Streaming Medium
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>
                    This application operates purely as an indexing medium and convenient navigation client to bring publicly accessible content to users.
                  </div>
                </div>
              </div>

              {/* Point 4: Inquiries & Complaints */}
              <div
                style={{
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  borderRadius: 14,
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                >
                  <ShieldAlert size={16} color="#fbbf24" />
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 2 }}>
                    Content &amp; Copyright Inquiries
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>
                    If you have any copyright claims, takedown notices, or inquiries regarding video streams, please direct your complaints directly to the respective external video host providers.
                  </div>
                </div>
              </div>
            </div>

            {/* Checkbox Consents */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 4 }}>
              {/* Consent 1: Age 18+ */}
              <div
                onClick={() => setAgeConfirmed(!ageConfirmed)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  cursor: 'pointer',
                  userSelect: 'none',
                  padding: '4px 2px',
                }}
              >
                <div
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 6,
                    border: ageConfirmed ? '1px solid var(--accent)' : '1px solid rgba(255, 255, 255, 0.22)',
                    background: ageConfirmed ? 'var(--accent)' : 'rgba(255, 255, 255, 0.04)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.18s ease',
                    flexShrink: 0,
                  }}
                >
                  {ageConfirmed && <Check size={13} color="#ffffff" strokeWidth={3} />}
                </div>
                <span style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.4 }}>
                  I certify and confirm that I am at least <strong>18 years of age</strong>.
                </span>
              </div>

              {/* Consent 2: Disclaimer & Medium */}
              <div
                onClick={() => setDisclaimerAccepted(!disclaimerAccepted)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  cursor: 'pointer',
                  userSelect: 'none',
                  padding: '4px 2px',
                }}
              >
                <div
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 6,
                    border: disclaimerAccepted ? '1px solid var(--accent)' : '1px solid rgba(255, 255, 255, 0.22)',
                    background: disclaimerAccepted ? 'var(--accent)' : 'rgba(255, 255, 255, 0.04)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.18s ease',
                    flexShrink: 0,
                  }}
                >
                  {disclaimerAccepted && <Check size={13} color="#ffffff" strokeWidth={3} />}
                </div>
                <span style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.4 }}>
                  I understand that FantasyFlix does not store content and acts solely as a medium.
                </span>
              </div>
            </div>

            {/* Accept Button */}
            <motion.button
              {...buttonPressProps}
              onClick={handleAccept}
              disabled={!isComplete}
              style={{
                width: '100%',
                padding: '13px 20px',
                borderRadius: 14,
                border: 'none',
                background: isComplete
                  ? 'linear-gradient(135deg, #8B5CF7 0%, #7C3AED 100%)'
                  : 'rgba(255, 255, 255, 0.06)',
                color: isComplete ? '#ffffff' : 'var(--muted)',
                fontSize: 14,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: isComplete ? 'pointer' : 'not-allowed',
                boxShadow: isComplete ? '0 4px 20px rgba(139, 92, 247, 0.4)' : 'none',
                transition: 'all 0.2s ease',
              }}
            >
              <span>Acknowledge &amp; Continue</span>
              <ArrowRight size={16} />
            </motion.button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
