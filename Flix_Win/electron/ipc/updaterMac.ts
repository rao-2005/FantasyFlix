/**
 * updaterMac.ts — custom macOS updater.
 *
 * WHY THIS EXISTS
 * ───────────────
 * electron-updater cannot update an unsigned macOS app, and there is no way to
 * switch that off. The chain is:
 *
 *   MacUpdater.ts  → downloads the .zip, serves it over localhost, hands off to
 *                    Electron's built-in autoUpdater. It contains no signature
 *                    handling at all.
 *   Squirrel.Mac   → SQRLCodeSignature.m calls SecCodeCopySelf on the RUNNING
 *                    app to derive its designated requirement, then requires the
 *                    incoming bundle to satisfy it (verifyBundleAtURL:).
 *
 * `SecCodeCopySelf` fails outright on a completely unsigned app, so an unsigned
 * build has no designated requirement to match and the update is rejected with
 * "code failed to satisfy specified code requirement(s)".
 *
 * Note this is NOT an Apple-trust check — Squirrel only requires that the new
 * build's signature MATCHES the old one's, which is why a stable (even
 * self-signed) certificate would satisfy it. But a fully unsigned app has
 * nothing to match, and electron-updater exposes no opt-out: `verifyUpdateCodeSignature`
 * exists only in NsisUpdater (Windows), and allowDowngrade/disableDifferentialDownload
 * do not touch signature validation.
 *
 * So we bypass Squirrel entirely: download the release .zip ourselves, verify it,
 * extract it with `ditto`, and swap the bundle with a detached helper script that
 * runs after we exit.
 *
 * TRUST MODEL (be honest about this)
 * ──────────────────────────────────
 * The update is trusted because of TLS to github.com plus GitHub's release
 * access control — NOT because of a cryptographic signature we can check. When
 * GitHub returns a sha256 `digest` for the asset we verify the download against
 * it; otherwise we fall back to a byte-size check. That catches corruption and
 * truncated transfers, but it cannot protect against a compromised release:
 * whoever can publish a release can also publish a matching digest.
 *
 * This is the same trust level the app already has on first install (users drag
 * an unsigned .app out of a DMG). Buying a Developer ID certificate is the only
 * way to get real signing, and it would let us delete this file entirely.
 */

import { app, net } from 'electron';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import os from 'os';
import log from './logger';

export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export interface MacRelease {
  version: string;
  /** The .zip asset electron-updater-style updaters use (not the .dmg). */
  assetName: string;
  assetUrl: string;
  assetSize: number;
  /** GitHub's per-asset `digest`, e.g. "sha256:abc…". Absent on older releases. */
  assetDigest: string | null;
  releaseUrl: string;
  releaseNotes: string | null;
}

/** Staging area, kept on the same volume as /Applications so the final move is a rename. */
export function stagingRoot(): string {
  return path.join(app.getPath('userData'), 'update-staging');
}

/**
 * Version string made safe to use as a single path segment.
 *
 * Release tags are attacker-influenced as far as we are concerned, and a tag may
 * legitimately contain `/` (git allows it), which would silently turn one staging
 * directory into nested ones and leave the real one behind on cleanup. Flattening
 * to one segment keeps every staging path a direct child of `stagingRoot()`.
 */
export function safeVersionDir(version: string): string {
  const safe = String(version).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\\.+/, '_');
  return safe || 'unknown';
}

export function stagedAppPath(version: string): string {
  return path.join(stagingRoot(), safeVersionDir(version), 'FantasyFlix.app');
}

// ─── Version comparison ──────────────────────────────────────────────────────

/**
 * Returns true when `candidate` is a strictly newer release than `current`.
 *
 * Deliberately simple: we only ever publish plain `MAJOR.MINOR.PATCH` versions,
 * and prereleases are never offered. A prerelease suffix is therefore stripped
 * rather than ordered, which would be wrong for a full semver implementation.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const parse = (v: string): number[] =>
    String(v)
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const n = parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });

  const a = parse(candidate);
  const b = parse(current);
  const len = Math.max(a.length, b.length);

  for (let i = 0; i < len; i++) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

// ─── GitHub release lookup ───────────────────────────────────────────────────

/** GitHub occasionally accepts a connection and then goes quiet — bound the wait. */
const REQUEST_TIMEOUT_MS = 30_000;

