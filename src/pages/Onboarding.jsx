import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import { useAppStore } from '../stores/appStore';
import { fetchGenreThumbnail } from '../api/tmdb';
import { ArrowLeft, Check, X } from 'lucide-react';

const REMOTE_STUDIO_LOGOS = {
  netflix: 'https://image.tmdb.org/t/p/original/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg',
  jiohotstar: 'https://image.tmdb.org/t/p/original/kVqjgpcwvDJOhCupjcLzwwtOp52.jpg',
  prime: 'https://image.tmdb.org/t/p/original/pvske1MyAoymrs5bguRfVqYiM9a.jpg',
  hulu: 'https://image.tmdb.org/t/p/original/bxBlRPEPpMVDc4jMhSrTf2339DW.jpg',
  marvel: 'https://image.tmdb.org/t/p/original/hUzeosd33nzE5MCNsZxCGEKTXaQ.png',
  disney: 'https://image.tmdb.org/t/p/original/97yvRBw1GzX7fXprcF80er19ot.jpg',
  hbo: 'https://image.tmdb.org/t/p/original/jbe4gVSfRlbPTdESXhEKpornsfu.jpg',
  dc: 'https://image.tmdb.org/t/p/original/53WLa6t6HKBpIEUSmsit29kBUOV.png',
};

const REMOTE_LANG_IMAGES = {
  hi: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?q=80&w=600&auto=format&fit=crop',
  en: 'https://images.unsplash.com/photo-1440404653325-ab127d49abc1?q=80&w=600&auto=format&fit=crop',
  ta: 'https://images.unsplash.com/photo-1478720568477-152d9b164e26?q=80&w=600&auto=format&fit=crop',
  te: 'https://images.unsplash.com/photo-1517604931442-7e0c8ed2963c?q=80&w=600&auto=format&fit=crop',
  kn: 'https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&q=80&w=600',
  ml: 'https://images.unsplash.com/photo-1542204165-65bf26472b9b?q=80&w=600&auto=format&fit=crop',
};

