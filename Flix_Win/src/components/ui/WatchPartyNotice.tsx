import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { LogOut, Users } from 'lucide-react';
import { useWatchPartyStore } from '../../store/watchPartyStore';
import { PROJECTOR_UI } from '../player/playerMotion';

/**
 * Global watch-party toast. When the host closes the room, guests get a notice and, if
 * they are inside the player, are sent back to the page they came from.
 */
export function WatchPartyNotice() {
  const notification = useWatchPartyStore(s => s.notification);
  const clear = useWatchPartyStore(s => s.clearNotification);
  const navigate = useNavigate();
  const location = useLocation();

  const ended = notification?.title === 'Watch Party Ended';

  useEffect(() => {
    if (!notification) return;
    if (ended && location.pathname.startsWith('/play')) {
      // Back to whatever page the guest was on before the player
      if (window.history.length > 1) navigate(-1);
      else navigate('/', { replace: true });
    }
    const t = setTimeout(clear, ended ? 6000 : 4000);
    return () => clearTimeout(t);
  }, [notification]); // eslint-disable-line react-hooks/exhaustive-deps

  const hidden = PROJECTOR_UI && notification?.title === 'Watch Party Created';

  return (
    <AnimatePresence>
      {notification && !hidden && (
        <motion.div
          key={notification.title + notification.message}
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -16 }}
          onClick={clear}
          style={{
            position: 'fixed', top: 44, left: '50%', transform: 'translateX(-50%)', zIndex: 9999,
            display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px', borderRadius: 14,
            background: PROJECTOR_UI ? '#14101F' : 'rgba(20,20,28,0.92)', border: PROJECTOR_UI ? '1px solid rgba(243,241,250,0.14)' : '1px solid rgba(255,255,255,0.14)',
            boxShadow: '0 12px 32px rgba(0,0,0,0.6)', color: '#fff', cursor: 'pointer', maxWidth: 420,
            ...(PROJECTOR_UI ? {} : { backdropFilter: 'blur(16px)' }),
          }}
        >
          <span style={{ color: notification.iconColor || 'var(--accent)' }}>
            {ended ? <LogOut size={20} /> : <Users size={20} />}
          </span>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{notification.title}</div>
            <div style={{ fontSize: 12.5, opacity: 0.75, whiteSpace: 'pre-line' }}>{notification.message}</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
