import { ageBetween, dateRange, dateWords, formatYear, sortKey } from './dates';
import type { Family, Person, TreeData } from './types';

/** Fallback labels, replaced by the i18n layer when the language changes. */
export const L = { unnamed: 'Unnamed', unknown: 'Unknown', unknownPartner: 'Unknown partner', unknownParents: 'Unknown parents' };
export const setPeopleStrings = (s: Partial<typeof L>) => Object.assign(L, s);
export const fullName = (p: Person | undefined) =>
  p ? [p.given, p.surname].filter(Boolean).join(' ') || L.unnamed : L.unknown;

export const initials = (p: Person) =>
  ((p.given?.[0] ?? '') + (p.surname?.[0] ?? '')).toUpperCase() || '?';

const CURRENT_YEAR = new Date().getFullYear();

/** Presumed living: no death info and born < 110 years ago (or unknown birth). */
export function isLiving(p: Person): boolean {
  if (p.deceased || p.death?.date || p.death?.place) return false;
  const b = dateRange(p.birth?.date);
  if (b && CURRENT_YEAR - b.mid > 110) return false;
  return true;
}

export function lifespan(p: Person): string {
  const b = formatYear(p.birth?.date);
  const d = formatYear(p.death?.date);
  if (!b && !d) return isLiving(p) ? '' : '†';
  if (!d) return isLiving(p) ? (b ? `${dateWords().born} ${b}` : '') : `${b}–?`;
  return `${b || '?'}–${d}`;
}

export function age(p: Person): number | null {
  if (p.death?.date) return ageBetween(p.birth?.date, p.death.date);
  if (!isLiving(p)) return null;
  const b = dateRange(p.birth?.date);
  if (!b) return null;
  const now = new Date();
  const a = Math.floor(now.getFullYear() + now.getMonth() / 12 - b.mid);
  return a >= 0 && a < 120 ? a : null;
}

/** Fast relationship index built once per tree revision. */
export interface Index {
  parentFams: Map<string, Family[]>; // families where person is a child
  ownFams: Map<string, Family[]>; // families where person is a partner
}

const cache = new WeakMap<TreeData, Index>();
export function indexOf(tree: TreeData): Index {
  let idx = cache.get(tree);
  if (idx) return idx;
  const parentFams = new Map<string, Family[]>();
  const ownFams = new Map<string, Family[]>();
  for (const f of Object.values(tree.families)) {
    for (const c of f.children) push(parentFams, c, f);
    for (const p of f.partners) push(ownFams, p, f);
  }
  idx = { parentFams, ownFams };
  cache.set(tree, idx);
  return idx;
}
function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v); else m.set(k, [v]);
}

export const parentsOf = (t: TreeData, id: string) =>
  (indexOf(t).parentFams.get(id) ?? []).flatMap((f) => f.partners);
export const partnersOf = (t: TreeData, id: string) =>
  uniq((indexOf(t).ownFams.get(id) ?? []).flatMap((f) => f.partners.filter((p) => p !== id)));
export const childrenOf = (t: TreeData, id: string) =>
  uniq((indexOf(t).ownFams.get(id) ?? []).flatMap((f) => f.children));
export function siblingsOf(t: TreeData, id: string): string[] {
  return uniq((indexOf(t).parentFams.get(id) ?? []).flatMap((f) => f.children).filter((c) => c !== id));
}
export const uniq = <T,>(a: T[]) => [...new Set(a)];

/** Children sorted by birth date (stable for unknown dates). */
export function sortedChildren(t: TreeData, f: Family): string[] {
  return f.children
    .map((id, i) => ({ id, i, k: sortKey(t.persons[id]?.birth?.date) }))
    .sort((a, b) => (a.k === b.k ? a.i - b.i : a.k - b.k))
    .map((x) => x.id);
}

export const familyLabel = (t: TreeData, f: Family, from?: string) => {
  const others = f.partners.filter((p) => p !== from);
  if (others.length === 0) return from ? L.unknownPartner : L.unknownParents;
  return others.map((p) => fullName(t.persons[p])).join(' & ');
};
