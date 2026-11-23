/**
 * RegionControl — how the home banner is tailored to where the viewer is.
 * Lives under Settings > Recommendations; the Permissions panel explains why no location
 * permission is involved.
 */
import { useMemo } from 'react';
import { useRegionStore, resolveRegion, RegionMode } from '../../store/regionStore';
import { COUNTRIES, countryName, detectSystemRegion } from '../../utils/region';
import { clearRegionalCache } from '../../pages/HomePage';

const OPTIONS: Array<{ mode: RegionMode; label: string; hint: string }> = [
  { mode: 'auto', label: 'Automatic', hint: 'Use my system region' },
  { mode: 'custom', label: 'Choose country', hint: 'Pick one myself' },
  { mode: 'off', label: 'Off', hint: 'Worldwide picks only' },
];

export function RegionControl() {
  const mode = useRegionStore(s => s.mode);
  const country = useRegionStore(s => s.country);
  const setMode = useRegionStore(s => s.setMode);
  const setCountry = useRegionStore(s => s.setCountry);

  const systemRegion = useMemo(() => detectSystemRegion(), []);
  const active = resolveRegion(mode, country);

  const summary =
    mode === 'off' ? 'Showing the standard worldwide picks from TMDB.'
    : active ? `Tailoring the home banner to ${countryName(active)}.`
    : mode === 'auto' ? "Your system doesn't specify a region, so the standard worldwide picks from TMDB are shown."
    : 'Choose a country to tailor the banner.';

  const choose = (m: RegionMode) => {
    clearRegionalCache();
    if (m === 'custom' && !country) setCountry(systemRegion ?? 'US');
    else setMode(m);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-end' }}>
      <div role="group" aria-label="Region for recommendations" style={{ display: 'inline-flex', gap: 4, padding: 3, borderRadius: 12, background: 'rgba(255,255,255,0.05)' }}>
        {OPTIONS.map(o => (
          <button
            key={o.mode}
            type="button"
            onClick={() => choose(o.mode)}
            title={o.hint}
            aria-pressed={mode === o.mode}
            style={{
              padding: '6px 13px', borderRadius: 9, border: 0, cursor: 'pointer',
              fontSize: 12.5, fontWeight: 600,
              background: mode === o.mode ? 'var(--accent)' : 'transparent',
              color: mode === o.mode ? '#fff' : 'var(--muted)',
            }}
          >
            {o.label}
          </button>
        ))}
      </div>

      {mode === 'custom' && (
        <select
          value={country ?? ''}
          onChange={(e) => { clearRegionalCache(); setCountry(e.target.value); }}
          aria-label="Country"
          style={{
            padding: '7px 10px', borderRadius: 10, fontSize: 13,
            background: 'rgba(255,255,255,0.06)', color: 'var(--text)',
            border: '1px solid rgba(255,255,255,0.12)',
          }}
        >
          {COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      )}

      <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)', maxWidth: 360, lineHeight: 1.5, textAlign: 'right' }}>
        {summary}
      </p>
    </div>
  );
}
