/**
 * Research planner: turns the tree into a prioritised to-do list.
 *
 * Genealogists work from the "frontier" of the pedigree: the closest
 * ancestors whose parents are unknown. Priority favours near generations
 * (more records survive and more descendants share them) and people with
 * searchable data (a date or a place), and flags contradictions first.
 */
import { formatYear } from '../model/dates';
import { indexOf } from '../model/people';
import type { TreeData } from '../model/types';
import type { Estimates } from './estimate';

export type TaskKind = 'conflict' | 'parents' | 'birth' | 'children' | 'death';
export interface Task { id: string; kind: TaskKind; personId: string; generation: number; priority: number }

export function ancestorsByGeneration(t: TreeData, root: string): Map<string, number> {
  const idx = indexOf(t);
  const gen = new Map<string, number>([[root, 0]]);
  const q = [root];
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    for (const f of idx.parentFams.get(p) ?? []) for (const par of f.partners) if (!gen.has(par)) { gen.set(par, gen.get(p)! + 1); q.push(par); }
  }
  return gen;
}

/** Share of the 2^g possible ancestors known, per generation (g = 1 parents …). */
export function completeness(t: TreeData, root: string, maxGen = 8): { generation: number; known: number; possible: number }[] {
  // count distinct ancestor slots (pedigree collapse counts a person once per slot)
  const idx = indexOf(t);
  const out: { generation: number; known: number; possible: number }[] = [];
  let frontier = [root];
  for (let g = 1; g <= maxGen; g++) {
    const next: string[] = [];
    for (const p of frontier) for (const f of idx.parentFams.get(p) ?? []) {
      if (f.childRel?.[p] && f.childRel[p] !== 'birth') continue;
      next.push(...f.partners);
    }
    out.push({ generation: g, known: next.length, possible: 2 ** g });
    frontier = next;
    if (!next.length && g > 3) break;
  }
  return out;
}

export function researchPlan(t: TreeData, root: string | undefined, est: Estimates): Task[] {
  if (!root || !t.persons[root]) return [];
  const idx = indexOf(t);
  const gens = ancestorsByGeneration(t, root);
  const tasks: Task[] = [];
  const searchable = (id: string) => {
    const p = t.persons[id];
    let s = 0;
    if (p.given && p.surname) s += 12;
    if (p.birth?.date) s += 10; else if (est.birth.get(id)?.est !== undefined) s += 5;
    if (p.birth?.place) s += 8;
    return s;
  };
  for (const id of est.conflicts) tasks.push({ id: `conflict:${id}`, kind: 'conflict', personId: id, generation: gens.get(id) ?? 0, priority: 200 });
  for (const [id, g] of gens) {
    const p = t.persons[id];
    const parents = (idx.parentFams.get(id) ?? []).filter((f) => !f.childRel?.[id] || f.childRel[id] === 'birth').flatMap((f) => f.partners);
    if (parents.length < 2) tasks.push({ id: `parents:${id}`, kind: 'parents', personId: id, generation: g, priority: 100 - g * 7 + searchable(id) - parents.length * 5 });
    if (!p.birth?.date) tasks.push({ id: `birth:${id}`, kind: 'birth', personId: id, generation: g, priority: 70 - g * 6 + searchable(id) / 2 });
    if (g >= 2 && !p.death?.date && est.birth.get(id)?.est !== undefined && new Date().getFullYear() - est.birth.get(id)!.est! > 100)
      tasks.push({ id: `death:${id}`, kind: 'death', personId: id, generation: g, priority: 40 - g * 4 });
    const kids = (idx.ownFams.get(id) ?? []).flatMap((f) => f.children);
    if (g >= 1 && kids.length <= 1) tasks.push({ id: `children:${id}`, kind: 'children', personId: id, generation: g, priority: 35 - g * 3 + searchable(id) / 3 });
  }
  return tasks.sort((a, b) => b.priority - a.priority);
}

/** Short "c.1838" style label for a person's (possibly estimated) birth. */
export function birthHint(t: TreeData, id: string, est: Estimates): { text: string; estimated: boolean } | null {
  const p = t.persons[id];
  if (p.birth?.date) return { text: formatYear(p.birth.date), estimated: false };
  const e = est.birth.get(id);
  if (e?.est === undefined) return null;
  return { text: `~${Math.round(e.est)}`, estimated: true };
}