const GENRES = [
  { id: 28, name: 'Action' },
  { id: 12, name: 'Adventure' },
  { id: 16, name: 'Animation' },
  { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' },
  { id: 99, name: 'Documentary' },
  { id: 18, name: 'Drama' },
  { id: 10751, name: 'Family' },
  { id: 10749, name: 'Romance' },
  { id: 878, name: 'Sci-Fi' },
];

export default function Onboarding() {
  const theme = useTheme();
  const navigate = useNavigate();

  const hasOnboarded = useAppStore(s => s.hasOnboarded);
  const setHasOnboarded = useAppStore(s => s.setHasOnboarded);
  
  const selectedGenreIds = useAppStore(s => s.selectedGenreIds);
  const toggleGenre = useAppStore(s => s.toggleGenre);

  const selectedLanguageIds = useAppStore(s => s.selectedLanguageIds);
  const toggleLanguage = useAppStore(s => s.toggleLanguage);
  const setActiveLanguage = useAppStore(s => s.setActiveLanguage);

  const activePlatform = useAppStore(s => s.activePlatform);
  const setActivePlatform = useAppStore(s => s.setActivePlatform);

  const [genreThumbnails, setGenreThumbnails] = useState({});

  useEffect(() => {
    // Fetch thumbnails for all onboarding genres
    GENRES.forEach(g => {
      fetchGenreThumbnail(g.id).then(url => {
        if (url) {
          setGenreThumbnails(prev => ({ ...prev, [g.id]: url }));
        }
      });
    });
  }, []);

  const handleContinue = () => {
    setHasOnboarded(true);
    // Refresh the home page cache so that new genres generate custom recommendations
    window.location.href = '/';
  };

  const hasSelection = selectedGenreIds.length > 0 || selectedLanguageIds.length > 0 || activePlatform !== null;

  return (
    <div style={{
      background: 'linear-gradient(135deg, #07060D 0%, #0F0E1A 100%)',
      minHeight: '100vh',
      color: '#FFF',
      paddingBottom: 140,
      position: 'relative',
    }}>
      {/* Close button (if they are re-visiting the onboarding/categories page) */}
      <div style={{
        paddingTop: 'calc(env(safe-area-inset-top, 12px) + 12px)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingLeft: 20,
        paddingRight: 20,
      }}>
        {hasOnboarded && (
          <button
            onClick={() => navigate(-1)}
            style={{
              width: 40, height: 40, borderRadius: 20,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(255,255,255,0.06)', border: 'none', color: '#fff',
              cursor: 'pointer'
            }}
          >
            <ArrowLeft size={20} />
          </button>
        )}
        <div style={{ flex: 1 }} />
        {hasOnboarded && (
          <button
            onClick={() => navigate('/')}
            style={{
              width: 40, height: 40, borderRadius: 20,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(255,255,255,0.06)', border: 'none', color: '#fff',
              cursor: 'pointer'
            }}
          >
            <X size={20} />
          </button>
        )}
      </div>

      {/* Main Title Block */}
      <div style={{ padding: '24px 20px 0' }} className="animate-fadeIn">
        <h1 style={{
          fontFamily: theme.typography.fontFamily.hero,
          fontSize: 38, fontWeight: 900, marginBottom: 8,
          background: 'linear-gradient(90deg, #FFFFFF 0%, #A9B1D6 100%)',
          WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent'
        }}>Explore</h1>
        <p style={{
          fontSize: 15, color: '#A9B1D6', lineHeight: 1.5, opacity: 0.8
        }}>Discover content by genres, languages, and platforms.</p>
      </div>

      {/* Sections list */}
      <div style={{ marginTop: 32 }} className="animate-fadeIn">
        
        {/* 1. Studios & Platforms */}
        <div style={{ marginBottom: 32 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginLeft: 20, marginBottom: 12 }}>
            Studios & Platforms
          </h2>
          <div style={{
            display: 'flex', gap: 12, overflowX: 'auto',
            padding: '0 20px 8px', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch'
          }}>
            {Object.keys(REMOTE_STUDIO_LOGOS).map(id => {
              const isSelected = activePlatform === id;
              return (
                <div
                  key={id}
                  onClick={() => {
                    setActivePlatform(id);
                    setHasOnboarded(true);
                    navigate('/');
                  }}
                  style={{
                    width: 120, height: 74, borderRadius: 16, flexShrink: 0,
                    border: `1.5px solid ${isSelected ? theme.colors.accent : 'rgba(255,255,255,0.08)'}`,
                    overflow: 'hidden', position: 'relative', cursor: 'pointer',
                    background: 'rgba(255,255,255,0.02)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    padding: 10, transition: 'all 0.2s'
                  }}
                >
                  <img
                    src={REMOTE_STUDIO_LOGOS[id]}
                    alt={id}
                    style={{ width: '100%', height: '100%', objectFit: 'contain', zIndex: 2 }}
                  />
                  {isSelected && (
                    <div style={{
                      position: 'absolute', top: 6, right: 6,
                      width: 18, height: 18, borderRadius: 9,
                      background: theme.colors.accent, display: 'flex',
                      alignItems: 'center', justifyContent: 'center', zIndex: 3
                    }}>
                      <Check size={11} color="#000" strokeWidth={3} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 2. Popular Languages */}
        <div style={{ marginBottom: 32 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginLeft: 20, marginBottom: 12 }}>
            Popular Languages
          </h2>
          <div style={{
            display: 'flex', gap: 12, overflowX: 'auto',
            padding: '0 20px 8px', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch'
          }}>
            {[
              { id: 'hi', native: 'हिन्दी', name: 'Hindi' },
              { id: 'en', native: 'English', name: 'English' },
              { id: 'ta', native: 'தமிழ்', name: 'Tamil' },
              { id: 'te', native: 'తెలుగు', name: 'Telugu' },
              { id: 'kn', native: 'ಕನ್ನಡ', name: 'Kannada' },
              { id: 'ml', native: 'മലയാളം', name: 'Malayalam' },
            ].map(lang => {
              const isSelected = selectedLanguageIds.includes(lang.id);
              return (
                <div
                  key={lang.id}
                  onClick={() => {
                    if (selectedGenreIds.length > 0) {
                      toggleLanguage(lang.id);
                    } else {
                      setActiveLanguage(lang.id);
                      setHasOnboarded(true);
                      navigate('/');
                    }
                  }}
                  style={{
                    width: 150, height: 86, borderRadius: 16, flexShrink: 0,
                    border: `1.5px solid ${isSelected ? theme.colors.accent : 'rgba(255,255,255,0.08)'}`,
                    overflow: 'hidden', position: 'relative', cursor: 'pointer',
                    display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
                    padding: 12, transition: 'all 0.2s'
                  }}
                >
                  <img
                    src={REMOTE_LANG_IMAGES[lang.id]}
                    alt={lang.name}
                    style={{
                      position: 'absolute', inset: 0, width: '100%', height: '100%',
                      objectFit: 'cover', zIndex: 1, opacity: 0.65
                    }}
                  />
                  <div style={{
                    position: 'absolute', inset: 0, zIndex: 2,
                    background: 'linear-gradient(180deg, rgba(0,0,0,0.2) 0%, rgba(0,0,0,0.85) 100%)'
                  }} />
                  <div style={{ zIndex: 3 }}>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>{lang.native}</div>
                    <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 2 }}>{lang.name}</div>
                  </div>
                  {isSelected && (
                    <div style={{
                      position: 'absolute', top: 8, right: 8,
                      width: 18, height: 18, borderRadius: 9,
                      background: theme.colors.accent, display: 'flex',
                      alignItems: 'center', justifyContent: 'center', zIndex: 3
                    }}>
                      <Check size={11} color="#000" strokeWidth={3} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Popular Genres */}
        <div style={{ marginBottom: 32 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginLeft: 20, marginBottom: 12 }}>
            Popular Genres
          </h2>
          <div style={{
            display: 'flex', gap: 12, overflowX: 'auto',
            padding: '0 20px 8px', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch'
          }}>
            {GENRES.map(genre => {
              const isSelected = selectedGenreIds.includes(genre.id);
              const thumb = genreThumbnails[genre.id];
              return (
                <div
                  key={genre.id}
                  onClick={() => toggleGenre(genre.id)}
                  style={{
                    width: 140, height: 86, borderRadius: 16, flexShrink: 0,
                    border: `1.5px solid ${isSelected ? theme.colors.accent : 'rgba(255,255,255,0.08)'}`,
                    overflow: 'hidden', position: 'relative', cursor: 'pointer',
                    display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
                    padding: 12, transition: 'all 0.2s',
                    background: 'rgba(255,255,255,0.02)'
                  }}
                >
                  {thumb && (
                    <img
                      src={thumb}
                      alt={genre.name}
                      style={{
                        position: 'absolute', inset: 0, width: '100%', height: '100%',
                        objectFit: 'cover', zIndex: 1, opacity: 0.55
                      }}
                    />
                  )}
                  <div style={{
                    position: 'absolute', inset: 0, zIndex: 2,
                    background: 'linear-gradient(180deg, rgba(0,0,0,0.1) 0%, rgba(0,0,0,0.85) 100%)'
                  }} />
                  <div style={{ zIndex: 3 }}>
                    <div style={{ fontSize: 15, fontWeight: 700 }}>{genre.name}</div>
                  </div>
                  {isSelected && (
                    <div style={{
                      position: 'absolute', top: 8, right: 8,
                      width: 18, height: 18, borderRadius: 9,
                      background: theme.colors.accent, display: 'flex',
                      alignItems: 'center', justifyContent: 'center', zIndex: 3
                    }}>
                      <Check size={11} color="#000" strokeWidth={3} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

      </div>

      {/* Floating Continue / Skip Button at Bottom */}
      <div style={{
        position: 'fixed', bottom: 'calc(env(safe-area-inset-bottom, 12px) + 20px)',
        left: 20, right: 20, zIndex: 100
      }}>
        <button
          onClick={handleContinue}
          style={{
            width: '100%', padding: '16px', borderRadius: 30, border: 'none',
            background: hasSelection
              ? `linear-gradient(90deg, ${theme.colors.accent} 0%, ${theme.colors.accent2 || theme.colors.accent} 100%)`
              : 'rgba(255,255,255,0.06)',
            backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
            color: hasSelection ? '#000' : 'rgba(255,255,255,0.6)',
            fontSize: 16, fontWeight: 700, cursor: 'pointer',
            boxShadow: hasSelection ? `0 8px 30px ${theme.colors.accent}44` : 'none',
            transition: 'all 0.3s'
          }}
        >
          {hasSelection ? 'Continue' : 'Skip & Explore'}
        </button>
      </div>
    </div>
  );
}
