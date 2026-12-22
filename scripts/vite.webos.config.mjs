/*
 * Vite config for the webOS bundle. Builds the DESKTOP renderer (desktop branch, src/) in place and
 * writes nothing into that checkout. Mirrors the Android TV build's overrides (android-tv branch,
 * scripts/vite.tv.config.mjs), with webOS names and version line, and fails loudly if one stops matching.
 *
 * Env (set by scripts/build-web.sh): FLIX_DESKTOP_DIR, FLIX_WEBOS_OUT, FLIX_WEBOS_CACHE,
 * VITE_APP_VERSION, optional WEBOS_TARGET (esbuild target; default chrome79 = webOS 6+).
 * Older sets: webOS 5 = chrome68, webOS 4 = chrome53 (React 18 may not run below ~chrome 60).
 */
import { readFileSync } from 'fs';
import react from '@vitejs/plugin-react';

const DESKTOP = process.env.FLIX_DESKTOP_DIR;
const OUT = process.env.FLIX_WEBOS_OUT;
const CACHE = process.env.FLIX_WEBOS_CACHE;
const VERSION = process.env.VITE_APP_VERSION;
if (!DESKTOP || !OUT || !CACHE || !VERSION) {
  throw new Error('FLIX_DESKTOP_DIR, FLIX_WEBOS_OUT, FLIX_WEBOS_CACHE and VITE_APP_VERSION must be set');
}

// Oldest webOS version allowed to run (min-version.txt at the repo root). Any build older than this
// shows only the "Update required" screen. The owner can raise it further without a release by
// setting `minWebosVersion` on the Firestore document config/appConfig; the larger of the two wins.
const WEBOS_BASE_VERSION = readFileSync(new URL('../min-version.txt', import.meta.url), 'utf8').trim();
const num = (v) => v.split('.').map(Number).reduce((n, p) => n * 1000 + p, 0);
if (!/^\d+\.\d+\.\d+$/.test(WEBOS_BASE_VERSION) || num(WEBOS_BASE_VERSION) > num(VERSION)) {
  throw new Error(`min-version.txt (${WEBOS_BASE_VERSION}) must be x.y.z and not newer than the app (${VERSION}): it would lock everyone out`);
}

