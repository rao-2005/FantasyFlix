const { execFileSync } = require('child_process');
const path = require('path');

/**
 * afterPack hook for electron-builder. macOS only — Windows needs neither step.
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
