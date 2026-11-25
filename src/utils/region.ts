/**
 * Region, for tailoring the home banner to where the viewer is.
 *
 * This deliberately does NOT use location services. A country is all the banner needs, and the
 * system already has one: the Language & Region setting (e.g. "English (India)") is exposed to
 * the app as the browser locale, with no permission involved. Real location (GPS) would be a
 * heavier permission for no better an answer. If no country can be worked out, callers show the
 * standard worldwide picks.
 */

export interface Country { code: string; name: string }

/** Countries offered in the picker. TMDB can filter by origin country for all of these. */
export const COUNTRIES: Country[] = [
  { code: 'IN', name: 'India' }, { code: 'US', name: 'United States' }, { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' }, { code: 'AU', name: 'Australia' }, { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' }, { code: 'ES', name: 'Spain' }, { code: 'IT', name: 'Italy' },
  { code: 'BR', name: 'Brazil' }, { code: 'MX', name: 'Mexico' }, { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' }, { code: 'CN', name: 'China' }, { code: 'TR', name: 'Turkey' },
  { code: 'RU', name: 'Russia' }, { code: 'NL', name: 'Netherlands' }, { code: 'SE', name: 'Sweden' },
  { code: 'NO', name: 'Norway' }, { code: 'DK', name: 'Denmark' }, { code: 'PL', name: 'Poland' },
  { code: 'AR', name: 'Argentina' }, { code: 'ZA', name: 'South Africa' }, { code: 'NG', name: 'Nigeria' },
  { code: 'EG', name: 'Egypt' }, { code: 'SA', name: 'Saudi Arabia' }, { code: 'AE', name: 'United Arab Emirates' },
  { code: 'PK', name: 'Pakistan' }, { code: 'BD', name: 'Bangladesh' }, { code: 'ID', name: 'Indonesia' },
  { code: 'PH', name: 'Philippines' }, { code: 'TH', name: 'Thailand' }, { code: 'VN', name: 'Vietnam' },
  { code: 'MY', name: 'Malaysia' }, { code: 'SG', name: 'Singapore' }, { code: 'NZ', name: 'New Zealand' },
  { code: 'IE', name: 'Ireland' },
];

export const countryName = (code: string | null | undefined): string =>
  COUNTRIES.find(c => c.code === code)?.name ?? code ?? '';

/** Used only when the locale carries no country ("en"): the timezone usually does. */
const ZONE_TO_COUNTRY: Record<string, string> = {
  'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN',
  'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US',
  'America/Phoenix': 'US', 'America/Anchorage': 'US', 'Pacific/Honolulu': 'US',
  'Europe/London': 'GB', 'America/Toronto': 'CA', 'America/Vancouver': 'CA',
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Europe/Berlin': 'DE', 'Europe/Paris': 'FR',
  'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'America/Sao_Paulo': 'BR', 'America/Mexico_City': 'MX',
  'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR', 'Asia/Shanghai': 'CN', 'Europe/Istanbul': 'TR',
  'Asia/Karachi': 'PK', 'Asia/Dhaka': 'BD', 'Asia/Jakarta': 'ID', 'Asia/Manila': 'PH',
  'Asia/Bangkok': 'TH', 'Asia/Singapore': 'SG', 'Asia/Dubai': 'AE', 'Africa/Lagos': 'NG',
  'Africa/Johannesburg': 'ZA', 'Africa/Cairo': 'EG', 'Pacific/Auckland': 'NZ', 'Europe/Dublin': 'IE',
};

/** The country from the system's region setting, or null when it cannot be told. */
export function detectSystemRegion(): string | null {
  try {
    for (const tag of [...(navigator.languages ?? []), navigator.language]) {
      const region = new Intl.Locale(tag).region;
      if (region && /^[A-Z]{2}$/.test(region)) return region;
    }
  } catch { /* fall through to the timezone */ }
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone && ZONE_TO_COUNTRY[zone]) return ZONE_TO_COUNTRY[zone];
  } catch { /* nothing else to try */ }
  return null;
}
