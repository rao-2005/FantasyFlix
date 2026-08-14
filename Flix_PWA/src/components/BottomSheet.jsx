import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../hooks/useTheme';
import { X } from 'lucide-react';

export function BottomSheet({ visible, onClose, title, children }) {
  const theme = useTheme();
  const [closing, setClosing] = useState(false);
  const contentRef = useRef(null);

  useEffect(() => {
    if (visible) {
      setClosing(false);
      document.body.style.overflow = 'hidden';
    }
    return () => { document.body.style.overflow = ''; };
  }, [visible]);

  const handleClose = () => {
    setClosing(true);
    setTimeout(() => {
      setClosing(false);
      onClose();
    }, 250);
  };

  if (!visible && !closing) return null;

  return createPortal(
    <>
      <div className="sheet-overlay" onClick={handleClose} />
      <div
        ref={contentRef}
        className={`sheet-content ${closing ? 'closing' : ''}`}
        style={{
          background: `${theme.colors.surface}F5`,
          backdropFilter: 'blur(40px)',
          WebkitBackdropFilter: 'blur(40px)',
        }}
      >
        {/* Handle */}
        <div style={{
          display: 'flex', justifyContent: 'center',
          padding: '12px 0 0',
        }}>
          <div style={{
            width: 36, height: 4, borderRadius: 2,
            background: theme.colors.textMuted + '40',
          }} />
        </div>

        {/* Header */}
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '16px 24px',
          borderBottom: `0.5px solid ${theme.colors.border}`,
        }}>
          <span style={{
            fontSize: 18, fontWeight: 700,
            color: theme.colors.textPrimary,
          }}>{title}</span>
          <button onClick={handleClose} style={{
            width: 32, height: 32, borderRadius: 16,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: theme.colors.border,
            color: theme.colors.textPrimary,
            border: 'none',
            cursor: 'pointer'
          }}>
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <div style={{ maxHeight: '60vh', overflowY: 'auto', padding: '8px 16px 32px' }}>
          {children}
        </div>
      </div>
    </>,
    document.body
  );
}
