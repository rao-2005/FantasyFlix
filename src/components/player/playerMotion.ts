/**
 * Player motion ("Projector" UI).
 *
 * Every GSAP animation in the player lives here, so there is one place to review, tune, and
 * switch off. Rules this file keeps:
 *  - transform + opacity only (no layout properties), so each tween stays on the compositor;
 *  - motion answers an action (open, press, seek). Nothing loops or runs while idle;
 *  - every tween ends with clearProps, so the CSS hover/press states take over again and no
 *    inline style is left behind;
 *  - reduced-motion users, and the Android TV build (for now), skip all of it.
 */
import { gsap } from 'gsap';
import { effectsOn } from '../../store/effectsStore';

/** Android TV shell. The Projector UI is desktop-only until it is approved for the TV. */
export const IS_TV = typeof window !== 'undefined' && !!(window as any).electronAPI?.isTV;
export const PROJECTOR_UI = !IS_TV;

const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** True when animations should actually run. */
export const motionOn = (): boolean => PROJECTOR_UI && effectsOn() && !reducedMotion();

export const EASE = {
  out: 'power3.out',
  in: 'power2.in',
  soft: 'power2.out',
  pop: 'back.out(1.7)',
} as const;

const BUTTONS = '.player-glass-btn, .player-icon-btn, .player-play-btn, .player-next-btn';
const CLEAR = 'transform,opacity,visibility';

/**
 * Controls appear as one orchestrated moment: the top bar drops in, the bottom bar rises,
 * and the buttons arrive in a short stagger. About 0.3 s end to end.
 */
export function revealControls(root: HTMLElement | null): gsap.core.Timeline | undefined {
  if (!root || !motionOn()) return undefined;
  const top = root.querySelector<HTMLElement>('[data-pm="top"]');
  const bottom = root.querySelector<HTMLElement>('[data-pm="bottom"]');
  const buttons = Array.from(root.querySelectorAll<HTMLElement>(BUTTONS));

  const tl = gsap.timeline({ defaults: { ease: EASE.out, overwrite: 'auto' } });
  if (top) tl.fromTo(top, { y: -12, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.26, clearProps: CLEAR }, 0);
  if (bottom) tl.fromTo(bottom, { y: 14, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.28, clearProps: CLEAR }, 0.02);
  if (buttons.length) {
    tl.fromTo(
      buttons,
      { y: 5, autoAlpha: 0 },
      { y: 0, autoAlpha: 1, duration: 0.2, stagger: 0.02, clearProps: CLEAR },
      0.08,
    );
  }
  return tl;
}

/** Play <-> pause: the outgoing glyph shrinks and turns away, the incoming one pops in. */
export function swapPlayPause(playIcon: HTMLElement | null, pauseIcon: HTMLElement | null, nowPlaying: boolean): void {
  if (!playIcon || !pauseIcon || !motionOn()) return;
  const show = nowPlaying ? pauseIcon : playIcon;
  const hide = nowPlaying ? playIcon : pauseIcon;
  gsap.killTweensOf([playIcon, pauseIcon]);
  gsap.fromTo(
    hide,
    { autoAlpha: 1, scale: 1, rotate: 0 },
    { autoAlpha: 0, scale: 0.55, rotate: nowPlaying ? -35 : 35, duration: 0.14, ease: EASE.in, clearProps: CLEAR + ',rotate' },
  );
  gsap.fromTo(
    show,
    { autoAlpha: 0, scale: 0.55, rotate: nowPlaying ? 35 : -35 },
    { autoAlpha: 1, scale: 1, rotate: 0, duration: 0.26, ease: EASE.pop, clearProps: CLEAR + ',rotate' },
  );
}

/** The violet ring around the play button breathes once when it is pressed. */
export function pulseRing(ring: HTMLElement | null): void {
  if (!ring || !motionOn()) return;
  gsap.killTweensOf(ring);
  gsap.fromTo(
    ring,
    { scale: 1, autoAlpha: 0.6 },
    { scale: 1.6, autoAlpha: 0, duration: 0.5, ease: EASE.soft, clearProps: CLEAR },
  );
}

