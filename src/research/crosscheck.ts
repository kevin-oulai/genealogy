/**
 * Cross-validation: what makes a match believable beyond the names.
 *
 * 1. Timeline fit — a candidate is checked against the people already in the
 *    tree: a namesake born after "his" mother died, or who would have been 9
 *    when "his" first child was born, cannot be the right person, however
 *    well the names agree. Biological limits are applied to date *ranges*, so
 *    vague dates never produce false alarms.
 *
 * 2. Identity resolution across sources — hits from different sources (or
 *    different records of one source: a birth and a death record) that
 *    describe the same individual are clustered with the same record-linkage
 *    model, pairwise, then by union–find. An individual attested by several
 *    independent sources is far more credible than one profile.
 *
 * 3. Fact fusion — every member of an identity asserts facts (dates, places,
 *    parents, partners). Assertions are grouped into compatible sets and
 *    weighed by source reliability (register > official index > curated
 *    knowledge base > user-contributed tree), in the spirit of the
 *    Genealogical Proof Standard: the consensus is proposed, contradictions
 *    are surfaced rather than hidden, and each fact is compared with the tree
 *    (confirms / new / more precise / conflicts).
 */
import { dateRange } from '../model/dates';
import { fullName, indexOf } from '../model/people';
import type { TreeData } from '../model/types';
import { E, comparePlace, compareGiven, compareSurname, scoreMatch, toProbability, type Evidence, type MatchResult, type Person4Match } from './match';
import type { Candidate, ExtPerson, SourceType } from './types';

type Range = { min: number; max: number; mid: number };

// ------------------------------------------------------------------ 1. timeline fit
/** A biological impossibility given the tree's own dates: must outweigh full name + date agreement. */
const IMPOSSIBLE = -16;
/** Assumed gestation allowance for a father dying before the birth (years). */
const POSTHUMOUS = 0.85;

/**
 * Evidence from checking a candidate's life dates against the relatives
 * recorded in the tree for person `id`.
 */