/** Minimal JSON GET over Electron's net stack so proxy settings are respected. */
function githubJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const request = net.request({ url, redirect: 'follow' });
    request.setHeader('Accept', 'application/vnd.github+json');
    request.setHeader('User-Agent', 'FantasyFlix-Updater');
    request.setHeader('X-GitHub-Api-Version', '2022-11-28');

    let settled = false;

    const timer = setTimeout(() => {
      fail(new Error('GitHub did not respond within 30 seconds'));
    }, REQUEST_TIMEOUT_MS);

    const settle = (done: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done();
    };

    const succeed = (value: any) => settle(() => resolve(value));
    const fail = (err: Error) => {
      settle(() => {
        try {
          request.abort();
        } catch {
          /* already gone */
        }
        reject(err);
      });
    };

    let body = '';
    request.on('response', (response) => {
      const status = response.statusCode ?? 0;

      if (status !== 200) {
        // Drain so the socket can be released, then fail with something actionable.
        response.on('data', () => {});
        response.on('end', () =>
          fail(
            new Error(
              status === 404
                ? 'No releases found (404). Has a release been published yet?'
                : status === 403
                  ? 'GitHub rate limit reached (403). Try again later.'
                  : `GitHub API returned HTTP ${status}`
            )
          )
        );
        return;
      }

      response.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      response.on('end', () => {
        try {
          succeed(JSON.parse(body));
        } catch {
          fail(new Error('Could not parse the GitHub release response'));
        }
      });
      response.on('error', (err: any) =>
        fail(err instanceof Error ? err : new Error(String(err)))
      );
    });

    request.on('error', (err: any) => fail(err instanceof Error ? err : new Error(String(err))));
    request.end();
  });
}

/**
 * Outcome of a release check. `no-asset` is deliberately distinct from `current`:
 * a newer release with no build for this machine means the user must be told to
 * download it, NOT told they are up to date.
 */
export type MacCheckResult =
  | { kind: 'current' }
  | { kind: 'available'; release: MacRelease }
  | { kind: 'no-asset'; version: string };

/**
 * Fetches the newest published release and decides what it means for this machine.
 */
export async function checkForUpdate(
  owner: string,
  repo: string,
  currentVersion: string
): Promise<MacCheckResult> {
  const release = await githubJson(`https://api.github.com/repos/${owner}/${repo}/releases/latest`);

  const tag: string = String(release?.tag_name ?? '');
  const latestVersion = tag.replace(/^v/i, '').trim();

  if (!latestVersion) {
    throw new Error('The latest release has no version tag');
  }
  if (!isNewerVersion(latestVersion, currentVersion)) {
    return { kind: 'current' };
  }

  // artifactName is "FantasyFlix-${version}-mac-${arch}.zip"; arm64-only today,
  // so an Intel Mac (or arm64 under Rosetta, where process.arch is x64) finds
  // nothing here and is pointed at the releases page rather than installed over.
  const zipPattern = new RegExp(`^FantasyFlix-.*-mac-${process.arch}\\.zip$`, 'i');
  const assets: any[] = Array.isArray(release?.assets) ? release.assets : [];
  const asset = assets.find((a) => zipPattern.test(String(a?.name ?? '')));

  if (!asset) {
    log.warn(
      `[Updater/mac] v${latestVersion} has no mac-${process.arch} .zip asset — ` +
        `available: ${assets.map((a) => a?.name).join(', ') || '(none)'}`
    );
    return { kind: 'no-asset', version: latestVersion };
  }

  return {
    kind: 'available',
    release: {
      version: latestVersion,
      assetName: String(asset.name),
      assetUrl: String(asset.browser_download_url),
      assetSize: Number(asset.size ?? 0),
      assetDigest: typeof asset.digest === 'string' ? asset.digest : null,
      releaseUrl: String(release?.html_url ?? `https://github.com/${owner}/${repo}/releases/latest`),
      releaseNotes:
        typeof release?.body === 'string' && release.body.trim() ? release.body.trim() : null,
    },
  };
}

// ─── Download ────────────────────────────────────────────────────────────────

export interface DownloadHandle {
  aborted: boolean;
}

/**
 * How long the transfer may go without a single byte before we give up.
 *
 * Without this a half-open socket — connection alive, server gone silent — leaves
 * the promise pending forever, which pins the status at 'downloading' and makes
 * every later check early-return.
 */
const STALL_TIMEOUT_MS = 3 * 60_000; // 3 minutes

/**
 * Streams the release .zip to disk, reporting progress and verifying integrity.
 * Writes to a `.part` file and renames on success so an interrupted download is
 * never mistaken for a complete one.
 */
