import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * A CommonJS `require` anchored to the bundled entry (dist-electron/main.js).
 *
 * Use this instead of `await import()` for any dependency that must resolve at
 * runtime inside app.asar.
 *
 * The main process is bundled to CJS, so a dynamic `import()` here is a real ESM
 * import resolved at runtime — and that resolver cannot escape app.asar. From
 * dist-electron/main.js it stats `dist-electron/node_modules/<pkg>`; the asar
 * shim answers ENOTDIR, and unlike ENOENT the resolver does not step past it, so
 * resolution dies there instead of walking up to the real
 * `app.asar/node_modules`. The CommonJS resolver copes with exactly that.
 *
 * This bites only in packaged builds: on disk the same stat returns ENOENT and
 * the walk-up succeeds, so it works in dev and fails for every user.
 */
export const requireFromMain = createRequire(path.join(__dirname, 'main.js'));
