/**
 * AnimeDetails — the detail page for anime, at /media/anime/:id where :id is a
 * MyAnimeList id.
 *
 * This is deliberately NOT MediaDetails with a flag. Anime is shaped
 * differently from a TMDB series and the differences are structural, not
 * cosmetic:
 *
 *  - There is no season picker. One MAL entry *is* one season, and sequels get
 *    their own MAL id. Episodes are one flat run, paged in hundreds, because a
 *    long-running show has several hundred of them.
 *  - There is no per-episode metadata. MAL exposes a count, not titles, stills
 *    or air dates, so the grid is numbered tiles rather than episode rows.
 *  - The episode count is sometimes estimated. For a currently-airing show MAL
 *    may report 0, so it is derived from AniList's next-airing episode.
 *
 * The layout follows the sibling anime app (hero, then a main column of
 * overview and episodes beside a sidebar of series info and characters). The
 * styling is this app's: the same backdrop scrim, poster card, type scale,
 * accent and motion as MediaDetails, so it reads as one product.
 */

import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play, ArrowLeft, Star, Clock, Calendar, Layers, Download, CalendarClock,
} from 'lucide-react';
import { getAnimeDetails } from '../api/malApi';
import { useFavoritesStore } from '../store/favoritesStore';
import { useHistoryStore, historyMatches } from '../store/historyStore';
import { FavoriteToggleButton } from '../components/ui/FavoriteToggleButton';
import { FavoriteHeartBadge } from '../components/ui/FavoriteHeartBadge';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';
import { fxDelay } from '../store/effectsStore';
import { animeStoreId } from '../types/media';

/** Episodes per page in the grid. A long shounen runs past a thousand. */
const CHUNK_SIZE = 100;

/** MAL's status strings, said the way the rest of the app says things. */
function statusLabel(status?: string): string {
  switch (status) {
    case 'RELEASING':         return 'Currently airing';
    case 'FINISHED':          return 'Finished airing';
    case 'NOT_YET_RELEASED':  return 'Not yet aired';
    default:                  return status ? status.toLowerCase() : '';
  }
}

/**
 * MAL synopses arrive with HTML, a trailing source credit and a MAL Rewrite
 * note. None of that belongs in the overview.
 */
