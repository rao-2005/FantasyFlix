/*
 * Vite config for the TV web bundle.
 *
 * The TV app ships the desktop renderer (desktop branch, src/). Its own vite.config.ts also builds
 * the Electron main/preload into dist-electron/, which the TV does not need, and writes into the
 * desktop checkout. This config builds the renderer only, reading the desktop sources in place and
 * writing nothing into that checkout (output + cache go to the TV tree).
 *
 * Inputs (env, set by scripts/build-web.sh):
 *   FLIX_DESKTOP_DIR  absolute path of a desktop-branch checkout with node_modules installed
 *   FLIX_TV_OUT       absolute output dir (app/src/main/assets/www)
 *   FLIX_TV_CACHE     absolute vite cache dir
 *   VITE_APP_VERSION  TV version (version.txt)
 *
 * TV build-time overrides (each must match, or the build fails loudly rather than silently
 * shipping the desktop behaviour):
 *   - playerMotion.ts: PROJECTOR_UI is forced on. Desktop keeps it off for `isTV` "until it is
 *     approved for the TV"; that approval is this override. `IS_TV` itself is left alone, because
 *     UpdateGate uses it to exempt the TV from the desktop minimum-version gate.
 *   - CustomVideoPlayer.tsx: ScrubPreview (mouse-hover thumbnails) is not rendered on TV.
 */
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { join } from 'path';

const DESKTOP = process.env.FLIX_DESKTOP_DIR;
const OUT = process.env.FLIX_TV_OUT;
const CACHE = process.env.FLIX_TV_CACHE;
if (!DESKTOP || !OUT || !CACHE) throw new Error('FLIX_DESKTOP_DIR, FLIX_TV_OUT and FLIX_TV_CACHE must be set');

// Plugins resolve from the desktop checkout's node_modules (the TV repo has none).
const req = createRequire(join(DESKTOP, 'package.json'));
const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default;

