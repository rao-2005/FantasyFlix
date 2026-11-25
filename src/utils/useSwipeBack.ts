/**
 * Two-finger trackpad swipe, left to right, goes back one page.
 *
 * Electron does not give us Safari's swipe-between-pages, so this reads the horizontal wheel
 * deltas a trackpad produces and turns one deliberate swipe into one `navigate(-1)`.
 *
 * Rules that keep it from misfiring:
 *  - the gesture must be mostly horizontal (a vertical scroll that drifts sideways is ignored);
 *  - it must travel far enough, within one burst, to be a swipe and not a nudge;
 *  - it never fires inside something that scrolls sideways (the poster rows) — there the
 *    swipe is for scrolling, not navigating;
 *  - macOS keeps emitting momentum events after the fingers lift, so after firing we ignore
 *    input until the gesture has fully died down, otherwise one swipe would go back several pages;
 *  - it is off on the player, whose own back button also handles fullscreen and watch parties,
 *    and while a menu or dialog is open.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

const TRAVEL_PX = 110;          // horizontal travel that counts as a swipe
const DOMINANCE = 2;            // |dx| must exceed |dy| by this factor
const BURST_GAP_MS = 140;       // a pause this long ends the current gesture
const QUIET_AFTER_FIRE_MS = 250; // after firing, input must pause this long before a new gesture counts
const COOLDOWN_MS = 900;        // and nothing at all is accepted for this long after firing

/** True when the event started inside an element that can scroll sideways in that direction. */
function insideSidewaysScroller(target: EventTarget | null, dx: number): boolean {
  for (let n = target as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
    if (!(n instanceof HTMLElement)) continue;
    const ox = getComputedStyle(n).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 1) {
      // dx < 0 means the content is being dragged right (towards its start).
      const canGoStartward = n.scrollLeft > 0;
      const canGoEndward = n.scrollLeft + n.clientWidth < n.scrollWidth - 1;
      if ((dx < 0 && canGoStartward) || (dx > 0 && canGoEndward)) return true;
    }
  }
  return false;
}

export function useSwipeBack(): void {
  const navigate = useNavigate();
  const location = useLocation();

  // The listener is bound ONCE. `navigate` changes identity on every page change in a
  // HashRouter, so listing it as an effect dependency tore the listener down after each "back"
  // and rebuilt it with its state wiped. That wipe discarded the "ignore the momentum tail"
  // lock, and the tail of the same swipe then triggered a second back (Downloads went straight
  // past Favourites to Home). Everything the listener needs now comes through refs instead.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const stateRef = useRef({ path: location.pathname, hasHistory: location.key !== 'default' });
  stateRef.current = { path: location.pathname, hasHistory: location.key !== 'default' };

  useEffect(() => {
    let travelled = 0;           // horizontal distance in the current gesture
    let lastEvent = 0;
    let blocked = false;         // set after firing; cleared only once the gesture has died down
    let cooldownUntil = 0;       // hard floor: nothing is accepted before this time

    const onWheel = (e: WheelEvent) => {
      const now = performance.now();
      const gap = now - lastEvent;
      lastEvent = now;

      if (blocked) {
        // Momentum from the swipe that just fired keeps arriving with tiny gaps. Stay blocked
        // through the cooldown, and after it until there is a real pause in the input.
        if (now < cooldownUntil || gap <= QUIET_AFTER_FIRE_MS) return;
        blocked = false;
        travelled = 0;
      } else if (gap > BURST_GAP_MS) {
        travelled = 0;           // a pause ends the previous gesture
      }

      const { path, hasHistory } = stateRef.current;
      if (path.startsWith('/play') || !hasHistory) return;

      const dx = e.deltaX;
      const dy = e.deltaY;
      // Vertical-dominated motion resets the gesture and is left alone.
      if (Math.abs(dx) < Math.abs(dy) * DOMINANCE) { travelled = 0; return; }
      if (insideSidewaysScroller(e.target, dx)) { travelled = 0; return; }
      // An open menu or dialog owns the gesture.
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;

      travelled += dx;

      // Natural scrolling (the macOS default): fingers moving left to right give NEGATIVE deltaX.
      if (travelled <= -TRAVEL_PX) {
        travelled = 0;
        blocked = true;
        cooldownUntil = now + COOLDOWN_MS;
        navigateRef.current(-1);
      }
    };

    window.addEventListener('wheel', onWheel, { passive: true });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);
}
