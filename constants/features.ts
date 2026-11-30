/**
 * Link Devices needs the desktop app and the phone apps to be released together. Released builds
 * show "Coming soon" and never sync (it would cost database reads every few seconds); dev builds
 * keep the full feature so it can still be worked on.
 *
 * Mirrors `src/constants/features.ts` on the `desktop` branch, which reads `import.meta.env.DEV`.
 */
export const LINK_DEVICES_ENABLED: boolean = !!__DEV__;
