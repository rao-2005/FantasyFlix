/*
 * Vite config for the webOS bundle. Builds the DESKTOP renderer (desktop branch, src/) in place and
 * writes nothing into that checkout. Mirrors the Android TV build's overrides (PROJECTOR_UI on,
 * ScrubPreview off) and fails loudly if either stops matching.
 *
 * Env (set by scripts/build-web.sh): FLIX_DESKTOP_DIR, FLIX_WEBOS_OUT, FLIX_WEBOS_CACHE,
 * VITE_APP_VERSION, optional WEBOS_TARGET (esbuild target; default chrome79 = webOS 6+).
 * Older sets: webOS 5 = chrome68, webOS 4 = chrome53 (React 18 may not run below ~chrome 60).
 */
import react from '@vitejs/plugin-react';

const DESKTOP = process.env.FLIX_DESKTOP_DIR;
const OUT = process.env.FLIX_WEBOS_OUT;
const CACHE = process.env.FLIX_WEBOS_CACHE;
const VERSION = process.env.VITE_APP_VERSION;
if (!DESKTOP || !OUT || !CACHE || !VERSION) {
  throw new Error('FLIX_DESKTOP_DIR, FLIX_WEBOS_OUT, FLIX_WEBOS_CACHE and VITE_APP_VERSION must be set');
}

const OVERRIDES = [
  {
    file: /src[\\/]components[\\/]player[\\/]playerMotion\.ts$/,
    from: 'export const PROJECTOR_UI = !IS_TV;',
    to: 'export const PROJECTOR_UI = true; // webOS build override',
  },
  {
    file: /src[\\/]components[\\/]player[\\/]CustomVideoPlayer\.tsx$/,
    from: '{PROJECTOR_UI && <ScrubPreview src={activeStreamUrl} duration={duration} />}',
    to: '{false && <ScrubPreview src={activeStreamUrl} duration={duration} />}',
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