export function downloadRelease(
  release: MacRelease,
  destZipPath: string,
  handle: DownloadHandle,
  onProgress: (p: UpdateProgress) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(destZipPath), { recursive: true });

    const request = net.request({ url: release.assetUrl, redirect: 'follow' });
    request.setHeader('User-Agent', 'FantasyFlix-Updater');

    const partPath = `${destZipPath}.part`;
    const hash = crypto.createHash('sha256');
    let transferred = 0;
    const downloadStartTime = Date.now();
    let lastTickAt = downloadStartTime;
    let lastTickBytes = 0;
    let smoothedBps = 0;
    let settled = false;
    let stallTimer: NodeJS.Timeout | null = null;

    /** (Re)arm the stall watchdog. Called on connect and after every chunk. */
    const armStall = () => {
      if (settled) return;
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(
        () => fail(new Error('Download stalled — no data received for 3 minutes')),
        STALL_TIMEOUT_MS
      );
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      if (stallTimer) clearTimeout(stallTimer);
      try {
        request.abort();
      } catch {
        /* already gone */
      }
      try {
        fs.rmSync(partPath, { force: true });
      } catch {
        /* best effort */
      }
      reject(err);
    };

    armStall();

    request.on('response', (response) => {
      const status = response.statusCode ?? 0;
      if (status !== 200) {
        response.on('data', () => {});
        fail(new Error(`Download failed with HTTP ${status}`));
        return;
      }

      const total = Number(response.headers['content-length'] ?? release.assetSize ?? 0);
      const out = fs.createWriteStream(partPath);

      out.on('error', fail);
      armStall();

      response.on('data', (chunk: Buffer) => {
        armStall();

        if (handle.aborted) {
          fail(new Error('Download cancelled'));
          return;
        }

        transferred += chunk.length;
        hash.update(chunk);

        // Respect backpressure so a large body never balloons into memory.
        if (!out.write(chunk)) {
          const stream = response as unknown as NodeJS.ReadableStream;
          stream.pause();
          out.once('drain', () => stream.resume());
        }

        const now = Date.now();
        if (now - lastTickAt >= 300) {
          const elapsed = now - lastTickAt;
          const bytesDelta = transferred - lastTickBytes;
          const instantBps = elapsed > 0 ? Math.round((bytesDelta * 1000) / elapsed) : 0;
          if (instantBps > 0) {
            smoothedBps = smoothedBps > 0 ? Math.round(0.7 * smoothedBps + 0.3 * instantBps) : instantBps;
          }
          const overallElapsed = (now - downloadStartTime) / 1000;
          const overallBps = overallElapsed > 0 ? Math.round(transferred / overallElapsed) : 0;
          const bytesPerSecond = smoothedBps > 0 ? smoothedBps : overallBps;

          try {
            onProgress({
              percent: total > 0 ? Math.min(100, (transferred / total) * 100) : 0,
              transferred,
              total,
              bytesPerSecond,
            });
          } catch (err: any) {
            log.warn('[Updater/mac] Progress callback threw:', err?.message ?? err);
          }
          lastTickAt = now;
          lastTickBytes = transferred;
        }
      });

      response.on('error', fail);

      response.on('end', () => {
        if (settled) return;

        out.end(() => {
          if (settled) return;

          // Size check — catches a truncated transfer or a swapped asset.
          if (release.assetSize > 0 && transferred !== release.assetSize) {
            fail(
              new Error(
                `Download is ${transferred} bytes but the release lists ${release.assetSize}`
              )
            );
            return;
          }

          // sha256 check when GitHub supplies a digest for the asset.
          if (release.assetDigest && release.assetDigest.includes(':')) {
            const [algorithm, expected] = release.assetDigest.split(':');
            if (algorithm.toLowerCase() === 'sha256') {
              const actual = hash.digest('hex');
              if (actual !== expected.toLowerCase()) {
                fail(new Error('Downloaded file failed its sha256 integrity check'));
                return;
              }
            } else {
              log.warn(`[Updater/mac] Unsupported digest algorithm "${algorithm}" — size check only`);
            }
          } else {
            log.warn('[Updater/mac] Release has no asset digest — verified by size only');
          }

          try {
            fs.renameSync(partPath, destZipPath);
          } catch (err: any) {
            fail(new Error(`Could not finalise the download: ${err?.message ?? err}`));
            return;
          }

          if (stallTimer) clearTimeout(stallTimer);
          try {
            onProgress({
              percent: 100,
              transferred,
              total: transferred,
              bytesPerSecond: 0,
            });
          } catch (err: any) {
            log.warn('[Updater/mac] Progress callback threw:', err?.message ?? err);
          }
          settled = true;
          resolve();
        });
      });
    });

    request.on('error', (err: any) => fail(new Error(`Download failed: ${err?.message ?? err}`)));
    request.end();
  });
}

// ─── Extraction ──────────────────────────────────────────────────────────────

