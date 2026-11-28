import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sun } from 'lucide-react';
import { usePlayerPreferencesStore } from '../store/playerPreferencesStore';

const MIN_BRIGHTNESS = 0.2;
const MAX_BRIGHTNESS = 1.5;
const STEP = 0.05;

/**
 * App-scoped brightness controller (`Option/Alt + Up/Down`, or `Shift + Up/Down`).
 * Applies a viewport-level dim/boost overlay inside the app window (including HTML5 fullscreen
 * player) without altering OS or hardware screen brightness.
 */
export function AppBrightnessOverlay() {
  const appBrightness = usePlayerPreferencesStore((s) => s.appBrightness ?? 1);
  const setAppBrightness = usePlayerPreferencesStore((s) => s.setAppBrightness);
  const [visible, setVisible] = useState(false);
  const [fullscreenEl, setFullscreenEl] = useState<Element | null>(() => document.fullscreenElement);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Publish the boost as CSS custom properties on <html>. Only the video picks them up, so the
  // controls, menus and page chrome keep their intended colours at any brightness.
  useEffect(() => {
    const root = document.documentElement;
    const boost = Math.max(1, appBrightness);
    if (boost <= 1.001) {
      root.style.removeProperty('--app-video-brightness');
      root.style.removeProperty('--app-video-saturate');
      root.style.removeProperty('--app-video-contrast');
      return;
    }
    const lift = boost - 1;
    root.style.setProperty('--app-video-brightness', boost.toFixed(3));
    // Multiplying the channels drains colour and flattens the image; put a little of both back.
    root.style.setProperty('--app-video-saturate', (1 + lift * 0.55).toFixed(3));
    root.style.setProperty('--app-video-contrast', (1 + lift * 0.18).toFixed(3));
  }, [appBrightness]);

  useEffect(() => {
    const onFs = () => setFullscreenEl(document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Alt+Arrow collides with Windows' own window/OS shortcuts, so Shift+Arrow does the same
      // job. Both are accepted everywhere rather than branching on platform.
      if ((!e.altKey && !e.shiftKey) || e.ctrlKey || e.metaKey) return;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;

      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const cur = usePlayerPreferencesStore.getState().appBrightness ?? 1;
      const delta = e.key === 'ArrowUp' ? STEP : -STEP;
      const next = Math.max(MIN_BRIGHTNESS, Math.min(MAX_BRIGHTNESS, Math.round((cur + delta) * 100) / 100));
      setAppBrightness(next);

      setVisible(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => setVisible(false), 950);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [setAppBrightness]);

  const pct = Math.round(appBrightness * 100);
  const fillPct = Math.round(((appBrightness - MIN_BRIGHTNESS) / (MAX_BRIGHTNESS - MIN_BRIGHTNESS)) * 100);
  const host = fullscreenEl ?? document.body;

  // Dimming is colour-neutral, so it stays a black veil over everything.
  //
  // BOOSTING is not. A full-window `backdrop-filter: brightness()` multiplies every channel of
  // whatever is behind it, chrome included: highlights clip to white, colours wash out, and the
  // player's own UI brightens along with the film — which is not what "raise the brightness"
  // means. The boost is therefore applied to the picture alone, via a CSS variable the video
  // element consumes (see `.app-brightness-boost` in index.css), and the lift is split between
  // brightness and a gamma-ish contrast/saturation trim so midtones come up without the image
  // bleaching out.
  const filterStyle: React.CSSProperties | null =
    appBrightness < 0.999
      ? { backgroundColor: `rgba(0, 0, 0, ${(1 - appBrightness).toFixed(3)})` }
      : null;

  return createPortal(
    <>
      {filterStyle && (
        <div
          aria-hidden="true"
          className="app-brightness-filter"
          style={{
            position: 'fixed',
            inset: 0,
            pointerEvents: 'none',
            zIndex: 2147483640,
            ...filterStyle,
          }}
        />
      )}

      <div
        className="app-bhud"
        data-on={visible ? 'true' : 'false'}
        aria-live="polite"
      >
        <span className="app-bhud-val">{pct}</span>
        <div className="app-bhud-bar" aria-hidden="true">
          <i style={{ height: `${Math.max(0, Math.min(100, fillPct))}%` }} />
        </div>
        <span className="app-bhud-icon">
          <Sun size={18} />
        </span>
      </div>
    </>,
    host,
  );
}
