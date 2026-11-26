/**
 * Toast — the one notification shape used for downloads and for app updates.
 *
 * The memorable part is the ring: it IS the icon and the progress at once, so a toast reads
 * as "a thing that is X% done" before any text is read. Everything else stays quiet: a flat
 * dark surface (same Projector palette as the player and Downloads), one line of title, one
 * line of numbers.
 *
 * Motion (GSAP, via playerMotion's rules: transform + opacity only, answers an event, ends
 * clean):
 *   - the toast rises into place when it appears and slides away when it goes
 *   - the ring arc eases to each new percentage instead of jumping
 *   - on completion the ring closes, turns green and the check pops once
 *   - nothing animates while it simply sits there, except the indeterminate arc, which only
 *     exists until the first bytes arrive
 */
import { ReactNode, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from 'framer-motion';
import { gsap } from 'gsap';
import { X } from 'lucide-react';
import { effectsOn } from '../../store/effectsStore';

export type ToastTone = 'progress' | 'waiting' | 'success' | 'error';

export interface ToastProps {
  tone: ToastTone;
  /** Icon drawn in the middle of the ring. */
  glyph: ReactNode;
  title: string;
  /** Second line: numbers, status, or the reason it failed. */
  meta?: ReactNode;
  /** 0-100 fills the ring; undefined with tone "progress" shows the indeterminate arc. */
  percent?: number;
  /** Buttons shown before the dismiss control (e.g. Retry). */
  actions?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
}

const RING_R = 17;
const RING_C = 2 * Math.PI * RING_R;

const reducedMotion = (): boolean =>
  !effectsOn() || (typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** All toasts render into one fixed dock, so a download and an update can never overlap. */
function dockHost(): HTMLElement {
  return document.getElementById('toast-dock') ?? document.body;
}

export function Toast({ tone, glyph, title, meta, percent, actions, onDismiss, dismissLabel = 'Dismiss' }: ToastProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const arcRef = useRef<SVGCircleElement | null>(null);
  const glyphRef = useRef<HTMLSpanElement | null>(null);
  const spinRef = useRef<gsap.core.Tween | null>(null);
  const prevToneRef = useRef<ToastTone | null>(null);
  const [isPresent, safeToRemove] = usePresence();

  const determinate = percent != null;
  const offsetFor = (p: number) => RING_C * (1 - Math.min(Math.max(p, 0), 100) / 100);

  // Enter: rise into place.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || reducedMotion()) return;
    gsap.fromTo(
      el,
      { autoAlpha: 0, y: 16, scale: 0.96 },
      { autoAlpha: 1, y: 0, scale: 1, duration: 0.34, ease: 'power3.out', clearProps: 'transform,opacity,visibility' },
    );
    return () => { gsap.killTweensOf(el); };
  }, []);

  // Exit: framer-motion keeps the node mounted until we say it is safe to remove it.
  useLayoutEffect(() => {
    if (isPresent) return;
    const el = rootRef.current;
    if (!el || reducedMotion()) { safeToRemove?.(); return; }
    gsap.killTweensOf(el);
    gsap.to(el, {
      autoAlpha: 0, x: 28, scale: 0.97, duration: 0.2, ease: 'power2.in',
      onComplete: () => safeToRemove?.(),
    });
  }, [isPresent, safeToRemove]);

  // Ring: ease to the new percentage. Indeterminate: a slow quarter arc, only until real data.
  useLayoutEffect(() => {
    const arc = arcRef.current;
    if (!arc) return;

    spinRef.current?.kill();
    spinRef.current = null;
    gsap.killTweensOf(arc);

    if (!determinate && tone === 'progress') {
      gsap.set(arc, { strokeDashoffset: offsetFor(26), transformOrigin: '50% 50%' });
      if (!reducedMotion()) {
        spinRef.current = gsap.to(arc, { rotation: 360, duration: 1.2, ease: 'none', repeat: -1 });
      }
      return () => { spinRef.current?.kill(); };
    }

    gsap.set(arc, { rotation: 0 });
    const target = offsetFor(tone === 'success' ? 100 : percent ?? 0);
    if (reducedMotion()) gsap.set(arc, { strokeDashoffset: target });
    else gsap.to(arc, { strokeDashoffset: target, duration: 0.5, ease: 'power2.out', overwrite: 'auto' });
  }, [percent, determinate, tone]);

  // Success: the glyph pops once as the ring closes.
  useLayoutEffect(() => {
    const prev = prevToneRef.current;
    prevToneRef.current = tone;
    const g = glyphRef.current;
    if (!g || reducedMotion()) return;
    if (tone === 'success' && prev !== 'success') {
      gsap.fromTo(g, { scale: 0.4, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.42, ease: 'back.out(2)', clearProps: 'transform,opacity,visibility' });
    }
  }, [tone]);

  const node = (
    <div
      ref={rootRef}
      className={`tst tst--${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
    >
      <span className="tst-ring" aria-hidden="true">
        <svg viewBox="0 0 40 40" width="40" height="40">
          <circle className="tst-ring-track" cx="20" cy="20" r={RING_R} />
          {/* The -90deg start-at-the-top lives on the group so GSAP can rotate the arc itself */}
          <g transform="rotate(-90 20 20)">
            <circle
              ref={arcRef}
              className="tst-ring-arc"
              cx="20" cy="20" r={RING_R}
              strokeDasharray={RING_C}
              strokeDashoffset={offsetFor(percent ?? 0)}
            />
          </g>
        </svg>
        <span className="tst-glyph" ref={glyphRef}>{glyph}</span>
      </span>

      <div className="tst-text">
        <span className="tst-title" title={title}>{title}</span>
        {meta != null && <span className="tst-meta">{meta}</span>}
      </div>

      {actions}

      {onDismiss && (
        <button type="button" className="tst-x" onClick={onDismiss} aria-label={dismissLabel}>
          <X size={14} />
        </button>
      )}
    </div>
  );

  return createPortal(node, dockHost());
}