/** The chevrons run once in the direction of travel, the one nearest the number lighting first. */
export function runSeekArrows(badge: HTMLElement | null, side: 'left' | 'right'): void {
  if (!badge || !motionOn()) return;
  const dir = side === 'left' ? -1 : 1;
  const arrows = Array.from(badge.querySelectorAll<HTMLElement>('.pj-seek-arrow'));
  if (!arrows.length) return;
  gsap.killTweensOf(arrows);
  gsap.fromTo(
    arrows,
    { autoAlpha: 0.15, x: -dir * 7 },
    {
      autoAlpha: 1,
      x: 0,
      duration: 0.22,
      ease: EASE.out,
      stagger: { each: 0.07, from: side === 'left' ? 'end' : 'start' },
      clearProps: CLEAR,
    },
  );
}

/** +/-10 s feedback: the pill slides in from its edge, then the chevrons run. */
export function seekPop(badge: HTMLElement | null, side: 'left' | 'right'): void {
  if (!badge || !motionOn()) return;
  const dir = side === 'left' ? -1 : 1;
  gsap.killTweensOf(badge);
  gsap.fromTo(
    badge,
    { autoAlpha: 0, scale: 0.94, x: dir * 12 },
    { autoAlpha: 1, scale: 1, x: 0, duration: 0.2, ease: EASE.out, clearProps: CLEAR },
  );
  runSeekArrows(badge, side);
}

/** Centre play/pause HUD: the disc settles in, the glyph pops, one violet ring breathes outward. */
export function hudPop(hud: HTMLElement | null): void {
  if (!hud || !motionOn()) return;
  const ring = hud.querySelector<HTMLElement>('.pj-hud-ring');
  const glyph = hud.querySelector<HTMLElement>('.pj-hud-glyph');
  gsap.killTweensOf(hud);
  gsap.fromTo(hud, { autoAlpha: 0, scale: 0.82 }, { autoAlpha: 1, scale: 1, duration: 0.2, ease: EASE.out, clearProps: CLEAR });
  if (glyph) {
    gsap.fromTo(glyph, { scale: 0.6, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.28, ease: EASE.pop, clearProps: CLEAR });
  }
  if (ring) {
    gsap.fromTo(ring, { scale: 1, autoAlpha: 0.7 }, { scale: 1.55, autoAlpha: 0, duration: 0.55, ease: EASE.soft, clearProps: CLEAR });
  }
}

/**
 * A menu opens out of its button: a small scale and drop from the corner it hangs off,
 * then its rows arrive one after another.
 */
export function openMenu(menu: HTMLElement | null, origin: 'top right' | 'top left' | 'bottom right' | 'bottom left' = 'top right'): void {
  if (!menu || !motionOn()) return;
  const dir = origin.startsWith('top') ? -6 : 6;
  gsap.killTweensOf(menu);
  gsap.fromTo(
    menu,
    { autoAlpha: 0, y: dir, scale: 0.96, transformOrigin: origin },
    { autoAlpha: 1, y: 0, scale: 1, duration: 0.18, ease: EASE.out, clearProps: CLEAR + ',transformOrigin' },
  );
  const rows = Array.from(menu.querySelectorAll<HTMLElement>('.player-dropdown-item, button'));
  if (rows.length) {
    gsap.fromTo(
      rows.slice(0, 14),                        // cap the stagger so long lists stay snappy
      { autoAlpha: 0, x: -6 },
      { autoAlpha: 1, x: 0, duration: 0.16, ease: EASE.out, stagger: 0.016, delay: 0.03, clearProps: CLEAR },
    );
  }
}

/**
 * Ref callbacks for menu surfaces: animate once, when the element mounts. They are module-level
 * constants on purpose: an inline arrow would get a new identity every render, and React would
 * re-run it (and replay the animation) on every re-render.
 */
export const menuRefTopRight = (el: HTMLElement | null) => { if (el) openMenu(el, 'top right'); };
export const menuRefTopLeft = (el: HTMLElement | null) => { if (el) openMenu(el, 'top left'); };
export const menuRefBottomRight = (el: HTMLElement | null) => { if (el) openMenu(el, 'bottom right'); };
export const menuRefBottomLeft = (el: HTMLElement | null) => { if (el) openMenu(el, 'bottom left'); };
