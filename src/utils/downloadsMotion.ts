/**
 * Motion for the Downloads library.
 *
 * Same rules the player's motion file keeps:
 *  - transform + opacity only, so every tween stays on the compositor;
 *  - motion answers an action (open a series, remove a file) or introduces the page once.
 *    Nothing loops, and nothing animates while the page just sits there;
 *  - every tween ends with clearProps, so the CSS hover and press states take over again;
 *  - reduced-motion users skip all of it.
 */
import { gsap } from 'gsap';
import { effectsOn } from '../store/effectsStore';

const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const motionOn = (): boolean => effectsOn() && !reducedMotion();

const EASE = {
  out: 'power3.out',
  in: 'power2.in',
  pop: 'back.out(1.6)',
} as const;

const CLEAR = 'transform,opacity,visibility';

/**
 * The page arrives as one moment: the masthead settles, the filters follow, then the
 * shelf deals itself out left to right. About 0.5 s end to end, once per mount.
 */
export function revealLibrary(root: HTMLElement | null): gsap.core.Timeline | undefined {
  if (!root || !motionOn()) return undefined;

  const head = root.querySelector<HTMLElement>('[data-dl="head"]');
  const transfers = root.querySelector<HTMLElement>('[data-dl="transfers"]');
  const filters = root.querySelector<HTMLElement>('[data-dl="filters"]');
  const tiles = Array.from(root.querySelectorAll<HTMLElement>('[data-dl="tile"]'));

  const tl = gsap.timeline({ defaults: { ease: EASE.out, overwrite: 'auto' } });

  if (head) tl.fromTo(head, { y: -14, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.34, clearProps: CLEAR }, 0);
  if (transfers) tl.fromTo(transfers, { y: 10, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.3, clearProps: CLEAR }, 0.06);
  if (filters) tl.fromTo(filters, { y: 8, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.28, clearProps: CLEAR }, 0.1);
  if (tiles.length) {
    tl.fromTo(
      tiles,
      { y: 16, autoAlpha: 0, scale: 0.97 },
      { y: 0, autoAlpha: 1, scale: 1, duration: 0.34, stagger: 0.035, clearProps: CLEAR },
      0.14,
    );
  }
  return tl;
}

/** A tile that joins the shelf later (a new download) deals itself in on its own. */
export function dealTile(tile: HTMLElement | null): void {
  if (!tile || !motionOn()) return;
  gsap.fromTo(
    tile,
    { y: 14, autoAlpha: 0, scale: 0.97 },
    { y: 0, autoAlpha: 1, scale: 1, duration: 0.3, ease: EASE.out, clearProps: CLEAR },
  );
}

/**
 * The series page arrives the way the shelf does: the back link and title block settle,
 * the season chips follow, then the episodes come down the list in order.
 */
export function revealSeries(root: HTMLElement | null): gsap.core.Timeline | undefined {
  if (!root || !motionOn()) return undefined;

  const back = root.querySelector<HTMLElement>('[data-dl="back"]');
  const head = root.querySelector<HTMLElement>('[data-dl="head"]');
  const art = root.querySelector<HTMLElement>('.dl-series-art');
  const chips = Array.from(root.querySelectorAll<HTMLElement>('[data-dl="season-chip"]'));
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-dl="episode"]'));

  const tl = gsap.timeline({ defaults: { ease: EASE.out, overwrite: 'auto' } });
  if (back) tl.fromTo(back, { x: -10, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 0.26, clearProps: CLEAR }, 0);
  if (head) tl.fromTo(head, { y: -12, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.34, clearProps: CLEAR }, 0.04);
  if (art) tl.fromTo(art, { scale: 0.94, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.42, clearProps: CLEAR }, 0.04);
  if (chips.length) {
    tl.fromTo(chips, { autoAlpha: 0, x: -6 }, { autoAlpha: 1, x: 0, duration: 0.2, stagger: 0.03, clearProps: CLEAR }, 0.16);
  }
  if (rows.length) {
    tl.fromTo(
      rows.slice(0, 24),                        // cap the stagger so a long season stays snappy
      { autoAlpha: 0, x: -10 },
      { autoAlpha: 1, x: 0, duration: 0.26, stagger: 0.035, clearProps: CLEAR },
      0.18,
    );
  }
  return tl;
}

/** Switching season: only the episodes re-deal. */
export function swapEpisodes(list: HTMLElement | null): void {
  if (!list || !motionOn()) return;
  const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-dl="episode"]'));
  if (!rows.length) return;
  gsap.killTweensOf(rows);
  gsap.fromTo(
    rows,
    { autoAlpha: 0, x: -8 },
    { autoAlpha: 1, x: 0, duration: 0.2, ease: EASE.out, stagger: 0.03, clearProps: CLEAR },
  );
}

/**
 * Removing something: it collapses where it stood, so it is clear WHICH item went.
 * The caller does the actual delete in the callback.
 */
export function removeThen(el: HTMLElement | null, done: () => void): void {
  if (!el || !motionOn()) {
    done();
    return;
  }
  gsap.killTweensOf(el);
  gsap.to(el, {
    autoAlpha: 0,
    scale: 0.94,
    x: -12,
    duration: 0.2,
    ease: EASE.in,
    onComplete: done,
  });
}

/** The play affordance on a poster acknowledges the press before the route changes. */
export function pressPlay(el: HTMLElement | null): void {
  if (!el || !motionOn()) return;
  gsap.killTweensOf(el);
  gsap.fromTo(
    el,
    { scale: 0.86 },
    { scale: 1, duration: 0.32, ease: EASE.pop, clearProps: 'transform' },
  );
}
