// Names for the audio tracks of an HLS master, shared by the extractor, the player and downloads so
// the same track is called the same thing everywhere.

function languageName(code?: string): string {
  if (!code || /^(und|mul|zxx|mis)$/i.test(code)) return '';
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || '';
    return name.toLowerCase() === code.toLowerCase() ? '' : name;
  } catch {
    return '';
  }
}

/**
 * The label for one track. Servers often name a track after the studio that dubbed it ("SET Russia"),
 * so the language is put in front: "Russian (SET Russia)". Names that already say it stay as they are,
 * and names in another script are replaced ("Английский" becomes "English").
 */
export function audioTrackLabel(name?: string, code?: string): string {
  const language = languageName(code);
  const own = (name || '').trim();
  if (!language) return own || code || '';
  if (!own || own.toLowerCase() === code?.toLowerCase()) return language;
  const base = language.split(' ')[0];
  if (own.toLowerCase().includes(base.toLowerCase())) return own;
  const nativeName = (() => {
    try { return new Intl.DisplayNames([code!], { type: 'language' }).of(code!)?.split(' ')[0].toLowerCase() || ''; } catch { return ''; }
  })();
  if (nativeName && own.toLowerCase().includes(nativeName) && !/[^\u0000-\u024f]/.test(own)) return own;
  // A name in another script is only the language again or a studio nobody here can read.
  if (/[^\u0000-\u024f]/.test(own)) return language;
  return `${language} (${own})`;
}
