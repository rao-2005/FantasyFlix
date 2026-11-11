import { app } from 'electron';

/**
 * Points a dev session at its own userData directory.
 *
 * This lives in a module of its own, and must stay the **first import in
 * main.ts**, because `app.setPath('userData', ...)` only governs reads that
 * happen after it. Module bodies run in import order, so any module that
 * computes a userData path at its top level captures the *old* directory if it
 * is evaluated first. Keeping the redirect at the head of the import list is
 * what puts it ahead of everything else.
 *
 * Without the redirect, dev and packaged builds share one directory and contend
 * for the same single-instance lock: launch the installed app with `npm run dev`
 * open and it logs "another instance is already running" and exits immediately,
 * which looks exactly like a crash.
 *
 * The packaged build deliberately keeps the unsuffixed directory, so an
 * installed copy keeps the settings it already has.
 */
export const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

if (isDev) {
  // FLIX_DEV_INSTANCE=2 npm run dev  → a second, fully separate dev app (own userData and
  // single-instance lock), used to test watch party / calling with two clients on one machine.
  const instance = process.env.FLIX_DEV_INSTANCE ? `-${process.env.FLIX_DEV_INSTANCE}` : '';
  app.setPath('userData', `${app.getPath('userData')}-dev${instance}`);
}
