import { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { WifiOff, RefreshCw, Download } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { EASE_OUT_EXPO } from '../utils/animations';

export function NoNetworkPage() {
  const navigate = useNavigate();
  const [isRetrying, setIsRetrying] = useState(false);
  const [dots, setDots] = useState('');

  useEffect(() => {
    const interval = setInterval(() => {
      setDots(d => d.length >= 3 ? '' : d + '.');
    }, 500);
    return () => clearInterval(interval);
  }, []);

  const handleRetry = useCallback(async () => {
    setIsRetrying(true);
    try {
      // Try a lightweight fetch to check connectivity
      await fetch('https://api.themoviedb.org/3/configuration', { method: 'HEAD', signal: AbortSignal.timeout(5000) });
      // If successful, go back to home
      navigate('/', { replace: true });
    } catch {
      // Still offline
    } finally {
      setIsRetrying(false);
    }
  }, [navigate]);

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '40px 48px 80px 84px',
      background: 'var(--void)',
      position: 'relative',
      overflow: 'hidden',
    }}>
      {/* Background orbs */}
      <div style={{
        position: 'absolute', inset: 0, pointerEvents: 'none',
      }}>
        <motion.div
          animate={{ scale: [1, 1.12, 1], opacity: [0.06, 0.1, 0.06] }}
          transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
          style={{
            position: 'absolute', top: '20%', left: '15%',
            width: 400, height: 400, borderRadius: '50%',
            background: 'radial-gradient(circle, rgba(139,92,247,0.3) 0%, transparent 70%)',
          }}
        />
        <motion.div
          animate={{ scale: [1, 1.1, 1], opacity: [0.05, 0.08, 0.05] }}
          transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut', delay: 1 }}
          style={{
            position: 'absolute', bottom: '20%', right: '15%',
            width: 350, height: 350, borderRadius: '50%',
            background: 'radial-gradient(circle, rgba(59,130,246,0.25) 0%, transparent 70%)',
          }}
        />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 32, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: EASE_OUT_EXPO }}
        style={{
          textAlign: 'center',
          maxWidth: 480,
          position: 'relative',
          zIndex: 1,
        }}
      >
        {/* Icon */}
        <motion.div
          animate={{
            boxShadow: [
              '0 0 0 0 rgba(139,92,247,0)',
              '0 0 0 20px rgba(139,92,247,0.08)',
              '0 0 0 40px rgba(139,92,247,0)',
            ],
          }}
          transition={{ duration: 2.5, repeat: Infinity, ease: 'easeOut' }}
          style={{
            width: 100, height: 100, borderRadius: '50%',
            background: 'linear-gradient(135deg, rgba(139,92,247,0.15), rgba(59,130,246,0.15))',
            border: '2px solid rgba(139,92,247,0.3)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto 28px',
          }}
        >
          <WifiOff size={40} style={{ color: 'rgba(139,92,247,0.8)' }} />
        </motion.div>

        {/* Title */}
        <h1 style={{
          fontSize: 'clamp(1.8rem, 4vw, 2.5rem)',
          fontWeight: 800,
          letterSpacing: '-0.04em',
          background: 'linear-gradient(135deg, #a78bfa, #60a5fa)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          backgroundClip: 'text',
          marginBottom: 14,
        }}>
          No Internet Connection
        </h1>

        <p style={{
          fontSize: '1rem', lineHeight: 1.65,
          color: 'var(--muted)', marginBottom: 36,
        }}>
          FantasyFlix needs an internet connection to load content.
          Please check your network and try again{dots}
        </p>

        {/* Action buttons */}
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            onClick={handleRetry}
            disabled={isRetrying}
            style={{
              padding: '13px 28px',
              borderRadius: 14,
              background: isRetrying ? 'rgba(139,92,247,0.4)' : 'var(--accent)',
              border: 'none',
              color: '#fff',
              fontSize: '0.9rem', fontWeight: 600,
              cursor: isRetrying ? 'not-allowed' : 'pointer',
              display: 'flex', alignItems: 'center', gap: 8,
              transition: 'background 0.2s',
            }}
          >
            <motion.div
              animate={isRetrying ? { rotate: 360 } : { rotate: 0 }}
              transition={isRetrying ? { duration: 0.8, repeat: Infinity, ease: 'linear' } : {}}
            >
              <RefreshCw size={16} />
            </motion.div>
            {isRetrying ? 'Checking...' : 'Reload Now'}
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => navigate('/downloads')}
            style={{
              padding: '13px 28px',
              borderRadius: 14,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--line-strong)',
              color: 'var(--text)',
              fontSize: '0.9rem', fontWeight: 600,
              cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 8,
            }}
          >
            <Download size={16} />
            Go to Downloads
          </motion.button>
        </div>

        {/* Tip */}
        <div style={{
          marginTop: 40, padding: '14px 20px', borderRadius: 12,
          background: 'rgba(255,255,255,0.04)', border: '1px solid var(--line)',
          fontSize: '0.82rem', color: 'var(--muted)', lineHeight: 1.6,
        }}>
          💡 <strong style={{ color: 'var(--text)' }}>Tip:</strong> Your downloaded content is available offline in the Downloads section.
        </div>
      </motion.div>
    </div>
  );
}
