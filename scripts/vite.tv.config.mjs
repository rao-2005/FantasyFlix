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
import { pathToFileURL } from 'url';
import { join } from 'path';

const DESKTOP = process.env.FLIX_DESKTOP_DIR;
const OUT = process.env.FLIX_TV_OUT;
const CACHE = process.env.FLIX_TV_CACHE;
if (!DESKTOP || !OUT || !CACHE) throw new Error('FLIX_DESKTOP_DIR, FLIX_TV_OUT and FLIX_TV_CACHE must be set');

// Plugins resolve from the desktop checkout's node_modules (the TV repo has none).
const req = createRequire(join(DESKTOP, 'package.json'));
const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default;

const appVersion = process.env.VITE_APP_VERSION;
if (!appVersion) throw new Error('VITE_APP_VERSION must be set');

const OVERRIDES = [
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
