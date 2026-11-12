import { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { fetchMovieDetails, fetchSimilar, Movie } from '../api/tmdb';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play,
  ArrowLeft,
  Users,
  ChevronDown,
  Clock,
  Calendar,
  Star,
  Film,
  X,
  ChevronLeft,
  ChevronRight,
  User,
  Download,
  Layers,
} from 'lucide-react';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useProviderStore } from '../store/providerStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { useHistoryStore, historyMatches } from '../store/historyStore';
import { FavoriteToggleButton } from '../components/ui/FavoriteToggleButton';
import { FavoriteHeartBadge } from '../components/ui/FavoriteHeartBadge';
import { DownloadModal, DownloadTarget } from '../components/ui/DownloadModal';
import { EASE_OUT_EXPO, popoverVariants, buttonPressProps } from '../utils/animations';

function CastCard({ person }: { person: any }) {
  const [imgError, setImgError] = useState(false);
  const profileUrl = person.profile_path && !imgError
    ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
    : null;

  return (
    <motion.div
      whileHover={{ y: -4, scale: 1.06 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      style={{
        width: 72,
        minWidth: 72,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 7,
        userSelect: 'none',
        cursor: 'default',
      }}
    >
      {/* Circular avatar */}
      <div
        style={{
          width: 72,
          height: 72,
          borderRadius: '50%',
          overflow: 'hidden',
          background: 'var(--surface)',
          border: '2px solid var(--line)',
          boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
          transition: 'border-color 0.2s, box-shadow 0.2s',
          flexShrink: 0,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.borderColor = 'rgba(139, 92, 247, 0.6)';
          e.currentTarget.style.boxShadow = '0 6px 18px rgba(0,0,0,0.65), 0 0 14px var(--accent-glow)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.borderColor = 'var(--line)';
          e.currentTarget.style.boxShadow = '0 4px 14px rgba(0,0,0,0.45)';
        }}
      >
        {profileUrl ? (
          <img
            src={profileUrl}
            alt={person.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(145deg, rgba(21,18,31,0.9), rgba(14,12,22,0.95))',
              color: 'var(--muted)',
              fontSize: '1.1rem',
              fontWeight: 700,
              letterSpacing: '0.04em',
            }}
          >
            {person.name ? person.name.split(' ').map((n: string) => n[0]).slice(0, 2).join('') : <User size={22} style={{ opacity: 0.45 }} />}
          </div>
        )}
      </div>

      {/* Name + Character */}
      <div style={{ textAlign: 'center', width: '100%' }}>
        <p
          title={person.name}
          style={{
            fontSize: '0.72rem',
            fontWeight: 600,
            color: 'var(--text)',
            margin: 0,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            letterSpacing: '-0.005em',
          }}
        >
          {person.name}
        </p>
        {person.character && (
          <p
            title={person.character}
            style={{
              fontSize: '0.65rem',
              color: 'var(--muted)',
              margin: '2px 0 0 0',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              lineHeight: 1.3,
              opacity: 0.75,
            }}
          >
            {person.character}
          </p>
        )}
      </div>
    </motion.div>
  );
}

// ── More Like This Section ────────────────────────────────────────────────────────────────
function MoreLikeThisSection({ id, mediaType }: { id: number | string; mediaType: 'movie' | 'tv' }) {
  const [items, setItems] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    fetchSimilar(id, mediaType).then(data => {
      setItems(data.slice(0, 20));
      setLoading(false);
    });
  }, [id, mediaType]);

  const checkScroll = useCallback(() => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setCanScrollLeft(scrollLeft > 6);
      setCanScrollRight(Math.ceil(scrollLeft + clientWidth) < scrollWidth - 10);
    }
  }, []);

  useEffect(() => { checkScroll(); }, [items, checkScroll]);

  const scroll = (dir: 'left' | 'right') => {
    if (!scrollRef.current) return;
    const amt = dir === 'left' ? -scrollRef.current.clientWidth + 120 : scrollRef.current.clientWidth - 120;
    scrollRef.current.scrollBy({ left: amt, behavior: 'smooth' });
  };

  if (!loading && items.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.35, ease: EASE_OUT_EXPO }}
      style={{ padding: '0 48px 80px 84px', position: 'relative', zIndex: 15 }}
    >
      <h2 style={{
        fontSize: '1.45rem',
        fontWeight: 700,
        letterSpacing: '-0.025em',
        marginBottom: 20,
        color: 'var(--text)',
      }}>
        More Like This
      </h2>

      {/* Scrollable row container */}
      <div
        style={{ position: 'relative' }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {/* Left Arrow */}
        {isHovered && canScrollLeft && (
          <button
            onClick={() => scroll('left')}
            aria-label="Scroll left"
            style={{
              position: 'absolute', left: -16, top: '50%', transform: 'translateY(-50%)',
              zIndex: 5, width: 36, height: 36, borderRadius: '50%',
              background: 'rgba(15,15,22,0.85)', border: '1px solid var(--line)',
              color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', backdropFilter: 'blur(8px)',
            }}
          >
            <ChevronLeft size={18} />
          </button>
        )}

        <div
          ref={scrollRef}
          onScroll={checkScroll}
          style={{
            display: 'flex', gap: 12, overflowX: 'auto',
            paddingTop: 10, paddingBottom: 14,
            marginTop: -10,
            scrollBehavior: 'smooth',
          }}
        >
          {loading
            ? Array.from({ length: 8 }).map((_, i) => (
                <div key={i} style={{
                  width: 140, height: 210, borderRadius: 12, flexShrink: 0,
                  background: 'rgba(255,255,255,0.05)', animation: 'pulse 1.5s ease-in-out infinite',
                }} />
              ))
            : items.map(item => (
                <Link
                  key={item.id}
                  to={`/media/${item.media_type || mediaType}/${item.id}`}
                  style={{ textDecoration: 'none', color: 'inherit', display: 'block', flexShrink: 0 }}
                >
                  <div className="poster-tile" style={{ width: 140 }}>
                    <div className="poster-tile-image-wrap" style={{ height: 210, borderRadius: 12 }}>
                      {item.poster_path ? (
                        <img
                          src={
                            item.poster_path.startsWith('http')
                              ? item.poster_path
                              : `https://image.tmdb.org/t/p/w342${item.poster_path}`
                          }
                          alt={item.title || item.name}
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <div style={{
                          width: '100%', height: '100%', display: 'flex', alignItems: 'center',
                          justifyContent: 'center', background: 'var(--surface)',
                        }}>
                          <Film size={32} style={{ opacity: 0.3 }} />
                        </div>
                      )}

                      {/* Hover overlay — title, year, rating */}
                      <div className="poster-card-overlay">
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff', lineHeight: 1.25 }}>
                          {item.title || item.name}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, fontSize: 11, color: 'var(--muted)' }}>
                          <span>{item.release_date?.substring(0, 4) || item.first_air_date?.substring(0, 4)}</span>
                          {item.vote_average ? (
                            <span style={{ color: '#fbbf24' }}>★ {item.vote_average.toFixed(1)}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="poster-tile-title">{item.title || item.name}</div>
                  </div>
                </Link>
              ))
          }
        </div>

        {/* Right Arrow */}
        {isHovered && canScrollRight && (
          <button
            onClick={() => scroll('right')}
            aria-label="Scroll right"
            style={{
              position: 'absolute', right: -16, top: '50%', transform: 'translateY(-50%)',
              zIndex: 5, width: 36, height: 36, borderRadius: '50%',
              background: 'rgba(15,15,22,0.85)', border: '1px solid var(--line)',
              color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', backdropFilter: 'blur(8px)',
            }}
          >
            <ChevronRight size={18} />
          </button>
        )}
      </div>
    </motion.div>
  );
}

