/**
 * Genealogical dates are fuzzy. We accept forgiving human input
 * ("c. 1850", "1850s", "before 1900", "3/4/1850", "4 mars 1850",
 * "between 1850 and 1855", "1850-1855") and normalise it into the
 * canonical GEDCOM date grammar ("ABT 1850", "BET 1850 AND 1859"...),
 * which is what we store. Display & sorting derive from the canonical form.
 */
export type Qualifier = 'ABT' | 'CAL' | 'EST' | 'BEF' | 'AFT' | 'BET';

export interface DatePart { y: number; m?: number; d?: number }
export interface ParsedDate {
  q?: Qualifier;
  a: DatePart;
  b?: DatePart; // for BET ... AND ...
}

const GED_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Month names in a few common languages (prefix-matched, accent-insensitive).
const MONTH_WORDS: [string, number][] = [];
[
  ['january', 'jan', 'janvier', 'janv', 'enero', 'januar', 'gennaio', 'januari'],
  ['february', 'feb', 'fevrier', 'fev', 'febrero', 'februar', 'febbraio', 'februari'],
  ['march', 'mar', 'mars', 'marzo', 'marz', 'maart'],
  ['april', 'apr', 'avril', 'avr', 'abril', 'aprile'],
  ['may', 'mai', 'mayo', 'maggio', 'mei'],
  ['june', 'jun', 'juin', 'junio', 'juni', 'giugno'],
  ['july', 'jul', 'juillet', 'juil', 'julio', 'juli', 'luglio'],
  ['august', 'aug', 'aout', 'agosto', 'augustus'],
  ['september', 'sep', 'sept', 'septembre', 'septiembre', 'settembre'],
  ['october', 'oct', 'octobre', 'octubre', 'oktober', 'ottobre'],
  ['november', 'nov', 'novembre', 'noviembre'],
  ['december', 'dec', 'decembre', 'diciembre', 'dezember', 'dicembre'],
].forEach((words, i) => words.forEach((w) => MONTH_WORDS.push([w, i + 1])));
MONTH_WORDS.sort((a, b) => b[0].length - a[0].length);

const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function monthFromWord(w: string): number | undefined {
  const s = strip(w).replace(/\.$/, '');
  if (s.length < 3) return undefined;
  for (const [word, m] of MONTH_WORDS) if (word === s) return m;
  for (const [word, m] of MONTH_WORDS) if (word.startsWith(s)) return m;
  return undefined;
}

/** Preferred numeric order for ambiguous "3/4/1850" style dates. */
let numericOrder: 'DMY' | 'MDY' = (() => {
  try {
    const lang = typeof navigator !== 'undefined' ? navigator.language : 'en-GB';
    return /^en-(US|PH)|^en$/i.test(lang) ? 'MDY' : 'DMY';
  } catch { return 'DMY'; }
})();
export const setNumericDateOrder = (o: 'DMY' | 'MDY') => { numericOrder = o; };

const validDay = (y: number, m: number, d: number) => d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Parse one simple (non-range) date. */
function parseSimple(input: string): DatePart | null {
  const s = input.trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!s) return null;
  let m: RegExpMatchArray | null;
  // ISO yyyy, yyyy-mm, yyyy-mm-dd
  if ((m = s.match(/^(\d{3,4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/))) {
    const y = +m[1], mo = m[2] ? +m[2] : undefined, d = m[3] ? +m[3] : undefined;
    if (mo !== undefined && (mo < 1 || mo > 12)) return null;
    if (d !== undefined && !validDay(y, mo!, d)) return null;
    return { y, m: mo, d };
  }
  // numeric a/b/yyyy
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{3,4})$/))) {
    let a = +m[1], b = +m[2];
    const y = +m[3];
    let d: number, mo: number;
    if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else if (numericOrder === 'MDY') { mo = a; d = b; } else { d = a; mo = b; }
    if (mo < 1 || mo > 12 || !validDay(y, mo, d)) return null;
    return { y, m: mo, d };
  }
  // numeric mm/yyyy
  if ((m = s.match(/^(\d{1,2})[-/.](\d{3,4})$/))) {
    const mo = +m[1];
    if (mo < 1 || mo > 12) return null;
    return { y: +m[2], m: mo };
  }
  // word forms: "3 March 1850", "March 3 1850", "March 1850", "3rd of March 1850", "1er mars 1850"
  const tokens = s.split(' ').filter((t) => !/^(of|de|the|le)$/i.test(t));
  let y: number | undefined, mo: number | undefined, d: number | undefined;
  for (const t of tokens) {
    const num = t.match(/^(\d{1,4})(st|nd|rd|th|er|e)?\.?$/i);
    if (num) {
      const n = +num[1];
      if (num[1].length >= 3 && y === undefined) y = n;
      else if (num[1].length <= 2 && d === undefined && n >= 1 && n <= 31) d = n;
      else return null;
      continue;
    }
    const mm = monthFromWord(t);
    if (mm && mo === undefined) { mo = mm; continue; }
    return null;
  }
  if (y === undefined) return null;
  if (d !== undefined && mo === undefined) return null;
  if (d !== undefined && mo !== undefined && !validDay(y, mo, d)) return null;
  return { y, m: mo, d };
}