function cleanSynopsis(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/\(Source:[^)]*\)/gi, '')
    .replace(/\[Written by MAL Rewrite\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function AnimeDetails() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const malId = Number(id);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [chunk, setChunk] = useState(0);

  const storeId = animeStoreId(malId);

  const isFavorite = useFavoritesStore((s) => s.isFavorite(storeId));
  const history = useHistoryStore((s) => s.history);

  const title: string = data?.title?.english || data?.title?.romaji || '';
  const romaji: string = data?.title?.romaji || '';

  // ── Load ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!Number.isFinite(malId) || malId <= 0) {
      setFailed(true);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    setFailed(false);
    getAnimeDetails(malId)
      .then((d) => {
        if (!live) return;
        setData(d);
      })
      .catch(() => {
        if (live) setFailed(true);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => { live = false; };
  }, [malId]);

  // ── Watch history ──────────────────────────────────────────────────────────
  const histItem = useMemo(
    () => history.find((h) => historyMatches(h, storeId, title, 'anime')),
    [history, storeId, title],
  );

  /**
   * The furthest episode reached. Derived from the per-episode record rather
   * than a single stored number, because this app tracks progress per episode
   * and that is strictly more information.
   */
  const lastWatched = useMemo(() => {
    if (!histItem) return 0;
    const fromRecord = Object.keys(histItem.episodes || {})
      .map((k) => Number(k.replace(/^s\d+e/, '')))
      .filter((n) => Number.isFinite(n) && n > 0);
    const highest = fromRecord.length ? Math.max(...fromRecord) : 0;
    return Math.max(highest, histItem.episodeNumber || 0);
  }, [histItem]);

  // ── Release state and episode count ────────────────────────────────────────
  const currentYear = new Date().getFullYear();
  const isUpcoming =
    data?.status === 'NOT_YET_RELEASED'
    || (typeof data?.seasonYear === 'number' && data.seasonYear > currentYear);

  const totalEps: number = useMemo(() => {
    if (!data || isUpcoming) return 0;
    if (typeof data.episodes === 'number' && data.episodes > 0) return data.episodes;
    // An airing show with no published count: fall back to however far AniList
    // says it has got, which is the last aired episode.
    if (data.status === 'RELEASING') {
      const next = data.nextAiringEpisode?.episode;
      return next && next > 1 ? next - 1 : 1;
    }
    return 0;
  }, [data, isUpcoming]);

  const totalChunks = Math.max(1, Math.ceil(totalEps / CHUNK_SIZE));

  // Open on the page holding the last-watched episode, not always the first.
  useEffect(() => {
    if (lastWatched > 0) setChunk(Math.floor((lastWatched - 1) / CHUNK_SIZE));
  }, [lastWatched]);

  const episodesInChunk = useMemo(() => {
    const start = chunk * CHUNK_SIZE + 1;
    const end = Math.min(totalEps, (chunk + 1) * CHUNK_SIZE);
    const out: number[] = [];
    for (let n = start; n <= end; n++) out.push(n);
    return out;
  }, [chunk, totalEps]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const openEpisode = (ep: number) => navigate(`/play/anime/${malId}?ep=${ep}`);

  /**
   * The record favourites stores for this anime.
   *
   * `id` is the namespaced store id, not the bare MAL id, so the entry can
   * never be confused with a TMDB title that happens to share the number.
   */
  const favoriteItem = useMemo(() => {
    if (!data) return null;
    return {
      id: storeId,
      media_type: 'anime' as const,
      title,
      name: title,
      poster_path: data.coverImage?.extraLarge || data.coverImage?.large || '',
      backdrop_path: data.bannerImage || '',
      overview: cleanSynopsis(data.description),
      vote_average: typeof data.averageScore === 'number' ? data.averageScore / 10 : 0,
      first_air_date: data.seasonYear ? `${data.seasonYear}-01-01` : undefined,
    };
  }, [data, storeId, title]);

  // ── Loading / failure ──────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="page-content" style={{ paddingTop: 120, paddingLeft: 84, paddingRight: 48 }}>
        <div style={{ display: 'flex', gap: 44 }}>
          <div className="skeleton-tile" style={{ width: 270, aspectRatio: '2/3', borderRadius: 18, flexShrink: 0 }} />
          <div style={{ flex: 1, paddingTop: 32 }}>
            <div className="skeleton-tile" style={{ height: 46, width: '56%', borderRadius: 10, marginBottom: 18 }} />
            <div className="skeleton-tile" style={{ height: 18, width: '34%', borderRadius: 8, marginBottom: 28 }} />
            <div className="skeleton-tile" style={{ height: 48, width: 280, borderRadius: 12 }} />
          </div>
        </div>
      </div>
    );
  }

  if (failed || !data) {
    return (
      <div className="page-content" style={{ paddingTop: 140, textAlign: 'center' }}>
        <h2 style={{ fontSize: '1.4rem', marginBottom: 10 }}>This anime could not be loaded</h2>
        <p style={{ color: 'var(--muted)', marginBottom: 26 }}>
          MyAnimeList did not return an entry for this title.
        </p>
        <motion.button
          {...buttonPressProps}
          onClick={() => navigate(-1)}
          className="btn-secondary"
          style={{ padding: '10px 20px', borderRadius: 10, cursor: 'pointer' }}
        >
          Go back
        </motion.button>
      </div>
    );
  }

  const cover = data.coverImage?.extraLarge || data.coverImage?.large || '';
  const synopsis = cleanSynopsis(data.description);
  const isLongSynopsis = synopsis.length > 320;
  const characters: any[] = data.characters?.edges || [];
  const genres: string[] = Array.isArray(data.genres) ? data.genres.slice(0, 5) : [];
  const score = typeof data.averageScore === 'number' ? (data.averageScore / 10).toFixed(1) : null;

  const playLabel = lastWatched > 0 ? `Continue Episode ${lastWatched}` : 'Watch now';
  const playTarget = lastWatched > 0 ? lastWatched : 1;

  return (
    <div style={{ position: 'relative', width: '100%', minHeight: '100%' }}>
      {/* ── Backdrop ──────────────────────────────────────────────────────────
          MAL has no separate banner art, only the cover. Blurring and
          over-scaling it gives the hero the same weight as a real backdrop
          instead of showing a stretched portrait image. */}
      <div style={{ position: 'relative', width: '100%', height: '56vh', minHeight: 400, overflow: 'hidden' }}>
        <motion.img
          src={data.bannerImage || cover}
          decoding="async"
          alt=""
          initial={{ opacity: 0, scale: 1.1 }}
          animate={{ opacity: 1, scale: 1.06 }}
          transition={{ duration: 0.8, ease: EASE_OUT_EXPO }}
          style={{
            width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 22%',
            filter: 'blur(22px) saturate(1.1)',
          }}
        />
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg, rgba(7,6,12,0.96) 0%, rgba(7,6,12,0.65) 45%, rgba(7,6,12,0.3) 80%, transparent 100%)' }} />
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, var(--void) 0%, rgba(7,6,12,0.8) 35%, transparent 70%)' }} />

        <motion.button
          {...buttonPressProps}
          onClick={() => navigate(-1)}
          aria-label="Go back"
          style={{
            position: 'absolute', top: 48, left: 84, width: 44, height: 44,
            borderRadius: '50%', background: 'rgba(14, 12, 22, 0.85)',
            border: '1px solid var(--line-strong)', color: 'var(--text)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', boxShadow: '0 4px 16px rgba(0,0,0,0.5)', zIndex: 20,
          }}
        >
          <ArrowLeft size={20} />
        </motion.button>
      </div>

      {/* ── Hero: poster + headline ───────────────────────────────────────── */}
      <div style={{ padding: '0 48px 48px 84px', marginTop: -160, position: 'relative', zIndex: 15, display: 'flex', gap: 44, alignItems: 'flex-start' }}>
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.6, delay: fxDelay(0.15), ease: EASE_OUT_EXPO }}
          whileHover={{ y: -6, rotateY: 3, rotateX: 2 }}
          style={{
            width: 270, aspectRatio: '2/3', borderRadius: 18, overflow: 'hidden',
            border: '1px solid var(--line-strong)',
            boxShadow: '0 20px 48px rgba(0, 0, 0, 0.85), 0 0 28px var(--accent-glow)',
            flexShrink: 0, background: 'var(--surface)',
            transformStyle: 'preserve-3d', perspective: 1000,
          }}
        >
          <FavoriteHeartBadge isFavorite={isFavorite} size={18} style={{ top: 14, right: 14 }} />
          {cover && <img src={cover} alt={title} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: fxDelay(0.22), ease: EASE_OUT_EXPO }}
          style={{ flex: 1, paddingTop: 32 }}
        >
          {/* Eyebrow */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <span style={{ fontSize: '0.75rem', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 600 }}>
              Anime{data.format ? ` · ${data.format}` : ''}
            </span>
            {data.status && (
              <span style={{
                fontSize: '0.7rem', padding: '3px 9px', borderRadius: 999,
                background: data.status === 'RELEASING' ? 'var(--accent-soft)' : 'var(--surface)',
                color: data.status === 'RELEASING' ? 'var(--accent)' : 'var(--muted)',
                border: '1px solid var(--line)', fontWeight: 600,
              }}>
                {statusLabel(data.status)}
              </span>
            )}
          </div>

          <h1 style={{ fontSize: 'clamp(2.2rem, 3.6vw, 3.4rem)', fontWeight: 700, letterSpacing: '-0.035em', lineHeight: 1.15, marginBottom: romaji && romaji !== title ? 6 : 14 }}>
            {title}
          </h1>
          {romaji && romaji !== title && (
            <div style={{ color: 'var(--muted)', fontSize: '1rem', marginBottom: 14 }}>{romaji}</div>
          )}

          {/* Metadata */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', color: 'var(--muted)', fontSize: '0.92rem', marginBottom: 18 }}>
            {score && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Star size={15} style={{ color: 'var(--accent)' }} /> {score}
              </span>
            )}
            {data.duration ? (
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={15} /> {data.duration} min
              </span>
            ) : null}
            {data.seasonYear ? (
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={15} /> {data.seasonYear}
              </span>
            ) : null}
            {totalEps > 0 && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Layers size={15} /> {totalEps} episodes
              </span>
            )}
          </div>

          {/* Genres */}
          {genres.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
              {genres.map((g) => (
                <span key={g} style={{ fontSize: '0.78rem', padding: '5px 12px', borderRadius: 999, background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--text-secondary)' }}>
                  {g}
                </span>
              ))}
            </div>
          )}

          {/* Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {isUpcoming || totalEps === 0 ? (
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 22px', borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--muted)', fontWeight: 600 }}>
                <CalendarClock size={18} /> Not yet aired
              </span>
            ) : (
              <>
                <motion.button
                  {...buttonPressProps}
                  onClick={() => openEpisode(playTarget)}
                  className="btn-primary"
                  style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '12px 24px', borderRadius: 12, cursor: 'pointer', fontWeight: 600, fontSize: '0.95rem' }}
                >
                  <Play size={18} fill="currentColor" /> {playLabel}
                </motion.button>

                <motion.button
                  {...buttonPressProps}
                  onClick={() => openEpisode(playTarget)}
                  className="btn-secondary"
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 20px', borderRadius: 12, cursor: 'pointer', fontWeight: 600, fontSize: '0.9rem' }}
                  title="Downloading anime arrives with the anime download pipeline"
                  aria-disabled
                >
                  <Download size={17} /> Download
                </motion.button>
              </>
            )}

            {favoriteItem && <FavoriteToggleButton item={favoriteItem} />}
          </div>

          {isUpcoming && data.seasonYear && (
            <div style={{ marginTop: 18, color: 'var(--muted)', fontSize: '0.9rem' }}>
              Scheduled for {data.seasonYear}.
            </div>
          )}
        </motion.div>
      </div>

      {/* ── Body: main column + sidebar ───────────────────────────────────── */}
      <div style={{ padding: '0 48px 80px 84px', display: 'flex', gap: 44, alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          {/* Overview */}
          {synopsis && (
            <section style={{ marginBottom: 40 }}>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: 12 }}>Overview</h2>
              <p style={{ color: 'var(--text-secondary)', lineHeight: 1.72, fontSize: '0.95rem', margin: 0 }}>
                {expanded || !isLongSynopsis ? synopsis : `${synopsis.slice(0, 320).trimEnd()}…`}
              </p>
              {isLongSynopsis && (
                <button
                  onClick={() => setExpanded((v) => !v)}
                  style={{ marginTop: 10, background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: '0.88rem', fontWeight: 600, padding: 0 }}
                >
                  {expanded ? 'Show less' : 'Read more'}
                </button>
              )}
            </section>
          )}

          {/* Episodes */}
          <section>
            {isUpcoming || totalEps === 0 ? (
              <div style={{ padding: 28, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)', textAlign: 'center' }}>
                <CalendarClock size={26} style={{ color: 'var(--muted)', marginBottom: 10 }} />
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Episodes not yet available</div>
                <div style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>
                  {data.seasonYear ? `Scheduled for ${data.seasonYear}.` : 'No air date announced yet.'}
                </div>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 16, flexWrap: 'wrap' }}>
                  <h2 style={{ fontSize: '1.1rem', fontWeight: 600, margin: 0 }}>
                    Episodes <span style={{ color: 'var(--muted)', fontWeight: 500 }}>({totalEps} total)</span>
                  </h2>

                  {/* Range pills. A show with hundreds of episodes cannot be one
                      scroll, and ranges beat a pager because the user is
                      usually looking for a known number. */}
                  {totalChunks > 1 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {Array.from({ length: totalChunks }).map((_, i) => {
                        const from = i * CHUNK_SIZE + 1;
                        const to = Math.min(totalEps, (i + 1) * CHUNK_SIZE);
                        const active = i === chunk;
                        return (
                          <button
                            key={i}
                            onClick={() => setChunk(i)}
                            aria-pressed={active}
                            style={{
                              fontSize: '0.78rem', padding: '5px 11px', borderRadius: 999, cursor: 'pointer',
                              background: active ? 'var(--accent)' : 'var(--surface)',
                              color: active ? '#fff' : 'var(--muted)',
                              border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`,
                              fontWeight: 600,
                            }}
                          >
                            {from}–{to}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <AnimatePresence mode="wait">
                  <motion.div
                    key={chunk}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                    style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(94px, 1fr))', gap: 8 }}
                  >
                    {episodesInChunk.map((ep) => {
                      const watched = ep <= lastWatched;
                      const current = ep === lastWatched;
                      return (
                        <button
                          key={ep}
                          onClick={() => openEpisode(ep)}
                          style={{
                            display: 'flex', flexDirection: 'column', alignItems: 'flex-start',
                            gap: 2, padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
                            background: current ? 'var(--accent-soft)' : 'var(--surface)',
                            border: `1px solid ${current ? 'var(--accent)' : 'var(--line)'}`,
                            color: watched ? 'var(--text)' : 'var(--text-secondary)',
                            textAlign: 'left',
                          }}
                        >
                          <span style={{ fontWeight: 600, fontSize: '0.88rem' }}>Ep {ep}</span>
                          {watched && (
                            <span style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>Watched</span>
                          )}
                        </button>
                      );
                    })}
                  </motion.div>
                </AnimatePresence>
              </>
            )}
          </section>
        </div>

        {/* Sidebar */}
        <aside style={{ width: 300, flexShrink: 0 }}>
          <div style={{ padding: 20, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)', marginBottom: 20 }}>
            <h3 style={{ fontSize: '0.82rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)', margin: '0 0 14px', fontWeight: 600 }}>
              Series info
            </h3>
            <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', rowGap: 10, columnGap: 14, fontSize: '0.88rem' }}>
              {data.format && (<><dt style={{ color: 'var(--muted)' }}>Format</dt><dd style={{ margin: 0 }}>{data.format}</dd></>)}
              {data.status && (<><dt style={{ color: 'var(--muted)' }}>Status</dt><dd style={{ margin: 0 }}>{statusLabel(data.status)}</dd></>)}
              {data.seasonYear ? (<><dt style={{ color: 'var(--muted)' }}>Released</dt><dd style={{ margin: 0 }}>{data.seasonYear}</dd></>) : null}
              {totalEps > 0 && (<><dt style={{ color: 'var(--muted)' }}>Episodes</dt><dd style={{ margin: 0 }}>{totalEps}</dd></>)}
              {data.duration ? (<><dt style={{ color: 'var(--muted)' }}>Duration</dt><dd style={{ margin: 0 }}>{data.duration} min</dd></>) : null}
            </dl>
          </div>

          {characters.length > 0 && (
            <div style={{ padding: 20, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)' }}>
              <h3 style={{ fontSize: '0.82rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)', margin: '0 0 14px', fontWeight: 600 }}>
                Characters
              </h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))', gap: 12 }}>
                {characters.slice(0, 10).map((edge: any, i: number) => (
                  <div key={edge?.node?.id ?? i} style={{ textAlign: 'center' }}>
                    <div style={{ width: '100%', aspectRatio: '1', borderRadius: 10, overflow: 'hidden', background: 'var(--raised)', marginBottom: 6 }}>
                      {edge?.node?.image?.large && (
                        <img src={edge.node.image.large} alt={edge?.node?.name?.full || ''} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      )}
                    </div>
                    <div style={{ fontSize: '0.72rem', lineHeight: 1.3, color: 'var(--text-secondary)' }}>
                      {edge?.node?.name?.full}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
