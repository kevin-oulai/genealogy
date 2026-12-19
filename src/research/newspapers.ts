/**
 * Historic newspapers as evidence: Chronicling America (Library of Congress,
 * US papers 1770–1963, ~20 million OCR'd pages, CORS-enabled, no key).
 *
 * A full-text hit on a name is weak: thousands of "John Smith"s. What makes a
 * newspaper page *evidence* is co-occurrence — the name next to the spouse's
 * or a child's name, the home town, an age that fits, a death notice dated
 * when the person died. So each hit's OCR text is fetched and mined:
 *
 *  - OCR normalisation (joined words "ThomasHartigan", hyphenated line
 *    breaks, LoC's duplicated alternates);
 *  - OCR-tolerant name spotting (Jaro–Winkler, phonetic keys, initials,
 *    "Surname, Given", and "Mrs. John Smith" — the way married women were
 *    named in print);
 *  - a context window around each mention scored for relatives, places,
 *    event vocabulary (death / marriage / birth) and stated ages, checked
 *    against the estimated life dates.
 *
 * The result is a ranked list of pages with the evidence spelled out and the
 * snippet highlighted.
 */
import { compareGiven, compareSurname, E, jaroWinkler, phoneticKey, type Evidence } from './match';
import { fold } from './text';
import { countryOf, usStateOf } from './geo';
import { getJson, pool } from './net';
import type { ResearchContext } from './index';

export interface Highlight { start: number; end: number; kind: 'name' | 'relative' | 'place' | 'event' | 'age' }
export interface DocHit {
  key: string;
  title: string;
  date: string;
  place?: string;
  url: string;
  snippet: string;
  highlights: Highlight[];
  kind: 'death' | 'marriage' | 'birth' | 'mention';
  score: number;
  probability: number;
  evidence: Evidence[];
}

export interface Relative { role: 'father' | 'mother' | 'spouse' | 'child' | 'sibling'; given: string; surname: string }
export interface DocQuery {
  given: string;
  surname: string;
  sex?: string;
  birth?: { from: number; to: number };
  death?: { from: number; to: number };
  places: string[];
  relatives: Relative[];
}

const SEARCH = 'https://www.loc.gov/collections/chronicling-america/';
const TEXT = 'https://tile.loc.gov/text-services/word-coordinates-service';
export const NEWS_FROM = 1770, NEWS_TO = 1963;

// ------------------------------------------------------------------ OCR text
/** Normalise OCR text for mining, keeping it readable for snippets. */
export function cleanOcr(s: string): string {
  return s
    .replace(/(\w)-\s*\n\s*(\w)/g, '$1$2') // hyphenated line breaks
    .replace(/([a-z])([A-Z])/g, '$1 $2') // joined words (ThomasHartigan)
    .replace(/\s+/g, ' ')
    // LoC full text repeats alternates: "Hartigan Hartigan Hartigan" → once
    .replace(/\b(\w+(?: \w+)?)(?: \1\b)+/g, '$1')
    .trim();
}

interface Tok { w: string; raw: string; start: number; end: number }
export function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  for (const m of s.matchAll(/[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’]*\.?/g)) {
    const raw = m[0];
    out.push({ w: fold(raw.replace(/\.$/, '')), raw, start: m.index!, end: m.index! + raw.length });
  }
  return out;
}

/** Given-name abbreviations of 18th–19th century print and registers. */
const ABBR: Record<string, string> = {
  wm: 'william', thos: 'thomas', jno: 'john', jas: 'james', chas: 'charles', geo: 'george', robt: 'robert', saml: 'samuel',
  benj: 'benjamin', edw: 'edward', richd: 'richard', danl: 'daniel', jos: 'joseph', alex: 'alexander', fredk: 'frederick',
  hy: 'henry', margt: 'margaret', eliz: 'elizabeth', cath: 'catherine', jac: 'jacob', nathl: 'nathaniel', wilhm: 'wilhelm',
};
const goodLevel = (l: string) => l === 'exact' || l === 'equivalent' || l === 'phonetic' || l === 'similar';
/** Surname match tolerant to OCR noise. */
const surnameOk = (tok: string, surname: string) => {
  const s = fold(surname).replace(/\s+/g, '');
  if (!tok || !s) return false;
  return tok === s || (s.length > 3 && (jaroWinkler(tok, s) >= 0.9 || (tok.length > 3 && phoneticKey(tok) === phoneticKey(s)))) || goodLevel(compareSurname(tok, s));
};
const givenOk = (tok: string, given: string) => {
  if (!tok || !given) return false;
  tok = ABBR[tok] ?? tok;
  return goodLevel(compareGiven(tok, given)) || (given.length > 3 && jaroWinkler(tok, fold(given)) >= 0.92);
};

