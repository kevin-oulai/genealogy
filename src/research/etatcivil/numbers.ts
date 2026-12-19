/**
 * Numbers and dates as French civil registers write them: in words
 * ("l'an mil huit cent quatre-vingt-dix, le vingt-trois novembre"), in
 * figures, in the abbreviated months of parish registers ("7bre" = September)
 * and in the French Republican calendar ("le quinze brumaire an trois").
 *
 * Every function works on *aligned lower-case* text: same length as the
 * original, accents removed, so a match can be mapped back to the original
 * spelling and capitalisation.
 */

/** Lower-case, accent-free copy of `s` with exactly the same length (indices map 1:1). */
export function aligned(s: string): string {
  let out = '';
  for (const ch of s) {
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    // characters whose lower-case form changes length (rare) are kept as one char
    out += base.length === ch.length ? base : base.length > ch.length ? base.slice(0, ch.length) : base.padEnd(ch.length, ' ');
  }
  return out;
}

const NUM: Record<string, number> = {
  un: 1, une: 1, premier: 1, premiere: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9,
  dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
  vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, octante: 80, huitante: 80, nonante: 90,
  cent: 100, cents: 100, mil: 1000, mille: 1000,
};
const WORDS = Object.keys(NUM).sort((a, b) => b.length - a.length).join('|');
/** A number written in figures or words ("1890", "1er", "quatre-vingt-dix", "vingt et un"). */
export const NUMPH = `(?:\\d{1,4}(?:er|e)?|(?:${WORDS})(?:(?:[\\s-]+et[\\s-]+|[\\s-]+)(?:${WORDS}))*)`;

/** Value of a number phrase matched by NUMPH. */
export function numberValue(phrase: string): number {
  const p = phrase.trim();
  const fig = /^(\d{1,4})(?:er|e)?$/.exec(p);
  if (fig) return +fig[1];
  let total = 0, cur = 0, prev = '';
  for (const w of p.split(/[\s-]+/)) {
    if (w === 'et' || !(w in NUM)) continue;
    const v = NUM[w];
    if (v === 1000) { total += (cur || 1) * 1000; cur = 0; }
    else if (v === 100) cur = (cur || 1) * 100;
    else if (v === 20 && prev === 'quatre') cur += 80 - 4; // quatre-vingt(s)
    else cur += v;
    prev = w;
  }
  return total + cur;
}

const MONTHS: [string, number][] = [
  ['janvier', 1], ['fevrier', 2], ['mars', 3], ['avril', 4], ['mai', 5], ['juin', 6], ['juillet', 7], ['aout', 8],
  ['septembre', 9], ['octobre', 10], ['novembre', 11], ['decembre', 12],
  // parish-register abbreviations
  ['7bre', 9], ['8bre', 10], ['9bre', 11], ['xbre', 12], ['10bre', 12], ['janv', 1], ['fevr', 2],
];
const REP_MONTHS = ['vendemiaire', 'brumaire', 'frimaire', 'nivose', 'pluviose', 'ventose', 'germinal', 'floreal', 'prairial', 'messidor', 'thermidor', 'fructidor'];
const MONTH_ALT = MONTHS.map(([m]) => m).sort((a, b) => b.length - a.length).join('|');
const REP_ALT = REP_MONTHS.join('|');

/**
 * 1 Vendémiaire of each Republican year (the calendar was used for civil
 * registration from late 1793 to 31 December 1805, i.e. 10 Nivôse XIV).
 * Leap years (sextiles) make the start drift between 22 and 24 September.
 */