function run(file: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { maxBuffer: 8 * 1024 * 1024 }, (err, _stdout, stderr) => {
      const code = err && typeof (err as any).code === 'number' ? (err as any).code : err ? 1 : 0;
      resolve({ code, stderr: String(stderr ?? '') || String((err as any)?.message ?? '') });
    });
  });
}

/**
 * Extracts the .zip with `ditto`.
 *
 * `unzip` is the obvious tool but it does not reliably preserve symlinks,
 * permissions or extended attributes inside an .app bundle — `ditto -x -k` is
 * what macOS itself uses and is what electron-builder's zips expect.
 */
export async function extractRelease(zipPath: string, version: string): Promise<string> {
  const destDir = path.join(stagingRoot(), safeVersionDir(version));
  const targetApp = path.join(destDir, 'FantasyFlix.app');

  // Remove only the app, never destDir wholesale: the caller downloads the .zip
  // *into* this directory and deletes it after we return. Wiping the directory
  // deletes the very archive we are about to read.
  fs.rmSync(targetApp, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  const result = await run('/usr/bin/ditto', ['-x', '-k', zipPath, destDir]);
  if (result.code !== 0) {
    throw new Error(`Could not extract the update archive: ${result.stderr.trim() || `ditto exited ${result.code}`}`);
  }

  if (!fs.existsSync(targetApp)) {
    throw new Error('The update archive did not contain FantasyFlix.app');
  }

  // Strip the quarantine flag the download may have picked up, so Gatekeeper
  // does not refuse the freshly-swapped bundle on first launch.
  await run('/usr/bin/xattr', ['-cr', targetApp]);

  return targetApp;
}

// ─── Self-update feasibility ─────────────────────────────────────────────────

function currentBundlePath(): string | null {
  let cursor = app.getPath('exe');
  for (let i = 0; i < 5; i++) {
    cursor = path.dirname(cursor);
    if (cursor.endsWith('.app')) return cursor;
  }
  return null;
}

/**
 * Decides whether we can realistically replace our own bundle in place.
 * Every failure here downgrades the UI to "open the download page" rather than
 * starting a swap that would leave the user with no working app.
 */
export function canSelfUpdate(): { ok: boolean; reason: string | null } {
  if (process.platform !== 'darwin') {
    return { ok: false, reason: 'Self-update is only used on macOS' };
  }
  if (!app.isPackaged) {
    return { ok: false, reason: 'Running a development build — updates are disabled here' };
  }

  const exe = app.getPath('exe');

  // App Translocation runs a quarantined app from a random read-only mount;
  // nothing there can be replaced, and the real bundle may not even be in /Applications.
  if (exe.includes('/AppTranslocation/')) {
    return {
      ok: false,
      reason: 'FantasyFlix is running from a temporary location — move it to Applications and relaunch',
    };
  }

  const bundle = currentBundlePath();
  if (!bundle) {
    return { ok: false, reason: 'Could not locate the FantasyFlix app bundle' };
  }

  const home = os.homedir();
  const protectedUserDirs = [
    path.join(home, 'Documents'),
    path.join(home, 'Desktop'),
  ];
  if (protectedUserDirs.some((dir) => bundle === dir || bundle.startsWith(`${dir}${path.sep}`))) {
    return {
      ok: false,
      reason: 'FantasyFlix is inside a macOS privacy-protected folder — move it to Applications and relaunch',
    };
  }

  const parent = path.dirname(bundle);
  try {
    fs.accessSync(parent, fs.constants.W_OK);
  } catch {
    return { ok: false, reason: `No permission to write to ${parent}` };
  }

  // The swap is only atomic while staging and the install location share a
  // filesystem: `mv` across devices degrades to copy+unlink, which can leave a
  // half-written bundle behind.
  try {
    const staging = stagingRoot();
    fs.mkdirSync(staging, { recursive: true });
    if (fs.statSync(staging).dev !== fs.statSync(parent).dev) {
      return {
        ok: false,
        reason: 'FantasyFlix and its update folder are on different disks',
      };
    }
  } catch {
    // If we cannot determine this, carry on — the swap helper handles a failed
    // move without corrupting the installed app.
  }

  return { ok: true, reason: null };
}

// ─── Swap ────────────────────────────────────────────────────────────────────
//
// The replacement is performed by a detached shell script rather than by us,
// because swapping the bundle we are currently executing from would race with
// macOS tearing our process down.
//
// The old bundle is RENAMED aside rather than deleted, so that a failed move can
// always be rolled back — `rm -rf` followed by a failed `mv` would leave the user
// with no app at all.

const SWAP_SCRIPT = `#!/bin/bash
# FantasyFlix update swap helper — runs detached after the app exits.
#   $1 pid        app PID to wait for
#   $2 newApp     freshly extracted .app bundle
#   $3 targetApp  installed .app bundle to replace
#   $4 relaunch   "1" to reopen the app afterwards
#   $5 logFile    diagnostics
#   $6 stagingDir directory to clean up afterwards

PID="$1"
NEW_APP="$2"
TARGET_APP="$3"
RELAUNCH="$4"
LOG="$5"
STAGING="$6"

exec >>"$LOG" 2>&1
echo "[swap] start $(date) pid=$PID"
echo "[swap] target=$TARGET_APP"
echo "[swap] source=$NEW_APP"

# Wait up to 60s for the app to exit on its own.
for _ in $(seq 1 120); do
  kill -0 "$PID" 2>/dev/null || break
  sleep 0.5
done

if kill -0 "$PID" 2>/dev/null; then
  echo "[swap] app still running after 60s — aborting, bundle left untouched"
  osascript -e 'display alert "FantasyFlix update paused" message "FantasyFlix was still running, so the update was not installed. Quit the app and open it again to finish updating."' >/dev/null 2>&1 &
  exit 1
fi

sleep 1

OLD_APP="\${TARGET_APP}.old-\$\$"

if ! mv "$TARGET_APP" "$OLD_APP" 2>/dev/null; then
  echo "[swap] could not move the existing bundle aside — aborting"
  exit 1
fi

INSTALLED=0
if mv "$NEW_APP" "$TARGET_APP" 2>/dev/null; then
  INSTALLED=1
else
  # A cross-device move degrades to copy+unlink and can leave a PARTIAL bundle at
  # the target. Clear it first: ditto MERGES into an existing directory and would
  # happily exit 0 on top of a half-written app.
  rm -rf "$TARGET_APP"
  if ditto "$NEW_APP" "$TARGET_APP" 2>/dev/null; then
    INSTALLED=1
  fi
fi

if [ "$INSTALLED" = "1" ]; then
  xattr -cr "$TARGET_APP" 2>/dev/null
  echo "[swap] success"
  rm -rf "$OLD_APP" "$STAGING"
  if [ "$RELAUNCH" = "1" ]; then
    open "$TARGET_APP"
  fi
  exit 0
fi

echo "[swap] install failed — rolling back"
rm -rf "$TARGET_APP"
if mv "$OLD_APP" "$TARGET_APP" 2>/dev/null; then
  echo "[swap] rollback ok"
  MSG="The update could not be installed, so your previous version has been restored."
else
  echo "[swap] ROLLBACK FAILED — previous bundle is still at $OLD_APP"
  MSG="The update failed and your previous version could not be restored automatically. Your previous app is still on this Mac - see the update log for where it is."
fi
osascript -e "display alert \\"FantasyFlix update failed\\" message \\"$MSG\\"" >/dev/null 2>&1 &
exit 1
`;

let swapChild: ReturnType<typeof spawn> | null = null;

/**
 * True while a swap helper is still running.
 */
export function hasStagedSwap(): boolean {
  if (swapChild && (swapChild.exitCode !== null || swapChild.signalCode !== null)) {
    swapChild = null;
  }
  return swapChild !== null;
}

/**
 * Hands the staged bundle to the swap helper and returns immediately. The caller
 * is responsible for quitting the app so the helper can take over.
 */
export function launchSwap(stagedApp: string, relaunch: boolean): void {
  if (hasStagedSwap()) {
    log.info('[Updater/mac] Swap already in flight — ignoring duplicate request');
    return;
  }

  const bundle = currentBundlePath();
  if (!bundle) {
    throw new Error('Could not determine the installed app bundle path');
  }

  const root = stagingRoot();
  const scriptPath = path.join(root, 'swap.sh');
  const logPath = path.join(root, 'swap.log');

  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(scriptPath, SWAP_SCRIPT, { mode: 0o755 });

  const child = spawn(
    '/bin/bash',
    [
      scriptPath,
      String(process.pid),
      stagedApp,
      bundle,
      relaunch ? '1' : '0',
      logPath,
      path.join(root, path.basename(path.dirname(stagedApp))),
    ],
    { detached: true, stdio: 'ignore' }
  );

  // Without a listener a spawn failure emits an unhandled 'error' event.
  child.on('error', (err: any) => {
    log.error('[Updater/mac] Swap helper could not be started:', err?.message ?? err);
    if (swapChild === child) swapChild = null;
  });

  child.unref();
  swapChild = child;
  log.info(`[Updater/mac] Swap helper launched for ${bundle} (relaunch=${relaunch})`);
}