export function MediaDetails() {
  const { id, type } = useParams<{ id: string; type?: string }>();
  const mediaType = (type === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv';
  const navigate = useNavigate();
  const [movie, setMovie] = useState<any>(null);
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [showSeasonPicker, setShowSeasonPicker] = useState(false);
  const [showEpisodePicker, setShowEpisodePicker] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [showTrailerModal, setShowTrailerModal] = useState(false);
  const [selectedTrailerKey, setSelectedTrailerKey] = useState<string | null>(null);
  const castScrollRef = useRef<HTMLDivElement>(null);

  const wpStore = useWatchPartyStore();
  const selectedProviderId = useProviderStore(s => s.selectedProviderId);
  const isFavorite = useFavoritesStore(s => s.isFavorite(movie?.id));

  // ── Watch history (reactive, unified across online + offline plays) ──
  const historyList = useHistoryStore(s => s.history);
  const histItem = useMemo(() => {
    if (!id) return undefined;
    const title = movie?.title || movie?.name;
    return historyList.find(h => historyMatches(h, id, title, mediaType) || (movie?.id != null && historyMatches(h, movie.id, title, mediaType)));
  }, [historyList, id, movie, mediaType]);

  // Jump selection to the last watched season/episode once per title
  const restoredForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!histItem || !movie || mediaType !== 'tv') return;
    const key = String(id);
    if (restoredForRef.current === key) return;
    restoredForRef.current = key;
    if (histItem.seasonNumber != null && histItem.episodeNumber != null) {
      setSeason(histItem.seasonNumber);
      setEpisode(histItem.episodeNumber);
    }
  }, [histItem, movie, mediaType, id]);

  /** Saved progress for a given episode (tv) or the movie. */
  const getSavedProgress = useCallback((s?: number, e?: number) => {
    if (!histItem) return null;
    if (mediaType === 'tv') {
      const rec = histItem.episodes?.[`s${s}e${e}`]
        ?? (histItem.seasonNumber === s && histItem.episodeNumber === e
          ? { progress: histItem.progress, duration: histItem.duration, lastWatchedAt: histItem.lastWatchedAt }
          : undefined);
      return rec && rec.progress > 0 ? rec : null;
    }
    return histItem.progress > 0 ? { progress: histItem.progress, duration: histItem.duration, lastWatchedAt: histItem.lastWatchedAt } : null;
  }, [histItem, mediaType]);

  // Download state
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [downloadTargets, setDownloadTargets] = useState<DownloadTarget[]>([]);

  // Extract YouTube trailers & clips
  const trailers = useMemo(() => {
    if (!movie?.videos?.results) return [];
    return (movie.videos.results as any[]).filter(
      (v: any) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser' || v.type === 'Clip')
    );
  }, [movie]);

  const defaultTrailer = useMemo(() => {
    if (!trailers.length) return null;
    return (
      trailers.find((v: any) => v.type === 'Trailer' && v.official) ||
      trailers.find((v: any) => v.type === 'Trailer') ||
      trailers.find((v: any) => v.type === 'Teaser') ||
      trailers[0]
    );
  }, [trailers]);

  const activeTrailer = useMemo(() => {
    if (selectedTrailerKey) {
      return trailers.find((t: any) => t.key === selectedTrailerKey) || defaultTrailer;
    }
    return defaultTrailer;
  }, [selectedTrailerKey, defaultTrailer, trailers]);

  // Cast list
  const castList = useMemo(() => {
    return (movie?.credits?.cast as any[]) || [];
  }, [movie]);

  const scrollCast = (direction: 'left' | 'right') => {
    if (castScrollRef.current) {
      const scrollAmount = 480;
      castScrollRef.current.scrollBy({
        left: direction === 'left' ? -scrollAmount : scrollAmount,
        behavior: 'smooth',
      });
    }
  };

  // Close trailer on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showTrailerModal) {
        setShowTrailerModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showTrailerModal]);

  const handleWatchParty = async () => {
    const resolvedImdb =
      (movie as any)?.imdb_id ||
      (movie as any)?.external_ids?.imdb_id ||
      (typeof movie?.id === 'string' && movie?.id.startsWith('tt') ? movie.id : undefined);
    const targetServer = selectedProviderId || 'vaplayer';
    const targetId = movie?.id || id;

    const createdRoom = await wpStore.createRoom({
      tmdbId: targetId,
      mediaType,
      season,
      episode,
      server: targetServer,
      timestamp: 0,
    });
    if (!createdRoom) return; // creation failed — the store already showed why

    const params = new URLSearchParams();
    if (mediaType === 'tv') {
      params.set('season', String(season));
      params.set('episode', String(episode));
    }
    if (resolvedImdb) params.set('imdbId', resolvedImdb);
    if (targetServer) params.set('server', targetServer);

    const navState = {
      title: movie?.title || movie?.name || '',
      poster: movie?.poster_path || '',
      backdrop: movie?.backdrop_path || '',
      imdbId: resolvedImdb,
      server: targetServer,
      providerId: targetServer,
    };

    const searchStr = params.toString();
    navigate(`/play/${mediaType}/${targetId}${searchStr ? `?${searchStr}` : ''}`, { state: navState });
  };

  useEffect(() => {
    if (id) {
      fetchMovieDetails(id, mediaType).then(setMovie);
    }
  }, [id, mediaType]);

  if (!movie) {
    return (
      <div className="page-content" style={{ paddingTop: 60 }}>
        <div
          className="skeleton-tile"
          style={{ width: '100%', height: '42vh', borderRadius: 20 }}
        />
        <div style={{ display: 'flex', gap: 36, marginTop: -60, padding: '0 24px' }}>
          <div
            className="skeleton-tile"
            style={{ width: 260, height: 390, borderRadius: 16 }}
          />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 80 }}>
            <div className="skeleton-tile" style={{ width: '45%', height: 44, borderRadius: 10 }} />
            <div className="skeleton-tile" style={{ width: '30%', height: 22, borderRadius: 8 }} />
            <div className="skeleton-tile" style={{ width: '80%', height: 90, borderRadius: 10 }} />
          </div>
        </div>
        {/* Cast skeleton row */}
        <div style={{ marginTop: 52, padding: '0 24px' }}>
          <div className="skeleton-tile" style={{ width: 140, height: 28, borderRadius: 8, marginBottom: 18 }} />
          <div style={{ display: 'flex', gap: 16, overflow: 'hidden' }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} style={{ width: 136, flexShrink: 0 }}>
                <div className="skeleton-tile" style={{ width: '100%', height: 180, borderRadius: 14, marginBottom: 10 }} />
                <div className="skeleton-tile" style={{ width: '85%', height: 14, borderRadius: 6, marginBottom: 6 }} />
                <div className="skeleton-tile" style={{ width: '60%', height: 12, borderRadius: 6 }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const totalSeasons: number = movie.number_of_seasons ?? 1;

  // Build episode list for the selected season — rich objects with episode name when available
  const currentSeasonData = movie.seasons?.find((s: any) => s.season_number === season);
  interface EpisodeEntry { number: number; name: string }
  const episodes: EpisodeEntry[] = currentSeasonData?.episodes?.length
    ? currentSeasonData.episodes.map((ep: any) => ({
        number: ep.episode_number,
        name: ep.name || `Episode ${ep.episode_number}`,
      }))
    : currentSeasonData?.episode_count
      ? Array.from({ length: currentSeasonData.episode_count }, (_, i) => ({ number: i + 1, name: `Episode ${i + 1}` }))
      : Array.from({ length: 20 }, (_, i) => ({ number: i + 1, name: `Episode ${i + 1}` }));

  const isLongOverview = (movie.overview || '').length > 200;

  const savedNow = getSavedProgress(season, episode);
  const finishedNow = !!savedNow && savedNow.duration > 0 && savedNow.progress / savedNow.duration >= 0.95;
  const canContinue = !!savedNow && savedNow.progress >= 10 && !finishedNow;
  const fmtResume = (sec: number) => {
    const m = Math.floor(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m >= 1 ? `${m} min` : `${Math.floor(sec)}s`;
  };
  const playLabel = canContinue
    ? (mediaType === 'tv' ? `Continue S${season}:E${episode} · ${fmtResume(savedNow!.progress)}` : `Continue from ${fmtResume(savedNow!.progress)}`)
    : (mediaType === 'tv' ? `Play S${season}:E${episode}` : (finishedNow ? 'Watch Again' : 'Play Now'));

  const handlePlay = () => {
    const resolvedImdb =
      (movie as any)?.imdb_id ||
      (movie as any)?.external_ids?.imdb_id ||
      (typeof movie?.id === 'string' && movie?.id.startsWith('tt') ? movie.id : undefined);
    const hist = histItem;
    const saved = getSavedProgress(season, episode);

    const isMatch = hist && (mediaType === 'movie' || !!saved);
    const targetServer = (isMatch && hist.selectedProviderId) || selectedProviderId || 'vaplayer';
    const targetMirror = isMatch && hist.selectedMirror !== undefined ? hist.selectedMirror : 0;
    const targetLang = hist?.selectedLanguage;
    const targetProgress = saved && saved.progress > 5 && !(saved.duration > 0 && saved.progress / saved.duration >= 0.95) ? Math.floor(saved.progress) : 0;

    const navState = {
      title: movie.title || movie.name || '',
      poster: movie.poster_path || '',
      backdrop: movie.backdrop_path || '',
      imdbId: resolvedImdb,
      server: targetServer,
      providerId: targetServer,
      mirror: targetMirror,
      selectedLanguage: targetLang,
      language: targetLang,
      progress: targetProgress,
    };

    const params = new URLSearchParams();
    if (mediaType === 'tv') {
      params.set('season', String(season));
      params.set('episode', String(episode));
    }
    if (resolvedImdb) params.set('imdbId', resolvedImdb);
    if (targetServer) params.set('server', targetServer);
    if (targetMirror > 0) params.set('mirror', String(targetMirror));
    if (targetLang) {
      params.set('lang', targetLang);
      params.set('language', targetLang);
    }
    if (targetProgress > 0) params.set('progress', String(targetProgress));

    const query = params.toString() ? `?${params.toString()}` : '';
    navigate(`/play/${mediaType}/${movie.id}${query}`, { state: navState });
  };

  const handleDownload = () => {
    if (!movie) return;
    const resolvedImdb =
      (movie as any)?.imdb_id ||
      (movie as any)?.external_ids?.imdb_id ||
      undefined;

    const target: DownloadTarget = {
      tmdbId: movie.id,
      title: movie.title || movie.name || '',
      poster_path: movie.poster_path || '',
      media_type: mediaType,
      season: mediaType === 'tv' ? season : undefined,
      episode: mediaType === 'tv' ? episode : undefined,
      imdbId: resolvedImdb,
    };
    setDownloadTargets([target]);
    setShowDownloadModal(true);
  };

  const handleBatchDownload = () => {
    if (!movie || mediaType !== 'tv') return;
    const resolvedImdb =
      (movie as any)?.imdb_id ||
      (movie as any)?.external_ids?.imdb_id ||
      undefined;

    // Build all episodes of current season with names when available
    const seasonData = movie.seasons?.find((s: any) => s.season_number === season);
    const totalEpisodes = seasonData?.episode_count || episodes.length || 20;

    const batchTargets: DownloadTarget[] = Array.from({ length: totalEpisodes }, (_, i) => {
      const epNum = i + 1;
      const epData = seasonData?.episodes?.find((ep: any) => ep.episode_number === epNum);
      return {
        tmdbId: movie.id,
        title: movie.title || movie.name || '',
        poster_path: movie.poster_path || '',
        media_type: 'tv' as const,
        season,
        episode: epNum,
        episodeName: epData?.name,
        imdbId: resolvedImdb,
      };
    });

    setDownloadTargets(batchTargets);
    setShowDownloadModal(true);
  };

  const releaseYear = movie.release_date?.substring(0, 4) || movie.first_air_date?.substring(0, 4);

  return (
    <div style={{ position: 'relative', width: '100%', minHeight: '100%' }}>
      {/* ── Backdrop with cinematic scrim ── */}
      <div style={{ position: 'relative', width: '100%', height: '56vh', minHeight: 400, overflow: 'hidden' }}>
        <motion.img
          src={
            movie.backdrop_path
              ? (movie.backdrop_path.startsWith('http')
                  ? movie.backdrop_path
                  : `https://image.tmdb.org/t/p/w1280${movie.backdrop_path}`)
              : (movie.poster_path?.startsWith('http') ? movie.poster_path : '')
          }
          decoding="async"
          alt=""
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.8, ease: EASE_OUT_EXPO }}
          style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 20%' }}
        />

        {/* Multi-layer scrim: strong left-to-right fade + bottom fade to void */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(90deg, rgba(7,6,12,0.96) 0%, rgba(7,6,12,0.65) 45%, rgba(7,6,12,0.3) 80%, transparent 100%)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(to top, var(--void) 0%, rgba(7,6,12,0.8) 35%, transparent 70%)',
          }}
        />

        {/* Back Button */}
        <motion.button
          {...buttonPressProps}
          onClick={() => navigate(-1)}
          aria-label="Go back"
          style={{
            position: 'absolute',
            top: 48,
            left: 84,
            width: 44,
            height: 44,
            borderRadius: '50%',
            background: 'rgba(14, 12, 22, 0.85)',
            border: '1px solid var(--line-strong)',
            color: 'var(--text)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
            zIndex: 20,
          }}
        >
          <ArrowLeft size={20} />
        </motion.button>
      </div>

      {/* ── Main Details Grid ── */}
      <div
        style={{
          padding: '0 48px 80px 84px',
          marginTop: -160,
          position: 'relative',
          zIndex: 15,
          display: 'flex',
          gap: 44,
          alignItems: 'flex-start',
        }}
      >
        {/* Poster Card with subtle tilt and rim light */}
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.6, delay: 0.15, ease: EASE_OUT_EXPO }}
          whileHover={{ y: -6, rotateY: 3, rotateX: 2 }}
          style={{
            width: 270,
            aspectRatio: '2/3',
            borderRadius: 18,
            overflow: 'hidden',
            border: '1px solid var(--line-strong)',
            boxShadow: '0 20px 48px rgba(0, 0, 0, 0.85), 0 0 28px var(--accent-glow)',
            flexShrink: 0,
            background: 'var(--surface)',
            transformStyle: 'preserve-3d',
            perspective: 1000,
          }}
        >
          {/* Heart mark badge if added to favourites */}
          <FavoriteHeartBadge isFavorite={isFavorite} size={18} style={{ top: 14, right: 14 }} />

          <img
            src={
              movie.poster_path
                ? (movie.poster_path.startsWith('http')
                    ? movie.poster_path
                    : `https://image.tmdb.org/t/p/w500${movie.poster_path}`)
                : ''
            }
            alt={movie.title || movie.name}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        </motion.div>

        {/* Content Column */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.22, ease: EASE_OUT_EXPO }}
          style={{ flex: 1, paddingTop: 32 }}
        >
          {/* Title */}
          <h1
            style={{
              fontSize: 'clamp(2.2rem, 3.6vw, 3.4rem)',
              fontWeight: 700,
              letterSpacing: '-0.035em',
              lineHeight: 1.15,
              marginBottom: 14,
            }}
          >
            {movie.title || movie.name}
          </h1>

          {/* Quiet Inline Metadata Row */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 16,
              color: 'var(--muted)',
              fontSize: '0.92rem',
              marginBottom: 20,
            }}
          >
            {releaseYear && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={15} /> {releaseYear}
              </span>
            )}
            {movie.runtime && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Clock size={15} /> {movie.runtime}m
              </span>
            )}
            {mediaType === 'tv' && totalSeasons && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Film size={15} /> {totalSeasons} Season{totalSeasons > 1 ? 's' : ''}
              </span>
            )}
            {movie.vote_average ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#fbbf24', fontWeight: 600 }}>
                <Star size={15} fill="#fbbf24" /> {movie.vote_average.toFixed(1)}
              </span>
            ) : null}
            {/* Genre chips */}
            {movie.genres?.map((g: any) => (
              <span
                key={g.id}
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  padding: '2px 10px',
                  borderRadius: 14,
                  fontSize: '0.8rem',
                  color: 'var(--text)',
                }}
              >
                {g.name}
              </span>
            ))}
          </div>

          {/* Season and Episode Pickers for TV */}
          {mediaType === 'tv' && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 20 }}>
              {/* Season Picker */}
              <div style={{ position: 'relative' }}>
                <button
                  onClick={() => {
                    setShowSeasonPicker(v => !v);
                    setShowEpisodePicker(false);
                  }}
                  className="btn-secondary"
                  style={{
                    padding: '9px 16px',
                    fontSize: 14,
                    borderRadius: 10,
                  }}
                >
                  Season {season}
                  <ChevronDown size={14} style={{ opacity: 0.7 }} />
                </button>

                <AnimatePresence>
                  {showSeasonPicker && (
                    <motion.div
                      variants={popoverVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      style={{
                        position: 'absolute',
                        top: '115%',
                        left: 0,
                        background: 'var(--surface)',
                        border: '1px solid var(--line-strong)',
                        borderRadius: 12,
                        padding: 6,
                        zIndex: 60,
                        maxHeight: 240,
                        overflowY: 'auto',
                        minWidth: 150,
                        boxShadow: '0 12px 32px rgba(0,0,0,0.8), 0 0 16px var(--accent-glow)',
                      }}
                    >
                      {Array.from({ length: totalSeasons }, (_, i) => i + 1).map(s => (
                        <button
                          key={s}
                          onClick={() => {
                            setSeason(s);
                            setEpisode(1);
                            setShowSeasonPicker(false);
                          }}
                          style={{
                            display: 'block',
                            width: '100%',
                            padding: '8px 12px',
                            textAlign: 'left',
                            background: s === season ? 'var(--accent-soft)' : 'transparent',
                            border: 'none',
                            color: s === season ? 'var(--accent)' : 'var(--text)',
                            cursor: 'pointer',
                            borderRadius: 8,
                            fontSize: 13,
                            fontWeight: s === season ? 600 : 400,
                          }}
                        >
                          Season {s}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Episode Picker */}
              <div style={{ position: 'relative' }}>
                <button
                  onClick={() => {
                    setShowEpisodePicker(v => !v);
                    setShowSeasonPicker(false);
                  }}
                  className="btn-secondary"
                  style={{
                    padding: '9px 16px',
                    fontSize: 14,
                    borderRadius: 10,
                  }}
                >
                  {(() => {
                    const cur = (episodes || []).find((e: any) => e.number === episode);
                    const generic = !cur?.name || /^episode\s*\d+$/i.test(cur.name.trim());
                    return (<><span style={{ opacity: 0.6 }}>E{episode}</span>{!generic && <span style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cur.name}</span>}</>);
                  })()}
                  <ChevronDown size={14} style={{ opacity: 0.7 }} />
                </button>

                <AnimatePresence>
                  {showEpisodePicker && (
                    <motion.div
                      variants={popoverVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      style={{
                        position: 'absolute',
                        top: '115%',
                        left: 0,
                        background: 'var(--surface)',
                        border: '1px solid var(--line-strong)',
                        borderRadius: 12,
                        padding: 6,
                        zIndex: 60,
                        maxHeight: 280,
                        overflowY: 'auto',
                        minWidth: 200,
                        boxShadow: '0 12px 32px rgba(0,0,0,0.8), 0 0 16px var(--accent-glow)',
                      }}
                    >
                      {episodes.map(ep => (
                        <button
                          key={ep.number}
                          onClick={() => {
                            setEpisode(ep.number);
                            setShowEpisodePicker(false);
                          }}
                          style={{
                            display: 'block',
                            width: '100%',
                            padding: '8px 12px',
                            textAlign: 'left',
                            background: ep.number === episode ? 'var(--accent-soft)' : 'transparent',
                            border: 'none',
                            color: ep.number === episode ? 'var(--accent)' : 'var(--text)',
                            cursor: 'pointer',
                            borderRadius: 8,
                            fontSize: 13,
                            fontWeight: ep.number === episode ? 600 : 400,
                          }}
                        >
                          <span style={{ opacity: 0.6, marginRight: 6 }}>E{ep.number}</span>
                          {ep.name}
                          {(() => {
                            const r = getSavedProgress(season, ep.number);
                            if (!r) return null;
                            const done = r.duration > 0 && r.progress / r.duration >= 0.95;
                            const last = histItem?.seasonNumber === season && histItem?.episodeNumber === ep.number;
                            return (
                              <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--accent)', opacity: 0.9 }}>
                                {done ? '✓ Watched' : last ? `Continue · ${fmtResume(r.progress)}` : `${fmtResume(r.progress)} in`}
                              </span>
                            );
                          })()}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}

          {/* Action Row: Play is solid purple, Watch Party & Trailer are quiet ghost/secondary */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 28, flexWrap: 'wrap' }}>
            <motion.button
              {...buttonPressProps}
              className="btn-primary"
              onClick={handlePlay}
              style={{
                padding: '13px 32px',
                fontSize: 16,
                borderRadius: 14,
              }}
            >
              <Play size={18} fill="currentColor" />
              {playLabel}
            </motion.button>

            {defaultTrailer && (
              <motion.button
                {...buttonPressProps}
                className="btn-secondary"
                onClick={() => {
                  setSelectedTrailerKey(defaultTrailer.key);
                  setShowTrailerModal(true);
                }}
                style={{
                  padding: '13px 22px',
                  fontSize: 15,
                  borderRadius: 14,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  borderColor: 'rgba(139, 92, 247, 0.35)',
                }}
                title="Watch Trailer"
              >
                <Film size={18} style={{ color: 'var(--accent)' }} /> Watch Trailer
              </motion.button>
            )}

            <motion.button
              {...buttonPressProps}
              className="btn-secondary"
              onClick={handleWatchParty}
              style={{
                padding: '13px 24px',
                fontSize: 15,
                borderRadius: 14,
              }}
            >
              <Users size={18} /> Watch Party
            </motion.button>

            {/* Favorite toggle (+ smoothly turns to ✓) */}
            <FavoriteToggleButton
              item={{ ...movie, media_type: mediaType }}
              showText={false}
              size="large"
            />

            {/* Download button */}
            <motion.button
              {...buttonPressProps}
              onClick={handleDownload}
              title="Download for offline viewing"
              style={{
                padding: '13px 22px',
                fontSize: 15,
                borderRadius: 14,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: 'rgba(139,92,247,0.08)',
                border: '1px solid rgba(139,92,247,0.3)',
                color: 'var(--accent)',
                cursor: 'pointer',
              }}
            >
              <Download size={17} />
              {mediaType === 'tv' ? `Download S${season}E${episode}` : 'Download'}
            </motion.button>

            {/* Batch download - TV only */}
            {mediaType === 'tv' && (
              <motion.button
                {...buttonPressProps}
                onClick={handleBatchDownload}
                title={`Download all episodes of Season ${season}`}
                style={{
                  padding: '13px 22px',
                  fontSize: 15,
                  borderRadius: 14,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(59,130,246,0.08)',
                  border: '1px solid rgba(59,130,246,0.3)',
                  color: '#60a5fa',
                  cursor: 'pointer',
                }}
              >
                <Layers size={17} />
                Download Season {season}
              </motion.button>
            )}
          </div>

          {/* Overview text with Read More toggle */}
          {movie.overview && (
            <div style={{ maxWidth: 760 }}>
              <p style={{ fontSize: '1rem', lineHeight: 1.65, color: 'rgba(243, 241, 250, 0.88)', margin: 0 }}>
                {isLongOverview && !isExpanded
                  ? `${movie.overview.slice(0, 200).trim()}…`
                  : movie.overview}
                {isLongOverview && (
                  <button
                    onClick={() => setIsExpanded(!isExpanded)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--accent)',
                      fontWeight: 600,
                      fontSize: '0.92rem',
                      cursor: 'pointer',
                      marginLeft: 8,
                      padding: 0,
                      textDecoration: 'underline',
                    }}
                  >
                    {isExpanded ? 'Show less' : 'Read more'}
                  </button>
                )}
              </p>
            </div>
          )}
        </motion.div>
      </div>

      {/* ── Cast & Roles Section at the bottom for all movies & series ── */}
      {castList.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.28, ease: EASE_OUT_EXPO }}
          style={{
            padding: '0 48px 80px 84px',
            position: 'relative',
            zIndex: 15,
          }}
        >
          {/* Header with Title, Count badge and Scroll arrows */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 20,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <h2
                style={{
                  fontSize: '1.45rem',
                  fontWeight: 700,
                  letterSpacing: '-0.025em',
                  margin: 0,
                  color: 'var(--text)',
                }}
              >
                Top Cast
              </h2>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  padding: '3px 10px',
                  borderRadius: 12,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  border: '1px solid rgba(139, 92, 247, 0.25)',
                }}
              >
                {castList.length}
              </span>
            </div>

            {/* Left / Right Carousel Scroll Buttons */}
            <div style={{ display: 'flex', gap: 8 }}>
              <motion.button
                {...buttonPressProps}
                onClick={() => scrollCast('left')}
                aria-label="Scroll left"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid var(--line)',
                  color: 'var(--text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'background 0.2s, border-color 0.2s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)';
                  e.currentTarget.style.borderColor = 'var(--line-strong)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                  e.currentTarget.style.borderColor = 'var(--line)';
                }}
              >
                <ChevronLeft size={20} />
              </motion.button>
              <motion.button
                {...buttonPressProps}
                onClick={() => scrollCast('right')}
                aria-label="Scroll right"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid var(--line)',
                  color: 'var(--text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'background 0.2s, border-color 0.2s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)';
                  e.currentTarget.style.borderColor = 'var(--line-strong)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                  e.currentTarget.style.borderColor = 'var(--line)';
                }}
              >
                <ChevronRight size={20} />
              </motion.button>
            </div>
          </div>

          {/* Cast Cards Horizontal Slider */}
          <div
            ref={castScrollRef}
            style={{
              display: 'flex',
              gap: 16,
              overflowX: 'auto',
              paddingTop: 10,
              paddingBottom: 14,
              marginTop: -10,
              scrollBehavior: 'smooth',
            }}
          >
            {castList.slice(0, 30).map((person: any) => (
              <CastCard key={person.id || person.credit_id || person.name} person={person} />
            ))}
          </div>
        </motion.div>
      )}

      {/* ── More Like This Section ── */}
      {/* Pass numeric TMDB ID when available; fall back to raw IMDb string so fetchSimilar
          can resolve it via /find endpoint. Never pass Number(imdbString) → NaN. */}
      <MoreLikeThisSection
        id={movie?.id && !isNaN(Number(movie.id)) ? movie.id : id!}
        mediaType={mediaType}
      />

      {/* ── Cinematic Trailer Modal Overlay ── */}
      <AnimatePresence>
        {showTrailerModal && activeTrailer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={() => setShowTrailerModal(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(7, 6, 12, 0.88)',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px',
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 16 }}
              transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: 960,
                background: 'var(--surface)',
                border: '1px solid var(--line-strong)',
                borderRadius: 20,
                overflow: 'hidden',
                boxShadow: '0 32px 80px rgba(0, 0, 0, 0.92), 0 0 40px var(--accent-glow)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {/* Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '16px 24px',
                  borderBottom: '1px solid var(--line)',
                  background: 'rgba(21, 18, 31, 0.7)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 10,
                      background: 'var(--accent-soft)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--accent)',
                      flexShrink: 0,
                    }}
                  >
                    <Film size={18} />
                  </div>
                  <h3
                    style={{
                      fontSize: '1.05rem',
                      fontWeight: 600,
                      margin: 0,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      color: 'var(--text)',
                    }}
                  >
                    {movie.title || movie.name} &bull; {activeTrailer.name || 'Trailer'}
                  </h3>
                </div>
                <button
                  onClick={() => setShowTrailerModal(false)}
                  aria-label="Close trailer"
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid var(--line)',
                    borderRadius: '50%',
                    width: 36,
                    height: 36,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--text)',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.16)';
                    e.currentTarget.style.transform = 'scale(1.05)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)';
                    e.currentTarget.style.transform = 'scale(1)';
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Video Player (16:9) */}
              <div style={{ position: 'relative', width: '100%', paddingTop: '56.25%', background: '#000' }}>
                <iframe
                  key={activeTrailer.key}
                  src={`https://www.youtube.com/embed/${activeTrailer.key}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1&origin=https://www.youtube.com&widget_referrer=https://www.youtube.com`}
                  title={activeTrailer.name || 'Trailer'}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    border: 'none',
                  }}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="origin"
                  allowFullScreen
                />
              </div>

              {/* Multi-trailer selector footer if more than 1 trailer exists */}
              {trailers.length > 1 && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '12px 24px',
                    borderTop: '1px solid var(--line)',
                    background: 'rgba(14, 12, 22, 0.95)',
                    overflowX: 'auto',
                  }}
                >
                  <span
                    style={{
                      fontSize: '0.78rem',
                      color: 'var(--muted)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    Clips & Trailers:
                  </span>
                  {trailers.map((t: any) => {
                    const isSelected = t.key === activeTrailer.key;
                    return (
                      <button
                        key={t.id || t.key}
                        onClick={() => setSelectedTrailerKey(t.key)}
                        style={{
                          background: isSelected ? 'var(--accent)' : 'rgba(255, 255, 255, 0.06)',
                          color: isSelected ? '#fff' : 'var(--muted)',
                          border: '1px solid ' + (isSelected ? 'transparent' : 'var(--line)'),
                          borderRadius: 14,
                          padding: '5px 14px',
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          fontWeight: isSelected ? 600 : 400,
                          transition: 'all 0.18s ease',
                        }}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Download Modal */}
      <AnimatePresence>
        {showDownloadModal && downloadTargets.length > 0 && (
          <DownloadModal
            targets={downloadTargets}
            onClose={() => setShowDownloadModal(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