export function timelineFit(t: TreeData, id: string, cand: ExtPerson): Evidence[] {
  const cb = dateRange(cand.birthDate), cd = dateRange(cand.deathDate);
  if (!cb && !cd) return [];
  const idx = indexOf(t);
  const out: Evidence[] = [];
  let checks = 0;
  const age = (later: Range, earlier: Range) => ({ lo: later.min - earlier.max, hi: later.max - earlier.min });
  const yrs = (a: { lo: number; hi: number }) => Math.max(0, Math.round((a.lo + a.hi) / 2));
  const sex = cand.sex !== 'U' ? cand.sex : t.persons[id]?.sex;

  // parents
  for (const f of idx.parentFams.get(id) ?? []) {
    if (f.childRel?.[id] && f.childRel[id] !== 'birth') continue;
    for (const pid of f.partners) {
      const par = t.persons[pid];
      if (!par) continue;
      const pb = dateRange(par.birth?.date), pd = dateRange(par.death?.date), name = fullName(par);
      if (cb && pb) {
        checks++;
        const a = age(cb, pb);
        if (a.hi < 12) out.push(E('timeline', IMPOSSIBLE, '{name} would have been {age} at this birth', { name, age: yrs(a) }));
        else if (par.sex === 'F' && a.lo > 55) out.push(E('timeline', -6, '{name} would have been {age} at this birth', { name, age: yrs(a) }));
        else if (par.sex === 'F' && a.lo > 48) out.push(E('timeline', -2, '{name} would have been {age} at this birth', { name, age: yrs(a) }));
        else if (par.sex === 'M' && a.lo > 75) out.push(E('timeline', -4, '{name} would have been {age} at this birth', { name, age: yrs(a) }));
      }
      if (cb && pd) {
        checks++;
        const slack = par.sex === 'M' ? POSTHUMOUS : 0;
        if (cb.min > pd.max + slack) out.push(E('timeline', IMPOSSIBLE, 'born after {name} died', { name }));
      }
    }
  }
  // children
  for (const f of idx.ownFams.get(id) ?? []) {
    for (const cid of f.children) {
      const ch = t.persons[cid];
      if (!ch || (f.childRel?.[cid] && f.childRel[cid] !== 'birth')) continue;
      const kb = dateRange(ch.birth?.date), name = fullName(ch);
      if (!kb) continue;
      if (cb) {
        checks++;
        const a = age(kb, cb);
        if (a.hi < 12) out.push(E('timeline', IMPOSSIBLE, 'would have been {age} when {name} was born', { name, age: yrs(a) }));
        else if (sex === 'F' && a.lo > 55) out.push(E('timeline', -6, 'would have been {age} when {name} was born', { name, age: yrs(a) }));
        else if (sex === 'M' && a.lo > 80) out.push(E('timeline', -4, 'would have been {age} when {name} was born', { name, age: yrs(a) }));
      }
      if (cd) {
        checks++;
        const slack = sex === 'M' ? POSTHUMOUS : 0;
        if (cd.max + slack < kb.min) out.push(E('timeline', IMPOSSIBLE, 'died before {name} was born', { name }));
      }
    }
    // partner and marriage
    const other = f.partners.find((x) => x !== id);
    const sp = other ? t.persons[other] : undefined;
    const sb = dateRange(sp?.birth?.date), m = dateRange(f.marriage?.date);
    if (sp && cb && sb) {
      checks++;
      const gap = Math.abs(cb.mid - sb.mid);
      if (gap > 35) out.push(E('timeline', -1.5, '{years} years apart from {name}', { name: fullName(sp), years: Math.round(gap) }));
    }
    if (m && cb) {
      checks++;
      if (m.max - cb.min < 13) out.push(E('timeline', -6, 'would have married {name} at {age}', { name: sp ? fullName(sp) : '?', age: Math.max(0, Math.round(m.mid - cb.mid)) }));
    }
    if (m && cd) {
      checks++;
      if (cd.max < m.min) out.push(E('timeline', IMPOSSIBLE, 'died before marrying {name}', { name: sp ? fullName(sp) : '?' }));
    }
  }
  if (checks && !out.length) out.push(E('timeline', 1, 'fits the family timeline ({count} checks)', { count: checks }));
  return out;
}

// ------------------------------------------------------------------ 2. identities
export interface Scored extends Candidate {
  match: MatchResult;
  providerName: string;
  sourceType: SourceType;
}

export interface Identity {
  key: string;
  lead: Scored;
  /** All members, lead first. */
  members: Scored[];
  score: number;
  probability: number;
  /** Corroboration evidence added on top of the lead's own. */
  corroboration: Evidence[];
}

const rel = (e?: ExtPerson) => (e ? { given: e.given, surname: e.surname } : undefined);
export const candForMatch = (c: Candidate): Person4Match => ({
  given: c.principal.given, surname: c.principal.surname, sex: c.principal.sex,
  birth: c.principal.birthDate, death: c.principal.deathDate, birthPlace: c.principal.birthPlace, deathPlace: c.principal.deathPlace,
  father: rel(c.father), mother: rel(c.mother), spouses: c.spouses.map((s) => rel(s)!),
});

/** Are two hits the same individual? Demands strong agreement and no strong contradiction. */
export function sameIndividual(a: Candidate, b: Candidate): boolean {
  if (a.provider === b.provider && a.principal.ref && a.principal.ref === b.principal.ref) return true;
  const r = scoreMatch(candForMatch(a), candForMatch(b));
  if (r.evidence.some((e) => e.weight <= -5)) return false;
  // names alone reach ~11.5 bits; require dates/places/relatives on top
  const extra = r.evidence.filter((e) => e.field !== 'given' && e.field !== 'surname' && e.field !== 'sex').reduce((s, e) => s + e.weight, 0);
  return r.score >= 13 && extra >= 2.5;
}

const NAME_FIELDS = new Set(['given', 'surname', 'sex']);
/**
 * Cluster ranked hits into individuals. Only plausible hits take part
 * (probability ≥ `min`); the rest are returned as singletons.
 */
