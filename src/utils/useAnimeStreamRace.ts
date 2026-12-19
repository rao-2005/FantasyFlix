import { useCallback, useEffect, useRef, useState } from 'react';
import {
  animeEmbedUrl, animeProviderHonoursAudioMode, type AnimeProvider, type AudioMode,
} from '../constants/animeProviders';
import { cancelAnimeRun, fetchAnimeStream, newAnimeRunId, type AnimeSubtitle } from '../api/animeStreamApi';
import { startAnimeRace, type RaceHandle, type RaceServer, type RaceSnapshot, type ServerState } from './animeServerRace';

export type RacePhase = 'idle' | 'searching' | 'playing' | 'failed';

export interface AnimeStreamWinner {
  providerId: string;
  providerName: string;
  streamUrls: string[];
  subtitles: AnimeSubtitle[];
}

interface Options {
  /** False until the title's ids are known; nothing is searched before that. */
  ready: boolean;
  providers: AnimeProvider[];
  malId: string;
  anilistId: number | null;
  episode: number;
  mode: AudioMode;
  /** The server that last played this title: searched first and worth a short wait. */
  preferredId?: string | null;
}

/**
 * Finds a working anime server for one episode and one Sub/Dub mode.
 *
 * Re-searches when the episode, mode or server list changes. A server picked by hand is tried
 * on its own first (the viewer asked for it by name); if it fails the full race takes over.
 * A server that dies mid-playback is excluded and the next working one takes its place.
 */
export function useAnimeStreamRace({ ready, providers, malId, anilistId, episode, mode, preferredId }: Options) {
  const [phase, setPhase] = useState<RacePhase>('idle');
  const [snapshot, setSnapshot] = useState<RaceSnapshot | null>(null);
  const [searchRows, setSearchRows] = useState<RaceServer[]>([]);
  const [winner, setWinner] = useState<AnimeStreamWinner | null>(null);
  const [nonce, setNonce] = useState(0);

  const manualRef = useRef<string | null>(null);
  const excludedRef = useRef<Set<string>>(new Set());
  const refreshRef = useRef(false);
  const handleRef = useRef<RaceHandle | null>(null);
  const winnerIdRef = useRef<string | null>(null);
  const lastKeyRef = useRef('');

  const embedFor = useCallback(
    (p: AnimeProvider, m: AudioMode) => animeEmbedUrl(p, malId, anilistId, episode, m),
    [malId, anilistId, episode],
  );

  useEffect(() => {
    if (!ready || providers.length === 0) return;

    // A different title, episode or audio mode starts clean: exclusions and a hand-picked
    // server belonged to the previous search.
    const key = `${malId}|${episode}|${mode}`;
    if (key !== lastKeyRef.current) {
      lastKeyRef.current = key;
      excludedRef.current = new Set();
      manualRef.current = null;
      refreshRef.current = false;
    }

    const eligible = providers.filter(
      (p) => !excludedRef.current.has(p.id) && (mode === 'sub' || animeProviderHonoursAudioMode(p)),
    );
    const manual = manualRef.current ? eligible.find((p) => p.id === manualRef.current) : undefined;
    const ordered = manual
      ? [manual]
      : [...eligible].sort((a, b) => Number(b.id === preferredId) - Number(a.id === preferredId));

    const servers: RaceServer[] = ordered.map((p) => ({ id: p.id, name: p.name, embedUrl: embedFor(p, mode) }));
    const runId = newAnimeRunId();
    const refresh = refreshRef.current;
    refreshRef.current = false;

    setWinner(null);
    setPhase('searching');
    setSearchRows(servers);

    const handle = startAnimeRace({
      servers,
      favouredIds: [manual?.id, preferredId].filter((x): x is string => !!x),
      runId,
      refresh,
      fetchStream: (server, ctx) =>
        fetchAnimeStream({ providerId: server.id, embedUrl: server.embedUrl, runId: ctx.runId, priority: ctx.priority, refresh: ctx.refresh }),
      cancelRun: cancelAnimeRun,
      onUpdate: setSnapshot,
      onWinner: ({ server, outcome }) => {
        winnerIdRef.current = server.id;
        setSnapshot((s) => s && { ...s, states: { ...s.states, [server.id]: 'ok' } });
        setWinner({ providerId: server.id, providerName: server.name, streamUrls: outcome.streamUrls, subtitles: outcome.subtitles });
        setPhase('playing');
      },
      onAllFailed: () => {
        if (manual) {
          // The hand-picked server had its chance alone; now let every server compete.
          excludedRef.current.add(manual.id);
          manualRef.current = null;
          setNonce((n) => n + 1);
          return;
        }
        setPhase('failed');
      },
    });
    handleRef.current = handle;

    return () => {
      handle.cancel();
      handleRef.current = null;
    };
    // `preferredId` is read once per search on purpose: it changes as soon as playback records the
    // winner in history, and a re-search then would tear the video down.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, providers, malId, anilistId, episode, mode, nonce]);

  // Warm the opposite audio mode on the server that is playing, so flipping Sub/Dub is quick.
  // One extra hidden window, started late and cancelled with everything else.
  useEffect(() => {
    if (phase !== 'playing' || !winner) return;
    const provider = providers.find((p) => p.id === winner.providerId);
    if (!provider || !animeProviderHonoursAudioMode(provider)) return;
    const other: AudioMode = mode === 'sub' ? 'dub' : 'sub';
    const runId = newAnimeRunId();
    const timer = setTimeout(() => {
      void fetchAnimeStream({ providerId: provider.id, embedUrl: embedFor(provider, other), runId, priority: 99, probeOnly: true });
    }, 4000);
    return () => { clearTimeout(timer); cancelAnimeRun(runId); };
  }, [phase, winner, providers, mode, embedFor]);

  /** Play on a specific server; if it cannot, every server is searched. */
  const pickServer = useCallback((id: string) => {
    excludedRef.current.delete(id);
    manualRef.current = id;
    setNonce((n) => n + 1);
  }, []);

  /** Search again from scratch, bypassing any cached capture. */
  const retry = useCallback(() => {
    excludedRef.current = new Set();
    manualRef.current = null;
    refreshRef.current = true;
    setNonce((n) => n + 1);
  }, []);

  /** The playing server stopped working. Use a spare that already passed, else search again. */
  const reportPlaybackFailure = useCallback(() => {
    const failing = winnerIdRef.current;
    if (failing) excludedRef.current.add(failing);
    const spare = handleRef.current?.spares().find((s) => !excludedRef.current.has(s.server.id));
    if (spare) {
      winnerIdRef.current = spare.server.id;
      setWinner({
        providerId: spare.server.id, providerName: spare.server.name,
        streamUrls: spare.outcome.streamUrls, subtitles: spare.outcome.subtitles,
      });
      return;
    }
    refreshRef.current = true;
    setNonce((n) => n + 1);
  }, []);

  const states: Record<string, ServerState | undefined> = snapshot?.states ?? {};
  return {
    phase,
    winner,
    states,
    progress: snapshot && phase === 'searching' ? { done: snapshot.done, total: snapshot.total } : null,
    searchRows,
    pickServer,
    retry,
    reportPlaybackFailure,
  };
}
