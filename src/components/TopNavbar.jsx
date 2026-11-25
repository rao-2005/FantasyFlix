import { NavLink, useLocation } from 'react-router-dom';
import { Home, Search, Users, Link2, Clock, Settings, Download } from 'lucide-react';
import { useInstallPrompt } from '../hooks/useInstallPrompt';

export function TopNavbar() {
  const location = useLocation();
  const { isInstallable, installApp } = useInstallPrompt();
  
  if (location.pathname.startsWith('/play') || location.pathname.startsWith('/onboarding')) return null;

  const linkStyle = ({ isActive }) => ({
    color: isActive ? 'white' : 'var(--text-secondary)',
    textDecoration: 'none',
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    fontWeight: isActive ? 600 : 400,
  });

  return (
    <>
      <div style={{
        position: 'fixed', top: 0, left: 0, right: 0, height: 60,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 40px',
        background: 'rgba(11, 10, 16, 0.97)',
        transform: 'translateZ(0)',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        zIndex: 100
      }}>
        <div className="brand-logo" style={{ fontSize: 24, cursor: 'pointer', fontWeight: 'bold' }} onClick={() => window.location.href='/'}>FantasyFlix</div>
        <nav style={{ display: 'flex', gap: 32 }}>
          <NavLink to="/" className={({isActive}) => `nav-link${isActive ? ' active' : ''}`} style={linkStyle}>
            <Home size={20} /> Home
          </NavLink>
          <NavLink to="/search" className={({isActive}) => `nav-link${isActive ? ' active' : ''}`} style={linkStyle}>
            <Search size={20} /> Search
          </NavLink>
          <NavLink to="/watchparty" className={({isActive}) => `nav-link${isActive ? ' active' : ''}`} style={linkStyle}>
            <Users size={20} /> Watch Party
          </NavLink>
          <NavLink to="/link-devices" className={({isActive}) => `nav-link${isActive ? ' active' : ''}`} style={linkStyle}>
            <Link2 size={20} /> Link Devices
          </NavLink>
          <NavLink to="/history" className={({isActive}) => `nav-link${isActive ? ' active' : ''}`} style={linkStyle}>
            <Clock size={20} /> History
          </NavLink>
          <NavLink to="/settings" className={({isActive}) => `nav-link${isActive ? ' active' : ''}`} style={linkStyle}>
            <Settings size={20} /> Settings
          </NavLink>
        </nav>
        <div style={{ width: 150, display: 'flex', justifyContent: 'flex-end' }}>
          {isInstallable && (
            <button
              onClick={installApp}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                background: 'rgba(139,92,246,0.2)', border: '1px solid rgba(139,92,246,0.35)',
                color: '#a78bfa', padding: '6px 14px', borderRadius: 16,
                fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all 0.2s',
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'rgba(139,92,246,0.35)'}
              onMouseLeave={e => e.currentTarget.style.background = 'rgba(139,92,246,0.2)'}
            >
              <Download size={14} /> Install App
            </button>
          )}
        </div>
      </div>
    </>
  );
}