const REP_START: Record<number, [number, number, number]> = {
  1: [1792, 9, 22], 2: [1793, 9, 22], 3: [1794, 9, 22], 4: [1795, 9, 23], 5: [1796, 9, 22], 6: [1797, 9, 22], 7: [1798, 9, 22],
  8: [1799, 9, 23], 9: [1800, 9, 23], 10: [1801, 9, 23], 11: [1802, 9, 23], 12: [1803, 9, 24], 13: [1804, 9, 23], 14: [1805, 9, 23],
};
export function romanValue(r: string): number {
  const v: Record<string, number> = { i: 1, v: 5, x: 10, l: 50 };
  let n = 0;
  for (let i = 0; i < r.length; i++) { const a = v[r[i]] ?? 0, b = v[r[i + 1]] ?? 0; n += a < b ? -a : a; }
  return n;
}
/** Gregorian date of a Republican calendar date (month 13 = complementary days). */
export function fromRepublican(year: number, month: number, day: number): { y: number; m: number; d: number } | null {
  const s = REP_START[year];
  if (!s || month < 1 || month > 13 || day < 1 || day > 30) return null;
  const t = Date.UTC(s[0], s[1] - 1, s[2]) + ((month - 1) * 30 + (day - 1)) * 86400e3;
  const dt = new Date(t);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

export interface DateMention {
  start: number;
  end: number;
  y?: number;
  m?: number;
  d?: number;
  /** Written in the Republican calendar (already converted). */
  republican?: boolean;
  /** "de ce mois", "du courant": month (and year) of the act; -1 = previous month. */
  relMonth?: number;
  /** "hier", "avant-hier", "ce jour": days relative to the act date. */
  relDay?: number;
  /** A bare "l'an …" year (no day). */
  yearOnly?: boolean;
}

const YEAR_TAIL = `(?:\\s*,?\\s*(?:de\\s+)?(?:l'an(?:nee)?\\s+|an\\s+)?(?:de\\s+grace\\s+)?(?:(${NUMPH})|\\b([ivxl]{1,5})\\b))?`;
const DAY_MONTH = new RegExp(`\\b(${NUMPH})\\s+(?:jours?\\s+)?(?:du\\s+mois\\s+(?:de\\s+|d')|de\\s+|d')?(${MONTH_ALT}|${REP_ALT})\\b${YEAR_TAIL}`, 'g');
const YEAR_HEAD = new RegExp(`\\bl'an(?:nee)?\\s+(?:de\\s+grace\\s+)?(?:(${NUMPH})|\\b([ivxl]{1,5})\\b)`, 'g');
const REL_MONTH = new RegExp(`\\b(${NUMPH})\\s+(?:de\\s+ce\\s+mois|du\\s+(?:present\\s+)?mois(?!\\s+d)|du\\s+courant|courant|(du\\s+mois\\s+(?:dernier|passe|precedent)))\\b`, 'g');
const REL_DAY = /\b(avant[\s-]hier|hier|aujourd'hui|ce\s+jourd'hui|ce\s+jour)\b/g;
const FIGURES = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g;

/** Every date written in the text (lower-case aligned), in text order, years still unresolved where omitted. */
export function findDates(low: string): DateMention[] {
  const out: DateMention[] = [];
  const taken = (s: number, e: number) => out.some((o) => s < o.end && e > o.start);
  for (const m of low.matchAll(DAY_MONTH)) {
    const d = numberValue(m[1]);
    const mw = m[2];
    const rep = REP_MONTHS.indexOf(mw);
    let y: number | undefined = m[3] ? numberValue(m[3]) : m[4] ? romanValue(m[4]) : undefined;
    let end = m.index! + m[0].length;
    if (rep >= 0) {
      if (y === undefined || y < 1 || y > 14) { out.push({ start: m.index!, end: m.index! + m[0].length - (m[3] ?? m[4] ?? '').length, d, m: rep + 1, republican: true }); continue; }
      const g = fromRepublican(y, rep + 1, d);
      if (g) out.push({ start: m.index!, end, ...g, republican: true });
      continue;
    }
    if (d < 1 || d > 31) continue;
    const mo = MONTHS.find(([w]) => w === mw)![1];
    if (y !== undefined && (y < 1500 || y > 2100)) { // not a year: keep the day and month only
      end = m.index! + m[0].length - (m[3] ?? m[4] ?? '').length;
      y = undefined;
    }
    out.push({ start: m.index!, end, d, m: mo, y });
  }
  for (const m of low.matchAll(FIGURES)) {
    if (taken(m.index!, m.index! + m[0].length)) continue;
    const d = +m[1], mo = +m[2], y = +m[3];
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) out.push({ start: m.index!, end: m.index! + m[0].length, d, m: mo, y });
  }
  for (const m of low.matchAll(REL_MONTH)) {
    if (taken(m.index!, m.index! + m[0].length)) continue;
    const d = numberValue(m[1]);
    if (d >= 1 && d <= 31) out.push({ start: m.index!, end: m.index! + m[0].length, d, relMonth: m[2] ? -1 : 0 });
  }
  for (const m of low.matchAll(REL_DAY)) {
    if (taken(m.index!, m.index! + m[0].length)) continue;
    const w = m[1].replace(/\s+/g, ' ');
    out.push({ start: m.index!, end: m.index! + m[0].length, relDay: w.startsWith('avant') ? -2 : w === 'hier' ? -1 : 0 });
  }
  for (const m of low.matchAll(YEAR_HEAD)) {
    if (taken(m.index!, m.index! + m[0].length)) continue;
    const y = m[1] ? numberValue(m[1]) : romanValue(m[2]);
    if (y >= 1 && y <= 14) out.push({ start: m.index!, end: m.index! + m[0].length, y, yearOnly: true, republican: true });
    else if (y >= 1500 && y <= 2100) out.push({ start: m.index!, end: m.index! + m[0].length, y, yearOnly: true });
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Give every day/month mention its year: the nearest year written before it
 * (an "l'an …" header or a full date), else the act's year. Republican
 * day/month mentions take the Republican year in force.
 */
export function resolveYears(ds: DateMention[]) {
  let lastY: number | undefined, lastRep: number | undefined;
  for (const d of ds) {
    if (d.yearOnly) { if (d.republican) lastRep = d.y; else lastY = d.y; continue; }
    if (d.republican && d.y === undefined && d.m !== undefined && d.d !== undefined && lastRep !== undefined) {
      const g = fromRepublican(lastRep, d.m, d.d);
      if (g) Object.assign(d, g);
      continue;
    }
    if (d.y !== undefined) { if (!d.republican) lastY = d.y; continue; }
    if (d.m !== undefined && lastY !== undefined && !d.republican) d.y = lastY;
  }
  // a header year written after the date ("le dix mai, l'an mil huit cent…" is rare) or none at all: borrow the first known year
  const first = ds.find((d) => d.y !== undefined && !d.yearOnly)?.y ?? ds.find((d) => d.yearOnly && !d.republican)?.y;
  for (const d of ds) if (!d.yearOnly && d.m !== undefined && d.y === undefined && !d.republican && first !== undefined) d.y = first;
}

const GED = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const ged = (d: { y?: number; m?: number; d?: number }): string | undefined =>
  d.y === undefined ? undefined : d.m === undefined ? String(d.y) : d.d === undefined ? `${GED[d.m - 1]} ${d.y}` : `${d.d} ${GED[d.m - 1]} ${d.y}`;

/** Shift a full date by whole days. */
export function addDays(x: { y: number; m: number; d: number }, n: number) {
  const t = new Date(Date.UTC(x.y, x.m - 1, x.d) + n * 86400e3);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
