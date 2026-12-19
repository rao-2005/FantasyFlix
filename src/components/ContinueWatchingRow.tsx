import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Play, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useHistoryStore, HistoryItem } from '../store/historyStore';
import { useProviderStore } from '../store/providerStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { useOfflineFirst } from './downloads/helpers';
import { FavoriteHeartBadge } from './ui/FavoriteHeartBadge';
import { fetchMovieDetails } from '../api/tmdb';
import { EASE_OUT_EXPO } from '../utils/animations';
import { scrollBehavior } from '../store/effectsStore';
import { usesTmdb, playRoute } from '../types/media';

interface ContinueWatchingCardProps {
  item: HistoryItem;
  onResume: (item: HistoryItem) => void;
  onRemove: (id: string) => void;
}

function ContinueWatchingCard({ item, onResume, onRemove }: ContinueWatchingCardProps) {
  const updateItem = useHistoryStore(s => s.updateItem);
  const isFavorite = useFavoritesStore(s => s.isFavorite(item.id));

  const getImgSrc = (path?: string) => {
    if (!path) return '';
    if (path.startsWith('http')) return path;
    return `https://image.tmdb.org/t/p/w500${path}`;
  };

  const [imageSrc, setImageSrc] = useState<string>(() => {
    if (item.backdrop) return getImgSrc(item.backdrop);
    if (item.thumbnail) return getImgSrc(item.thumbnail);
    return '';
  });

  // If no backdrop is stored, fetch movie/tv details to retrieve & cache backdrop_path.
  //
  // Anime is skipped: this is a TMDB lookup and an anime's id is a MyAnimeList
  // id, so TMDB would return an unrelated title and we would cache *its*
  // backdrop onto this record. Anime already carries its MAL cover as the
  // thumbnail, so there is nothing to fetch.
  useEffect(() => {
    let isMounted = true;
    if (!item.backdrop && item.id && usesTmdb(item.type)) {
      fetchMovieDetails(item.id, item.type as 'movie' | 'tv')
        .then(data => {
          if (!isMounted || !data) return;
          if (data.backdrop_path) {
            setImageSrc(getImgSrc(data.backdrop_path));
            updateItem(item.id, { backdrop: data.backdrop_path });
          }
        })
        .catch(() => {});
    }
    return () => {
      isMounted = false;
    };
  }, [item.id, item.type, item.backdrop, updateItem]);

  // Calculate percentage watched
  const pct = item.duration > 0
    ? Math.min(Math.max(Math.round((item.progress / item.duration) * 100), 2), 100)
    : (item.progress > 0 ? 15 : 0);

  // Remaining time text
  const getTimeLeftText = () => {
    if (item.duration > 0 && item.progress > 0) {
      const remaining = Math.max(0, item.duration - item.progress);
      if (remaining < 60) return 'Less than 1m left';
      const h = Math.floor(remaining / 3600);
      const m = Math.floor((remaining % 3600) / 60);
      if (h > 0) return `${h}h ${m}m left`;
      return `${m}m left`;
    }
    if (item.duration > 0 && item.progress === 0) {
      const h = Math.floor(item.duration / 3600);
      const m = Math.floor((item.duration % 3600) / 60);
      return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
    }
    if (item.progress > 0) {
      const h = Math.floor(item.progress / 3600);
      const m = Math.floor((item.progress % 3600) / 60);
      if (h > 0) return `${h}h ${m}m watched`;
      return `${m}m watched`;
    }
    return 'Started';
  };

  const titleDisplay = item.type === 'tv'
    ? `S${item.seasonNumber || 1}:E${item.episodeNumber || 1} • ${item.title}`
    : item.title;

  return (
    <div
      className="landscape-tile"
      onClick={() => onResume(item)}
      title={`Resume ${item.title}`}
    >
      <div className="landscape-tile-media">
        {imageSrc ? (
          <img
            src={imageSrc}
            alt={item.title}
            className="landscape-tile-img"
            loading="lazy"
            decoding="async"
            onError={() => {
              if (item.thumbnail && imageSrc !== getImgSrc(item.thumbnail)) {
                setImageSrc(getImgSrc(item.thumbnail));
              }
            }}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--raised)',
            }}
          >
            <Play size={28} color="var(--muted)" />
          </div>
        )}

        <div className="landscape-tile-gradient" />

        {/* Favorite Heart Badge at top-left if in favourites */}
        <FavoriteHeartBadge isFavorite={isFavorite} style={{ top: 10, left: 10, right: 'auto' }} />

        {/* Play Icon Badge at bottom-left */}
        <div className="landscape-tile-play-badge">
          <Play size={13} fill="currentColor" style={{ marginLeft: 2 }} />
        </div>

        {/* Dismiss / Remove Button at top-right */}
        <button
          className="landscape-tile-dismiss"
          title="Remove from Continue Watching"
          aria-label="Remove"
          onClick={e => {
            e.stopPropagation();
            onRemove(item.id);
          }}
        >
          <X size={14} />
        </button>

        {/* Purple Progress Bar along bottom edge */}
        <div className="landscape-tile-progress-track">
          <div
            className="landscape-tile-progress-fill"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Info below card */}
      <div className="landscape-tile-info">
        <div className="landscape-tile-title">{titleDisplay}</div>
        <div className="landscape-tile-subtext">{getTimeLeftText()}</div>
      </div>
    </div>
  );
}