export interface NameHit { start: number; end: number; weight: number; how: string }
/** Every place in the text where the person seems to be named. */
export function spotNames(toks: Tok[], given: string, surname: string, husband?: { given: string; surname: string }): NameHit[] {
  const out: NameHit[] = [];
  const g = fold(given.split(/\s+/)[0] ?? '');
  const surTokens = fold(surname).split(/\s+/);
  const lastSur = surTokens[surTokens.length - 1];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    // Given [Middle|M.] Surname
    if (givenOk(t.w, g) || (t.w.length === 1 && t.raw.endsWith('.') && t.w === g[0])) {
      for (let j = i + 1; j <= i + 3 && j < toks.length; j++) {
        if (surnameOk(toks[j].w, lastSur)) {
          const initial = t.w.length === 1;
          out.push({ start: t.start, end: toks[j].end, weight: initial ? 2 : t.w === g && toks[j].w === lastSur ? 4 : 3, how: initial ? 'initial' : 'full name' });
          break;
        }
        if (toks[j].w.length > 1 && !toks[j].raw.endsWith('.') && j > i + 1) break; // allow one middle name
      }
    }
    // Surname, Given
    if (surnameOk(t.w, lastSur) && toks[i + 1] && givenOk(toks[i + 1].w, g) && toks[i + 1].start - t.end <= 3) {
      out.push({ start: t.start, end: toks[i + 1].end, weight: 3, how: 'surname first' });
    }
    // Mrs. John Smith (married women were printed under their husband's name)
    if (husband && /^mrs\.?$/i.test(t.raw) && toks[i + 1] && toks[i + 2] && givenOk(toks[i + 1].w, fold(husband.given.split(/\s+/)[0] ?? '')) && surnameOk(toks[i + 2].w, husband.surname)) {
      out.push({ start: t.start, end: toks[i + 2].end, weight: 3.5, how: 'as Mrs.' });
    }
  }
  // merge overlapping / near-duplicate hits
  out.sort((a, b) => a.start - b.start || b.weight - a.weight);
  const merged: NameHit[] = [];
  for (const h of out) {
    const last = merged[merged.length - 1];
    if (last && h.start - last.end < 25) { if (h.weight > last.weight) merged[merged.length - 1] = h; continue; }
    merged.push(h);
  }
  return merged;
}

const EVENT: Record<'death' | 'marriage' | 'birth', RegExp> = {
  death: /\b(died|dies|death|funeral|obituary|deceased|burial|buried|passed away|the late|demise|interment)\b/gi,
  marriage: /\b(married|marriage|wedding|wedded|bride|groom|nuptials?|betrothed)\b/gi,
  birth: /\b(born to|a son|a daughter|birth of|new arrival|baby (boy|girl))\b/gi,
};
const AGE = /\b(?:aged?|age of)\s+(\d{1,3})\b|\b(\d{1,3})\s+years?\s+(?:old|of age)\b|\bin (?:his|her) (\d{1,3})(?:st|nd|rd|th) year\b/gi;

/**
 * Score one page for one person: the best name mention plus what surrounds
 * it. Pure function of the text (tested on real OCR).
 */
