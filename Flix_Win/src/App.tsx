import { useEffect } from 'react'
import { HashRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom'
import { Home, Search, Users, Link2, Clock, Settings } from 'lucide-react'
import { HomePage } from './pages/HomePage'
import { SearchPage } from './pages/SearchPage'
import { MediaDetails } from './pages/MediaDetails'
import { Player } from './pages/Player'
import { WatchPartyPage } from './pages/WatchPartyPage'
import { LinkDevicesPage } from './pages/LinkDevicesPage'
import { HistoryPage } from './pages/HistoryPage'
import { SettingsPage } from './pages/SettingsPage'
import { ContinuityBanner } from './components/ContinuityBanner'
import { UpdatePrompt } from './components/ui/UpdatePrompt'
import { useUpdateStore } from './store/updateStore'

function TopNavbar() {
  const location = useLocation();
  if (location.pathname.startsWith('/play')) return null;

  const linkStyle = ({ isActive }: { isActive: boolean }): React.CSSProperties => ({
    color: isActive ? 'white' : 'var(--text-secondary)',
    textDecoration: 'none',
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    fontWeight: isActive ? 600 : 400,
  });

  return (
    <>
      <div className="titlebar-drag-region" />
      <div style={{
        position: 'fixed', top: 40, left: 0, right: 0, height: 60,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 40px',
        // Near-opaque solid — backdrop-filter here flickers in Electron when
        // content scrolls/animates underneath (Chromium repaint bug), so we
        // avoid live blur entirely and promote the bar to its own GPU layer.
        background: 'rgba(11, 10, 16, 0.97)',
        transform: 'translateZ(0)',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        zIndex: 100
      }}>
        <div className="brand-logo" style={{ fontSize: 24, WebkitAppRegion: 'no-drag' } as any}>FantasyFlix</div>
        <nav style={{ display: 'flex', gap: 32, WebkitAppRegion: 'no-drag' } as any}>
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
        <div style={{ width: 40 }} /> {/* Spacer to balance the logo */}
      </div>
    </>
  )
}

function Layout() {
  const location = useLocation();
  const isPlayer = location.pathname.startsWith('/play');

  return (
    <div style={{ height: '100vh', backgroundColor: 'var(--bg-color)', color: 'var(--text-color)', display: 'flex', flexDirection: 'column' }}>
      <TopNavbar />
      <main style={{ flex: 1, padding: isPlayer ? 0 : undefined, overflowY: 'auto', overflowX: 'hidden' }}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/movie/:id" element={<MediaDetails />} />
          <Route path="/media/:type/:id" element={<MediaDetails />} />
          <Route path="/play/:type/:id" element={<Player />} />
          <Route path="/play/:id" element={<Player />} />
          <Route path="/watchparty" element={<WatchPartyPage />} />
          <Route path="/link-devices" element={<LinkDevicesPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </main>
      {/* Continuity banner is always mounted so polling never stops */}
      <ContinuityBanner />
    </div>
  )
}

export default function App() {
  useEffect(() => {
    // Initial updater snapshot. The main process owns all further changes and
    // pushes them over `update:state`, which the store subscribes to at import.
    void useUpdateStore.getState().refresh();
  }, []);

  return (
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <UpdatePrompt />
      <Layout />
    </HashRouter>
  )
}
