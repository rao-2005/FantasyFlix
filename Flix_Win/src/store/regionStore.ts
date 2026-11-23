import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { detectSystemRegion } from '../utils/region';

/**
 * How the home banner is tailored:
 *   auto   - the country from the system's Language & Region setting (no permission needed)
 *   custom - a country the user picked
 *   off    - no tailoring: the standard worldwide picks
 */
export type RegionMode = 'auto' | 'custom' | 'off';

interface RegionState {
  mode: RegionMode;
  country: string | null;          // used when mode === 'custom'
  setMode: (mode: RegionMode) => void;
  setCountry: (country: string) => void;
}

export const useRegionStore = create<RegionState>()(
  persist(
    (set) => ({
      mode: 'auto',
      country: null,
      setMode: (mode) => set({ mode }),
      setCountry: (country) => set({ country, mode: 'custom' }),
    }),
    { name: 'fantasyflix_region', storage: createJSONStorage(() => localStorage) },
  ),
);

/** The country to tailor to right now, or null to show the standard picks. */
export function resolveRegion(mode: RegionMode, country: string | null): string | null {
  if (mode === 'off') return null;
  if (mode === 'custom') return country;
  return detectSystemRegion();
}
