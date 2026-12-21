/**
 * Probabilistic record linkage (Fellegi & Sunter, 1969).
 *
 * Each field comparison falls into an agreement level, and each level
 * contributes log2(m/u): m = P(level | same person), u = P(level | different
 * people). Summing the weights gives the log-likelihood ratio of "match";
 * combined with a prior it yields a calibrated probability, and every
 * contribution is kept as human-readable evidence.
 *
 * Name comparison is multilingual: accent folding, a cross-language given
 * name equivalence table (Jean = John = Johann = Juan = Jan …), a
 * consonant-skeleton phonetic key tuned for Western European spelling
 * variation (Dupont/Dupond, Meyer/Mayer/Maier) and Jaro–Winkler similarity.
 */
import { dateRange } from '../model/dates';
import type { Sex } from '../model/types';
import { distanceKm, peekGeo } from './geo';
import { fold } from './text';

export { fold };

// ---------------------------------------------------------------- Jaro–Winkler
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false), bm = new Array(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (!bm[j] && a[i] === b[j]) { am[i] = bm[j] = true; m++; break; }
    }
  }
  if (!m) return 0;
  let k = 0, tr = 0;
  for (let i = 0; i < a.length; i++) if (am[i]) { while (!bm[k]) k++; if (a[i] !== b[k]) tr++; k++; }
  const jaro = (m / a.length + m / b.length + (m - tr / 2) / m) / 3;
  let l = 0;
  while (l < 4 && a[l] === b[l]) l++;
  return jaro + l * 0.1 * (1 - jaro);
}

// ---------------------------------------------------------------- phonetics
/**
 * Consonant-skeleton key: normalises common orthographic variation in
 * French, English, German, Dutch, Spanish and Italian names, then keeps the
 * first sound and the consonant sequence.
 */