export function ContinueWatchingRow() {
  const navigate = useNavigate();
  const history = useHistoryStore(s => s.history);
  const removeFromHistory = useHistoryStore(s => s.removeFromHistory);
  const providers = useProviderStore(s => s.providers);
  const selectProvider = useProviderStore(s => s.selectProvider);
  const playOfflineIfAvailable = useOfflineFirst();

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  // Filter out items that are practically finished (>95% watched)
  const continueWatchingItems = React.useMemo(() => {
    return history.filter(item => {
      if (item.duration > 0 && item.progress / item.duration >= 0.95) {
        return false;
      }
      return true;
    });
  }, [history]);

  const checkScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setCanScrollLeft(scrollLeft > 6);
      setCanScrollRight(Math.ceil(scrollLeft + clientWidth) < scrollWidth - 10);
    }
  };

  useEffect(() => {
    checkScroll();
    window.addEventListener('resize', checkScroll);
    return () => window.removeEventListener('resize', checkScroll);
  }, [continueWatchingItems]);

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      const { clientWidth } = scrollRef.current;
      const scrollAmount = direction === 'left' ? -clientWidth + 140 : clientWidth - 140;
      scrollRef.current.scrollBy({ left: scrollAmount, behavior: scrollBehavior() });
    }
  };

  const resume = async (item: HistoryItem) => {
    const finished = item.duration > 0 && item.progress / item.duration >= 0.95;
    const resumeSec = item.progress > 5 && !finished ? Math.floor(item.progress) : 0;

    // Downloaded local file always takes precedence over online streaming.
    if (await playOfflineIfAvailable(
      {
        ids: [item.id, ...(item.aliases || [])],
        title: item.title,
        type: item.type,
        season: item.type === 'tv' ? (item.seasonNumber || 1) : undefined,
        episode: item.type === 'tv' ? (item.episodeNumber || 1) : undefined,
      },
      resumeSec,
    )) return;
    const byId = item.selectedProviderId
      ? providers.find(p => p.id === item.selectedProviderId)
      : undefined;
    const byName = item.selectedProvider
      ? providers.find(p => p.name.toLowerCase() === item.selectedProvider?.toLowerCase())
      : undefined;
    const byIndex = item.selectedProviderIndex !== undefined && item.selectedProviderIndex >= 0
      ? providers[item.selectedProviderIndex]
      : undefined;
    const target = byId || byName || byIndex;
    if (target) selectProvider(target.id);

    const params = new URLSearchParams();
    if (item.type === 'tv') {
      params.set('season', String(item.seasonNumber || 1));
      params.set('episode', String(item.episodeNumber || 1));
    }
    if (item.progress > 0) {
      params.set('progress', String(Math.floor(item.progress)));
    }

    const serverId = target?.id || item.selectedProviderId || (item.selectedProvider ? item.selectedProvider.toLowerCase() : undefined);
    const serverName = target?.name || item.selectedProvider;
    if (serverId) {
      params.set('server', serverId);
      params.set('providerId', serverId);
    }
    if (serverName) {
      params.set('provider', serverName);
    }
    if (item.selectedMirror !== undefined && item.selectedMirror >= 0) {
      params.set('mirror', String(item.selectedMirror));
    }
    if (item.selectedLanguage) {
      params.set('lang', item.selectedLanguage);
      params.set('language', item.selectedLanguage);
    }

    navigate(playRoute(item.type, item.id, { season: item.seasonNumber, episode: item.episodeNumber, progress: resumeSec }), {
      state: {
        title: item.title,
        poster: item.thumbnail,
        backdrop: item.backdrop,
        server: serverId,
        providerId: serverId,
        provider: serverName,
        mirror: item.selectedMirror ?? 0,
        progress: Math.floor(item.progress || 0),
        selectedLanguage: item.selectedLanguage,
        language: item.selectedLanguage,
      },
    });
  };

  if (continueWatchingItems.length === 0) {
    return null;
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
      style={{ marginTop: 24, marginBottom: 12 }}
      aria-label="Continue Watching"
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h2 style={{ fontSize: '1.35rem', fontWeight: 600, letterSpacing: '-0.02em' }}>
          Continue Watching
        </h2>
      </div>

      <div
        className="row-scroll-container"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {isHovered && canScrollLeft && (
          <button
            onClick={() => scroll('left')}
            className="row-scroll-btn left"
            aria-label="Scroll left"
          >
            <ChevronLeft size={24} />
          </button>
        )}

        <div
          ref={scrollRef}
          onScroll={checkScroll}
          className="row-scroll-track"
        >
          {continueWatchingItems.map(item => (
            <ContinueWatchingCard
              key={`${item.type}-${item.id}`}
              item={item}
              onResume={resume}
              onRemove={removeFromHistory}
            />
          ))}
        </div>

        {isHovered && canScrollRight && (
          <button
            onClick={() => scroll('right')}
            className="row-scroll-btn right"
            aria-label="Scroll right"
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>
    </motion.section>
  );
}