export function groupIdentities(results: Scored[], min = 0.05): Identity[] {
  const n = results.length;
  const parent = results.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const pool = results.map((r, i) => [r, i] as const).filter(([r]) => r.match.probability >= min).slice(0, 60);
  for (let x = 0; x < pool.length; x++) for (let y = x + 1; y < pool.length; y++) {
    const [a, i] = pool[x], [b, j] = pool[y];
    if (find(i) !== find(j) && sameIndividual(a, b)) parent[find(i)] = find(j);
  }
  const groups = new Map<number, Scored[]>();
  for (let i = 0; i < n; i++) (groups.get(find(i)) ?? groups.set(find(i), []).get(find(i))!).push(results[i]);
  const out: Identity[] = [];
  for (const members of groups.values()) {
    members.sort((a, b) => b.match.score - a.match.score);
    const lead = members[0];
    const corroboration: Evidence[] = [];
    let bonus = 0;
    for (const m of members.slice(1)) {
      if (m.provider === lead.provider && m.principal.ref === lead.principal.ref) continue;
      // independent confirmation of our own facts (dates, places, relatives), half-weighted:
      // the hits share the query, so names are not independent evidence
      const support = m.match.evidence.filter((e) => !NAME_FIELDS.has(e.field) && e.weight > 0).reduce((s, e) => s + e.weight, 0);
      const w = Math.min(4, support * 0.5);
      if (w <= 0) continue;
      bonus += w;
      corroboration.push(E('corroboration', w, 'also found in {source}', { source: `${m.providerName} · ${m.kind}` }));
    }
    bonus = Math.min(8, bonus);
    const score = lead.match.score + bonus;
    out.push({ key: lead.key, lead, members, score, probability: toProbability(score), corroboration });
  }
  return out.sort((a, b) => b.score - a.score);
}

// ------------------------------------------------------------------ 3. fact fusion
export type FactField = 'birth' | 'birthPlace' | 'death' | 'deathPlace' | 'father' | 'mother' | 'spouse';
export const RELIABILITY: Record<SourceType, number> = { record: 0.9, index: 0.85, kb: 0.6, tree: 0.5 };

export interface Assertion { value: string; member: Scored; reliability: number }
export interface FusedFact {
  field: FactField;
  value: string;
  /** Sum of reliabilities of agreeing sources. */
  support: number;
  sources: Assertion[];
  conflicts: Assertion[];
  tree?: string;
  status: 'confirms' | 'new' | 'refines' | 'conflict';
}

const width = (r: Range) => r.max - r.min;
const datesAgree = (a: Range, b: Range) => a.min <= b.max + 0.5 && b.min <= a.max + 0.5;
const nameStr = (e: ExtPerson) => `${e.given} ${e.surname}`.trim();
const namesAgree = (a: string, b: string) => {
  const [ag, ...as] = a.split(' '), [bg, ...bs] = b.split(' ');
  const g = compareGiven(ag ?? '', bg ?? ''), s = compareSurname(as.join(' '), bs.join(' '));
  return ['exact', 'equivalent', 'phonetic', 'similar'].includes(g) && s !== 'different';
};

