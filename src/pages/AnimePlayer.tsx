import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Check, ChevronDown, Loader2, Minus, RefreshCw, Server, X as XIcon } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getAnimePlayerMeta } from '../api/malApi';
import { getAnilistIdFromMal } from '../api/idMapping';
import { getSkipTimes } from '../api/aniskip';
import type { Segments } from '../api/segmentsApi';
import { CustomVideoPlayer } from '../components/player/CustomVideoPlayer';
import { ServerSearchScreen } from '../components/player/ServerSearchScreen';
import { PROJECTOR_UI } from '../components/player/playerMotion';
import { animeProviderHonoursAudioMode, type AudioMode } from '../constants/animeProviders';
import { useAnimeProviderStore } from '../store/animeProviderStore';
import { useHistoryStore } from '../store/historyStore';
import { animeStoreId, detailRoute } from '../types/media';
import { useAnimeStreamRace } from '../utils/useAnimeStreamRace';

/**
 * Anime playback.
 *
 * A page of its own rather than a branch inside the movie player: the data flow differs (MAL and
 * AniList ids, a flat episode list, Sub/Dub, the anime server list), and keeping it apart means
 * the movie player's logic is untouched. The video surface, the "finding a server" screen and
 * the menu styling are the same components and styles, so it reads as the same app.
 */

