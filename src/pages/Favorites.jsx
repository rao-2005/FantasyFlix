import { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../hooks/useTheme';
import { useAppStore } from '../stores/appStore';
import { MovieCard } from '../components/MovieCard';
import { BottomSheet } from '../components/BottomSheet';
import { ArrowDownUp, CheckSquare, X, Heart, Trash, AlertTriangle, Check } from 'lucide-react';

export default function Favorites() {
  const theme = useTheme();
  const favorites = useAppStore(s => s.favoriteMovies);
  const toggleFavorite = useAppStore(s => s.toggleFavorite);

  const [sortOption, setSortOption] = useState('dateAdded');
  const [isSortSheetVisible, setIsSortSheetVisible] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isDeleteModalVisible, setIsDeleteModalVisible] = useState(false);

  const handleSelectionToggle = (id) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const cancelSelection = () => {
    setIsSelectionMode(false);
    setSelectedIds([]);
  };

  const confirmDelete = () => {
    selectedIds.forEach(id => {
      const movie = favorites.find(m => m.id === id);
      if (movie) toggleFavorite(movie);
    });
    setIsSelectionMode(false);
    setSelectedIds([]);
    setIsDeleteModalVisible(false);
  };

  const sortedMovies = useMemo(() => {
    const list = [...favorites];
    switch (sortOption) {
      case 'nameAsc':
        return list.sort((a, b) => (a.title || a.name || '').localeCompare(b.title || b.name || ''));
      case 'nameDesc':
        return list.sort((a, b) => (b.title || b.name || '').localeCompare(a.title || a.name || ''));
      case 'releaseDate':
        return list.sort((a, b) => {
          const dateA = new Date(a.release_date || a.first_air_date || 0).getTime();
          const dateB = new Date(b.release_date || b.first_air_date || 0).getTime();
          return dateB - dateA;
        });
      case 'dateAdded':
      default:
        return list.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    }
  }, [favorites, sortOption]);

  const CARD_W = (window.innerWidth - 48) / 2 - 8;
  const CARD_H = CARD_W * 1.5;

  return (
    <div className="page-enter safe-bottom" style={{ background: theme.colors.bg, minHeight: '100vh', paddingBottom: 140 }}>
      {/* Header Container */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '16px 20px 12px',
        paddingTop: 'calc(env(safe-area-inset-top, 24px) + 16px)',
        borderBottom: `0.5px solid ${theme.colors.border}`,
      }}>
        <span style={{
          fontFamily: theme.typography.fontFamily.hero,
          fontSize: 32,
          fontWeight: '900',
          color: theme.colors.textPrimary,
        }}>
          My Collection
        </span>

        {favorites.length > 0 && (
          <div style={{ display: 'flex', gap: 10 }}>
            {!isSelectionMode && (
              <button
                onClick={() => setIsSortSheetVisible(true)}
                style={{
                  width: 40, height: 40, borderRadius: 20,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: `${theme.colors.accent}22`, border: 'none',
                  color: theme.colors.accent, cursor: 'pointer',
                  transition: 'transform 0.2s',
                }}
                className="interactive-button"
              >
                <ArrowDownUp size={18} />
              </button>
            )}
            <button
              onClick={isSelectionMode ? cancelSelection : () => setIsSelectionMode(true)}
              style={{
                width: 40, height: 40, borderRadius: 20,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: isSelectionMode ? 'rgba(255,255,255,0.1)' : `${theme.colors.accent}22`,
                border: 'none',
                color: isSelectionMode ? theme.colors.textPrimary : theme.colors.accent,
                cursor: 'pointer',
                transition: 'transform 0.2s',
              }}
              className="interactive-button"
            >
              {isSelectionMode ? <X size={20} /> : <CheckSquare size={18} />}
            </button>
          </div>
        )}
      </div>

      {/* Movies Grid */}
      {sortedMovies.length > 0 ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, 1fr)',
            gap: '16px 20px',
            padding: '20px',
          }}
          className="stagger-children"
        >
          {sortedMovies.map((m, idx) => (
            <MovieCard
              key={m.id}
              movie={m}
              width="100%"
              height={CARD_H}
              showTitle
              style={{
                marginRight: 0,
                animationDelay: `${(idx % 8) * 0.05}s`
              }}
              isSelectionMode={isSelectionMode}
              isSelected={selectedIds.includes(m.id)}
              onSelectionToggle={handleSelectionToggle}
            />
          ))}
        </div>
      ) : (
        <div className="empty-state" style={{ marginTop: 80 }}>
          <Heart size={48} style={{ opacity: 0.4, marginBottom: 12, color: theme.colors.accent }} />
          <span style={{ fontSize: 20, fontWeight: 700, color: theme.colors.textPrimary }}>
            Your collection is empty
          </span>
          <span style={{ fontSize: 14, color: theme.colors.textMuted, maxWidth: 280, textAlign: 'center', marginTop: 8, lineHeight: 1.5 }}>
            Tap the heart icon on any movie or series detail page to save it to your local premium collection.
          </span>
        </div>
      )}

      {/* Selection Mode Bottom Action Bar */}
      {isSelectionMode && selectedIds.length > 0 && createPortal(
        <div
          className="animate-slideUp"
          style={{
            position: 'fixed',
            bottom: 'calc(env(safe-area-inset-bottom, 12px) + 90px)',
            left: 20, right: 20,
            zIndex: 1000,
          }}
        >
          <button
            onClick={() => setIsDeleteModalVisible(true)}
            style={{
              width: '100%',
              padding: '16px',
              borderRadius: 30,
              border: 'none',
              background: `linear-gradient(90deg, ${theme.colors.accent} 0%, ${theme.colors.accent2 || theme.colors.accent} 100%)`,
              color: '#000',
              fontWeight: 700,
              fontSize: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: 'pointer',
              boxShadow: `0 8px 30px ${theme.colors.accent}44`,
            }}
          >
            <Trash size={18} />
            Remove ({selectedIds.length})
          </button>
        </div>,
        document.body
      )}

      {/* Delete Confirmation Dialog */}
      {isDeleteModalVisible && createPortal(
        <div style={{
          position: 'fixed', inset: 0,
          background: 'rgba(0,0,0,0.6)',
          backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 20000, padding: 24,
        }}>
          <div style={{
            background: theme.colors.surface,
            border: `1px solid ${theme.colors.border}`,
            borderRadius: 24,
            padding: 24,
            width: '100%',
            maxWidth: 320,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
          }} className="animate-scaleIn">
            <div style={{
              width: 56, height: 56, borderRadius: 28,
              background: `${theme.colors.accent}1A`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              marginBottom: 16,
            }}>
              <AlertTriangle size={28} color={theme.colors.accent} />
            </div>
            <h3 style={{ fontSize: 18, fontWeight: 700, color: theme.colors.textPrimary, marginBottom: 8 }}>
              Remove Items?
            </h3>
            <p style={{ fontSize: 13, color: theme.colors.textSecondary, marginBottom: 24, lineHeight: 1.5 }}>
              Are you sure you want to remove {selectedIds.length} items from your collection?
            </p>
            <div style={{ display: 'flex', gap: 12, width: '100%' }}>
              <button
                onClick={() => setIsDeleteModalVisible(false)}
                style={{
                  flex: 1, padding: '12px', borderRadius: 16, border: 'none',
                  background: theme.colors.border, color: theme.colors.textSecondary,
                  fontSize: 14, fontWeight: 700, cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                style={{
                  flex: 1, padding: '12px', borderRadius: 16, border: 'none',
                  background: theme.colors.accent, color: '#000',
                  fontSize: 14, fontWeight: 700, cursor: 'pointer'
                }}
              >
                Remove
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Sort Sheet */}
      <BottomSheet
        visible={isSortSheetVisible}
        onClose={() => setIsSortSheetVisible(false)}
        title="Sort By"
      >
        {[
          { id: 'dateAdded', label: 'Date Added' },
          { id: 'releaseDate', label: 'Release Date' },
          { id: 'nameAsc', label: 'A-Z' },
          { id: 'nameDesc', label: 'Z-A' },
        ].map(opt => {
          const isActive = sortOption === opt.id;
          return (
            <button
              key={opt.id}
              onClick={() => {
                setSortOption(opt.id);
                setIsSortSheetVisible(false);
              }}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                width: '100%', padding: '16px',
                borderRadius: 12, marginBottom: 4,
                background: isActive ? `${theme.colors.accent}14` : 'transparent',
                border: isActive ? `1px solid ${theme.colors.accent}` : '1.5px solid transparent',
                color: isActive ? theme.colors.accent : theme.colors.textPrimary,
                fontWeight: isActive ? 700 : 500, fontSize: 16,
                cursor: 'pointer',
              }}
            >
              {opt.label}
              {isActive && <Check size={18} />}
            </button>
          );
        })}
      </BottomSheet>
    </div>
  );
}