export function minePage(text: string, q: DocQuery, articleYear: number): Omit<DocHit, 'key' | 'title' | 'date' | 'place' | 'url'> | null {
  const clean = cleanOcr(text);
  const toks = tokenize(clean);
  const husband = q.sex === 'F' ? q.relatives.find((r) => r.role === 'spouse') : undefined;
  const names = spotNames(toks, q.given, q.surname, husband);
  if (!names.length) return null;
  let best: ReturnType<typeof mineWindow> | null = null;
  for (const n of names.slice(0, 12)) {
    const r = mineWindow(clean, toks, n, q, articleYear);
    if (!best || r.score > best.score) best = r;
  }
  return best;
}

function mineWindow(clean: string, toks: Tok[], n: NameHit, q: DocQuery, articleYear: number) {
  const ev: Evidence[] = [E('name', n.weight, 'named on the page ({how})', { how: n.how })];
  const hl: Highlight[] = [{ start: n.start, end: n.end, kind: 'name' }];
  const W0 = Math.max(0, n.start - 420), W1 = Math.min(clean.length, n.end + 420);
  const win = toks.filter((t) => t.start >= W0 && t.end <= W1 && (t.end <= n.start || t.start >= n.end));
  // relatives
  const seen = new Set<string>();
  for (const r of q.relatives) {
    const g = fold(r.given.split(/\s+/)[0] ?? '');
    if (g.length < 2) continue;
    for (let i = 0; i < win.length; i++) {
      if (!givenOk(win[i].w, g)) continue;
      const nextSur = win.slice(i + 1, i + 3).find((t) => surnameOk(t.w, r.surname || q.surname));
      const key = r.role + g;
      if (seen.has(key)) break;
      if (nextSur) {
        seen.add(key);
        ev.push(E('relative', 3, 'mentions {name} ({role})', { name: `${r.given} ${r.surname}`.trim(), role: r.role }));
        hl.push({ start: win[i].start, end: nextSur.end, kind: 'relative' });
        break;
      } else if (r.role === 'spouse' || r.role === 'child') {
        seen.add(key);
        ev.push(E('relative', 1.2, 'mentions “{name}” ({role})', { name: r.given.split(/\s+/)[0], role: r.role }));
        hl.push({ start: win[i].start, end: win[i].end, kind: 'relative' });
        break;
      }
    }
    if (seen.size >= 4) break;
  }
  // places (first component, possibly multi-word)
  const windowText = fold(clean.slice(W0, W1));
  const placeSeen = new Set<string>();
  for (const p of q.places) {
    const name = fold(p.split(',')[0] ?? '');
    if (name.length < 4 || placeSeen.has(name)) continue;
    const idx = windowText.indexOf(name);
    if (idx >= 0) {
      placeSeen.add(name);
      ev.push(E('place', 1.5, 'mentions {place}', { place: p.split(',')[0].trim() }));
      // locate in the raw text for highlighting
      const re = new RegExp(name.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\W+'), 'i');
      const m = re.exec(clean.slice(W0, W1).normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
      if (m) hl.push({ start: W0 + m.index, end: W0 + m.index + m[0].length, kind: 'place' });
    }
    if (placeSeen.size >= 2) break;
  }
  // event vocabulary near the name (closer window)
  const N0 = Math.max(0, n.start - 250), N1 = Math.min(clean.length, n.end + 250);
  const near = clean.slice(N0, N1);
  let kind: DocHit['kind'] = 'mention';
  let bestKw = 0;
  for (const k of ['death', 'marriage', 'birth'] as const) {
    const hits = [...near.matchAll(EVENT[k])];
    if (hits.length > bestKw) { bestKw = hits.length; kind = k; }
    for (const m of hits.slice(0, 2)) hl.push({ start: N0 + m.index!, end: N0 + m.index! + m[0].length, kind: 'event' });
  }
  if (kind === 'death' && q.death && articleYear >= q.death.from - 0.5 && articleYear <= q.death.to + 1) ev.push(E('event', 2.5, 'death notice dated when they died'));
  else if (kind === 'death' && q.death && articleYear < q.death.from - 1 && !/the late/i.test(near)) ev.push(E('event', -1.5, 'death notice, but years before their death'));
  if (kind === 'marriage' && seen.has('spouse' + fold(q.relatives.find((r) => r.role === 'spouse')?.given.split(/\s+/)[0] ?? ''))) ev.push(E('event', 2, 'wedding notice naming the partner'));
  // ages stated close to the name
  if (q.birth) {
    for (const m of near.matchAll(AGE)) {
      const a = +(m[1] ?? m[2] ?? m[3]);
      if (!a || a > 110) continue;
      const expLo = articleYear - q.birth.to - 1, expHi = articleYear - q.birth.from;
      hl.push({ start: N0 + m.index!, end: N0 + m.index! + m[0].length, kind: 'age' });
      if (a >= expLo - 1 && a <= expHi + 1) ev.push(E('age', 3, 'age {age} fits', { age: a }));
      else ev.push(E('age', Math.abs(a - (expLo + expHi) / 2) > 5 ? -3 : -1, 'age {age} does not fit (expected {lo}–{hi})', { age: a, lo: Math.max(0, Math.round(expLo)), hi: Math.round(expHi) }));
      break;
    }
  }
  // publication date vs life
  if (q.birth && articleYear < q.birth.from - 1) ev.push(E('date', -4, 'published before they were born'));
  const score = ev.reduce((s, e) => s + e.weight, 0);
  // snippet: ±230 chars around the mention, on word boundaries
  let s0 = Math.max(0, n.start - 230), s1 = Math.min(clean.length, n.end + 230);
  while (s0 > 0 && /\S/.test(clean[s0 - 1])) s0--;
  while (s1 < clean.length && /\S/.test(clean[s1])) s1++;
  const highlights = hl.filter((h) => h.start >= s0 && h.end <= s1).map((h) => ({ ...h, start: h.start - s0, end: h.end - s0 }))
    .sort((a, b) => a.start - b.start).filter((h, i, a) => i === 0 || h.start >= a[i - 1].end);
  return {
    snippet: (s0 > 0 ? '…' : '') + clean.slice(s0, s1) + (s1 < clean.length ? '…' : ''),
    highlights: s0 > 0 ? highlights.map((h) => ({ ...h, start: h.start + 1, end: h.end + 1 })) : highlights,
    kind, score, probability: 1 / (1 + Math.pow(2, -(score - 6))), evidence: ev.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)),
  };
}

