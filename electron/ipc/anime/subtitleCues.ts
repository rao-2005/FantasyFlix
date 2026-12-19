export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  settings?: string;
}

const cueTime = '(?:\\d+:)?\\d{2}:\\d{2}[.,]\\d{3}';
const cueLine = new RegExp('^\\s*(' + cueTime + ')\\s*-->\\s*(' + cueTime + ')(?:[ \\t]+(.*))?$');
const coordinate = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const drawingLine = new RegExp('^[mn]\\s+' + coordinate + '\\s+' + coordinate
  + '(?:\\s+(?:[mnlbspc]|' + coordinate + '))*$', 'i');
const thumbnail = /(?:\.(?:webp|jpe?g|png)#xywh=|#xywh=\d+,\d+,\d+,\d+)/i;

export function subtitleSeconds(timestamp: string): number {
  return timestamp.replace(',', '.').split(':').reduce((time, part) => time * 60 + Number(part), 0);
}

export function isForcedSubtitle(label: string): boolean {
  return /\bforced\b|(?:signs|songs)\s*(?:[&+/]|and)\s*(?:signs|songs)/i.test(label);
}

export function isClosedCaption(label: string): boolean {
  return /\b(?:cc|sdh|closed captions?)\b/i.test(label);
}

export function subtitleLabel(label: string, cues: SubtitleCue[]): string {
  if (isClosedCaption(label) || isForcedSubtitle(label)) return label;
  const soundDescriptions = new Set<string>();
  for (const cue of cues) {
    const text = cue.text.replace(/<[^>]+>/g, '').trim();
    if (/^\[[^\]\n]*\p{L}[^\]\n]*\]$/u.test(text)) soundDescriptions.add(text);
    if (soundDescriptions.size >= 3) return label + ' (CC)';
  }
  return label;
}

export function readableSubtitleText(raw: string): string {
  let drawing = false;
  const text = raw.replace(/\{\\[^}]*\}|[^{]+|\{/g, (part) => {
    if (part.startsWith('{\\')) {
      for (const mode of part.matchAll(/\\p(\d+)\b/gi)) {
        drawing = Number(mode[1]) > 0;
      }
      return '';
    }
    return drawing ? '' : part;
  });

  const lines = text.replace(/\\[Nn]|<br\s*\/?>/gi, '\n').replace(/\\h/g, '\u00a0').split('\n');
  return lines.filter((line) => {
    const plain = line.replace(/<[^>]*>|&(?:nbsp|lrm|rlm);|[\u200b-\u200f\uFEFF]/gi, '').trim();
    return plain && !drawingLine.test(plain) && !thumbnail.test(plain);
  }).join('\n').replace(/<[^>\n]*>|[<>]/g, (token) => {
    if (/^<\/?(?:b|i|u|em|ruby|rt)>$/i.test(token)) {
      return token.toLowerCase().replace('em>', 'i>');
    }
    if (token === '<') return '&lt;';
    if (token === '>') return '&gt;';
    return '';
  }).trim();
}

function assCues(content: string): SubtitleCue[] {
  const startOfEvents = /^\[Events\][ \t]*$/im.exec(content);
  if (!startOfEvents) return [];
  const events = content.slice(startOfEvents.index + startOfEvents[0].length).split(/^\[/m, 1)[0];
  let columns = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  const cues: SubtitleCue[] = [];
  for (const line of events.split('\n')) {
    const format = /^Format:\s*(.+)$/i.exec(line)?.[1];
    if (format) columns = format.toLowerCase().split(',').map(column => column.trim());
    const dialogue = /^Dialogue:\s*(.*)$/i.exec(line)?.[1];
    const textColumn = columns.indexOf('text');
    if (!dialogue || textColumn < 0) continue;
    const fields = dialogue.split(',');
    const start = subtitleSeconds(fields[columns.indexOf('start')] ?? 'NaN');
    const end = subtitleSeconds(fields[columns.indexOf('end')] ?? 'NaN');
    const text = readableSubtitleText(fields.slice(textColumn).join(','));
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) {
      cues.push({ start, end, text });
    }
  }
  return cues;
}

export function parseSubtitleCues(raw: string): SubtitleCue[] {
  const content = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (/^(?:<!doctype|<html|<head|<body|\{)|thumbnail\s+vtt\s+file/i.test(content)) return [];
  const cues = /^\[Script Info\]/im.test(content) ? assCues(content) : content.split(/\n[ \t]*\n/).flatMap((block) => {
    const lines = block.split('\n');
    if (/^(?:STYLE|REGION|NOTE)(?:\s|$)/.test(lines[0])) return [];
    const index = lines.findIndex(line => cueLine.test(line));
    if (index < 0) return [];
    const match = cueLine.exec(lines[index])!;
    const start = subtitleSeconds(match[1]);
    const end = subtitleSeconds(match[2]);
    const text = readableSubtitleText(lines.slice(index + 1).join('\n'));
    return Number.isFinite(end) && end > start && text ? [{ start, end, text, settings: match[3] }] : [];
  });
  return cues.sort((a, b) => a.start - b.start);
}

function vttTimestamp(time: number): string {
  const millis = Math.round(time * 1000);
  const hours = String(Math.floor(millis / 3_600_000)).padStart(2, '0');
  const minutes = String(Math.floor(millis / 60_000) % 60).padStart(2, '0');
  const seconds = String(Math.floor(millis / 1000) % 60).padStart(2, '0');
  return hours + ':' + minutes + ':' + seconds + '.' + String(millis % 1000).padStart(3, '0');
}

export function formatVttCue(cue: SubtitleCue): string {
  const settings = cue.settings ? ' ' + cue.settings : '';
  return vttTimestamp(cue.start) + ' --> ' + vttTimestamp(cue.end) + settings + '\n' + cue.text;
}
