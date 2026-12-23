import { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { fetchMovieDetails, fetchSimilar, fetchSeasonDetails, Movie } from '../api/tmdb';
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
  ChevronLeft,
  ChevronRight,
  User,
  Download,
  Layers,
  CalendarClock,
} from 'lucide-react';
import { useWatchPartyStore } from '../store/watchPartyStore';
import '../components/player/roomChip.css';
import { useProviderStore } from '../store/providerStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { useHistoryStore, historyMatches } from '../store/historyStore';
import { FavoriteToggleButton } from '../components/ui/FavoriteToggleButton';
import { FavoriteHeartBadge } from '../components/ui/FavoriteHeartBadge';
import { DownloadModal, DownloadTarget } from '../components/ui/DownloadModal';
import { EASE_OUT_EXPO, popoverVariants, buttonPressProps } from '../utils/animations';
import { useEscapeClose } from '../utils/useEscapeClose';
import { useOfflineFirst } from '../components/downloads/helpers';
import { normalizeServer } from '../constants/providers';
import { fxDelay, scrollBehavior } from '../store/effectsStore';
import { adoptTmdbRecord } from '../utils/adoptTmdbRecord';
import { isUnreleased, formatReleaseDate, releaseCountdown } from '../utils/releaseGate';
import { usePrefetchSearch, markPrefetchHandoff, prefetchKey } from '../utils/streamPrefetch';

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
    scrollRef.current.scrollBy({ left: amt, behavior: scrollBehavior() });
  };

  if (!loading && items.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: fxDelay(0.35), ease: EASE_OUT_EXPO }}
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
  /**
   * Per-episode detail for the selected season.
   *
   * The title payload only carries season summaries (name, episode_count), never the episodes
   * themselves, and nothing was fetching them — so the episode picker always fell back to counting
   * ("Episode 1…N") with no titles and no air dates. TMDB serves them on a season endpoint, so it
   * is fetched when the chosen season changes.
   */
  const [seasonDetail, setSeasonDetail] = useState<any>(null);
  const [episode, setEpisode] = useState(1);
  const [showSeasonPicker, setShowSeasonPicker] = useState(false);
  const [showEpisodePicker, setShowEpisodePicker] = useState(false);
  useEscapeClose(showSeasonPicker, () => setShowSeasonPicker(false));
  useEscapeClose(showEpisodePicker, () => setShowEpisodePicker(false));
  const [isExpanded, setIsExpanded] = useState(false);
  const castScrollRef = useRef<HTMLDivElement>(null);

  const wpStore = useWatchPartyStore();
  // Hook: must stay up here with the others, above the early return for a missing title.
  const playOfflineIfAvailable = useOfflineFirst();
  const selectedProviderId = useProviderStore(s => s.selectedProviderId);
  const isFavorite = useFavoritesStore(s => s.isFavorite(movie?.id));

  // ── Watch history (reactive, unified across online + offline plays) ──
  const historyList = useHistoryStore(s => s.history);
  const histItem = useMemo(() => {
    if (!id) return undefined;
    const title = movie?.title || movie?.name;
    return historyList.find(h => historyMatches(h, id, title, mediaType) || (movie?.id != null && historyMatches(h, movie.id, title, mediaType)));
  }, [historyList, id, movie, mediaType]);

  // Pull the chosen season's episodes (titles + air dates); see seasonDetail above.
  useEffect(() => {
    if (mediaType !== 'tv' || !id) { setSeasonDetail(null); return; }
    const ctl = new AbortController();
    fetchSeasonDetails(id, season, ctl.signal)
      .then((d) => { if (d) setSeasonDetail(d); })
      .catch(() => { /* picker falls back to counting episodes */ });
    return () => ctl.abort();
  }, [id, season, mediaType]);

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

  // Server search that starts when the page opens, for exactly what Play would start (the movie, or
  // the resume episode, else S1E1). The player adopts it; leaving the page any other way cancels it.
  const providersList = useProviderStore(s => s.providers);
  const prefetchParams = useMemo(() => {
    if (!movie || typeof movie.id !== 'number') return null;
    const airDate = mediaType === 'tv'
      ? seasonDetail?.episodes?.find((e: any) => e.episode_number === episode)?.air_date
      : movie.release_date;
    if (isUnreleased(airDate || undefined)) return null;
    const saved = getSavedProgress(season, episode);
    const isMatch = histItem && (mediaType === 'movie' || !!saved);
    const titleServer = isMatch && histItem!.selectedProviderId ? normalizeServer(histItem!.selectedProviderId) : undefined;
    const known = (pid?: string) => !!pid && providersList.some(p => p.id === pid && p.id !== 'vidking');
    const lastServer = useProviderStore.getState().selectedProviderId;
    return {
      mediaType, tmdbId: movie.id as number,
      season: mediaType === 'tv' ? season : 1, episode: mediaType === 'tv' ? episode : 1,
      imdbId: (movie as any).imdb_id || (movie as any).external_ids?.imdb_id || undefined,
      providers: providersList,
      preferredId: known(titleServer) ? titleServer : known(lastServer) ? lastServer : undefined,
      solo: known(titleServer),
    };
  }, [movie, mediaType, season, episode, seasonDetail, histItem, providersList, getSavedProgress]);
  const prefetch = usePrefetchSearch(prefetchParams);

  // Download state
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [downloadTargets, setDownloadTargets] = useState<DownloadTarget[]>([]);

  // Cast list
  const castList = useMemo(() => {
    return (movie?.credits?.cast as any[]) || [];
  }, [movie]);

  const scrollCast = (direction: 'left' | 'right') => {
    if (castScrollRef.current) {
      const scrollAmount = 480;
      castScrollRef.current.scrollBy({
        left: direction === 'left' ? -scrollAmount : scrollAmount,
        behavior: scrollBehavior(),
      });
    }
  };

  const handleWatchParty = async () => {
    // No point opening a room around something nobody can stream yet.
    if (notYetOut) return;
    const resolvedImdb =
      (movie as any)?.imdb_id ||
      (movie as any)?.external_ids?.imdb_id ||
      (typeof movie?.id === 'string' && movie?.id.startsWith('tt') ? movie.id : undefined);
    const targetServer = normalizeServer(selectedProviderId);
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
      openRoom: true,
    };

    const searchStr = params.toString();
    navigate(`/play/${mediaType}/${targetId}${searchStr ? `?${searchStr}` : ''}`, { state: navState });
  };

  useEffect(() => {
    if (!id) return;
    let live = true;
    fetchMovieDetails(id, mediaType).then(data => {
      if (!live) return;
      setMovie(data);
      // Opened by IMDb id, but TMDB has the title: move what was saved under the old id (and its
      // Cinemeta title/poster) to the TMDB record, then continue on the TMDB route.
      if (data && id.startsWith('tt') && typeof data.id === 'number') {
        adoptTmdbRecord(id, data);
        navigate(`/media/${data.media_type}/${data.id}`, { replace: true });
      }
    });
    return () => { live = false; };
  }, [id, mediaType, navigate]);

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
  const seasonSummary = movie.seasons?.find((s: any) => s.season_number === season);
  const currentSeasonData =
    seasonDetail?.season_number === season && seasonDetail?.episodes?.length
      ? { ...seasonSummary, ...seasonDetail }
      : seasonSummary;
  interface EpisodeEntry { number: number; name: string; airDate?: string }
  const episodes: EpisodeEntry[] = currentSeasonData?.episodes?.length
    ? currentSeasonData.episodes.map((ep: any) => ({
        number: ep.episode_number,
        name: ep.name || `Episode ${ep.episode_number}`,
        airDate: ep.air_date || undefined,
      }))
    : currentSeasonData?.episode_count
      ? Array.from({ length: currentSeasonData.episode_count }, (_, i) => ({ number: i + 1, name: `Episode ${i + 1}` }))
      : Array.from({ length: 20 }, (_, i) => ({ number: i + 1, name: `Episode ${i + 1}` }));

  /** Air date in a form short enough to sit beside an episode title: "14 Mar 2024". */
  const fmtAirDate = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  };

  /**
   * Release gate — see utils/releaseGate.ts. TMDB lists episodes months ahead of their air date;
   * playing one used to start the whole parallel server race, which can only fail and which
   * spends the usage budget. The date decides before anything is searched.
   */
  const selectedAirDate: string | undefined =
    mediaType === 'tv'
      ? episodes.find(e => e.number === episode)?.airDate
      : (movie.release_date || undefined);
  const notYetOut = isUnreleased(selectedAirDate);
  const releaseDateLabel = formatReleaseDate(selectedAirDate);
  const releaseSoonLabel = releaseCountdown(selectedAirDate);
  const unreleasedSubject = mediaType === 'tv' ? `S${season}:E${episode}` : (movie.title || movie.name || 'This title');
  const unreleasedText = notYetOut
    ? `${unreleasedSubject} ${mediaType === 'tv' ? 'airs' : 'releases'} on ${releaseDateLabel}${releaseSoonLabel ? ` · ${releaseSoonLabel}` : ''}`
    : '';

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

  const handlePlay = async () => {
    // Nothing to search for: the episode/film is not out yet. The notice under the button says when.
    if (notYetOut) return;
    const resolvedImdb =
      (movie as any)?.imdb_id ||
      (movie as any)?.external_ids?.imdb_id ||
      (typeof movie?.id === 'string' && movie?.id.startsWith('tt') ? movie.id : undefined);
    const hist = histItem;
    const saved = getSavedProgress(season, episode);

    const isMatch = hist && (mediaType === 'movie' || !!saved);
    // ONLY this title's own history may pin a server. Falling back to `selectedProviderId` handed
    // the server from whatever played last to every other title, so one playback silently became
    // the app-wide default and the "Finding a stream" mode never got to decide. With no history
    // for this title the server is left unset, and the chosen mode runs the search.
    const titleServer = isMatch && hist.selectedProviderId ? hist.selectedProviderId : undefined;
    const targetServer = titleServer ? normalizeServer(titleServer) : undefined;
    const targetMirror = isMatch && hist.selectedMirror !== undefined ? hist.selectedMirror : 0;
    const targetLang = hist?.selectedLanguage;
    const targetProgress = saved && saved.progress > 5 && !(saved.duration > 0 && saved.progress / saved.duration >= 0.95) ? Math.floor(saved.progress) : 0;

    // A downloaded copy always wins over streaming; with none (or its file gone) fall through.
    if (await playOfflineIfAvailable(
      {
        ids: [movie.id, id, resolvedImdb, (movie as any)?.external_ids?.imdb_id],
        title: movie.title || movie.name || '',
        type: mediaType === 'tv' ? 'tv' : 'movie',
        season: mediaType === 'tv' ? season : undefined,
        episode: mediaType === 'tv' ? episode : undefined,
      },
      targetProgress,
    )) return;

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
      // Lets the player's release gate answer on its first render instead of refetching.
      airDate: selectedAirDate,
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
    markPrefetchHandoff(prefetchKey(mediaType, movie.id, season, episode));   // the player adopts the running search
    navigate(`/play/${mediaType}/${movie.id}${query}`, { state: navState });
  };

  const handleDownload = () => {
    if (!movie || notYetOut) return;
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

    const batchTargets: DownloadTarget[] = Array.from({ length: totalEpisodes }, (_, i) => i + 1)
      // Episodes that have not aired cannot be downloaded — each one would run a full server
      // search and fail. Dropping them keeps "Download Season" meaningful mid-season.
      // The season endpoint is the richer source for dates; fall back to the summary payload.
      .filter(epNum => !isUnreleased(
        episodes.find(e => e.number === epNum)?.airDate
        || seasonData?.episodes?.find((ep: any) => ep.episode_number === epNum)?.air_date
      ))
      .map(epNum => {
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

    if (batchTargets.length === 0) return;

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
          transition={{ duration: 0.6, delay: fxDelay(0.15), ease: EASE_OUT_EXPO }}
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
          transition={{ duration: 0.55, delay: fxDelay(0.22), ease: EASE_OUT_EXPO }}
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
            {/* Films carry their full release date (series already show it per episode in the
                picker); it is the thing you look for on something that is not out yet. */}
            {(mediaType === 'movie' && formatReleaseDate(movie.release_date)) ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: notYetOut ? 'var(--accent)' : undefined }}>
                <Calendar size={15} /> {formatReleaseDate(movie.release_date)}
              </span>
            ) : releaseYear ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={15} /> {releaseYear}
              </span>
            ) : null}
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
                        minWidth: 320,
                        maxWidth: 400,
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
                            // Three fixed columns (number, title, progress) so a long title
                            // truncates instead of pushing the progress label onto a second line.
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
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
                          <span style={{ opacity: 0.6, flexShrink: 0, minWidth: 26 }}>E{ep.number}</span>
                          <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                            <span
                              title={ep.name}
                              style={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                            >
                              {ep.name}
                            </span>
                            {/* Air date: quiet second line, so it never competes with the title. */}
                            {ep.airDate && (
                              <span style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                                {fmtAirDate(ep.airDate)}
                              </span>
                            )}
                          </span>
                          {(() => {
                            // An episode that has not aired can never have progress, and saying
                            // so in the list stops the trip to a dead Play button.
                            if (isUnreleased(ep.airDate)) {
                              return (
                                <span style={{ flexShrink: 0, whiteSpace: 'nowrap', fontSize: 11, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                  <CalendarClock size={12} /> Not out yet
                                </span>
                              );
                            }
                            const r = getSavedProgress(season, ep.number);
                            if (!r) return null;
                            const done = r.duration > 0 && r.progress / r.duration >= 0.95;
                            const last = histItem?.seasonNumber === season && histItem?.episodeNumber === ep.number;
                            return (
                              <span style={{ flexShrink: 0, whiteSpace: 'nowrap', fontSize: 11, color: 'var(--accent)', opacity: 0.9, fontVariantNumeric: 'tabular-nums' }}>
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

          {/* Action Row: Play is solid purple, Watch Party is quiet ghost/secondary */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 28, flexWrap: 'wrap' }}>
            <motion.button
              {...buttonPressProps}
              className="btn-primary"
              onClick={handlePlay}
              disabled={notYetOut}
              title={notYetOut ? unreleasedText : undefined}
              style={{
                padding: '13px 32px',
                fontSize: 16,
                borderRadius: 14,
                opacity: notYetOut ? 0.45 : 1,
                cursor: notYetOut ? 'not-allowed' : 'pointer',
              }}
            >
              {notYetOut ? <CalendarClock size={18} /> : <Play size={18} fill="currentColor" />}
              {notYetOut ? 'Not released yet' : playLabel}
            </motion.button>

            <motion.button
              {...buttonPressProps}
              className="btn-secondary"
              onClick={handleWatchParty}
              aria-busy={wpStore.creating}
              style={{
                padding: '13px 24px',
                fontSize: 15,
                borderRadius: 14,
              }}
            >
              {wpStore.creating ? <span className="room-ring" aria-hidden /> : <Users size={18} />}
              {wpStore.creating ? 'Creating room…' : 'Watch Party'}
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
              disabled={notYetOut}
              title={notYetOut ? unreleasedText : 'Download for offline viewing'}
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
                opacity: notYetOut ? 0.45 : 1,
                cursor: notYetOut ? 'not-allowed' : 'pointer',
              }}
            >
              <Download size={17} />
              {mediaType === 'tv' ? `Download S${season}E${episode}` : 'Download'}
              {/* Same badge the rail and the Downloads page carry, so the feature reads as beta
                  wherever you start it from, not only once you land on the library. */}
              <span className="dl-beta-badge">Beta</span>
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
                <span className="dl-beta-badge">Beta</span>
              </motion.button>
            )}
          </div>

          {/* Quiet progress for the server search that runs while this page is open. It sits in the
              action row's bottom margin, so nothing moves when it appears. */}
          <div style={{ position: 'relative', height: 0 }} aria-live="polite">
            {prefetch.running && prefetch.total > 0 && (
              <div data-testid="prefetch-bar" style={{ position: 'absolute', top: -22, left: 2, display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'rgba(255,255,255,0.45)', pointerEvents: 'none' }}>
                <span style={{ width: 90, height: 2, borderRadius: 2, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                  <span style={{ display: 'block', height: '100%', width: `${Math.max(6, Math.round(100 * prefetch.done / prefetch.total))}%`, background: 'var(--accent)', transition: 'width 0.3s ease' }} />
                </span>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>Finding a server · {prefetch.done}/{prefetch.total}</span>
              </div>
            )}
          </div>

          {/* Why Play is dead: the thing is not out yet. Says exactly when it will be. */}
          {notYetOut && (
            <div
              role="status"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                marginTop: -14,
                marginBottom: 26,
                padding: '10px 14px',
                maxWidth: 520,
                borderRadius: 12,
                background: 'rgba(139,92,247,0.07)',
                border: '1px solid rgba(139,92,247,0.22)',
                color: 'var(--text)',
                fontSize: 14,
              }}
            >
              <CalendarClock size={16} style={{ flexShrink: 0, color: 'var(--accent)' }} />
              <span>
                {mediaType === 'tv' ? `S${season}:E${episode} hasn't aired yet.` : "This film isn't out yet."}{' '}
                <strong style={{ fontWeight: 600 }}>{releaseDateLabel}</strong>
                {releaseSoonLabel ? ` · ${releaseSoonLabel}` : ''}
              </span>
            </div>
          )}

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
          transition={{ duration: 0.55, delay: fxDelay(0.28), ease: EASE_OUT_EXPO }}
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
