/**
 * Request-header rules per streaming host — the phone port of `headersForUrl` in
 * `electron/ipc/streamExtractor.ts` on the `desktop` branch.
 *
 * Every provider's CDN validates hotlinks differently, and getting it wrong does not look like a
 * header problem: the stream simply 403s or 429s and the server appears not to have the title.
 * Desktop keeps one table shared by its player session and its stream probe so the two can never
 * disagree about what a request should carry. This is that table, for the same reason: the probe
 * in `api/streamProbe.ts` and the downloader both read it.
 *
 * The rules are matched by the STREAM host, not by the provider id, because a provider hands back
 * URLs on CDNs it does not own (and falls back between them), so the host is the only reliable
 * signal.
 */

export const CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

function setHeader(h: Record<string, string>, name: string, value: string) {
  const lower = name.toLowerCase();
  for (const k of Object.keys(h)) if (k.toLowerCase() === lower) delete h[k];
  h[name] = value;
}

function dropHeader(h: Record<string, string>, name: string) {
  const lower = name.toLowerCase();
  for (const k of Object.keys(h)) if (k.toLowerCase() === lower) delete h[k];
}

/**
 * Headers a request to `rawUrl` must carry. Returns `base` unchanged when no rule applies.
 *
 * `pageReferer` is the embed page the stream was sniffed from, used by the hosts (TouStream) whose
 * CDN wants the specific watch page rather than a fixed origin.
 */
export function headersForUrl(
  rawUrl: string,
  base: Record<string, string> = {},
  pageReferer?: string
): Record<string, string> {
  return rulesForUrl(rawUrl, base, pageReferer).headers;
}

/**
 * As `headersForUrl`, but says whether a host rule actually applied. Callers that have their own
 * fallback (the probe falls back to the provider's embed origin) need to tell "no rule" apart from
 * "a rule that deliberately removes the Referer" — both come back without one.
 */
export function rulesForUrl(
  rawUrl: string,
  base: Record<string, string> = {},
  pageReferer?: string
): { headers: Record<string, string>; matched: boolean } {
  try {
    const urlObj = new URL(rawUrl);
    const host = urlObj.host;
    const pathname = urlObj.pathname;
    const withRef = (referer: string, origin: string) => {
      const h = { ...base };
      setHeader(h, 'Referer', referer);
      setHeader(h, 'Origin', origin);
      setHeader(h, 'User-Agent', CHROME_UA);
      return { headers: h, matched: true };
    };

    // 1. VaPlayer and NextGenCloudFabric requests
    if (
      host.includes('vaplayer.ru') ||
      host.includes('nextgencloudfabric.com') ||
      host.includes('hiddenmountaintravelstories') ||
      pathname.includes('/pl/') ||
      pathname.includes('/content/')
    ) {
      return withRef('https://nextgencloudfabric.com/', 'https://nextgencloudfabric.com');
    }

    // 2. VidRock CDNs (TikTok CDN, ngcorp, celestialdreamer, polaroidfever, crmseraph,
    //    lucidmechanism, ibyteimg, vidrock)
    if (
      host.includes('tiktokcdn.com') ||
      host.includes('ibyteimg.com') ||
      host.includes('ngcorp.dad') ||
      host.includes('celestialdreamer') ||
      host.includes('polaroidfever') ||
      host.includes('crmseraph') ||
      host.includes('lucidmechanism') ||
      host.includes('streamembed.cc') ||
      host.includes('vidrock.net')
    ) {
      return withRef('https://vidrock.net/', 'https://vidrock.net');
    }

    // 2b. VidEasy CDNs and API
    if (host.includes('videasy.to') || host.includes('speedracelight.com')) {
      return withRef('https://player.videasy.to/', 'https://player.videasy.to');
    }

    // 2c. Viduki CDNs and multi-language API
    if (host.includes('multilang-api.viduki.net')) {
      return withRef('https://viduki.net/', 'https://viduki.net');
    }
    if (host.includes('viduki.net') || host.includes('luxki440das') || host.includes('slast430did')) {
      return withRef('https://slast430did.com', 'https://viduki.net');
    }

    // 2d. FilmU CDNs and API
    if (host.includes('filmu.in') || host.includes('rousav.tech') || host.includes('animecurx.tech')) {
      return withRef('https://embed.filmu.in/', 'https://embed.filmu.in');
    }

    // 2d'. VidFast CDNs: 403 without the VidFast page as Referer, 200 with it (measured 2026-12-01).
    if (host.includes('vidfast.') || host.includes('goldenkite.top')) {
      return withRef('https://vidfast.vc/', 'https://vidfast.vc');
    }

    // 2e. Vidora CDNs and API
    if (
      host.includes('vidora.ac') ||
      host.includes('hls.lol') ||
      host.includes('totallyacdn.cc') ||
      host.includes('obj3.top') ||
      host.includes('obj1.top') ||
      host.includes('transcode.cfd') ||
      host.includes('vmpx.online')
    ) {
      return withRef('https://vidora.ac/', 'https://vidora.ac');
    }

    // 3. VidLink CDNs (hakunaymatata — MUST NOT get a Referer, otherwise it answers 429)
    if (host.includes('hakunaymatata.com')) {
      const h = { ...base };
      dropHeader(h, 'Referer');
      dropHeader(h, 'Origin');
      setHeader(h, 'User-Agent', CHROME_UA);
      return { headers: h, matched: true };
    }
    if (host.includes('vidlink.pro')) {
      return withRef('https://vidlink.pro/', 'https://vidlink.pro');
    }

    // 4. CineSrc CDNs (bright67.online, cinesrc.st)
    if (host.includes('cinesrc.st') || host.includes('bright67.online')) {
      return withRef('https://cinesrc.st/', 'https://cinesrc.st');
    }

    // 5. TouStream stream proxy and endpoints — its CDN wants the watch page it was sniffed from,
    //    so a bare origin is not enough; `/tou/` or `/watch/` must be in the path.
    if (host.includes('toustream.xyz')) {
      let referer = pageReferer || 'https://toustream.xyz/tou/movies/550';
      if (!referer.includes('/tou/') && !referer.includes('/watch/')) {
        referer = 'https://toustream.xyz/tou/movies/550';
      }
      return withRef(referer, 'https://toustream.xyz');
    }

    // 6. Any other streaming host: use the page it was sniffed from, when we actually know it.
    //
    // Desktop can default this to nextgencloudfabric because its sniffer records the real page per
    // host first. Here `pageReferer` is often unknown, and inventing one is NOT harmless: a
    // `Referer` the CDN does not expect is itself a hotlink failure. Measured against a live host
    // (mb.streamrip.fun): no Referer -> 200, nextgencloudfabric Referer -> 403. So an unknown host
    // is left alone and the request goes out bare.
    if (
      pageReferer &&
      (pathname.includes('/playlist/') || pathname.includes('/hls/') || pathname.endsWith('.m3u8'))
    ) {
      try {
        const referer = pageReferer.endsWith('/') ? pageReferer : `${pageReferer}/`;
        return withRef(referer, new URL(referer).origin);
      } catch {
        /* not a usable referer; fall through to the base headers */
      }
    }
  } catch {
    /* not a URL we can reason about; the caller's base headers stand */
  }
  return { headers: base, matched: false };
}