// ------------------------------------------------------------------ query building
export function docQuery(ctx: ResearchContext, est?: { death?: { from: number; to: number } }): DocQuery {
  const { tree: t, id, query } = ctx;
  const fams = Object.values(t.families);
  const relatives: Relative[] = [];
  const nm = (pid: string, role: Relative['role']) => { const p = t.persons[pid]; if (p && (p.given || p.surname)) relatives.push({ role, given: p.given, surname: p.surname }); };
  for (const f of fams) {
    if (f.children.includes(id)) {
      for (const p of f.partners) nm(p, t.persons[p]?.sex === 'F' ? 'mother' : 'father');
      for (const c of f.children) if (c !== id) nm(c, 'sibling');
    }
    if (f.partners.includes(id)) {
      for (const p of f.partners) if (p !== id) nm(p, 'spouse');
      for (const c of f.children) nm(c, 'child');
    }
  }
  const p = t.persons[id];
  const places = [p.birth?.place, p.death?.place, ...fams.filter((f) => f.partners.includes(id)).map((f) => f.marriage?.place)].filter((x): x is string => !!x);
  return { given: query.given, surname: query.surname, sex: query.sex, birth: query.birth, death: query.death ?? est?.death, places, relatives: relatives.slice(0, 14) };
}

/** Newspapers only make sense for people who lived in the covered years, in the US. */
export function newspaperRelevance(ctx: ResearchContext, q: DocQuery): { ok: boolean; reason?: string; from: number; to: number } {
  const from = Math.max(NEWS_FROM, Math.floor(q.birth?.from ?? (q.death ? q.death.from - 90 : NaN)));
  const to = Math.min(NEWS_TO, Math.ceil(q.death ? q.death.to + 2 : (q.birth ? q.birth.to + 90 : NaN)));
  if (!Number.isFinite(from) || !Number.isFinite(to)) return { ok: false, reason: 'Needs a date or an estimate', from: 0, to: 0 };
  if (to < from) return { ok: false, reason: 'Lived outside the covered years (1770–1963)', from, to };
  const t = ctx.tree;
  const fams = Object.values(t.families).filter((f) => f.partners.includes(ctx.id) || f.children.includes(ctx.id));
  const ids = new Set([ctx.id, ...fams.flatMap((f) => [...f.partners, ...f.children])]);
  const countries = [...ids].flatMap((pid) => [t.persons[pid]?.birth?.place, t.persons[pid]?.death?.place]).map(countryOf).filter(Boolean);
  if (countries.length && !countries.includes('us')) return { ok: false, reason: 'US newspapers only; no US place in this family', from, to };
  return { ok: true, from, to };
}

