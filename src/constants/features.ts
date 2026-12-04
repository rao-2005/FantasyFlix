/**
 * Link Devices needs the phone app, which now ships (Android via GitHub Releases, iOS via
 * TestFlight/App Store), so the feature is live in released desktop builds.
 *
 * Kept as a flag so it can be switched off again without touching the store or the UI: when
 * false, released builds show "Coming soon" and never sync (syncing costs database reads every
 * few seconds).
 */
export const LINK_DEVICES_ENABLED: boolean = true;
