/** The on/off switch for app animations and effects (Settings). */
import { useEffectsStore } from '../../store/effectsStore';

export function EffectsControl() {
  const enabled = useEffectsStore((s) => s.enabled);
  const setEnabled = useEffectsStore((s) => s.setEnabled);

  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, padding: '16px 20px' }}>
      <div>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
          Animations &amp; effects {enabled ? 'on' : 'off'}
        </div>
        <p id="effects-hint" style={{ margin: '6px 0 0', fontSize: 12.5, lineHeight: 1.55, color: 'var(--muted)', maxWidth: '62ch' }}>
          Turn this off if the app feels slow, for example on an older computer or one without a graphics card. It
          removes animations and background blur, and gives player menus a solid black background.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="App animations and effects"
        aria-describedby="effects-hint"
        onClick={() => setEnabled(!enabled)}
        style={{
          position: 'relative', width: 46, height: 26, flexShrink: 0, padding: 0,
          borderRadius: 999, border: 0, cursor: 'pointer',
          background: enabled ? 'var(--accent)' : 'rgba(255,255,255,0.16)',
        }}
      >
        <span
          style={{
            position: 'absolute', top: 3, left: enabled ? 23 : 3,
            width: 20, height: 20, borderRadius: '50%', background: '#fff',
            transition: 'left 0.16s ease',
          }}
        />
      </button>
    </div>
  );
}
