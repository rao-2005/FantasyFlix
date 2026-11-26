import type { CSSProperties } from 'react';

const IS_WINDOWS = /^win/i.test(navigator.platform ?? '');

/**
 * Dimmed layer behind the Watch Party and Link Devices pop-ups. Windows gets a plain dim with
 * no blur (blurring the whole window is what made these pop-ups lag there). With effects off,
 * index.css removes the blur on every platform.
 */
export const modalBackdrop: CSSProperties = IS_WINDOWS
  ? { background: 'rgba(5, 4, 10, 0.75)' }
  : { background: 'rgba(5, 4, 10, 0.82)', backdropFilter: 'blur(20px)' };
