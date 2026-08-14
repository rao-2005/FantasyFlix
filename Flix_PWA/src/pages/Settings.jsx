import { useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import { useAppStore } from '../stores/appStore';
import { useHistoryStore } from '../stores/historyStore';
import { getImageUrl } from '../api/tmdb';
import { THEME_NAMES, getThemeTokens } from '../constants/themes';
import { Tv, Sun, Moon, Zap, Leaf, Compass, Aperture, Film, Play, Check } from 'lucide-react';

const themeIconMap = {
  midnight: Zap,
  emerald: Leaf,
  nordic: Compass,
  purple: Aperture,
  light: Sun,
};

function ToggleSwitch({ value, onChange, color }) {
  return (
    <div
      className={`toggle-switch ${value ? 'on' : ''}`}
      style={{ background: value ? color : 'rgba(255,255,255,0.12)' }}
      onClick={() => onChange(!value)}
    >
      <div className="toggle-knob" />
    </div>
  );
}

export default function Settings() {
  const theme = useTheme();
  const navigate = useNavigate();

  const isDark = useAppStore(s => s.isDarkMode);
  const toggleDark = useAppStore(s => s.toggleDarkMode);
  const themeId = useAppStore(s => s.themeId);
  const setTheme = useAppStore(s => s.setTheme);

  const history = useHistoryStore(s => s.history);
  const clearHistory = useHistoryStore(s => s.clearHistory);

  const themeIds = ['midnight', 'emerald', 'nordic', 'purple'];

  return (
    <div className="page-enter safe-bottom" style={{ background: theme.colors.bg, minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ padding: '16px 20px 8px', paddingTop: 'calc(env(safe-area-inset-top, 24px) + 16px)' }}>
        <h1 style={{
          fontFamily: "'DM Serif Display', serif",
          fontSize: 32, color: theme.colors.textPrimary, marginBottom: 4,
        }}>My Space</h1>
        <p style={{ fontSize: 13, color: theme.colors.textMuted }}>Settings & History</p>
      </div>

      {/* Watch History */}
      <div className="settings-section" style={{ marginTop: 24 }}>
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          marginBottom: 12,
        }}>
          <span className="settings-section-title" style={{ color: theme.colors.textMuted, margin: 0 }}>
            Watch History
          </span>
          {history.length > 0 && (
            <button
              onClick={clearHistory}
              style={{ fontSize: 12, fontWeight: 600, color: theme.colors.accent }}
            >Clear All</button>
          )}
        </div>

        {history.length === 0 ? (
          <div style={{
            padding: '32px 20px', textAlign: 'center',
            borderRadius: 16, background: theme.colors.surface,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center'
          }}>
            <Tv size={48} style={{ opacity: 0.4, marginBottom: 12, color: theme.colors.textPrimary }} />
            <div style={{ fontSize: 14, color: theme.colors.textMuted }}>
              Nothing watched yet
            </div>
          </div>
        ) : (
          <div style={{
            display: 'flex',
            gap: 16,
            overflowX: 'auto',
            padding: '0 20px 16px',
            margin: '0 -20px',
            scrollbarWidth: 'none',
            WebkitOverflowScrolling: 'touch',
          }}>
            {history.slice(0, 20).map(item => {
              const poster = getImageUrl(item.thumbnail, 'w500');
              const pct = item.duration > 0 ? Math.min((item.progress / item.duration) * 100, 100) : 0;

              return (
                <div
                  key={item.id}
                  style={{
                    width: 140,
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    cursor: 'pointer',
                  }}
                  onClick={() => navigate(`/media/${item.id}?type=${item.type}&autoPlay=true`)}
                >
                  <div style={{
                    width: '100%',
                    height: 200,
                    borderRadius: 12,
                    overflow: 'hidden',
                    position: 'relative',
                    background: theme.colors.surface,
                    border: `1.5px solid ${theme.colors.border}`,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
                  }}>
                    {poster ? (
                      <img src={poster} alt={item.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{
                        width: '100%', height: '100%',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: theme.colors.textMuted
                      }}>
                        <Film size={24} />
                      </div>
                    )}
                    {/* Play Overlay */}
                    <div style={{
                      position: 'absolute', inset: 0,
                      background: 'rgba(0,0,0,0.3)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center'
                    }}>
                      <Play size={24} color="#FFF" fill="#FFF" />
                    </div>
                    {/* Progress Bar */}
                    {pct > 0 && (
                      <div style={{
                        position: 'absolute', bottom: 0, left: 0, right: 0, height: 4,
                        background: theme.colors.border
                      }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: theme.colors.accent }} />
                      </div>
                    )}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    <div style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: theme.colors.textPrimary,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}>
                      {item.title}
                    </div>
                    {item.type === 'tv' && item.seasonNumber && (
                      <div style={{ fontSize: 11, color: theme.colors.textSecondary, marginTop: 2 }}>
                        S{item.seasonNumber} E{item.episodeNumber}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Themes */}
      <div className="settings-section" style={{ overflow: 'visible' }}>
        <span className="settings-section-title" style={{ color: theme.colors.textMuted }}>
          Theme
        </span>
        <div style={{
          display: 'flex',
          gap: 16,
          overflowX: 'auto',
          padding: '8px 20px 16px',
          margin: '0 -20px',
          scrollbarWidth: 'none',
          WebkitOverflowScrolling: 'touch',
        }}>
          {themeIds.map(id => {
            const configTokens = getThemeTokens(id, true);
            const active = themeId === id;
            return (
              <div
                key={id}
                onClick={() => setTheme(id)}
                style={{
                  width: 100,
                  height: 120,
                  borderRadius: 24,
                  flexShrink: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                  cursor: 'pointer',
                  border: active ? `2px solid ${configTokens.colors.accent}` : `1px solid ${theme.colors.border}`,
                  background: active ? `${configTokens.colors.accent}1A` : theme.colors.surface,
                  boxShadow: active ? `0 8px 24px ${configTokens.colors.accent}22` : 'none',
                  transition: 'all 0.2s ease-in-out',
                }}
              >
                {/* Premium Circular Swatch */}
                <div style={{
                  width: 54,
                  height: 54,
                  borderRadius: 27,
                  border: `3px solid ${theme.colors.surface}`,
                  marginBottom: 12,
                  boxShadow: '0 4px 10px rgba(0,0,0,0.3)',
                  background: `linear-gradient(135deg, ${configTokens.colors.accent} 0%, ${configTokens.colors.bg} 100%)`,
                }} />

                {/* Name */}
                <div style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: active ? configTokens.colors.accent : theme.colors.textPrimary,
                  textAlign: 'center',
                  fontFamily: theme.typography.fontFamily.bodyBold,
                  whiteSpace: 'nowrap',
                }}>
                  {THEME_NAMES[id]}
                </div>

                {active && (
                  <div style={{
                    position: 'absolute',
                    top: -6,
                    right: -6,
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    background: configTokens.colors.accent,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
                  }}>
                    <Check size={14} color="#000" strokeWidth={3} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* About */}
      <div className="settings-section" style={{ marginTop: 16 }}>
        <div style={{
          textAlign: 'center', padding: '24px 20px',
          borderRadius: 16, background: theme.colors.surface,
        }}>
          <div style={{
            fontFamily: "'DM Serif Display', serif",
            fontSize: 22, color: theme.colors.accent, marginBottom: 4,
          }}>FantasyFlix</div>
          <div style={{ fontSize: 12, color: theme.colors.textMuted }}>
            PWA v1.0.0 · Made with ❤️
          </div>
        </div>
      </div>

      <div style={{ height: 32 }} />
    </div>
  );
}

function getTimeAgo(timestamp) {
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}
