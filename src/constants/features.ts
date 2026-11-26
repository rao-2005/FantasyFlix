/**
 * Link Devices needs the Android and iOS apps, which are not released yet. Released builds show
 * "Coming soon" and never sync (it would cost database reads every few seconds); dev builds keep
 * the full feature so it can still be worked on.
 */
export const LINK_DEVICES_ENABLED: boolean = !!import.meta.env.DEV;