// Same pill / menu look as the movie player's header controls.
const PILL: React.CSSProperties = PROJECTOR_UI
  ? { display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', whiteSpace: 'nowrap' }
  : {
      display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(20,20,28,0.65)',
      padding: '8px 16px', borderRadius: 20, border: '1px solid rgba(255,255,255,0.14)', color: 'white',
      cursor: 'pointer', fontSize: 13.5, fontWeight: 500, whiteSpace: 'nowrap',
      backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', boxShadow: '0 2px 10px rgba(0,0,0,0.3)',
      transition: 'all 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
    };

const DROPDOWN: React.CSSProperties = {
  position: 'absolute', top: 48, right: 0,
  background: PROJECTOR_UI ? 'rgba(20,20,26,0.72)' : 'rgba(14,14,20,0.96)',
  backdropFilter: PROJECTOR_UI ? 'blur(28px) saturate(1.5)' : 'blur(24px)',
  WebkitBackdropFilter: PROJECTOR_UI ? 'blur(28px) saturate(1.5)' : 'blur(24px)',
  borderRadius: PROJECTOR_UI ? 12 : 14, padding: 6, border: '1px solid rgba(255,255,255,0.14)',
  minWidth: 175, maxHeight: 380, overflowY: 'auto', zIndex: 100,
  boxShadow: PROJECTOR_UI ? '0 12px 28px rgba(0,0,0,0.55)' : '0 16px 36px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.05)',
};

const ITEM = (active: boolean): React.CSSProperties => ({
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%',
  padding: '9px 14px', textAlign: 'left', borderRadius: 8, border: 'none', cursor: 'pointer',
  fontSize: 13.5, fontWeight: active ? 600 : 400,
  background: active ? 'rgba(139,92,246,0.22)' : 'transparent',
  color: active ? 'var(--accent, #a78bfa)' : '#ffffff', transition: 'all 0.12s ease',
});

const EPISODES_PER_PAGE = 100;

function StatusIcon({ status }: { status?: string }) {
  const common: React.CSSProperties = { flexShrink: 0, marginLeft: 10 };
  if (status === 'trying') return <Loader2 className="animate-spin" size={14} color="var(--accent, #a78bfa)" style={common} />;
  if (status === 'ok') return <Check size={15} color="#34d399" strokeWidth={3} style={common} />;
  if (status === 'failed') return <XIcon size={15} color="#f87171" strokeWidth={3} style={common} />;
  if (status === 'queued') return <Minus size={14} color="rgba(255,255,255,0.35)" style={common} />;
  return null;
}

interface Meta {
  title: string;
  cover: string;
  totalEpisodes: number;
  anilistId: number | null;
}

type MenuName = 'episodes' | 'servers' | null;

export function AnimePlayer() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const malId = String(Number(id) || '');

  const episode = Math.max(1, parseInt(params.get('ep') ?? '1', 10) || 1);
  const progressParam = Number(params.get('progress')) || 0;
  const storeId = animeStoreId(Number(malId));

  // ── Title data ─────────────────────────────────────────────────────────────
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  useEffect(() => {
    if (!malId) return;
    let live = true;
    setMeta(null);
    setMetaError(null);
    (async () => {
      try {
        const data = await getAnimePlayerMeta(Number(malId));
        // Some servers address the title by AniList id. It usually arrives with the metadata; when
        // it does not, ask the id map, but never let that hold up playback for more than a moment.
        const anilistId: number | null =
          data?.anilistId
          ?? (await Promise.race([
            getAnilistIdFromMal(Number(malId)).catch(() => null),
            new Promise<null>((r) => setTimeout(() => r(null), 2500)),
          ]));
        if (!live) return;
        setMeta({
          title: data?.title?.english || data?.title?.romaji || 'Anime',
          cover: data?.coverImage?.large || data?.coverImage?.extraLarge || '',
          totalEpisodes: typeof data?.episodes === 'number' && data.episodes > 0 ? data.episodes : 0,
          anilistId,
        });
      } catch (e: any) {
        if (live) setMetaError(e?.message || 'Could not load this anime.');
      }
    })();
    return () => { live = false; };
  }, [malId]);

  // ── Servers and audio mode ─────────────────────────────────────────────────
  const providers = useAnimeProviderStore((s) => s.providers);
  const providersLoaded = useAnimeProviderStore((s) => s.loaded);
  useEffect(() => { void useAnimeProviderStore.getState().init(); }, []);

  const history = useHistoryStore((s) => s.history);
  const histItem = useMemo(
    () => history.find((h) => h.type === 'anime' && String(h.id) === storeId),
    // Read once per title: history changes every few seconds during playback, and the saved
    // server / audio mode only matter at the moment a search begins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storeId],
  );

  const [mode, setMode] = useState<AudioMode>(histItem?.selectedAudioMode ?? 'sub');
  const dubAvailable = useMemo(() => providers.some(animeProviderHonoursAudioMode), [providers]);

  const race = useAnimeStreamRace({
    ready: !!meta && providersLoaded,
    providers,
    malId,
    anilistId: meta?.anilistId ?? null,
    episode,
    mode,
    preferredId: histItem?.selectedProviderId ?? null,
  });

  // ── Resume position ────────────────────────────────────────────────────────
  const epKey = `s1e${episode}`;
  const savedEpisode = histItem?.episodes?.[epKey];
  const resumeSeconds = progressParam > 0
    ? progressParam
    : (savedEpisode && savedEpisode.duration > 0 && savedEpisode.progress < savedEpisode.duration - 20 ? savedEpisode.progress : 0);

  const progressRef = useRef(0);
  const durationRef = useRef(0);
  useEffect(() => { progressRef.current = 0; durationRef.current = 0; }, [malId, episode]);

  // ── Skip intro / outro ─────────────────────────────────────────────────────
  const [segments, setSegments] = useState<Segments>([]);
  useEffect(() => {
    let live = true;
    setSegments([]);
    if (!malId) return;
    getSkipTimes(Number(malId), episode).then((times) => {
      if (!live) return;
      const out: Segments = [];
      for (const t of times) {
        const kind = /^(mixed-)?op$/.test(t.skipType) ? 'intro' : /^(mixed-)?ed$/.test(t.skipType) ? 'credits' : t.skipType === 'recap' ? 'recap' : null;
        if (kind) out.push({ kind, start: t.interval.startTime, end: t.interval.endTime });
      }
      setSegments(out);
    }).catch(() => {});
    return () => { live = false; };
  }, [malId, episode]);

  // ── Watch history ──────────────────────────────────────────────────────────
  const addToHistory = useHistoryStore((s) => s.addToHistory);
  const winnerRef = useRef(race.winner);
  winnerRef.current = race.winner;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    if (!meta || !malId) return;
    const save = () => {
      const progress = Math.floor(progressRef.current);
      const duration = Math.floor(durationRef.current);
      const w = winnerRef.current;
      addToHistory({
        id: storeId,
        type: 'anime',
        title: meta.title,
        thumbnail: meta.cover,
        backdrop: meta.cover || undefined,
        progress: progress > 0 ? progress : resumeSeconds,
        duration: duration > 0 ? duration : (savedEpisode?.duration || 0),
        seasonNumber: 1,
        episodeNumber: episode,
        selectedProvider: w?.providerName,
        selectedProviderId: w?.providerId,
        selectedAudioMode: modeRef.current,
      });
    };
    save();
    const interval = setInterval(save, 5000);
    return () => { clearInterval(interval); save(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, malId, episode, storeId]);

  // ── Navigation and fullscreen ──────────────────────────────────────────────
  const containerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) (containerRef.current || document.documentElement).requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  }, []);

  const handleBack = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    navigate(-1);
  }, [navigate]);

  const gotoEpisode = useCallback((ep: number) => {
    navigate(`/play/anime/${malId}?ep=${ep}`, { replace: true });
  }, [navigate, malId]);

  const totalEpisodes = meta?.totalEpisodes ?? 0;
  const hasNext = totalEpisodes > 0 && episode < totalEpisodes;

  // ── Menus ──────────────────────────────────────────────────────────────────
  const [menu, setMenu] = useState<MenuName>(null);
  const [page, setPage] = useState(Math.floor((episode - 1) / EPISODES_PER_PAGE));
  useEffect(() => { setPage(Math.floor((episode - 1) / EPISODES_PER_PAGE)); }, [episode]);
  const closeMenus = () => setMenu(null);

  const episodeCount = Math.max(totalEpisodes, episode);
  const pageCount = Math.ceil(episodeCount / EPISODES_PER_PAGE);
  const pageStart = page * EPISODES_PER_PAGE + 1;
  const pageEnd = Math.min(episodeCount, pageStart + EPISODES_PER_PAGE - 1);

  const headerRight = (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: 10, WebkitAppRegion: 'no-drag' } as any}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Sub / Dub */}
      <div style={{ ...PILL, padding: PROJECTOR_UI ? undefined : '4px', gap: 2 }} role="group" aria-label="Audio">
        {(['sub', 'dub'] as const).map((m) => {
          const active = mode === m;
          const disabled = m === 'dub' && !dubAvailable;
          return (
            <button
              key={m}
              disabled={disabled}
              title={disabled ? 'No server offers a dub' : m === 'sub' ? 'Japanese audio with subtitles' : 'English audio'}
              onClick={() => { if (!active) { setMode(m); setMenu(null); } }}
              style={{
                border: 'none', cursor: disabled ? 'not-allowed' : 'pointer', padding: '5px 12px', borderRadius: 16,
                fontSize: 13, fontWeight: active ? 700 : 500, textTransform: 'uppercase', letterSpacing: '0.04em',
                background: active ? 'var(--accent, #8b5cf6)' : 'transparent',
                color: active ? '#fff' : 'rgba(255,255,255,0.75)', opacity: disabled ? 0.4 : 1,
              }}
            >
              {m}
            </button>
          );
        })}
      </div>

      {/* Episode picker */}
      <div style={{ position: 'relative' }}>
        <button className="player-glass-btn" style={PILL} aria-label={`Episode ${episode}`} onClick={() => setMenu((m) => (m === 'episodes' ? null : 'episodes'))}>
          EP {episode} <ChevronDown size={12} />
        </button>
        <AnimatePresence>
          {menu === 'episodes' && (
            <motion.div
              initial={PROJECTOR_UI ? false : { opacity: 0, y: -8, scale: 0.97 }}
              animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.15 }}
              className="ff-solid-menu"
              style={DROPDOWN}
            >
              {pageCount > 1 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '4px 4px 8px' }}>
                  {Array.from({ length: pageCount }, (_, i) => {
                    const from = i * EPISODES_PER_PAGE + 1;
                    return (
                      <button
                        key={i}
                        onClick={() => setPage(i)}
                        style={{
                          border: 'none', cursor: 'pointer', borderRadius: 12, padding: '3px 9px', fontSize: 11.5,
                          background: i === page ? 'rgba(139,92,246,0.3)' : 'rgba(255,255,255,0.07)',
                          color: i === page ? '#fff' : 'rgba(255,255,255,0.7)',
                        }}
                      >
                        {from}–{Math.min(episodeCount, from + EPISODES_PER_PAGE - 1)}
                      </button>
                    );
                  })}
                </div>
              )}
              {Array.from({ length: pageEnd - pageStart + 1 }, (_, i) => pageStart + i).map((ep) => (
                <button key={ep} style={ITEM(ep === episode)} onClick={() => { setMenu(null); if (ep !== episode) gotoEpisode(ep); }}>
                  Episode {ep}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Server switcher */}
      <div style={{ position: 'relative' }}>
        <button className="player-glass-btn" style={PILL} title={`Server: ${race.winner?.providerName ?? '—'}`} aria-label="Server" onClick={() => setMenu((m) => (m === 'servers' ? null : 'servers'))}>
          <Server size={16} />
        </button>
        <AnimatePresence>
          {menu === 'servers' && (
            <motion.div
              initial={PROJECTOR_UI ? false : { opacity: 0, y: -8, scale: 0.97 }}
              animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.15 }}
              className="ff-solid-menu"
              style={DROPDOWN}
            >
              {providers.map((p) => {
                const unsupported = mode === 'dub' && !animeProviderHonoursAudioMode(p);
                return (
                  <button
                    key={p.id}
                    disabled={unsupported}
                    title={unsupported ? 'This server has no dub' : undefined}
                    style={{ ...ITEM(p.id === race.winner?.providerId), opacity: unsupported ? 0.4 : 1, cursor: unsupported ? 'not-allowed' : 'pointer' }}
                    onClick={() => { setMenu(null); race.pickServer(p.id); }}
                  >
                    <span>{p.name}</span>
                    <StatusIcon status={race.states[p.id]} />
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );

  // ── Render ─────────────────────────────────────────────────────────────────
  const centered: React.CSSProperties = {
    width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center', gap: 14, backgroundColor: '#000', color: 'white',
  };
  const primaryBtn: React.CSSProperties = {
    padding: '10px 22px', borderRadius: 24, border: 'none', cursor: 'pointer', fontSize: 14, fontWeight: 600,
    background: 'var(--accent, #8b5cf6)', color: '#fff', display: 'flex', alignItems: 'center', gap: 8,
  };
  const ghostBtn: React.CSSProperties = { ...primaryBtn, background: 'rgba(255,255,255,0.1)' };

  const noDesktop = typeof (window as any).electronAPI?.anime?.getStream !== 'function';
  const title = meta ? `${meta.title} — Episode ${episode}` : 'Loading…';

  let body: React.ReactNode;
  if (!malId) {
    body = (
      <div style={centered}>
        <p>This link is not a valid anime.</p>
        <button style={ghostBtn} onClick={handleBack}>Go back</button>
      </div>
    );
  } else if (noDesktop) {
    body = (
      <div style={centered}>
        <p>Anime playback needs the desktop app.</p>
        <button style={ghostBtn} onClick={handleBack}>Go back</button>
      </div>
    );
  } else if (metaError) {
    body = (
      <div style={centered}>
        <p>{metaError}</p>
        <div style={{ display: 'flex', gap: 10 }}>
          <button style={primaryBtn} onClick={() => window.location.reload()}><RefreshCw size={15} /> Try again</button>
          <button style={ghostBtn} onClick={handleBack}>Go back</button>
        </div>
      </div>
    );
  } else if (race.phase === 'playing' && race.winner) {
    body = (
      <CustomVideoPlayer
        // Remounting per server/episode/mode: a new stream is a new video.
        key={`anime-${malId}-${episode}-${mode}-${race.winner.providerId}`}
        streamUrls={race.winner.streamUrls}
        providerId={race.winner.providerId}
        providerName={race.winner.providerName}
        title={title}
        cleanTitle={meta?.title}
        mediaType="movie"
        posterUrl={meta?.cover || undefined}
        subtitles={race.winner.subtitles}
        segments={segments}
        onBack={handleBack}
        headerRight={headerRight}
        isExternalMenuOpen={menu !== null}
        onCloseExternalMenus={closeMenus}
        initialTime={progressRef.current > 0 ? progressRef.current : resumeSeconds}
        autoPlay
        hasNextEpisode={hasNext}
        onNextEpisode={() => gotoEpisode(episode + 1)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        onAllMirrorsFailed={race.reportPlaybackFailure}
        onTimeUpdate={(cur, dur) => {
          progressRef.current = Math.floor(cur);
          durationRef.current = Math.floor(dur);
        }}
      />
    );
  } else if (race.phase === 'failed') {
    body = (
      <div style={centered}>
        <p style={{ fontSize: 17, fontWeight: 600 }}>
          {mode === 'dub' ? 'No server has a dub for this episode yet.' : 'No server could load this episode.'}
        </p>
        <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 13.5, margin: 0 }}>
          {mode === 'dub' ? 'Dubs usually trail the subbed release.' : 'It may not be out yet, or the servers are busy.'}
        </p>
        <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
          {mode === 'dub' && <button style={primaryBtn} onClick={() => setMode('sub')}>Watch with subtitles</button>}
          <button style={mode === 'dub' ? ghostBtn : primaryBtn} onClick={race.retry}><RefreshCw size={15} /> Try again</button>
          <button style={ghostBtn} onClick={() => navigate(detailRoute('anime', storeId))}>Episode list</button>
        </div>
      </div>
    );
  } else if (race.searchRows.length > 0) {
    body = (
      <ServerSearchScreen
        servers={race.searchRows.map((s) => ({ id: s.id, name: s.name }))}
        status={race.states}
        progress={race.progress}
        preferredId={histItem?.selectedProviderId ?? null}
      />
    );
  } else {
    body = (
      <div style={centered}>
        <Loader2 className="animate-spin" size={28} color="var(--accent, #a78bfa)" />
      </div>
    );
  }

  const playing = race.phase === 'playing' && !!race.winner;
  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      style={{ width: '100%', height: '100vh', backgroundColor: 'black', position: 'relative' }}
      onClick={closeMenus}
    >
      <div className="titlebar-drag-region" style={{ background: 'transparent', height: 32, pointerEvents: playing ? 'none' : 'auto' }} />

      {/* Top bar while no video is up yet, so a slow or failed search still has Back and the pickers. */}
      {!playing && (
        <div
          className={PROJECTOR_UI ? 'player-ui-projector' : undefined}
          style={{
            position: 'absolute', top: PROJECTOR_UI ? 18 : 40, left: 0, right: 0,
            padding: PROJECTOR_UI ? '12px 28px' : '16px 24px', zIndex: 20,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <button
              onClick={handleBack}
              title="Back"
              aria-label="Back"
              className={PROJECTOR_UI ? 'player-icon-btn' : undefined}
              style={PROJECTOR_UI ? ({ WebkitAppRegion: 'no-drag' } as any) : ({ background: 'transparent', border: 'none', color: 'white', cursor: 'pointer', WebkitAppRegion: 'no-drag' } as any)}
            >
              <ArrowLeft size={PROJECTOR_UI ? 16 : 32} />
            </button>
            <span className={PROJECTOR_UI ? 'player-title' : undefined} style={{ fontSize: 17, fontWeight: 500, color: 'white' }}>{title}</span>
          </div>
          {meta && headerRight}
        </div>
      )}

      {body}
    </motion.div>
  );
}