const OVERRIDES = [
  {
    // Favourites: the title under a poster is a second link to the same page, so Down needed two presses
    // per card and the ring all but vanished on the first. Only the poster is a D-pad stop on TV.
    file: /src[\\/]pages[\\/]FavoritesPage\.tsx$/,
    from: `style={{ textDecoration: 'none', color: 'inherit' }}
                  >
                    <div
                      style={{
                        marginTop: 8,`,
    to: `style={{ textDecoration: 'none', color: 'inherit', pointerEvents: 'none' }}
                  >
                    <div
                      style={{
                        marginTop: 8,`,
  },
  // Mark the season / episode dropdowns so spatial-nav.js keeps the D-pad inside them while open.
  ...['showSeasonPicker', 'showEpisodePicker'].map((name) => ({
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: `{${name} && (
                    <motion.div`,
    to: `{${name} && (
                    <motion.div data-tv-menu`,
  })),
  {
    // Home banner: once scrolled mostly out of view, stop its zoom, progress bar and 6 s rotation.
    // They kept the GPU and React busy behind the rows, on every frame of a scroll.
    file: /src[\\/]pages[\\/]HomePage\.tsx$/,
    from: 'const [isHeroHovered, setIsHeroHovered] = useState(false);',
    to: `const [isHeroFocused, setIsHeroHovered] = useState(false);
  const [isHeroAway, setIsHeroAway] = useState(false);
  const isHeroHovered = isHeroFocused || isHeroAway;
  useEffect(() => {
    const scroller = document.querySelector('.app-main');
    if (!scroller) return;
    const onScroll = () => setIsHeroAway(scroller.scrollTop > 260);
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, []);`,
  },
  {
    // "More Like This": room for the first card's focus ring, which the row's own edge cut off.
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: `            paddingTop: 10, paddingBottom: 14,
            marginTop: -10,`,
    to: `            padding: '10px 48px 14px 12px',
            margin: '-10px -48px 0 -12px',`,
  },
  {
    file: /src[\\/]components[\\/]player[\\/]playerMotion\.ts$/,
    from: 'export const PROJECTOR_UI = !IS_TV;',
    to: 'export const PROJECTOR_UI = true; // webOS build override',
  },
  {
    // Scrub preview is a mouse-hover feature that decodes the stream a second time in a hidden
    // <video>. A TV has very few hardware decoders (a second <video> can stop the first), so it stays
    // off even though the Magic Remote has a pointer.
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: '{PROJECTOR_UI && <ScrubPreview src={activeStreamUrl} duration={duration} />}',
    to: '{false && <ScrubPreview src={activeStreamUrl} duration={duration} />}',
  },
  {
    // Base-version gate. NOT minTvVersion: that is Android TV's version line (1.x) and would lock out
    // every webOS build (0.x).
    // Desktop exempted the TV from UpdateGate; on TV it now enforces
    // max(WEBOS_BASE_VERSION, config/appConfig.minWebosVersion) and shows the (D-pad reachable) update screen.
    file: /src[\\/]components[\\/]UpdateGate\.tsx$/,
    from: 'if (isTV()) return;',
    to: '/* TV build override: the gate also runs on TV */',
  },
  {
    file: /src[\\/]components[\\/]UpdateGate\.tsx$/,
    from: "String(result.data?.minDesktopVersion ?? '')",
    to: "String((isTV() ? result.data?.minWebosVersion : result.data?.minDesktopVersion) ?? '')",
  },
  {
    file: /src[\\/]components[\\/]UpdateGate\.tsx$/,
    from: 'if (!isTV() && minimum && isOlder(APP_VERSION, minimum)) return <UpdateRequired minimum={minimum} />;',
    to: `const required = isTV() ? (minimum && isOlder('${WEBOS_BASE_VERSION}', minimum) ? minimum : '${WEBOS_BASE_VERSION}') : minimum;
  if (required && isOlder(APP_VERSION, required)) return <UpdateRequired minimum={required} />;`,
  },
  {
    // Device name for access requests: always registered as "<name>_webOS_TV" ("tom" -> "tom_webOS_TV").
    // The renderer calls every TV shell 'androidtv' (electronAPI.isTV), so this branch runs on webOS too.
    file: /src[\\/]components[\\/]DeviceGuard\.tsx$/,
    from: "if (os === 'androidtv') return name;",
    to: `if (os === 'androidtv') {
    const base = name.replace(/[\\s_-]*webos[\\s_-]*tv$/i, '').trim();   // not doubled if typed already
    return \`\${base || name}_webOS_TV\`;
  }`,
  },
  {
    // Downloads are not offered on TV: no sidebar entry, no Download / Download Season buttons.
    file: /src[\\/]App\.tsx$/,
    from: "{ path: '/downloads', label: 'Downloads', icon: Download },",
    to: '',
  },
  {
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: 'onClick={handleDownload}',
    to: 'onClick={handleDownload} data-tv-hide',
  },
  {
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: 'onClick={handleBatchDownload}',
    to: 'onClick={handleBatchDownload} data-tv-hide',
  },
  {
    // More download leftovers: the Downloads routes, the download progress toast, and the offline
    // screen's "Go to Downloads" button and tip.
    file: /src[\\/]App\.tsx$/,
    from: '<Route path="/downloads" element={<DownloadsPage />} />',
    to: '',
  },
  {
    file: /src[\\/]App\.tsx$/,
    from: '<Route path="/downloads/series/:id" element={<DownloadedSeriesPage />} />',
    to: '',
  },
  {
    file: /src[\\/]App\.tsx$/,
    from: '<DownloadToast />',
    to: '',
  },
  {
    file: /src[\\/]pages[\\/]NoNetworkPage\.tsx$/,
    from: "onClick={() => navigate('/downloads')}",
    to: "onClick={() => navigate('/downloads')} data-tv-hide",
  },
  {
    file: /src[\\/]pages[\\/]NoNetworkPage\.tsx$/,
    from: 'Your downloaded content is available offline in the Downloads section.',
    to: 'Check that the TV is connected to the internet, then choose Reload Now.',
  },
  {
    // Detail-page loading skeleton, laid out like the real TV page: poster on the left, title / chips /
    // buttons / text on the right. The desktop one had a big backdrop box overlapped by the poster and
    // a cast row below, which on a 16:9 screen was taller than the view, so it appeared cut off.
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: "style={{ width: '100%', height: '42vh', borderRadius: 20 }}",
    to: "style={{ display: 'none' }}",
  },
  {
    // (skeleton, continued)
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: "marginTop: -60, padding: '0 24px'",
    to: "marginTop: 0, padding: '0 24px'",
  },
  {
    // (skeleton, continued)
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: "style={{ width: 260, height: 390, borderRadius: 16 }}",
    to: "style={{ width: 280, height: 420, borderRadius: 16 }}",
  },
  {
    // (skeleton, continued)
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: "paddingTop: 80 }}>",
    to: "paddingTop: 24 }}>",
  },
  {
    // (skeleton, continued)
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: "style={{ width: '30%', height: 22, borderRadius: 8 }} />",
    to: "style={{ width: '30%', height: 22, borderRadius: 8 }} /><div className=\"skeleton-tile\" style={{ width: '50%', height: 52, borderRadius: 14, marginTop: 6 }} />",
  },
  {
    // (skeleton, continued)
    file: /src[\\/]pages[\\/]MediaDetails\.tsx$/,
    from: "style={{ marginTop: 52, padding: '0 24px' }}",
    to: "style={{ display: 'none' }}",
  },
  {
    // The "_webOS_TV" suffix (9 chars) is added after the name is typed, and the registration id is
    // cut at 60 characters, so leave room for it (Android TV: 40, for its 11 characters).
    file: /src[\/]components[\/]DeviceGuard\.tsx$/,
    from: 'maxLength={50}',
    to: 'maxLength={45}',
  },
  // What the registration says the device is. Only the stored fields change: inside DeviceGuard the TV
  // keeps the 'androidtv' branch, because that is the one that waits for the admin's approval.
  {
    file: /src[\/]components[\/]DeviceGuard\.tsx$/,
    from: "if (os === 'androidtv') return 'Google TV';",
    to: "if (os === 'androidtv') return 'LG';",
  },
  {
    file: /src[\/]components[\/]DeviceGuard\.tsx$/,
    from: "if (isAndroidTV()) return 'Android TV';",
    to: "if (isAndroidTV()) return 'LG webOS TV';",
  },
  {
    file: /src[\/]components[\/]DeviceGuard\.tsx$/,
    from: '      os: getOS(),',
    to: "      os: 'webos',",
  },
  {
    file: /src[\/]components[\/]DeviceGuard\.tsx$/,
    from: '        os:         getOS(),',
    to: "        os:         'webos',",
  },
  {
    // Name shown to linked devices when the TV does not report its own.
    file: /src[\/]store[\/]continuityStore\.ts$/,
    from: "const fallback = isTvDevice() ? 'Android TV' : 'Desktop';",
    to: "const fallback = isTvDevice() ? 'LG webOS TV' : 'Desktop';",
  },
  {
    // Manual-install link of the update screen.
    file: /src[\/]components[\/]UpdateGate\.tsx$/,
    from: 'github.com/rao-2005/FantasyFlix-Releases/releases/latest',
    to: 'github.com/rao-2005/FantasyFlix-webOS-Releases/releases/latest',
  },
  {
    // Manual server pick that has no such title. Three faults made the player sit on the spinner and
    // ignore "Check all servers":
    //  1. the single-server extraction held loadStream's re-entrancy lock for as long as it ran (a
    //     sniff can take 40 s), and every later loadStream (another server, "Check all servers")
    //     returned at once at that lock;
    //  2. it carried no runId, so picking another server or restarting the search could not cancel it;
    //  3. its late result was still applied after the viewer had moved on.
    // Now it runs under a run id (cancellable), gives up after 15 s, is ignored once superseded, and a
    // cancelled one no longer blocks the next load.
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: 'if (loadStreamLockRef.current) return;',
    to: 'if (loadStreamLockRef.current && nativeRunRef.current) return; // TV override: a cancelled load must not block the next one',
  },
  {
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: 'const res = await fetchProviderStream({',
    to: `const myRun = newNativeRunId('single');
      nativeRunRef.current = myRun;
      const res = await Promise.race([new Promise<any>(r => setTimeout(() => r({ success: false, error: 'timed out' }), 15000)), fetchProviderStream({
        runId: myRun,`,
  },
  {
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: `        imdbId: passedImdbId,
      });

      if (res.success && res.streamUrls && res.streamUrls.length > 0) {`,
    to: `        imdbId: passedImdbId,
      })]);
      if (nativeRunRef.current !== myRun) return;              // superseded: another server / a new search took over
      if (res.error === 'timed out') cancelStreamRun(myRun);   // stop the work that is still running
      if (res.success && res.streamUrls && res.streamUrls.length > 0) {`,
  },
  {
    // "1080p" but pixelated. Two causes in the HLS setup:
    //  - the quality label followed LEVEL_SWITCHED, which fires when the next picture QUALITY is chosen,
    //    not when it reaches the screen; with a 45 s buffer the label said 1080p while the viewer still
    //    watched up to a minute of the earlier, lower-quality segments. It now follows FRAG_CHANGED
    //    (the segment actually playing);
    //  - ABR assumed a 3 Mbps link, so playback started low and climbed slowly. A TV is almost always
    //    on a fast home connection: start from a higher estimate, upgrade more readily, and keep a
    //    shorter buffer (less stale low-quality picture to play through, less memory used).
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: 'abrEwmaDefaultEstimate: 3_000_000,',
    to: 'abrEwmaDefaultEstimate: 12_000_000, abrBandWidthUpFactor: 0.85,',
  },
  {
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: 'maxBufferLength: 45,',
    to: 'maxBufferLength: 24,',
  },
  {
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: 'maxMaxBufferLength: 120,',
    to: 'maxMaxBufferLength: 40,',
  },
  {
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: 'setActiveHlsLevel(data.level);',
    to: '/* TV: the label follows FRAG_CHANGED below */',
  },
  {
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: 'hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {',
    to: `hls.on(Hls.Events.FRAG_CHANGED, (_e: any, d: any) => { if (d && d.frag && d.frag.type === 'main' && typeof d.frag.level === 'number') setActiveHlsLevel(d.frag.level); });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {`,
  },
  {
    // No in-app volume on TV: the viewer uses the TV remote's own volume keys. The mute button and
    // volume slider are removed (display:none also takes them out of D-pad navigation, so focus no
    // longer stops on them), and the player stays at its default full volume, unmuted.
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: "style={{ display: 'flex', alignItems: 'center', gap: PROJECTOR_UI ? 0 : 6 }}",
    to: "style={{ display: 'none' }}",
  },
  {
    // Up/Down in the player changed volume by 5%; that must never lower the level on TV.
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: 'changeVolume(volume + 0.05, true, true);',
    to: 'triggerControls(); // TV build override: no in-app volume',
  },
  {
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: 'changeVolume(volume - 0.05, true, true);',
    to: 'triggerControls(); // TV build override: no in-app volume',
  },
  {
    // Parallel server search: desktop lets the saved server run ALONE for 15s before the others
    // start. On a TV that reads as "checks one provider, then the rest much later". Start every
    // server at once; the race's own priority/grace rules still prefer the saved server.
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: 'const RESUME_SOLO_MS = 15000;',
    to: 'const RESUME_SOLO_MS = 0; // TV build override: no solo head start',
  },
  {
    // Playback failover. Desktop only fails over while the search is still in "auto" mode, and the
    // player flips that mode off the moment a frame plays or the viewer picks a server by hand.
    // After that a dead stream left the viewer on the error with the remote having to find the
    // server menu. On TV a dead stream always falls back: re-arm auto mode, queue every server
    // that has no status yet, and let advanceFailover() take a cached result or extract the rest.
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: '    if (!isAutoFailoverRef.current) return;        // user chose this server: stay on it',
    to: [
      '    if (!isAutoFailoverRef.current) {   // TV build override: never strand the viewer on a dead server',
      '      isAutoFailoverRef.current = true;',
      '      userManuallySelectedRef.current = false;',
      '      providers.forEach(p => {',
      "        if (p.enabled && p.id !== 'vidking' && !serverStatusRef.current[p.id]) setStatus(p.id, 'queued');",
      '      });',
      '    }',
    ].join('\n'),
  },
  {
    // handleAllMirrorsFailed now reads `providers`; without it in the deps it would use a stale list.
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: '  }, [tryNextProvider, setStatus]);',
    to: '  }, [tryNextProvider, setStatus, providers]);',
  },
];

function overrides() {
  const applied = new Set();
  return {
    name: 'flix-webos-overrides',
    enforce: 'pre',
    transform(code, id) {
      for (const o of OVERRIDES) {
        if (!o.file.test(id)) continue;
        if (!code.includes(o.from)) this.error(`webOS override no longer matches ${id}: expected "${o.from}"`);
        applied.add(o);
        code = code.replace(o.from, o.to);
      }
      return code;
    },
    buildEnd(err) {
      if (err) return;
      for (const o of OVERRIDES) if (!applied.has(o)) this.error(`webOS override target not bundled: ${o.file}`);
    },
  };
}

export default {
  root: DESKTOP,
  base: './',
  cacheDir: CACHE,
  publicDir: DESKTOP + '/public',
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(VERSION) },
  plugins: [overrides(), react()],
  build: {
    outDir: OUT,
    emptyOutDir: true,
    target: process.env.WEBOS_TARGET || 'chrome79',
    // webOS loads from file://; module scripts from file:// are blocked by CORS, so emit classic.
    modulePreload: false,
    rollupOptions: { output: { format: 'iife', inlineDynamicImports: true } },
  },
};
