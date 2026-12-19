import { useEffect, useState, useCallback } from 'react';
import { HashRouter, Routes, Route, NavLink, useLocation, Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Home, Search, Heart, Users, Link2, Clock, Settings, Download } from 'lucide-react';
import { HomePage } from './pages/HomePage';
import { SearchPage } from './pages/SearchPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { MediaDetails } from './pages/MediaDetails';
import { AnimeDetails } from './pages/AnimeDetails';
import { Player } from './pages/Player';
import { AnimePlayer } from './pages/AnimePlayer';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { DownloadedSeriesPage } from './pages/DownloadedSeriesPage';
import { NoNetworkPage } from './pages/NoNetworkPage';
import { ContinuityBanner } from './components/ContinuityBanner';
import { UpdatePrompt } from './components/ui/UpdatePrompt';
import { FirstTimeDisclaimerModal } from './components/ui/FirstTimeDisclaimerModal';
import { WatchPartyModal } from './components/ui/WatchPartyModal';
import { LinkDevicesModal } from './components/ui/LinkDevicesModal';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { DownloadToast } from './components/ui/DownloadToast';
import { WatchPartyNotice } from './components/ui/WatchPartyNotice';
import { useUpdateStore } from './store/updateStore';
import { useModalStore } from './store/modalStore';
import { deleteIdleDocuments } from './utils/firestoreRest';
import { useWatchPartyStore } from './store/watchPartyStore';
import { reportUsage } from './utils/usageBudget';
import { useDownloadStore } from './store/downloadStore';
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
  { path: '/downloads', label: 'Downloads', icon: Download },
  { path: '/settings', label: 'Settings', icon: Settings },
];

function NavigationRail() {
  const location = useLocation();
  const activeModal = useModalStore((s) => s.activeModal);
  const openWatchParty = useModalStore((s) => s.openWatchParty);
  const openLinkDevices = useModalStore((s) => s.openLinkDevices);
  const closeModal = useModalStore((s) => s.closeModal);
  const downloads = useDownloadStore(s => s.downloads);

  // Count active downloads for badge
  const activeDownloadCount = downloads.filter(
    d => d.status === 'downloading' || d.status === 'queued'
  ).length;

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

          const showBadge = item.path === '/downloads' && activeDownloadCount > 0;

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
              {isActive && <div className="nav-rail-pill" />}
              <div className="nav-rail-link-icon" style={{ position: 'relative' }}>
                <Icon size={20} />
                {showBadge && (
                  <span style={{
                    position: 'absolute',
                    top: -4, right: -4,
                    width: 14, height: 14,
                    borderRadius: '50%',
                    background: 'var(--accent)',
                    fontSize: '0.6rem',
                    fontWeight: 700,
                    color: '#fff',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: '2px solid var(--void)',
                  }}>
                    {activeDownloadCount > 9 ? '9+' : activeDownloadCount}
                  </span>
                )}
                {item.path === '/downloads' && (
                  <span
                    className="dl-beta-badge dl-beta-badge--nav"
                    aria-label="Beta"
                  >
                    BETA
                  </span>
                )}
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

// ── Global Network Status Overlay ──────────────────────────────────────────
function NetworkStatusGuard({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const isPlayer = location.pathname.startsWith('/play');
  const isDownloads = location.pathname.startsWith('/downloads');

  const handleOffline = useCallback(() => setIsOffline(true), []);
  const handleOnline = useCallback(() => setIsOffline(false), []);

  useEffect(() => {
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [handleOffline, handleOnline]);

  // Don't block downloads page or player - they work offline
  if (isOffline && !isPlayer && !isDownloads) {
    return <NoNetworkPage />;
  }

  return <>{children}</>;
}

function Layout() {
  const location = useLocation();
  // Two-finger swipe-back removed on request: the gesture fired while scrolling poster rows
  // sideways and threw the viewer out of what they were browsing. Navigation is by the on-screen
  // back button only. (The old hook lived in utils/useSwipeBack.ts and has been deleted.)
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
              <NetworkStatusGuard>
                <Routes location={location}>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/favourites" element={<FavoritesPage />} />
                  <Route path="/movie/:id" element={<MediaDetails />} />
                  {/* Anime is its own page, not MediaDetails with a flag: its id is a
                      MyAnimeList id, which TMDB would resolve to an unrelated title.
                      A static segment outranks the :type route below, so this wins. */}
                  <Route path="/media/anime/:id" element={<AnimeDetails />} />
                  <Route path="/media/:type/:id" element={<MediaDetails />} />
                  <Route path="/play/anime/:id" element={<AnimePlayer />} />
                  <Route path="/play/:type/:id" element={<Player />} />
                  <Route path="/play/:id" element={<Player />} />
                  <Route path="/watchparty" element={<WatchPartyRedirect />} />
                  <Route path="/link-devices" element={<LinkDevicesRedirect />} />
                  <Route path="/history" element={<HistoryPage />} />
                  <Route path="/downloads" element={<DownloadsPage />} />
                  <Route path="/downloads/series/:id" element={<DownloadedSeriesPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Routes>
              </NetworkStatusGuard>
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

/** A watch party nobody has touched for a day is over: its room code is removed. */
const DEAD_PARTY_MS = 24 * 60 * 60 * 1000;
const PARTY_CLEANUP_EVERY_MS = 6 * 60 * 60 * 1000;
const USAGE_REPORT_MS = 2 * 60 * 60 * 1000;

export default function App() {
  // Add this app's database usage to the day's total (a watch party also reports while it runs).
  useEffect(() => {
    const first = setTimeout(() => void reportUsage(), 20_000);   // after the launch requests
    const timer = setInterval(() => void reportUsage(), USAGE_REPORT_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);

  // Closing the app while hosting removes the room code (see electron/ipc/watchPartyClose.ts).
  useEffect(() => {
    const bridge = (window as any).electronAPI?.watchParty;
    if (!bridge) return;
    let hosting: boolean | null = null;
    const report = ({ isHost, roomId }: { isHost: boolean; roomId: string | null }) => {
      const now = !!(isHost && roomId);
      if (now !== hosting) bridge.setHosting((hosting = now));
    };
    report(useWatchPartyStore.getState());
    const unsubscribeStore = useWatchPartyStore.subscribe(report);
    const unsubscribeLeave = bridge.onLeaveRequest(() => useWatchPartyStore.getState().leaveRoom());
    return () => {
      unsubscribeStore();
      unsubscribeLeave();
    };
  }, []);

  useEffect(() => {
    const cleanUp = () => void deleteIdleDocuments('watchParties', 'lastUpdatedAt', DEAD_PARTY_MS);
    cleanUp();
    const timer = setInterval(cleanUp, PARTY_CLEANUP_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // Initial updater snapshot — sync whatever state main already has.
    void useUpdateStore.getState().refresh();

    // The main process fires its first check after FIRST_CHECK_DELAY_MS (12 s).
    // Poll again at 15 s so the renderer reflects the result of that check even
    // when the Settings tab has never been opened.
    const t1 = setTimeout(() => void useUpdateStore.getState().refresh(), 15_000);
    // Second poll at 30 s covers slow networks where the first check is still in-flight.
    const t2 = setTimeout(() => void useUpdateStore.getState().refresh(), 30_000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  return (
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <UpdatePrompt />
      <DownloadToast />
      <WatchPartyNotice />
      <FirstTimeDisclaimerModal />
      <Layout />
    </HashRouter>
  );
}
