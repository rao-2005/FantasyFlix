// Names for the audio tracks of an HLS master, shared by the player, the download picker and the
// downloader so the same track is called the same thing everywhere. Port of desktop's
// src/utils/audioTrackLabel.ts.
import { canonAudioLang } from './hlsDownload';

/** English name of a language code. Hermes builds without Intl.DisplayNames use the alias table. */
function languageName(code?: string): string {
  if (!code || /^(und|mul|zxx|mis)$/i.test(code)) return '';
  try {
    if (typeof Intl !== 'undefined' && typeof (Intl as any).DisplayNames === 'function') {
      const name: string = new (Intl as any).DisplayNames(['en'], { type: 'language' }).of(code) || '';
      return name.toLowerCase() === code.toLowerCase() ? '' : name;
    }
  } catch { /* fall back to the table */ }
  const canon = canonAudioLang(code);
  if (!canon || canon === code.toLowerCase() || !/^[a-z ]+$/.test(canon)) return '';
  return canon.replace(/\b\w/g, (c) => c.toUpperCase());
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
  // A name in another script is only the language again or a studio nobody here can read.
  if (/[^\u0000-\u024f]/.test(own)) return language;
  return `${language} (${own})`;
}