// ------------------------------------------------------------------ search
interface LocResult { id: string; date?: string; partof_title?: string[]; location_city?: string[]; location_state?: string[]; word_coordinates_url?: string; url?: string; title?: string }

const segmentOf = (r: LocResult) => {
  try { return new URL(r.word_coordinates_url ?? '').searchParams.get('segment') ?? undefined; } catch { return undefined; }
};
const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

export async function searchNewspapers(ctx: ResearchContext, q: DocQuery, signal?: AbortSignal, maxPages = 12): Promise<DocHit[]> {
  const rel = newspaperRelevance(ctx, q);
  if (!rel.ok) return [];
  const given = q.given.split(/\s+/)[0];
  if (!given || !q.surname) return [];
  // filter by state only when the person's US places agree on one
  const states = [...new Set(q.places.map(usStateOf).filter(Boolean))];
  const state = states.length === 1 ? states[0] : undefined;
  const phrases = [`"${given} ${q.surname}"`];
  const husband = q.sex === 'F' ? q.relatives.find((r) => r.role === 'spouse') : undefined;
  if (husband?.given && husband.surname) phrases.push(`"Mrs. ${husband.given.split(/\s+/)[0]} ${husband.surname}"`);
  const seen = new Map<string, LocResult>();
  // the LoC API can take 30 s+ per query: run the phrasings in parallel, tolerate one failing
  const lists = await Promise.allSettled(phrases.map((ph) => {
    const params = new URLSearchParams({ q: ph, dates: `${rel.from}/${rel.to}`, fo: 'json', c: '20', at: 'results' });
    if (state) params.set('fa', `location_state:${state}`);
    return getJson<{ results?: LocResult[] }>(`${SEARCH}?${params}`, { signal, timeout: 75000 });
  }));
  if (lists.every((l) => l.status === 'rejected')) throw (lists[0] as PromiseRejectedResult).reason;
  for (const l of lists) if (l.status === 'fulfilled') for (const r of l.value.results ?? []) if (!seen.has(r.id)) seen.set(r.id, r);
  const pages = [...seen.values()].slice(0, maxPages);
  const hits = await pool(pages, 3, async (r): Promise<DocHit | null> => {
    const seg = segmentOf(r);
    if (!seg) return null;
    try {
      const data = await getJson<Record<string, { full_text?: string }>>(`${TEXT}?segment=${encodeURIComponent(seg)}&format=alto_xml&full_text=1`, { signal, timeout: 45000 });
      const text = Object.values(data)[0]?.full_text ?? '';
      const year = r.date ? +r.date.slice(0, 4) + (+r.date.slice(5, 7) - 1) / 12 : NaN;
      const mined = minePage(text, q, year);
      if (!mined) return null;
      return {
        key: r.id, title: titleCase((r.partof_title?.[0] ?? r.title ?? 'Newspaper').replace(/\s*\(.*$/, '')), date: r.date ?? '',
        place: [r.location_city?.[0], r.location_state?.[0]].filter(Boolean).map((x) => titleCase(x!)).join(', ') || undefined,
        url: (r.url ?? r.id).replace(/^http:/, 'https:'), ...mined,
      };
    } catch (e) {
      if (signal?.aborted) throw e;
      return null;
    }
  });
  return hits.filter((h): h is DocHit => !!h && h.score >= 3).sort((a, b) => b.score - a.score);
}
