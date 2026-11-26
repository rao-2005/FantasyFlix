const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// electron-builder's Arch enum -> the names ffmpeg-static uses.
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'arm', 3: 'arm64' };

/**
 * Put the ffmpeg binary for the TARGET platform and architecture into the packaged app.
 *
 * ffmpeg-static downloads the binary for the machine that ran `pnpm install`. Building for a
 * different target (Windows or Linux from a Mac, or the Intel Mac build from an Apple Silicon Mac)
 * therefore shipped the wrong program: a Mac arm64 executable inside a Windows app, which cannot
 * run there. Every download finishes by remuxing with ffmpeg, so downloads failed on those builds.
 *
 * The package's own installer already knows how to fetch any platform's binary when told which
 * with npm_config_platform / npm_config_arch, so it is reused rather than reimplemented. It
 * writes into the package folder, so the host's own binary is backed up and restored.
 * Runs BEFORE signing: replacing a file inside a signed bundle would break the signature.
 */
function installTargetFfmpeg(context) {
  const platform = context.electronPlatformName;           // darwin | win32 | linux
  const arch = ARCH_NAMES[context.arch];
  if (!arch) throw new Error(`afterPack: unknown architecture ${context.arch}`);

  const pkgDir = path.join(context.packager.projectDir, 'node_modules', 'ffmpeg-static');
  const exe = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

  const resources = platform === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const dest = path.join(resources, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', exe);
  if (!fs.existsSync(path.dirname(dest))) {
    throw new Error(`afterPack: ffmpeg-static is not unpacked at ${path.dirname(dest)}`);
  }

  const hostBinary = path.join(pkgDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const hostMatches = platform === process.platform && arch === os.arch();

  if (hostMatches) {
    console.log(`  • afterPack: ffmpeg for ${platform}-${arch} is this machine's own, keeping it`);
    return;
  }

  console.log(`  • afterPack: fetching ffmpeg for ${platform}-${arch}`);
  const targetFile = path.join(pkgDir, exe);
  const backup = fs.existsSync(targetFile) ? fs.readFileSync(targetFile) : null;
  const mode = backup ? fs.statSync(targetFile).mode : null;
  try {
    if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
    execFileSync(process.execPath, ['install.js'], {
      cwd: pkgDir,
      stdio: 'inherit',
      // ffmpeg-static ships no win32-arm64 binary. Windows 11 on ARM runs the x64 one under
      // emulation, which is fine for a helper process (the app itself stays native arm64).
      env: { ...process.env, npm_config_platform: platform, npm_config_arch: (platform === 'win32' && arch === 'arm64') ? 'x64' : arch },
    });
    if (!fs.existsSync(targetFile)) throw new Error('installer produced no binary');
    fs.copyFileSync(targetFile, dest);
    fs.chmodSync(dest, 0o755);
  } finally {
    // Put this machine's own binary back so the dev environment is untouched.
    if (backup) { fs.writeFileSync(targetFile, backup); fs.chmodSync(targetFile, mode); }
    else if (fs.existsSync(targetFile) && targetFile !== hostBinary) fs.unlinkSync(targetFile);
  }

  // Trust the file, not the process: read what actually landed in the package.
  const head = fs.readFileSync(dest).subarray(0, 4);
  const magic = head.toString('hex');
  const kind = magic.startsWith('4d5a') ? 'win32'
    : magic === '7f454c46' ? 'linux'
    : ['cffaedfe', 'cafebabe'].includes(magic) ? 'darwin' : 'unknown';
  if (kind !== platform) throw new Error(`afterPack: ffmpeg for ${platform} is a ${kind} binary (${magic})`);
  console.log(`  • afterPack: ffmpeg for ${platform}-${arch} installed (${(fs.statSync(dest).size / 1048576).toFixed(0)} MB, ${kind})`);
}

/**
 * Linux: the app is often started from a terminal (tar.gz install), where Chromium, GTK and the
 * video drivers print developer messages straight to stderr, below anything the app's own logger
 * controls. The real binary is renamed and a small launcher takes its name and discards that
 * output. FANTASYFLIX_LOGS=1 shows it again for troubleshooting.
 */
function installQuietLinuxLauncher(context) {
  const name = context.packager.executableName;
  const launcher = path.join(context.appOutDir, name);
  fs.renameSync(launcher, `${launcher}.bin`);
  fs.writeFileSync(launcher, [
    '#!/bin/sh',
    'HERE="$(dirname "$(readlink -f "$0")")"',
    'if [ "$FANTASYFLIX_LOGS" = "1" ]; then',
    `  exec "$HERE/${name}.bin" "$@"`,
    'fi',
    `exec "$HERE/${name}.bin" "$@" >/dev/null 2>&1`,
    '',
  ].join('\n'));
  fs.chmodSync(launcher, 0o755);
  console.log(`  • afterPack: installed quiet launcher for ${name}`);
}

/**
 * afterPack hook for electron-builder. The ffmpeg step runs for every platform; quarantine
 * clearing and signing below are macOS only.
 *
 * Two jobs:
 *
 *  1. Strip the quarantine extended attribute, so a locally built copy launches
 *     without a Gatekeeper prompt.
 *
 *  2. Ad-hoc sign the bundle. Without this the app carries only the linker
 *     signature inherited from the stock Electron binary, which seals no
 *     resources: `codesign --verify` fails with "code has no resources but
 *     signature indicates they must be present", the bundle identifier reads as
 *     "Electron" rather than com.flix.win, and a quarantined download gets
 *     Gatekeeper's *unrecoverable* "app is damaged and can't be opened — move
 *     it to the Trash" instead of the ordinary unidentified-developer prompt
 *     that right-click → Open dismisses.
 *
 * An ad-hoc signature is not a substitute for a Developer ID: Gatekeeper still
 * warns on first launch. It is the difference between a dialog the user can
 * clear and one that instructs them to delete the app.
 *
 * electron-builder's own signing runs after this hook, so if a real Developer ID
 * is ever configured, its proper signature simply replaces this one.
 */
exports.default = async function afterPack(context) {
  // Every platform: the right ffmpeg, before anything is signed.
  installTargetFfmpeg(context);

  if (context.electronPlatformName === 'linux') installQuietLinuxLauncher(context);

  if (context.electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  console.log(`\n  • afterPack: clearing quarantine on ${appPath}`);
  try {
    execFileSync('xattr', ['-cr', appPath], { stdio: 'inherit' });
  } catch (e) {
    // Non-fatal: xattr is not available in every CI environment.
    console.warn('  • afterPack: xattr failed (non-fatal):', e.message);
  }

  console.log('  • afterPack: applying ad-hoc signature');
  try {
    // --deep is deprecated by Apple but remains the practical way to ad-hoc sign
    // an Electron bundle whose nested helpers are already linker-signed. Verified
    // against a packaged build: the bundle then reports the real identifier, seals
    // its resources, and passes `codesign --verify --strict`.
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
      stdio: 'inherit',
    });
  } catch (e) {
    // Deliberately fatal. Failing quietly here ships an app that tells users to
    // move it to the Trash, which is far worse than a failed build.
    throw new Error(
      `afterPack: ad-hoc signing failed, refusing to package an unsigned app.\n${e.message}`
    );
  }
};