function fuse(field: FactField, assertions: Assertion[], kind: 'date' | 'place' | 'name'): Omit<FusedFact, 'status' | 'tree'> | null {
  if (!assertions.length) return null;
  const agree = (a: string, b: string) => {
    if (kind === 'date') { const x = dateRange(a), y = dateRange(b); return !!x && !!y && datesAgree(x, y); }
    if (kind === 'place') { const c = comparePlace(a, b); return !!c && c.w >= 1.8; }
    return namesAgree(a, b);
  };
  let best: { a: Assertion; group: Assertion[]; s: number } | null = null;
  for (const a of assertions) {
    const group = assertions.filter((b) => agree(a.value, b.value));
    // distinct sources only: one provider asserting twice is not corroboration
    const seen = new Set<string>();
    let s = 0;
    for (const g of group) { const k = g.member.provider + ':' + g.member.principal.ref; if (!seen.has(k)) { seen.add(k); s += g.reliability; } }
    if (kind === 'date') { const r = dateRange(a.value)!; s += width(r) < 0.01 ? 0.3 : width(r) < 0.1 ? 0.15 : 0; }
    if (!best || s > best.s + 1e-9) best = { a, group, s };
  }
  if (!best) return null;
  // the value shown: most precise date / most reliable place or name in the agreeing group
  const pick = [...best.group].sort((x, y) => {
    if (kind === 'date') return width(dateRange(x.value)!) - width(dateRange(y.value)!) || y.reliability - x.reliability;
    return y.reliability - x.reliability || y.value.length - x.value.length;
  })[0];
  // agreement is not transitive ("1875" fits both "12 MAR 1875" and "1876"): re-anchor on the pick
  const sources = assertions.filter((a) => agree(pick.value, a.value));
  const conflicts = assertions.filter((a) => !sources.includes(a));
  const seen = new Set<string>();
  let support = 0;
  for (const g of sources) { const k = g.member.provider + ':' + g.member.principal.ref; if (!seen.has(k)) { seen.add(k); support += g.reliability; } }
  return { field, value: pick.value, support, sources, conflicts };
}

/** Facts asserted by the members of an identity, fused and compared with person `id`. */
export function fuseFacts(t: TreeData, id: string, idn: Identity): FusedFact[] {
  const p = t.persons[id];
  const idx = indexOf(t);
  const A = (get: (c: Scored) => string | undefined) => idn.members.flatMap((m) => {
    const v = get(m);
    return v ? [{ value: v, member: m, reliability: RELIABILITY[m.sourceType] ?? 0.5 }] : [];
  });
  const parents = (idx.parentFams.get(id) ?? []).flatMap((f) => f.partners).map((x) => t.persons[x]).filter(Boolean);
  const spouses = (idx.ownFams.get(id) ?? []).flatMap((f) => f.partners.filter((x) => x !== id)).map((x) => t.persons[x]).filter(Boolean);
  const facts: FusedFact[] = [];
  const push = (f: Omit<FusedFact, 'status' | 'tree'> | null, tree: string | undefined, kind: 'date' | 'place' | 'name') => {
    if (!f) return;
    let status: FusedFact['status'];
    if (!tree) status = 'new';
    else if (kind === 'date') {
      const tr = dateRange(tree), fr = dateRange(f.value);
      status = tr && fr && datesAgree(tr, fr) ? (width(fr) < width(tr) * 0.5 ? 'refines' : 'confirms') : 'conflict';
    } else if (kind === 'place') {
      const c = comparePlace(tree, f.value);
      status = c && c.w > 0 ? 'confirms' : 'conflict';
    } else status = namesAgree(tree, f.value) ? 'confirms' : 'conflict';
    facts.push({ ...f, tree, status });
  };
  push(fuse('birth', A((c) => c.principal.birthDate), 'date'), p.birth?.date, 'date');
  push(fuse('birthPlace', A((c) => c.principal.birthPlace), 'place'), p.birth?.place, 'place');
  push(fuse('death', A((c) => c.principal.deathDate), 'date'), p.death?.date, 'date');
  push(fuse('deathPlace', A((c) => c.principal.deathPlace), 'place'), p.death?.place, 'place');
  const fa = parents.find((x) => x.sex === 'M'), mo = parents.find((x) => x.sex === 'F');
  push(fuse('father', A((c) => (c.father ? nameStr(c.father) : undefined)), 'name'), fa ? fullName(fa) : undefined, 'name');
  push(fuse('mother', A((c) => (c.mother ? nameStr(c.mother) : undefined)), 'name'), mo ? fullName(mo) : undefined, 'name');
  const sp = fuse('spouse', A((c) => (c.spouses[0] ? nameStr(c.spouses[0]) : undefined)), 'name');
  if (sp) {
    const match = spouses.find((s) => namesAgree(fullName(s), sp.value));
    // no matching partner in the tree: a (possibly other) partner to add, not a contradiction
    push(sp, match ? fullName(match) : undefined, 'name');
  }
  return facts;
}