const qual = (words: string[]) =>
  new RegExp(`^(?:${words.sort((a, b) => b.length - a.length).map((w) => w.replace(/[.~<>?]/g, '\\$&')).join('|')})\\.?\\s*(?=\\d)`, 'i');
const QUAL_PATTERNS: [RegExp, Qualifier][] = [
  [qual(['abt', 'about', 'around', 'approx', 'approximately', 'circa', 'ca', 'c', '~', 'vers', 'env', 'environ', 'hacia', 'um']), 'ABT'],
  [qual(['cal', 'calc', 'calculated']), 'CAL'],
  [qual(['est', 'estimated']), 'EST'],
  [qual(['bef', 'before', '<', 'avant', 'antes de', 'vor']), 'BEF'],
  [qual(['aft', 'after', '>', 'apres', 'despues de', 'nach']), 'AFT'],
];

/** Parse free text into a structured date. Returns null if unrecognised. */
export function parseDate(input: string | undefined | null): ParsedDate | null {
  if (!input) return null;
  let s = strip(input.trim()).replace(/\s+/g, ' ');
  if (!s) return null;
  // GEDCOM / human ranges
  let m = s.match(/^(?:bet\.?|between|from|entre|de)\s+(.+?)\s+(?:and|&|to|et|a|y|-)\s+(.+)$/i);
  if (m) {
    const a = parseSimple(m[1]), b = parseSimple(m[2]);
    if (a && b) return orderRange(a, b);
    return null;
  }
  // "1850-1860", "1850 – 60"
  m = s.match(/^(\d{3,4})\s*[-–—]\s*(\d{2,4})$/);
  if (m) {
    const a = +m[1];
    let b = +m[2];
    if (m[2].length < m[1].length) b = +(m[1].slice(0, m[1].length - m[2].length) + m[2]);
    if (b > a) return { q: 'BET', a: { y: a }, b: { y: b } };
  }
  // decades "1850s"
  m = s.match(/^(?:the\s+)?(\d{3})0'?s$/);
  if (m) return { q: 'BET', a: { y: +(m[1] + '0') }, b: { y: +(m[1] + '9') } };
  // trailing "?" => about
  let q: Qualifier | undefined;
  if (/\?$/.test(s)) { q = 'ABT'; s = s.replace(/\?+$/, '').trim(); }
  for (const [re, qual] of QUAL_PATTERNS) {
    if (re.test(s)) { q = qual; s = s.replace(re, ''); break; }
  }
  const a = parseSimple(s);
  if (!a) return null;
  return { q, a };
}

function orderRange(a: DatePart, b: DatePart): ParsedDate {
  return partKey(a) <= partKey(b) ? { q: 'BET', a, b } : { q: 'BET', a: b, b: a };
}

const partKey = (p: DatePart) => p.y * 10000 + (p.m ?? 0) * 100 + (p.d ?? 0);

const gedPart = (p: DatePart) => [p.d, p.m ? GED_MONTHS[p.m - 1] : undefined, p.y].filter((x) => x !== undefined).join(' ');

/** Structured -> canonical GEDCOM date string. */
export function toGedcom(p: ParsedDate): string {
  if (p.q === 'BET' && p.b) return `BET ${gedPart(p.a)} AND ${gedPart(p.b)}`;
  return (p.q ? p.q + ' ' : '') + gedPart(p.a);
}

/**
 * Normalise arbitrary user input. Unparseable text is kept verbatim as a
 * GEDCOM date phrase "(text)" so nothing the user types is ever lost.
 */
export function normalizeDate(input: string | undefined): string | undefined {
  if (!input || !input.trim()) return undefined;
  const t = input.trim();
  if (/^\(.*\)$/.test(t)) return t;
  const p = parseDate(t);
  return p ? toGedcom(p) : `(${t})`;
}

/** Parse a canonical (or any) stored date. */
export function parseStored(stored: string | undefined): ParsedDate | null {
  if (!stored || /^\(.*\)$/.test(stored)) return null;
  return parseDate(stored);
}

// ---------------------------------------------------------------- localisation
type DateLocale = 'en' | 'fr' | 'es' | 'de';
let dl: DateLocale = 'en';
let months = SHORT_MONTHS;
const WORDS: Record<DateLocale, { abt: string; cal: string; bef: string; aft: string; short: string; born: string }> = {
  en: { abt: 'c.', cal: 'calc.', bef: 'before', aft: 'after', short: 'c.', born: 'b.' },
  fr: { abt: 'vers', cal: 'calc.', bef: 'avant', aft: 'après', short: 'v.', born: '°' },
  es: { abt: 'hacia', cal: 'calc.', bef: 'antes de', aft: 'después de', short: 'h.', born: 'n.' },
  de: { abt: 'um', cal: 'err.', bef: 'vor', aft: 'nach', short: 'ca.', born: '*' },
};
export function setDateLocale(l: string) {
  dl = (['en', 'fr', 'es', 'de'].includes(l) ? l : 'en') as DateLocale;
  try {
    const f = new Intl.DateTimeFormat(dl, { month: 'short', timeZone: 'UTC' });
    months = Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2000, i, 1))).replace(/\.$/, ''));
  } catch { months = SHORT_MONTHS; }
  if (dl === 'en') months = SHORT_MONTHS;
}
export const dateWords = () => WORDS[dl];

