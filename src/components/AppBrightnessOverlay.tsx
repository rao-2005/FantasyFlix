import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sun } from 'lucide-react';
import { usePlayerPreferencesStore } from '../store/playerPreferencesStore';

const MIN_BRIGHTNESS = 0.2;
const MAX_BRIGHTNESS = 1.5;
const STEP = 0.05;

/**
 * App-scoped brightness controller (`Option/Alt + Up/Down`).
 * Applies a viewport-level dim/boost overlay inside the app window (including HTML5 fullscreen
 * player) without altering OS or hardware screen brightness.
 */
export function AppBrightnessOverlay() {
  const appBrightness = usePlayerPreferencesStore((s) => s.appBrightness ?? 1);
  const setAppBrightness = usePlayerPreferencesStore((s) => s.setAppBrightness);
  const [visible, setVisible] = useState(false);
  const [fullscreenEl, setFullscreenEl] = useState<Element | null>(() => document.fullscreenElement);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onFs = () => setFullscreenEl(document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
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

  const filterStyle: React.CSSProperties | null =
    appBrightness < 0.999
      ? { backgroundColor: `rgba(0, 0, 0, ${(1 - appBrightness).toFixed(3)})` }
      : appBrightness > 1.001
        ? {
            backdropFilter: `brightness(${appBrightness.toFixed(2)})`,
            WebkitBackdropFilter: `brightness(${appBrightness.toFixed(2)})`,
          }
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