// Oldest TV version allowed to run (min-version.txt at the repo root). Any build older than this
// shows only the "Update required" screen. The owner can raise it further without a release by
// setting `minTvVersion` on the Firestore document config/appConfig; the larger of the two wins.
const TV_BASE_VERSION = readFileSync(new URL('../min-version.txt', import.meta.url), 'utf8').trim();
const appVersion = process.env.VITE_APP_VERSION;
if (!appVersion) throw new Error('VITE_APP_VERSION must be set');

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
    to: 'export const PROJECTOR_UI = true; // TV build override (FantasyFlix-tv scripts/vite.tv.config.mjs)',
  },
  {
    // Scrub preview is a mouse-hover feature (no pointer on a TV) that decodes the stream a second
    // time in a hidden <video>. Android WebView draws video as overlay surfaces, so that hidden
    // decoder showed up as stale picture rectangles over the player, and the extra decode is
    // expensive on TV boxes. Off on TV.
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: '{PROJECTOR_UI && <ScrubPreview src={activeStreamUrl} duration={duration} />}',
    to: '{false && <ScrubPreview src={activeStreamUrl} duration={duration} />}',
  },
  {
    // Base-version gate. Desktop exempted the TV from UpdateGate; on TV it now enforces
    // max(TV_BASE_VERSION, config/appConfig.minTvVersion) and shows the (D-pad reachable) update screen.
    file: /src[\\/]components[\\/]UpdateGate\.tsx$/,
    from: 'if (isTV()) return;',
    to: '/* TV build override: the gate also runs on TV */',
  },
  {
    file: /src[\\/]components[\\/]UpdateGate\.tsx$/,
    from: "String(result.data?.minDesktopVersion ?? '')",
    to: "String((isTV() ? result.data?.minTvVersion : result.data?.minDesktopVersion) ?? '')",
  },
  {
    file: /src[\\/]components[\\/]UpdateGate\.tsx$/,
    from: 'if (!isTV() && minimum && isOlder(APP_VERSION, minimum)) return <UpdateRequired minimum={minimum} />;',
    to: `const required = isTV() ? (minimum && isOlder('${TV_BASE_VERSION}', minimum) ? minimum : '${TV_BASE_VERSION}') : minimum;
  if (required && isOlder(APP_VERSION, required)) return <UpdateRequired minimum={required} />;`,
  },
  {
    // Android TV is let in as soon as a name is entered, like desktop; the entry is still written to
    // Firestore and the admin can block it later (the status poll picks that up).
    file: /src[\\/]components[\\/]DeviceGuard\.tsx$/,
    from: "return getOS() !== 'androidtv';",
    to: 'return true;',
  },
  {
    // ...even when the box reports no machine id (the desktop rule needs one to enforce a block).
    file: /src[\\/]components[\\/]DeviceGuard\.tsx$/,
    from: 'status:     isAutoApproved() && !!machineId,',
    to: 'status:     isAutoApproved(),',
  },
  {
    // Device name for access requests: always registered as "<name>_Android_TV" ("tom" -> "tom_Android_TV").
    file: /src[\\/]components[\\/]DeviceGuard\.tsx$/,
    from: "if (os === 'androidtv') return name;",
    to: `if (os === 'androidtv') {
    const base = name.replace(/[\\s_-]*android[\\s_-]*tv$/i, '').trim();   // not doubled if typed already
    return \`\${base || name}_Android_TV\`;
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
    // The "_Android_TV" suffix (11 chars) is added after the name is typed, and the registration id is
    // cut at 60 characters, so leave room for it.
    file: /src[\\/]components[\\/]DeviceGuard\.tsx$/,
    from: 'maxLength={50}',
    to: 'maxLength={40}',
  },
  {
    // Manual server pick that has no such title. The desktop Player now keys loadStream's lock per server and
    // title and ignores a replaced load (replaced()), so the lock no longer needs an override. What TV still adds on
    // top: the single-server extraction runs under a run id (picking another server or restarting the search
    // cancels it natively) and gives up after 22 s (a sniff may take 20 s on a slow box); a late result of a
    // superseded run is ignored.
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: 'const res = await fetchProviderStream({',
    to: `const myRun = newNativeRunId('single');
      nativeRunRef.current = myRun;
      const res = await Promise.race([new Promise<any>(r => setTimeout(() => r({ success: false, error: 'timed out' }), provider.id === 'cineflix' ? 30000 : 22000)), fetchProviderStream({
        runId: myRun,`,
  },
  {
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: `        imdbId: passedImdbId,
      });
      if (replaced()) return;

      if (res.success && res.streamUrls && res.streamUrls.length > 0) {`,
    to: `        imdbId: passedImdbId,
      })]);
      if (replaced() || nativeRunRef.current !== myRun) return; // superseded: another server / a new search took over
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
    //    shorter buffer (less stale low-quality picture to play through, less memory on small boxes).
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
    to: 'const RESUME_SOLO_MS = 0; // TV build override: no solo head start (FantasyFlix-tv scripts/vite.tv.config.mjs)',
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
    // "No server has this ..." screen. On a TV (540 CSS px tall) the server list is taller than the
    // screen: centred, its heading was cut off for good and "Check all servers" / "Back" sat behind the
    // player's top bar, where the D-pad cannot reach them. Start below the bar and centre "safely" (from
    // the top when it does not fit), so the whole panel scrolls in its own area.
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: `                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#000',
                padding: 24,
                overflowY: 'auto',`,
    to: `                position: 'absolute', top: 86, left: 0, right: 0, bottom: 0,
                display: 'flex',
                alignItems: 'safe center',
                justifyContent: 'center',
                backgroundColor: '#000',
                padding: '12px 24px 24px',
                overflowY: 'auto',`,
  },
  {
    // handleAllMirrorsFailed now reads `providers`; without it in the deps it would use a stale list.
    file: /src[\\/]pages[\\/]Player\.tsx$/,
    from: '  }, [tryNextProvider, setStatus]);',
    to: '  }, [tryNextProvider, setStatus, providers]);',
  },
];

function tvOverrides() {
  const applied = new Set();
  return {
    name: 'flix-tv-overrides',
    enforce: 'pre',
    transform(code, id) {
      for (const o of OVERRIDES) {
        if (!o.file.test(id)) continue;
        if (!code.includes(o.from)) {
          this.error(`TV override no longer matches ${id}: expected "${o.from}". Update scripts/vite.tv.config.mjs.`);
        }
        applied.add(o);
        code = code.replace(o.from, o.to);
      }
      return code;
    },
    buildEnd(err) {
      if (err) return;
      for (const o of OVERRIDES) {
        if (!applied.has(o)) this.error(`TV override target not found in the bundle: ${o.file}`);
      }
    },
  };
}

export default {
  root: DESKTOP,
  base: './',
  cacheDir: CACHE,
  publicDir: join(DESKTOP, 'public'),
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion) },
  plugins: [tvOverrides(), react()],
  build: {
    outDir: OUT,
    emptyOutDir: true,
  },
};
