import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Database, Globe, ShieldAlert, ArrowRight, Check, UserCheck } from 'lucide-react';
import { buttonPressProps } from '../../utils/animations';
import appLogo from '../../assets/app-logo.png';
import disclaimerBg from '../../assets/disclaimer-bg.jpg';

const STORAGE_KEY = 'fantasyflix_disclaimer_accepted_v1.0.42';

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
          transition={{ duration: 0.3 }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99998,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            backgroundImage: `url(${disclaimerBg})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
          }}
        >
          {/* Gentle vignette to let Wednesday & Enid pop vividly while focusing center */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'radial-gradient(ellipse at center, rgba(12, 9, 22, 0.45) 0%, rgba(6, 4, 12, 0.2) 65%, rgba(4, 3, 8, 0.1) 100%)',
              pointerEvents: 'none',
            }}
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            style={{
              width: '100%',
              maxWidth: 520,
              maxHeight: '94vh',
              overflowY: 'auto',
              background: 'rgba(17, 13, 28, 0.82)',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              border: '1.5px solid rgba(168, 85, 247, 0.7)',
              borderRadius: 22,
              padding: '28px 30px',
              boxShadow: '0 0 35px rgba(168, 85, 247, 0.42), 0 24px 60px rgba(0, 0, 0, 0.85)',
              display: 'flex',
              flexDirection: 'column',
              gap: 15,
              position: 'relative',
              zIndex: 2,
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
                background: 'radial-gradient(ellipse at center, rgba(168, 85, 247, 0.35), transparent 70%)',
                pointerEvents: 'none',
              }}
            />

            {/* Header: Centered Orb Logo, Serif Title with 18+ tag, Subtitle */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
              }}
            >
              {/* Centered Glowing Squircle Badge with Squircle App Logo */}
              <div
                style={{
                  width: 54,
                  height: 54,
                  borderRadius: 16,
                  background: 'rgba(18, 14, 28, 0.95)',
                  border: '1.5px solid rgba(168, 85, 247, 0.85)',
                  boxShadow: '0 0 24px rgba(168, 85, 247, 0.65), 0 8px 20px rgba(0, 0, 0, 0.5), inset 0 0 8px rgba(168, 85, 247, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 14,
                  overflow: 'hidden',
                  position: 'relative',
                  flexShrink: 0,
                }}
              >
                <img
                  src={appLogo}
                  alt="FantasyFlix"
                  style={{
                    width: '100%',
                    height: '100%',
                    borderRadius: 15,
                    objectFit: 'cover',
                    transform: 'scale(1.22)',
                    display: 'block',
                  }}
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = './app-logo.png';
                  }}
                />
              </div>

              {/* Title with Serif font + 18+ Badge */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9 }}>
                <h2
                  style={{
                    margin: 0,
                    fontSize: 21,
                    fontWeight: 700,
                    fontFamily: '"Cinzel", "Playfair Display", Georgia, "Times New Roman", serif',
                    letterSpacing: '0.01em',
                    color: '#f8fafc',
                    textShadow: '0 2px 10px rgba(0,0,0,0.5)',
                  }}
                >
                  Important Notice &amp; Disclaimer
                </h2>
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderRadius: 10,
                    background: 'rgba(239, 68, 68, 0.22)',
                    color: '#f87171',
                    border: '1px solid rgba(239, 68, 68, 0.45)',
                  }}
                >
                  18+
                </span>
              </div>

              <p
                style={{
                  margin: '5px 0 0',
                  fontSize: 12.5,
                  color: 'rgba(203, 213, 225, 0.72)',
                }}
              >
                Please review and confirm the terms below before proceeding
              </p>
            </div>

            {/* 4 Informational Cards */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {/* Point 1: Age Verification */}
              <div
                style={{
                  background: 'rgba(40, 16, 26, 0.35)',
                  border: '1px solid rgba(239, 68, 68, 0.22)',
                  borderRadius: 13,
                  padding: '11px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 13,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(239, 68, 68, 0.15)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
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
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff', marginBottom: 2 }}>
                    Age Requirement (18+)
                  </div>
                  <div style={{ fontSize: 11.8, color: 'rgba(203, 213, 225, 0.75)', lineHeight: 1.45 }}>
                    You must be at least 18 years of age (or the legal age of majority in your jurisdiction) to access FantasyFlix and its content.
                  </div>
                </div>
              </div>

              {/* Point 2: Zero Content Storage */}
              <div
                style={{
                  background: 'rgba(20, 17, 32, 0.45)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 13,
                  padding: '11px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 13,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(168, 85, 247, 0.15)',
                    border: '1px solid rgba(168, 85, 247, 0.3)',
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
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff', marginBottom: 2 }}>
                    Zero Content Storage
                  </div>
                  <div style={{ fontSize: 11.8, color: 'rgba(203, 213, 225, 0.75)', lineHeight: 1.45 }}>
                    FantasyFlix does not host, upload, store, or manage any movies, TV series, or multimedia files in its database or on its servers.
                  </div>
                </div>
              </div>

              {/* Point 3: Independent Streaming Medium */}
              <div
                style={{
                  background: 'rgba(20, 17, 32, 0.45)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 13,
                  padding: '11px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 13,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(168, 85, 247, 0.15)',
                    border: '1px solid rgba(168, 85, 247, 0.3)',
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
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff', marginBottom: 2 }}>
                    Independent Streaming Medium
                  </div>
                  <div style={{ fontSize: 11.8, color: 'rgba(203, 213, 225, 0.75)', lineHeight: 1.45 }}>
                    This application operates purely as an indexing medium and convenient navigation client to bring publicly accessible content to users.
                  </div>
                </div>
              </div>

              {/* Point 4: Content & Copyright Inquiries */}
              <div
                style={{
                  background: 'rgba(20, 17, 32, 0.45)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: 13,
                  padding: '11px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 13,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    background: 'rgba(234, 179, 8, 0.15)',
                    border: '1px solid rgba(234, 179, 8, 0.3)',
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
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff', marginBottom: 2 }}>
                    Content &amp; Copyright Inquiries
                  </div>
                  <div style={{ fontSize: 11.8, color: 'rgba(203, 213, 225, 0.75)', lineHeight: 1.45 }}>
                    If you have any copyright claims, takedown notices, or inquiries regarding video streams, please direct your complaints directly to the respective external video host providers.
                  </div>
                </div>
              </div>
            </div>

            {/* Checkbox Consents */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9, paddingTop: 3 }}>
              {/* Consent 1: Age 18+ */}
              <div
                onClick={() => setAgeConfirmed(!ageConfirmed)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  cursor: 'pointer',
                  userSelect: 'none',
                  padding: '3px 2px',
                }}
              >
                <div
                  style={{
                    width: 19,
                    height: 19,
                    borderRadius: 6,
                    border: ageConfirmed ? '1.5px solid #a855f7' : '1.5px solid rgba(255, 255, 255, 0.32)',
                    background: ageConfirmed ? '#a855f7' : 'rgba(255, 255, 255, 0.05)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.18s ease',
                    flexShrink: 0,
                    boxShadow: ageConfirmed ? '0 0 10px rgba(168, 85, 247, 0.5)' : 'none',
                  }}
                >
                  {ageConfirmed && <Check size={13} color="#ffffff" strokeWidth={3} />}
                </div>
                <span style={{ fontSize: 12.8, color: '#e2e8f0', lineHeight: 1.4 }}>
                  I certify and confirm that I am at least <strong style={{ color: '#ffffff' }}>18 years of age</strong>.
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
                  padding: '3px 2px',
                }}
              >
                <div
                  style={{
                    width: 19,
                    height: 19,
                    borderRadius: 6,
                    border: disclaimerAccepted ? '1.5px solid #a855f7' : '1.5px solid rgba(255, 255, 255, 0.32)',
                    background: disclaimerAccepted ? '#a855f7' : 'rgba(255, 255, 255, 0.05)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.18s ease',
                    flexShrink: 0,
                    boxShadow: disclaimerAccepted ? '0 0 10px rgba(168, 85, 247, 0.5)' : 'none',
                  }}
                >
                  {disclaimerAccepted && <Check size={13} color="#ffffff" strokeWidth={3} />}
                </div>
                <span style={{ fontSize: 12.8, color: '#e2e8f0', lineHeight: 1.4 }}>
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
                padding: '12px 20px',
                borderRadius: 14,
                border: isComplete ? '1px solid rgba(168, 85, 247, 0.6)' : '1px solid rgba(168, 85, 247, 0.35)',
                background: isComplete
                  ? 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)'
                  : 'linear-gradient(135deg, rgba(82, 45, 138, 0.75) 0%, rgba(58, 30, 102, 0.75) 100%)',
                color: isComplete ? '#ffffff' : 'rgba(255, 255, 255, 0.75)',
                fontSize: 13.5,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: isComplete ? 'pointer' : 'not-allowed',
                boxShadow: isComplete
                  ? '0 4px 20px rgba(139, 92, 247, 0.45), 0 0 15px rgba(168, 85, 247, 0.3)'
                  : 'none',
                transition: 'all 0.2s ease',
              }}
            >
              <span>Acknowledge &amp; Continue</span>
              <ArrowRight size={15} />
            </motion.button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
