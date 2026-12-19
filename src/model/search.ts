/**
 * Accent- and typo-tolerant person search. Scores token prefix matches,
 * subsequence matches and small edit distances, plus birth-year hints
 * ("john 1850"), so "jhon smth" still finds "John Smith".
 */
import { dateRange } from './dates';
import { fullName } from './people';
import type { Person, TreeData } from './types';

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function tokenScore(q: string, words: string[]): number {
  let best = 0;
  for (const w of words) {
    if (w === q) best = Math.max(best, 10);
    else if (w.startsWith(q)) best = Math.max(best, 8 - Math.min(3, (w.length - q.length) / 3));
    else if (q.length >= 3 && w.includes(q)) best = Math.max(best, 5);
    else if (q.length >= 3) {
      const d = lev(q, w.slice(0, q.length + 1), 2);
      const d2 = lev(q, w, 2);
      const dd = Math.min(d, d2);
      if (dd <= (q.length > 5 ? 2 : 1)) best = Math.max(best, 4 - dd);
    }
  }
  return best;
}

export function scorePerson(p: Person, query: string): number {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return 0;
  const words = fold(`${p.given} ${p.surname} ${p.birth?.place ?? ''}`).split(/[\s,\-']+/).filter(Boolean);
  const br = dateRange(p.birth?.date);
  let total = 0;
  for (const t of tokens) {
    if (/^\d{3,4}$/.test(t)) {
      const y = +t;
      if (br && y >= br.min - 2 && y <= br.max + 2) total += 6;
      else return 0;
      continue;
    }
    const s = tokenScore(t, words);
    if (s === 0) return 0;
    total += s;
  }
  return total;
}

export function searchPersons(t: TreeData, query: string, limit = 20): Person[] {
  if (!query.trim()) return [];
  return Object.values(t.persons)
    .map((p) => ({ p, s: scorePerson(p, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || fullName(a.p).localeCompare(fullName(b.p)))
    .slice(0, limit)
    .map((x) => x.p);
}

/** Likely duplicates of a would-be new person (same-ish name, compatible birth). */
export function possibleDuplicates(t: TreeData, given: string, surname: string, birthDate?: string): Person[] {
  if (!given.trim() || !surname.trim()) return [];
  const g = fold(given.trim()), s = fold(surname.trim());
  const br = dateRange(birthDate);
  return Object.values(t.persons).filter((p) => {
    const pg = fold(p.given), ps = fold(p.surname);
    if (!pg || !ps) return false;
    const nameOk = (pg === g || lev(pg.split(' ')[0], g.split(' ')[0], 1) <= 1) && (ps === s || lev(ps, s, 1) <= 1);
    if (!nameOk) return false;
    const pr = dateRange(p.birth?.date);
    if (br && pr && (br.max < pr.min - 2 || br.min > pr.max + 2)) return false;
    return true;
  });
}
