/**
 * Anime streaming servers.
 *
 * Kept apart from `constants/providers.ts` on purpose. The movie list is keyed by TMDB ids and
 * `{season}/{episode}` templates, is written to Flix's own Firestore config, and ids like
 * `videasy` / `vidlink` mean a *different URL* there. Sharing one list would let an anime
 * server override a movie one (or the reverse) just by having the same id.
 *
 * Templates use:
 *   {malId}    MyAnimeList id
 *   {id}       AniList id for servers that need it (see `animeProviderUsesAnilistId`), else MAL id
 *   {episode}  Flat episode number: one MAL entry is one season
 *   {subDubText}  "sub" | "dub"
 */

export type AudioMode = 'sub' | 'dub';

export interface AnimeProvider {
  id: string;
  name: string;
  enabled: boolean;
  url: string;
}

/** Used until (and if) the remote list loads, and as the floor it can never remove entries from. */
export const FALLBACK_ANIME_PROVIDERS: AnimeProvider[] = [
  { id: 'megaplay',     name: 'MegaPlay',      enabled: true, url: 'https://megaplay.buzz/stream/mal/{malId}/{episode}/{subDubText}' },
  { id: 'gogoanime',    name: 'GogoAnime',     enabled: true, url: 'https://gogoanime.com.by/streaming.php?id=none&ep=../mal/{malId}/{episode}&server=none&type={subDubText}&autostart=true' },
  { id: 'vidnest',      name: 'Vidnest',       enabled: true, url: 'https://vidnest.fun/anime/{id}/{episode}/{subDubText}' },
  { id: 'vidnest-pahe', name: 'Vidnest(pahe)', enabled: true, url: 'https://vidnest.fun/animepahe/{id}/{episode}/{subDubText}' },
  { id: 'vidplays',     name: 'Vidplays',      enabled: true, url: 'https://tryembed.us.cc/embed/anime/{id}/{episode}/{subDubText}' },
  { id: 'supaplay',     name: 'SupaPlay',      enabled: true, url: 'https://supaplay.fun/stream/mal/{malId}/{episode}/{subDubText}' },
  { id: 'nontongo',     name: 'Nontongo',      enabled: true, url: 'https://nontongo.win/anime/stream?id={malId}&e={episode}&type=MAL_ID' },
  { id: 'videasy',      name: 'Videasy',       enabled: true, url: 'https://player.videasy.net/anime/{id}/{episode}' },
  { id: 'vidlink',      name: 'Vidlink',       enabled: true, url: 'https://vidlink.pro/anime/{malId}/{episode}/{subDubText}?fallback=true' },
];

/** Servers whose `{id}` placeholder wants the AniList id rather than the MAL id. */
export function animeProviderUsesAnilistId(provider: AnimeProvider): boolean {
  return /^(vidnest|vidnest-pahe|vidplays|videasy)$/.test(provider.id) && /{id}/i.test(provider.url);
}

export function animeEmbedUrl(
  provider: AnimeProvider,
  malId: string,
  anilistId: number | null,
  episode: number,
  mode: AudioMode,
): string {
  const id = animeProviderUsesAnilistId(provider) ? String(anilistId || malId) : malId;
  return provider.url
    .replace(/{id}/gi, id)
    .replace(/{malId}/gi, malId)
    .replace(/{episode}/gi, String(episode))
    .replace(/{subDubText}/gi, mode)
    .split('#')[0];
}

/**
 * Does this server let the viewer pick Sub or Dub? Some templates (Videasy, Nontongo) have no
 * `{subDubText}`: the same URL is used for both, so offering a toggle for them would silently
 * play the same audio. Decided by whether the two modes produce different URLs.
 */
export function animeProviderHonoursAudioMode(provider: AnimeProvider): boolean {
  return animeEmbedUrl(provider, '1', 1, 1, 'sub') !== animeEmbedUrl(provider, '1', 1, 1, 'dub');
}
