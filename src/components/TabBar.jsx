import { Heart, Home, Search, User } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';

const TABS = [
  { path: '/', component: Home, label: 'Discover' },
  { path: '/search', component: Search, label: 'Search' },
  { path: '/favorites', component: Heart, label: 'Favorites' },
  { path: '/settings', component: User, label: 'My Space' },
];

export function TabBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();

  // Hide on detail/player or provider subpages
  if (location.pathname.startsWith('/media/') || location.pathname.startsWith('/provider/')) {
    return null;
  }

  const activeIndex = TABS.findIndex((tab) =>
    tab.path === '/' ? location.pathname === '/' : location.pathname.startsWith(tab.path)
  );

  const isDark = theme.id !== 'light';

  return (
    <div
      className="outer-tab-container"
      style={{
        position: 'fixed',
        bottom: 0,
        left: '0',
        right: '0',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-end',
        paddingBottom: 'calc(-27px + env(safe-area-inset-bottom, 0px))',
        zIndex: 10000,
        pointerEvents: 'none',
      }}
    >
      <div
        className="glass-tab-bar"
        style={{
          width: 'calc(100% - 40px)',
          maxWidth: 420,
          height: 74,
          borderRadius: 36,
          display: 'flex',
          alignItems: 'center',
          position: 'relative',
          padding: '0 12px',
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          backgroundColor: isDark ? 'rgba(15, 15, 25, 0.75)' : 'rgba(248, 248, 252, 0.85)',
          border: `1.5px solid ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.12)'}`,
          boxShadow: '0 12px 24px rgba(0,0,0,0.25)',
          pointerEvents: 'auto',
        }}
      >
        {/* Sliding Indicator background */}
        {activeIndex !== -1 && (
          <div
            className="tab-indicator"
            style={{
              position: 'absolute',
              height: 52,
              width: 'calc((100% - 24px) / 4)',
              top: 10,
              left: 12,
              borderRadius: 26,
              backgroundColor: theme.colors.accent,
              boxShadow: `0 6px 12px ${theme.colors.accent}66`,
              transform: `translateX(${activeIndex * 100}%)`,
              transition: 'transform 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
              zIndex: 0,
            }}
          />
        )}

        {/* Tab Items */}
        <div style={{ display: 'flex', width: '100%', zIndex: 1 }}>
          {TABS.map((tab, idx) => {
            const isActive = idx === activeIndex;
            const Icon = tab.component;
            const activeColor = '#FFFFFF';
            const inactiveColor = isDark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.45)';

            return (
              <button
                key={tab.path}
                onClick={() => navigate(tab.path)}
                className="interactive-button"
                style={{
                  flex: 1,
                  height: 74,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingTop: 4,
                  cursor: 'pointer',
                  border: 'none',
                  background: 'none',
                  outline: 'none',
                }}
              >
                <span
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'transform 0.2s ease',
                    transform: isActive ? 'scale(1.05)' : 'scale(1)',
                  }}
                >
                  <Icon
                    size={22}
                    color={isActive ? activeColor : inactiveColor}
                    fill={isActive && (tab.label === 'Favorites') ? activeColor : 'none'}
                    strokeWidth={isActive ? 2.5 : 2}
                  />
                </span>
                <span
                  style={{
                    fontSize: 9.5,
                    marginTop: 4,
                    fontWeight: isActive ? '700' : '500',
                    color: isActive ? activeColor : inactiveColor,
                    transition: 'color 0.2s ease',
                  }}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
