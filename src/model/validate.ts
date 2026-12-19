/**
 * Data-quality checks, tolerant of fuzzy dates (we compare date *ranges*,
 * so "c. 1850" vs "1848" never triggers a false alarm).
 */
import { dateRange } from './dates';
import { fullName } from './people';
import type { TreeData } from './types';

export interface Issue { id: string; personId: string; severity: 'error' | 'warning'; message: string }

export function findIssues(t: TreeData): Issue[] {
  const out: Issue[] = [];
  const add = (personId: string, severity: Issue['severity'], message: string) =>
    out.push({ id: `${personId}:${message}`, personId, severity, message });
  for (const p of Object.values(t.persons)) {
    const b = dateRange(p.birth?.date), d = dateRange(p.death?.date);
    if (b && d && d.max < b.min) add(p.id, 'error', 'Death date is before birth date');
    if (b && d && d.min - b.max > 120) add(p.id, 'warning', 'Lived more than 120 years');
    if (b && !d && !p.deceased && new Date().getFullYear() - b.min > 120 && !p.death) add(p.id, 'warning', 'Over 120 years old with no death recorded');
  }
  for (const f of Object.values(t.families)) {
    for (const c of f.children) {
      const cb = dateRange(t.persons[c]?.birth?.date);
      if (!cb) continue;
      for (const pid of f.partners) {
        const parent = t.persons[pid];
        if (!parent) continue;
        const pb = dateRange(parent.birth?.date), pd = dateRange(parent.death?.date);
        const rel = f.childRel?.[c];
        if (rel && rel !== 'birth') continue;
        if (pb && cb.max < pb.min) add(c, 'error', `Born before parent ${fullName(parent)}`);
        else if (pb && cb.max - pb.min < 12) add(c, 'warning', `Parent ${fullName(parent)} would have been under 12`);
        if (pb && cb.min - pb.max > (parent.sex === 'F' ? 55 : 80)) add(c, 'warning', `Parent ${fullName(parent)} would have been over ${parent.sex === 'F' ? 55 : 80}`);
        // fathers may die up to ~9 months before a birth
        if (pd && cb.min > pd.max + (parent.sex === 'M' ? 1 : 0)) add(c, 'error', `Born after parent ${fullName(parent)} died`);
      }
    }
  }
  return out;
}
