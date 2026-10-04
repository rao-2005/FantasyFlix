import { useEffect } from 'react';
import { HashRouter, Routes, Route, NavLink, useLocation, Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Home, Search, Heart, Users, Link2, Clock, Settings } from 'lucide-react';
import { HomePage } from './pages/HomePage';
import { SearchPage } from './pages/SearchPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { MediaDetails } from './pages/MediaDetails';
import { Player } from './pages/Player';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { ContinuityBanner } from './components/ContinuityBanner';
import { UpdatePrompt } from './components/ui/UpdatePrompt';
import { FirstTimeDisclaimerModal } from './components/ui/FirstTimeDisclaimerModal';
import { WatchPartyModal } from './components/ui/WatchPartyModal';
import { LinkDevicesModal } from './components/ui/LinkDevicesModal';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { useUpdateStore } from './store/updateStore';
import { useModalStore } from './store/modalStore';
import appLogo from './assets/app-logo.png';

const NAV_ITEMS: Array<{
  label: string;
  icon: any;
  path?: string;
  modal?: 'watchparty' | 'linkdevices';
}> = [
  { path: '/', label: 'Home', icon: Home },
  { path: '/search', label: 'Search', icon: Search },
  { path: '/favourites', label: 'Favourites', icon: Heart },
  { modal: 'watchparty', label: 'Watch Party', icon: Users },
  { modal: 'linkdevices', label: 'Link Devices', icon: Link2 },
  { path: '/history', label: 'History', icon: Clock },
  { path: '/settings', label: 'Settings', icon: Settings },
];

function NavigationRail() {
  const location = useLocation();
  const activeModal = useModalStore((s) => s.activeModal);
  const openWatchParty = useModalStore((s) => s.openWatchParty);
  const openLinkDevices = useModalStore((s) => s.openLinkDevices);
  const closeModal = useModalStore((s) => s.closeModal);

  if (location.pathname.startsWith('/play')) return null;

  return (
    <aside className="nav-rail" aria-label="Main Navigation">
      {/* Top Brand Logo */}
      <div className="nav-rail-top">
        <Link to="/" className="nav-rail-logo" onClick={() => closeModal()}>
          <img
            src={appLogo}
            alt="FantasyFlix"
            className="nav-rail-logo-img"
            onError={(e) => {
              // Fallback to relative ./app-logo.png if ever needed
              (e.currentTarget as HTMLImageElement).src = './app-logo.png';
            }}
          />
          <span className="brand-logo">FantasyFlix</span>
        </Link>
      </div>

      {/* Vertically Centered Nav Items */}
      <nav className="nav-rail-center">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isModalItem = !!item.modal;
          const isActive = isModalItem
            ? activeModal === item.modal
            : activeModal === 'none' &&
              (item.path === '/'
                ? location.pathname === '/'
                : location.pathname.startsWith(item.path!));

          if (isModalItem) {
            return (
              <button
                key={item.modal}
                type="button"
                onClick={() => {
                  if (item.modal === 'watchparty') {
                    if (activeModal === 'watchparty') closeModal();
                    else openWatchParty();
                  } else {
                    if (activeModal === 'linkdevices') closeModal();
                    else openLinkDevices();
                  }
                }}
                className={`nav-rail-link${isActive ? ' active' : ''}`}
                style={{
                  background: 'none',
                  border: 'none',
                  font: 'inherit',
                  color: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                {/* Pure div — no layoutId. Sizing is 100% CSS-driven */}
                {isActive && <div className="nav-rail-pill" />}
                <div className="nav-rail-link-icon">
                  <Icon size={20} />
                </div>
                <span className="nav-rail-link-label">{item.label}</span>
              </button>
            );
          }

          return (
            <NavLink
              key={item.path}
              to={item.path!}
              onClick={() => closeModal()}
              className={`nav-rail-link${isActive ? ' active' : ''}`}
            >
              {/* Pure div — no layoutId. Sizing is 100% CSS-driven (inset:0 fills the link). */}
              {isActive && <div className="nav-rail-pill" />}
              <div className="nav-rail-link-icon">
                <Icon size={20} />
              </div>
              <span className="nav-rail-link-label">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Bottom Spacer to maintain perfect vertical center for items */}
      <div className="nav-rail-bottom" style={{ height: 48, width: '100%', flexShrink: 0 }} />
    </aside>
  );
}

function WatchPartyRedirect() {
  const navigate = useNavigate();
  const openWatchParty = useModalStore((s) => s.openWatchParty);
  useEffect(() => {
    openWatchParty();
    navigate('/', { replace: true });
  }, [openWatchParty, navigate]);
  return null;
}

function LinkDevicesRedirect() {
  const navigate = useNavigate();
  const openLinkDevices = useModalStore((s) => s.openLinkDevices);
  useEffect(() => {
    openLinkDevices();
    navigate('/', { replace: true });
  }, [openLinkDevices, navigate]);
  return null;
}

function Layout() {
  const location = useLocation();
  const isPlayer = location.pathname.startsWith('/play');
  const prefersReduced = useReducedMotion();

  // Root route key for page transition
  const routeKey = location.pathname.startsWith('/play')
    ? 'player'
    : location.pathname.split('/')[1] || 'home';

  return (
    <div className="app-shell">
      {/* Transparent, Vertically Centered Left Rail Navigation (hidden on /play*) */}
      <NavigationRail />

      {/* Main Content Area */}
      <main className={`app-main ${isPlayer ? 'app-main-player' : ''}`}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={routeKey}
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            style={{ width: '100%', height: '100%' }}
          >
            <ErrorBoundary>
              <Routes location={location}>
                <Route path="/" element={<HomePage />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/favourites" element={<FavoritesPage />} />
                <Route path="/movie/:id" element={<MediaDetails />} />
                <Route path="/media/:type/:id" element={<MediaDetails />} />
                <Route path="/play/:type/:id" element={<Player />} />
                <Route path="/play/:id" element={<Player />} />
                <Route path="/watchparty" element={<WatchPartyRedirect />} />
                <Route path="/link-devices" element={<LinkDevicesRedirect />} />
                <Route path="/history" element={<HistoryPage />} />
                <Route path="/settings" element={<SettingsPage />} />
              </Routes>
            </ErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Continuity banner is always mounted so polling never stops */}
      <ContinuityBanner />

      {/* Pop-up Modals for Watch Party and Link Devices */}
      <WatchPartyModal />
      <LinkDevicesModal />

      {/*
        Draggable Titlebar Region — MUST be the last DOM child.
        Electron's -webkit-app-region hit-testing uses DOM/paint order:
        the last painted element wins when regions overlap.
        app-main (no-drag) was previously rendered after this div and was
        overriding it for the top strip — moving here fixes window drag.
      */}
      {!isPlayer && <div className="titlebar-drag-region" />}
    </div>
  );
}

export default function App() {
  useEffect(() => {
    // Initial updater snapshot
    void useUpdateStore.getState().refresh();
  }, []);

  return (
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <UpdatePrompt />
      <FirstTimeDisclaimerModal />
      <Layout />
    </HashRouter>
  );
}
