/**
 * Relationship calculator.
 *
 * Blood relationships are found via the closest common ancestors (a
 * bidirectional ancestor search); the pair of generation distances (a, b)
 * maps onto the standard English kinship terms including "nth cousin m
 * times removed", half-relations and great-/grand- prefixes. Relationships
 * by marriage ("in-law", step-) are derived by trying the spouse of either
 * end. As a last resort we return the shortest kinship path.
 */
import { indexOf } from './people';
import type { Sex, TreeData } from './types';

/** Language-neutral description of a relationship (B relative to A). */
export type Kin =
  | { k: 'self' }
  | { k: 'blood'; a: number; b: number; sex: Sex; half: boolean }
  | { k: 'spouse'; sex: Sex }
  | { k: 'childInLaw'; sex: Sex }
  | { k: 'siblingInLaw'; sex: Sex }
  | { k: 'parentInLaw'; sex: Sex }
  | { k: 'stepParent'; sex: Sex }
  | { k: 'stepChild'; sex: Sex }
  | { k: 'auntByMarriage'; a: number; sex: Sex }
  | { k: 'spouseOf'; sex: Sex; of: Kin }
  | { k: 'partnersRel'; of: Kin }
  | { k: 'path'; steps: { rel: 'parent' | 'child' | 'partner' | 'sibling'; sex: Sex }[] }
  | { k: 'none' };

export interface Relationship {
  /** English label, e.g. "second cousin once removed" — describes B relative to A. */
  label: string;
  /** Structured form, formatted per language by i18n/kinship. */
  kin: Kin;
  /** People along the connecting path, from A to B. */
  path: string[];
  /** Common ancestor(s) for blood relationships. */
  common?: string[];
  kind: 'self' | 'blood' | 'marriage' | 'path' | 'none';
}

function ancestorDistances(t: TreeData, id: string): Map<string, { d: number; via: string | null }> {
  const idx = indexOf(t);
  const out = new Map<string, { d: number; via: string | null }>([[id, { d: 0, via: null }]]);
  const q = [id];
  for (let i = 0; i < q.length; i++) {
    const cur = q[i];
    const d = out.get(cur)!.d;
    for (const f of idx.parentFams.get(cur) ?? []) for (const p of f.partners) {
      if (!out.has(p)) { out.set(p, { d: d + 1, via: cur }); q.push(p); }
    }
  }
  return out;
}

const ord = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ordinal = (n: number) => ord[n] ?? `${n}th`;
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : n === 3 ? 'three times' : `${n} times`);
const g = (sex: Sex, m: string, f: string, n: string) => (sex === 'M' ? m : sex === 'F' ? f : n);
const greats = (n: number) => (n <= 0 ? '' : n === 1 ? 'great-' : n === 2 ? 'great-great-' : `${n}× great-`);

/** Kinship term for B given generations up from A (a) and from B (b) to the common ancestor. */
export function bloodTerm(a: number, b: number, sexB: Sex, half = false): string {
  const h = half ? 'half-' : '';
  if (a === 0 && b === 0) return 'self';
  if (a === 0) { // B is a descendant of A
    const base = g(sexB, 'son', 'daughter', 'child');
    if (b === 1) return base;
    return greats(b - 2) + 'grand' + base;
  }
  if (b === 0) { // B is an ancestor of A
    const base = g(sexB, 'father', 'mother', 'parent');
    if (a === 1) return base;
    return greats(a - 2) + 'grand' + base;
  }
  if (a === 1 && b === 1) return h + g(sexB, 'brother', 'sister', 'sibling');
  if (a === 1) { // B descends from A's sibling
    const base = g(sexB, 'nephew', 'niece', 'nibling');
    return h + (b === 2 ? base : greats(b - 3) + 'grand' + base);
  }
  if (b === 1) { // B is a sibling of A's ancestor
    const base = g(sexB, 'uncle', 'aunt', 'pibling');
    return h + greats(a - 2) + base;
  }
  const degree = Math.min(a, b) - 1;
  const removed = Math.abs(a - b);
  return `${h}${ordinal(degree)} cousin${removed ? ' ' + times(removed) + ' removed' : ''}`;
}

function bloodRelation(t: TreeData, a: string, b: string): Relationship | null {
  if (a === b) return { label: 'self', kin: { k: 'self' }, path: [a], kind: 'self' };
  const A = ancestorDistances(t, a), B = ancestorDistances(t, b);
  let best = Infinity;
  let commons: string[] = [];
  for (const [id, { d }] of A) {
    const db = B.get(id);
    if (!db) continue;
    const s = d + db.d;
    if (s < best) { best = s; commons = [id]; } else if (s === best) commons.push(id);
  }
  if (!commons.length) return null;
  const ca = commons[0];
  const da = A.get(ca)!.d, db = B.get(ca)!.d;
  // Half relation: the closest common ancestors are not a couple.
  let half = false;
  if (da > 0 && db > 0) {
    const sameLevel = commons.filter((c) => A.get(c)!.d === da);
    half = sameLevel.length < 2 || !Object.values(t.families).some((f) => f.partners.length === 2 && sameLevel.includes(f.partners[0]) && sameLevel.includes(f.partners[1]));
  }
  const kin: Kin = { k: 'blood', a: da, b: db, sex: t.persons[b]?.sex ?? 'U', half };
  const label = kinEn(kin);
  // A → … → common ancestor → … → B
  const pathA: string[] = [];
  let cur: string | null = ca;
  while (cur) { pathA.unshift(cur); cur = A.get(cur)!.via; }
  const pathB: string[] = [];
  cur = B.get(ca)!.via;
  while (cur) { pathB.push(cur); cur = B.get(cur)!.via; }
  return { label, kin, path: [...pathA, ...pathB], common: commons.filter((c) => A.get(c)!.d === da), kind: 'blood' };
}

