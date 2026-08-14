import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { ThemeProvider, useTheme } from './hooks/useTheme';
import { useDeviceDetect } from './hooks/useDeviceDetect';
import { TabBar } from './components/TabBar';
import { TopNavbar } from './components/TopNavbar';
import { ContinuityBanner } from './components/ContinuityBanner';

// Mobile Pages
import HomeMobile from './pages/Home';
import SearchMobile from './pages/Search';
import FavoritesMobile from './pages/Favorites';
import SettingsMobile from './pages/Settings';
import MediaDetailMobile from './pages/MediaDetail';
import ProviderPageMobile from './pages/ProviderPage';
import OnboardingMobile from './pages/Onboarding';

// Desktop Pages
import { HomePage as HomeDesktop } from './pages/desktop/HomePage';
import { SearchPage as SearchDesktop } from './pages/desktop/SearchPage';
import { MediaDetails as MediaDetailDesktop } from './pages/desktop/MediaDetails';
import { Player as PlayerDesktop } from './pages/desktop/Player';
import { WatchPartyPage as WatchPartyDesktop } from './pages/desktop/WatchPartyPage';
import { LinkDevicesPage as LinkDevicesDesktop } from './pages/desktop/LinkDevicesPage';
import { HistoryPage as HistoryDesktop } from './pages/desktop/HistoryPage';
import { SettingsPage as SettingsDesktop } from './pages/desktop/SettingsPage';

import './styles/index.css';

function AppContent() {
  const theme = useTheme();
  const location = useLocation();
  const { isDesktop } = useDeviceDetect();

  const showTabBar = !isDesktop && location.pathname !== '/onboarding';
  const isPlayer = location.pathname.startsWith('/play');

  return (
    <div style={{
      background: theme.colors.bg,
      color: theme.colors.textPrimary,
      height: '100vh',
      display: 'flex',
      flexDirection: 'column',
      transition: 'background 0.3s, color 0.3s',
      overflow: 'hidden',
    }}>
      {isDesktop && <TopNavbar />}

      <main style={{ 
        flex: 1, 
        paddingTop: (isDesktop && !isPlayer) ? 60 : 0, 
        paddingBottom: 0,
        overflowY: 'auto', 
        overflowX: 'hidden' 
      }}>
        {/* Keep Mobile Home mounted to preserve scroll position and state when on mobile */}
        {!isDesktop && (
          <div style={{ display: location.pathname === '/' ? 'block' : 'none', minHeight: '100vh' }}>
            <HomeMobile />
          </div>
        )}

        <Routes>
          {isDesktop ? (
            <>
              <Route path="/" element={<HomeDesktop />} />
              <Route path="/search" element={<SearchDesktop />} />
              <Route path="/movie/:id" element={<MediaDetailDesktop />} />
              <Route path="/media/:type/:id" element={<MediaDetailDesktop />} />
              <Route path="/play/:type/:id" element={<PlayerDesktop />} />
              <Route path="/play/:id" element={<PlayerDesktop />} />
              <Route path="/watchparty" element={<WatchPartyDesktop />} />
              <Route path="/link-devices" element={<LinkDevicesDesktop />} />
              <Route path="/history" element={<HistoryDesktop />} />
              <Route path="/settings" element={<SettingsDesktop />} />
            </>
          ) : (
            <>
              <Route path="/search" element={<SearchMobile />} />
              <Route path="/favorites" element={<FavoritesMobile />} />
              <Route path="/settings" element={<SettingsMobile />} />
              <Route path="/media/:id" element={<MediaDetailMobile />} />
              <Route path="/provider/:slug" element={<ProviderPageMobile />} />
              <Route path="/onboarding" element={<OnboardingMobile />} />
            </>
          )}
        </Routes>
      </main>

      {isDesktop && <ContinuityBanner />}
      {showTabBar && <TabBar />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
    </BrowserRouter>
  );
}