export function phoneticKey(name: string): string {
  let s = fold(name).replace(/[\s'-]/g, '');
  if (!s) return '';
  const rules: [RegExp, string][] = [
    [/^(van|von|de|du|del|della|di|le|la|mac|mc|o)(?=[a-z]{3})/, ''], // particles
    [/tsch|tch/g, 'c'], [/sch/g, 's'], [/ch/g, 's'], [/ph/g, 'f'], [/th/g, 't'], [/ck/g, 'k'], [/qu/g, 'k'], [/q/g, 'k'],
    [/c(?=[eiy])/g, 's'], [/c/g, 'k'], [/g(?=[eiy])/g, 'j'], [/gu(?=[eiy])/g, 'g'], [/gn/g, 'n'], [/x/g, 'ks'],
    [/dt$/, 't'], [/tz/g, 's'], [/z/g, 's'], [/w/g, 'v'], [/y/g, 'i'], [/ij/g, 'i'], [/h/g, ''],
    [/(eau|au|ou|oo|o)/g, 'o'], [/(ei|ey|ai|ay|ae|e)/g, 'e'],
    [/([a-z])\1+/g, '$1'],
    [/(?<=.{3})(e|s|t|x|d|z)$/, ''], [/(?<=.{3})(e|s|t|x|d|z)$/, ''], // silent finals (Dupont, Dubois)
    [/^[aeiou]/, 'a'],
  ];
  for (const [re, rep] of rules) s = s.replace(re, rep);
  return s[0] + s.slice(1).replace(/[aeiou]/g, '');
}

// ---------------------------------------------------------------- given-name equivalence
const GROUPS = [
  'john jean johann johannes juan jan jo hans giovanni joao ivan sean ian jens joannes yann jehan',
  'mary marie maria mariа mia maryse marija mari miriam',
  'joseph josef jose giuseppe jozef josep jos sepp',
  'peter pierre pedro pietro piet pieter petrus per petr',
  'paul paulus pablo paolo pal pavel',
  'james jacques jacob jakob jacobus diego giacomo santiago jaime jim jacqueline',
  'william guillaume wilhelm willem guillermo guglielmo bill will',
  'henry henri heinrich hendrik enrique enrico harry hein',
  'charles karl carl carlos carlo karel charlie',
  'louis ludwig luis luigi lodewijk lewis ludovic ludovicus',
  'francis francois franz francisco francesco frans frank',
  'frances francoise franziska francisca francesca',
  'anthony antoine anton antonio antonius toni',
  'catherine katharina catalina caterina catharina katrien kate katie kathryn catherina',
  'elizabeth elisabeth isabel isabelle elisa elise lisa elsa isabella betty',
  'margaret marguerite margarete margarita margherita margaretha greta marga',
  'anne anna ana annie hannah ann',
  'michael michel miguel michele michiel michal mikhail',
  'george georges georg jorge giorgio joris',
  'stephen etienne stefan esteban stefano stephan steven',
  'andrew andre andreas andres andrea andries',
  'thomas tomas tommaso thomasz tom',
  'nicholas nicolas nikolaus nicolas nicola klaas niels',
  'philip philippe philipp felipe filippo filip',
  'matthew mathieu matthias mateo matteo mattheus matias',
  'martin martijn martino martinus',
  'jane jeanne johanna juana giovanna jeannette janne jana',
  'louise luise luisa louisa',
  'joan jeanne juana',
  'helen helene helena elena hélène ellen',
  'susan suzanne susanne susana susanna',
  'teresa therese theresia thérèse tereza',
  'rose rosa rosalie',
  'edward edouard eduard eduardo edoardo ted',
  'robert roberto rupert bob',
  'richard ricardo riccardo rick',
  'albert alberto albrecht',
  'frederick frederic friedrich federico frits fritz',
  'gregory gregoire gregor gregorio',
  'lawrence laurent lorenz lorenzo laurens',
  'vincent vincenzo vicente',
  'julia julie giulia',
  'julian julien julius julio giulio jules',
  'eva eve ève',
  'agnes ines agnese',
  'christopher christophe christoph cristobal cristoforo',
  'christine christina cristina kristina',
  'sophie sophia sofia sofie',
  'emily emilie emilia',
  'caroline carolina karoline',
  'clare claire clara chiara klara',
  'dorothy dorothea dorothee',
  'barbara barbe',
  'magdalena madeleine magdalene maddalena',
  'adam adamo',
  'benedict benoit benedikt benito benedetto',
  'bernard bernhard bernardo',
  'hugh hugues hugo ugo',
  'victor viktor vittorio',
];
const groupOf = new Map<string, number>();
GROUPS.forEach((g, i) => g.split(' ').forEach((n) => groupOf.set(fold(n), i)));
export const sameGivenName = (a: string, b: string) => {
  const ga = groupOf.get(a), gb = groupOf.get(b);
  return ga !== undefined && ga === gb;
};

export type Level = 'exact' | 'equivalent' | 'phonetic' | 'similar' | 'initial' | 'different' | 'missing';

/**
 * The most frequent given names (any language, folded). In Fellegi–Sunter
 * terms agreement on a common value is weaker evidence: u = its frequency.
 */
const COMMON = new Set('jean marie pierre joseph louis francois jeanne anne marguerite charles henri jacques paul andre rene louise john william mary james george thomas elizabeth sarah margaret henry robert johann maria anna johannes jan pieter cornelis hendrik juan jose antonio manuel francisco carmen giuseppe giovanni'.split(' '));
export const isCommonGiven = (g: string) => COMMON.has(fold(g).split(/[\s-]+/)[0] ?? '');

/** Compare two given-name strings (multi-token, order-insensitive, middle names allowed). */
export function compareGiven(a: string, b: string): Level {
  const A = fold(a).split(/[\s-]+/).filter(Boolean), Bt = fold(b).split(/[\s-]+/).filter(Boolean);
  if (!A.length || !Bt.length) return 'missing';
  let best: Level = 'different';
  const rank: Level[] = ['exact', 'equivalent', 'phonetic', 'similar', 'initial', 'different'];
  const better = (l: Level) => { if (rank.indexOf(l) < rank.indexOf(best)) best = l; };
  for (const x of A) for (const y of Bt) {
    if (x === y) better('exact');
    else if (sameGivenName(x, y)) better('equivalent');
    else if (x.length > 1 && y.length > 1 && phoneticKey(x) === phoneticKey(y)) better('phonetic');
    else if (jaroWinkler(x, y) >= 0.9) better('similar');
    else if ((x.length === 1 || y.length === 1) && x[0] === y[0]) better('initial');
  }
  return best;
}

export function compareSurname(a: string, b: string): Level {
  const x = fold(a).replace(/\s+/g, ' '), y = fold(b).replace(/\s+/g, ' ');
  if (!x || !y) return 'missing';
  if (x === y) return 'exact';
  const strip = (s: string) => s.replace(/^(van der|van den|van de|van|von|de la|de|du|del|della|di|le|la|d')\s*/, '');
  if (strip(x) === strip(y)) return 'equivalent';
  // compound / double surnames: share a whole token
  const tx = x.split(/[\s-]+/), ty = y.split(/[\s-]+/);
  if (tx.some((t) => t.length > 2 && ty.includes(t))) return 'equivalent';
  // compare without particles: "de Grave" and "de Gaulle" share only their "de "
  const sx = strip(x).replace(/\s+/g, ''), sy = strip(y).replace(/\s+/g, '');
  const kx = phoneticKey(sx), ky = phoneticKey(sy);
  // a 1–2 consonant key (Galle/Gaulle → "gl") carries little information: only "similar"
  if (kx === ky) return kx.length > 2 ? 'phonetic' : jaroWinkler(sx, sy) >= 0.85 ? 'similar' : 'different';
  if (jaroWinkler(sx, sy) >= 0.88) return 'similar';
  return 'different';
}

// ---------------------------------------------------------------- weights (log2 m/u)
const W = {
  surname: { exact: 5.5, equivalent: 4.5, phonetic: 3.5, similar: 2, initial: 0, different: -5, missing: 0 },
  given: { exact: 6, equivalent: 5, phonetic: 4, similar: 2.5, initial: 1, different: -6, missing: 0 },
  year: { 0: 3.5, 1: 2.8, 2: 2, 5: 1, 10: -1.5, far: -7 },
  place: { agree: 2.5, near: 1.8, region: 0.5, partial: 1, disagree: -0.5, mid: -2, far: -3, country: -3 },
  sex: { agree: 0.3, disagree: -8 },
  relative: { agree: 4, weak: 1.5, disagree: -3 },
};
/** Prior log-odds that a returned search hit is the right person. */
export const PRIOR = -8;

export interface Person4Match {
  given: string;
  surname: string;
  sex?: Sex;
  /** Canonical date OR an explicit [from, to] window (e.g. from estimates). */
  birth?: string | { from: number; to: number; est?: number };
  death?: string | { from: number; to: number; est?: number };
  birthPlace?: string;
  deathPlace?: string;
  father?: { given: string; surname: string };
  mother?: { given: string; surname: string };
  spouses?: { given: string; surname: string }[];
  /** Alternative surnames to try (e.g. married name). */
  altSurnames?: string[];
}

/** `detail` is English; `key` + `vars` let the UI translate it. */
export interface Evidence { field: string; detail: string; weight: number; key: string; vars: Record<string, string | number> }
export const E = (field: string, weight: number, key: string, vars: Record<string, string | number> = {}): Evidence =>
  ({ field, weight, key, vars, detail: key.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) });
export interface MatchResult { score: number; probability: number; evidence: Evidence[] }

const interval = (d: Person4Match['birth']) => {
  if (!d) return null;
  if (typeof d === 'string') { const r = dateRange(d); return r ? { from: r.min, to: r.max, mid: r.mid } : null; }
  return { from: d.from, to: d.to, mid: d.est ?? (d.from + d.to) / 2 };
};

function compareYears(a: Person4Match['birth'], b: Person4Match['birth']): { w: number; key: string; vars: Record<string, number> } | null {
  const x = interval(a), y = interval(b);
  if (!x || !y) return null;
  // distance between intervals (0 when they overlap)
  const gap = Math.max(0, x.from - y.to, y.from - x.to);
  const diff = gap === 0 ? Math.min(Math.abs(x.mid - y.mid), 1) : gap;
  // the calendar year shown: a date within one year is that year (9 Sep 1894 is "1894", not its rounded decimal)
  const y1 = y.to - y.from <= 1 && Math.floor(y.from) === Math.floor(y.to - 1e-9) ? Math.floor(y.from) : Math.round(y.mid);
  // How surprising is agreement for a non-match? u ≈ (width of both windows) / ~30-year spread of hits.
  // "ABT 1890" (11 years wide) agreeing with 1893 is much weaker evidence than two exact years agreeing,
  // so the precision weight caps every agreement level.
  const u = Math.min(0.95, Math.max(0.02, ((x.to - x.from) + (y.to - y.from) + 0.2) / 30));
  const cap = Math.max(0.3, Math.min(W.year[0], Math.log2(0.95 / u)));
  if (gap === 0) return { w: cap, key: '{year} agrees', vars: { year: y1 } };
  if (diff < 1) return { w: Math.min(cap * 0.85, W.year[0]), key: '{year} agrees', vars: { year: y1 } };
  if (diff <= 1.5) return { w: Math.min(cap * 0.8, W.year[1]), key: '{year}, within a year', vars: { year: y1 } };
  if (diff <= 2.5) return { w: Math.min(cap * 0.6, W.year[2]), key: '{year}, within {count} years', vars: { year: y1, count: 2 } };
  if (diff <= 5) return { w: Math.min(cap * 0.3, W.year[5]), key: '{year}, within {count} years', vars: { year: y1, count: 5 } };
  return { w: diff <= 10 ? W.year[10] : W.year.far, key: '{year}, {count} years off', vars: { year: y1, count: Math.round(diff) } };
}

const placeTokens = (p?: string) => new Set(fold(p ?? '').split(/[\s,]+/).filter((t) => t.length > 2));
/**
 * Place agreement. With coordinates (cached geocodes or source-provided) the
 * weight follows distance — neighbouring communes agree, a namesake town
 * 600 km away does not; otherwise fall back to comparing words.
 */
export function comparePlace(a?: string, b?: string): { w: number; key: string; vars: Record<string, string | number> } | null {
  if (!a || !b) return null;
  const A = placeTokens(a), B = placeTokens(b);
  if (!A.size || !B.size) return null;
  const name = b.split(',')[0].trim();
  const firstA = fold(a.split(',')[0]), firstB = fold(b.split(',')[0]);
  const ga = peekGeo(a), gb = peekGeo(b);
  if (ga && gb) {
    const km = distanceKm(ga, gb);
    const loose = ga.approx || gb.approx;
    if (firstA === firstB && (km < 30 || loose)) return { w: W.place.agree, key: '{place} agrees', vars: { place: name } };
    if (km < (loose ? 40 : 4)) return { w: loose ? W.place.near : W.place.agree, key: '{place} agrees', vars: { place: name } };
    const k = Math.round(km);
    if (km < 25) return { w: W.place.near, key: '{place}, {km} km away', vars: { place: name, km: k } };
    if (km < 80) return { w: W.place.region, key: '{place}, {km} km away', vars: { place: name, km: k } };
    if (ga.cc && gb.cc && ga.cc !== gb.cc && !loose) return { w: W.place.country, key: '{place}, another country', vars: { place: name } };
    // both places located precisely and far apart: a real disagreement (registers rarely get the town wrong)
    if (loose) return { w: W.place.disagree, key: '{place}, {km} km away', vars: { place: name, km: k } };
    if (km < 300) return { w: W.place.mid, key: '{place}, {km} km away', vars: { place: name, km: k } };
    return { w: W.place.far, key: '{place}, {km} km away', vars: { place: name, km: k } };
  }
  if (firstA && firstA === firstB) return { w: W.place.agree, key: '{place} agrees', vars: { place: name } };
  const shared = [...A].filter((t) => B.has(t));
  if (shared.length) return { w: W.place.partial, key: 'shares “{word}”', vars: { word: shared[0] } };
  return { w: W.place.disagree, key: '{place} differs', vars: { place: name } };
}

const nameW = (lv: Level, tbl: Record<Level, number>) => tbl[lv];

function compareRelative(label: string, a?: { given: string; surname: string }, b?: { given: string; surname: string }): Evidence | null {
  if (!a || !b || !(a.given || a.surname) || !(b.given || b.surname)) return null;
  const g = compareGiven(a.given, b.given), s = compareSurname(a.surname, b.surname);
  const gOk = ['exact', 'equivalent', 'phonetic', 'similar'].includes(g);
  const sOk = ['exact', 'equivalent', 'phonetic', 'similar'].includes(s) || s === 'missing';
  const name = `${b.given} ${b.surname}`.trim();
  if (gOk && sOk) return E(label, W.relative.agree, '{name} agrees', { name });
  if (gOk || (g === 'missing' && sOk)) return E(label, W.relative.weak, '{name} partly agrees', { name });
  return E(label, W.relative.disagree, '{name} differs', { name });
}

/** Score how likely `cand` describes the same individual as `ours`. */
export function scoreMatch(ours: Person4Match, cand: Person4Match): MatchResult {
  const ev: Evidence[] = [];
  const g = compareGiven(ours.given, cand.given);
  if (g !== 'missing') ev.push(E('given', (g === 'exact' || g === 'equivalent') && isCommonGiven(ours.given) ? nameW(g, W.given) - 1.2 : nameW(g, W.given), '{name}: {level}', { name: cand.given, level: g }));
  let s = compareSurname(ours.surname, cand.surname);
  for (const alt of ours.altSurnames ?? []) {
    const s2 = compareSurname(alt, cand.surname);
    if (W.surname[s2] - 1 > W.surname[s]) s = s2; // married name match, slightly discounted below
  }
  if (s !== 'missing') ev.push(E('surname', nameW(s, W.surname), '{name}: {level}', { name: cand.surname, level: s }));
  if (ours.sex && cand.sex && ours.sex !== 'U' && cand.sex !== 'U' && ours.sex !== 'X' && cand.sex !== 'X') {
    ev.push(ours.sex === cand.sex ? E('sex', W.sex.agree, 'agrees') : E('sex', W.sex.disagree, 'differs'));
  }
  const by = compareYears(ours.birth, cand.birth);
  if (by) ev.push(E('birth', by.w, by.key, by.vars));
  const dy = compareYears(ours.death, cand.death);
  if (dy) ev.push(E('death', dy.w * 0.8, dy.key, dy.vars));
  const bp = comparePlace(ours.birthPlace, cand.birthPlace);
  if (bp) ev.push(E('birthplace', bp.w, bp.key, bp.vars));
  const dp = comparePlace(ours.deathPlace, cand.deathPlace);
  if (dp) ev.push(E('deathplace', dp.w * 0.6, dp.key, dp.vars));
  for (const e of [compareRelative('father', ours.father, cand.father), compareRelative('mother', ours.mother, cand.mother)]) if (e) ev.push(e);
  if (ours.spouses?.length && cand.spouses?.length) {
    let best: Evidence | null = null;
    for (const a of ours.spouses) for (const b of cand.spouses) {
      const e = compareRelative('spouse', a, b);
      if (e && (!best || e.weight > best.weight)) best = e;
    }
    if (best) ev.push(best.weight < 0 ? { ...best, weight: -1 } : best); // remarriage is common: weak negative only
  }
  const score = ev.reduce((a, e) => a + e.weight, 0);
  const probability = toProbability(score);
  return { score, probability, evidence: ev.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)) };
}

/** Log-likelihood ratio (bits) → posterior probability, with the search-hit prior. */
export const toProbability = (score: number) => 1 / (1 + Math.pow(2, -(score + PRIOR)));