const humanPart = (p: DatePart) => [p.d, p.m ? months[p.m - 1] : undefined, p.y].filter((x) => x !== undefined).join(' ');

/** Friendly display: "c. 1850", "3 Mar 1850", "1850–1859", "before 1900". */
export function formatDate(stored: string | undefined): string {
  if (!stored) return '';
  if (/^\(.*\)$/.test(stored)) return stored.slice(1, -1);
  const p = parseDate(stored);
  if (!p) return stored;
  switch (p.q) {
    case 'ABT': case 'EST': return `${WORDS[dl].abt} ${humanPart(p.a)}`;
    case 'CAL': return `${WORDS[dl].cal} ${humanPart(p.a)}`;
    case 'BEF': return `${WORDS[dl].bef} ${humanPart(p.a)}`;
    case 'AFT': return `${WORDS[dl].aft} ${humanPart(p.a)}`;
    case 'BET': return p.b && !p.a.m && !p.b.m ? `${p.a.y}–${p.b.y}` : `${humanPart(p.a)} – ${humanPart(p.b!)}`;
    default: return humanPart(p.a);
  }
}

/** Short year form for compact cards: "c.1850", "<1900", "1850". */
export function formatYear(stored: string | undefined): string {
  if (!stored) return '';
  const p = parseStored(stored);
  if (!p) return /^\(.*\)$/.test(stored) ? '?' : '';
  switch (p.q) {
    case 'ABT': case 'EST': case 'CAL': return `${WORDS[dl].short}${dl === 'en' ? '' : ' '}${p.a.y}`;
    case 'BEF': return `<${p.a.y}`;
    case 'AFT': return `>${p.a.y}`;
    case 'BET': return `${WORDS[dl].short}${dl === 'en' ? '' : ' '}${Math.round((p.a.y + p.b!.y) / 2)}`;
    default: return String(p.a.y);
  }
}

/**
 * Approximate fractional year used for sorting and sanity checks.
 * Returns {min, max, mid} bounds so checks can be tolerant of fuzziness.
 */
export function dateRange(stored: string | undefined): { min: number; max: number; mid: number } | null {
  const p = parseStored(stored);
  if (!p) return null;
  const lo = (d: DatePart) => d.y + ((d.m ?? 1) - 1) / 12 + ((d.d ?? 1) - 1) / 365;
  const hi = (d: DatePart) => lo(d) + (d.d ? 1 / 365 : d.m ? 1 / 12 : 1) - 1e-6;
  let min = lo(p.a), max = hi(p.a);
  switch (p.q) {
    case 'ABT': case 'EST': case 'CAL': min -= 5; max += 5; break;
    case 'BEF': min = max - 30; break;
    case 'AFT': max = min + 30; break;
    case 'BET': max = hi(p.b!); break;
  }
  const mid = p.q === 'BEF' ? lo(p.a) - 1 : p.q === 'AFT' ? hi(p.a) + 1 : (lo(p.a) + (p.q === 'BET' ? hi(p.b!) : lo(p.a))) / 2;
  return { min, max, mid };
}

export const sortKey = (stored: string | undefined): number => dateRange(stored)?.mid ?? Number.POSITIVE_INFINITY;

/** Age in whole years between two stored dates when both are reasonably precise. */
export function ageBetween(from: string | undefined, to: string | undefined): number | null {
  const a = dateRange(from), b = dateRange(to);
  if (!a || !b) return null;
  const age = Math.floor(b.mid - a.mid + 1e-9);
  return age >= 0 && age < 130 ? age : null;
}
