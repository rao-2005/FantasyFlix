import { useNavigate } from 'react-router-dom';
import { getImageUrl } from '../api/tmdb';
import { useTheme } from '../hooks/useTheme';
import { useAppStore } from '../stores/appStore';
import { Heart, Film, Check } from 'lucide-react';

export function MovieCard({
  movie, width = 140, height = 210, showTitle = false, style = {}, index = 0,
  isSelectionMode = false, isSelected = false, onSelectionToggle = null
}) {
  const navigate = useNavigate();
  const theme = useTheme();
  const isFavorite = useAppStore(state => state.isFavorite(movie.id));
  const toggleFavorite = useAppStore(state => state.toggleFavorite);

  if (!movie) {
    return (
      <div
        className="skeleton"
        style={{ width, height, borderRadius: theme.borderRadius.card, ...style }}
      />
    );
  }

  const title = movie.title || movie.name || 'Untitled';
  const poster = getImageUrl(movie.poster_path, 'w500');
  const type = movie.media_type || 'movie';

  const handleFavoritePress = (e) => {
    e.stopPropagation();
    toggleFavorite(movie);
  };

  const handlePress = () => {
    if (isSelectionMode && onSelectionToggle) {
      onSelectionToggle(movie.id);
    } else {
      navigate(`/media/${movie.id}?type=${type}`);
    }
  };

  return (
    <div
      className="movie-card-container animate-fadeIn"
      style={{
        width,
        marginRight: style.marginRight !== undefined ? style.marginRight : 16,
        display: 'inline-flex',
        flexDirection: 'column',
        ...style
      }}
    >
      <div
        className="movie-card"
        style={{
          width: '100%',
          height,
          borderRadius: theme.borderRadius.card,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface,
          position: 'relative',
          cursor: 'pointer',
          border: isSelected ? `2.5px solid ${theme.colors.accent}` : 'none',
          boxShadow: isSelected ? `0 0 15px ${theme.colors.accent}44` : 'none',
          transition: 'all 0.2s ease-in-out',
        }}
        onClick={handlePress}
      >
        {/* Faint Inner-Light Rim */}
        <div
          className="rim-highlight"
          style={{
            borderColor: theme.colors.rimLight,
            borderRadius: theme.borderRadius.card - 1,
          }}
        />

        {poster ? (
          <img
            src={poster}
            alt={title}
            loading="lazy"
            style={{ borderRadius: theme.borderRadius.card - 1, objectFit: 'cover', width: '100%', height: '100%' }}
          />
        ) : (
          <div style={{
            width: '100%', height: '100%',
            background: theme.colors.surface,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            borderRadius: theme.borderRadius.card - 1,
            color: theme.colors.textMuted
          }}>
            <Film size={36} />
          </div>
        )}

        {/* Favorite Badge */}
        {!isSelectionMode && isFavorite && (
          <button
            className="favorite-badge"
            onClick={handleFavoritePress}
            style={{
              position: 'absolute',
              top: 8,
              right: 8,
              backgroundColor: 'rgba(0,0,0,0.5)',
              borderRadius: 12,
              padding: 6,
              zIndex: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: 'none',
              cursor: 'pointer',
            }}
          >
            <Heart size={12} fill={theme.colors.accent} color={theme.colors.accent} />
          </button>
        )}

        {/* Selection overlay & badge */}
        {isSelectionMode && (
          <div style={{
            position: 'absolute',
            top: 8,
            right: 8,
            width: 22,
            height: 22,
            borderRadius: 11,
            border: isSelected ? 'none' : '2px solid #FFF',
            backgroundColor: isSelected ? theme.colors.accent : 'rgba(0,0,0,0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10,
            boxShadow: '0 2px 6px rgba(0,0,0,0.3)'
          }}>
            {isSelected && <Check size={14} color="#000" strokeWidth={3} />}
          </div>
        )}
      </div>

      {showTitle && (
        <div
          className="card-title-under"
          style={{
            marginTop: 8,
            fontSize: 12,
            fontWeight: 500,
            color: theme.colors.textPrimary,
            fontFamily: theme.typography.fontFamily.bodyMedium,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            width: '100%',
          }}
        >
          {title}
        </div>
      )}
    </div>
  );
}