export function relationship(t: TreeData, a: string, b: string): Relationship {
  const blood = bloodRelation(t, a, b);
  if (blood) return blood;
  const idx = indexOf(t);
  const spouses = (id: string) => (idx.ownFams.get(id) ?? []).flatMap((f) => f.partners.filter((p) => p !== id));
  const sex = t.persons[b]?.sex ?? 'U';
  const mk = (kin: Kin, path: string[], kind: Relationship['kind']): Relationship => ({ label: kinEn(kin), kin, path, kind });
  if (spouses(a).includes(b)) return mk({ k: 'spouse', sex }, [a, b], 'marriage');
  // B is the spouse of A's blood relative R
  for (const s of spouses(b)) {
    const r = bloodRelation(t, a, s);
    if (r && r.kin.k === 'blood') {
      const { a: x, b: y } = r.kin;
      let kin: Kin;
      if (x === 0 && y === 1) kin = { k: 'childInLaw', sex };
      else if (x === 1 && y === 1) kin = { k: 'siblingInLaw', sex };
      else if (x === 1 && y === 0) kin = { k: 'stepParent', sex };
      else if (y === 1 && x >= 2) kin = { k: 'auntByMarriage', a: x, sex };
      else kin = { k: 'spouseOf', sex, of: r.kin };
      return mk(kin, [...r.path, b], 'marriage');
    }
  }
  // B is a blood relative of A's spouse
  for (const s of spouses(a)) {
    const r = bloodRelation(t, s, b);
    if (r && r.kin.k === 'blood') {
      const { a: x, b: y } = r.kin;
      let kin: Kin;
      if (x === 0 && y === 1) kin = { k: 'stepChild', sex };
      else if (x === 1 && y === 0) kin = { k: 'parentInLaw', sex };
      else if (x === 1 && y === 1) kin = { k: 'siblingInLaw', sex };
      else kin = { k: 'partnersRel', of: r.kin };
      return mk(kin, [a, ...r.path], 'marriage');
    }
  }
  // Fallback: shortest path through any kinship link.
  const path = shortestPath(t, a, b);
  if (path) return mk({ k: 'path', steps: pathSteps(t, path) }, path, 'path');
  return mk({ k: 'none' }, [], 'none');
}

export function shortestPath(t: TreeData, a: string, b: string): string[] | null {
  const idx = indexOf(t);
  const prev = new Map<string, string | null>([[a, null]]);
  const q = [a];
  for (let i = 0; i < q.length; i++) {
    const cur = q[i];
    if (cur === b) break;
    const nb: string[] = [];
    for (const f of idx.parentFams.get(cur) ?? []) nb.push(...f.partners, ...f.children);
    for (const f of idx.ownFams.get(cur) ?? []) nb.push(...f.partners, ...f.children);
    for (const n of nb) if (!prev.has(n)) { prev.set(n, cur); q.push(n); }
  }
  if (!prev.has(b)) return null;
  const path: string[] = [];
  for (let c: string | null = b; c; c = prev.get(c)!) path.unshift(c);
  return path;
}

export function pathSteps(t: TreeData, path: string[]) {
  const idx = indexOf(t);
  const steps: { rel: 'parent' | 'child' | 'partner' | 'sibling'; sex: Sex }[] = [];
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1], to = path[i];
    const sex = t.persons[to]?.sex ?? 'U';
    const rel = (idx.parentFams.get(from) ?? []).some((f) => f.partners.includes(to)) ? 'parent'
      : (idx.ownFams.get(from) ?? []).some((f) => f.children.includes(to)) ? 'child'
      : (idx.ownFams.get(from) ?? []).some((f) => f.partners.includes(to)) ? 'partner' : 'sibling';
    steps.push({ rel, sex });
  }
  return steps;
}

/** "father's wife's brother" style description of a path. */
export const describePath = (t: TreeData, path: string[]) => kinEn({ k: 'path', steps: pathSteps(t, path) });

/** English formatter (the other languages live in i18n/kinship). */
export function kinEn(k: Kin): string {
  switch (k.k) {
    case 'self': return 'self';
    case 'blood': return bloodTerm(k.a, k.b, k.sex, k.half);
    case 'spouse': return g(k.sex, 'husband', 'wife', 'partner');
    case 'childInLaw': return g(k.sex, 'son', 'daughter', 'child') + '-in-law';
    case 'siblingInLaw': return g(k.sex, 'brother', 'sister', 'sibling') + '-in-law';
    case 'parentInLaw': return g(k.sex, 'father', 'mother', 'parent') + '-in-law';
    case 'stepParent': return g(k.sex, 'stepfather', 'stepmother', 'step-parent');
    case 'stepChild': return g(k.sex, 'stepson', 'stepdaughter', 'stepchild');
    case 'auntByMarriage': return bloodTerm(k.a, 1, k.sex) + ' (by marriage)';
    case 'spouseOf': return `${g(k.sex, 'husband', 'wife', 'partner')} of ${kinEn(k.of)}`;
    case 'partnersRel': return `partner's ${kinEn(k.of)}`;
    case 'path': return k.steps.map((s) => ({ parent: g(s.sex, 'father', 'mother', 'parent'), child: g(s.sex, 'son', 'daughter', 'child'), partner: g(s.sex, 'husband', 'wife', 'partner'), sibling: g(s.sex, 'brother', 'sister', 'sibling') })[s.rel]).join("'s ");
    case 'none': return 'not related (no connection in this tree)';
  }
}
