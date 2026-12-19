import { indexOf } from '../model/people';
import type { TreeData } from '../model/types';

/**
 * "Hourglass" focus view: ancestors and descendants of the focus person up
 * to `depth` generations, plus siblings and partners — keeps huge trees
 * readable and the layout fast.
 */
export function hourglass(t: TreeData, focus: string, depth: number): Set<string> {
  const idx = indexOf(t);
  const out = new Set<string>([focus]);
  const blood = new Set<string>([focus]);
  let frontier = [focus];
  for (let g = 0; g < depth; g++) {
    const next: string[] = [];
    for (const p of frontier) for (const f of idx.parentFams.get(p) ?? []) for (const q of f.partners) if (!blood.has(q)) { blood.add(q); next.push(q); }
    frontier = next;
  }
  frontier = [focus];
  for (let g = 0; g < depth; g++) {
    const next: string[] = [];
    for (const p of frontier) for (const f of idx.ownFams.get(p) ?? []) for (const c of f.children) if (!blood.has(c)) { blood.add(c); next.push(c); }
    frontier = next;
  }
  for (const f of idx.parentFams.get(focus) ?? []) for (const c of f.children) blood.add(c);
  for (const p of blood) {
    out.add(p);
    for (const f of idx.ownFams.get(p) ?? []) for (const q of f.partners) out.add(q);
  }
  return out;
}

/** Ancestor + descendant line of a person (for lineage highlighting). */
export function lineage(t: TreeData, id: string): Set<string> {
  const idx = indexOf(t);
  const out = new Set<string>([id]);
  const up = [id];
  while (up.length) {
    const p = up.pop()!;
    for (const f of idx.parentFams.get(p) ?? []) for (const q of f.partners) if (!out.has(q)) { out.add(q); up.push(q); }
  }
  const down = [id];
  const seen = new Set<string>([id]);
  while (down.length) {
    const p = down.pop()!;
    for (const f of idx.ownFams.get(p) ?? []) for (const c of f.children) if (!seen.has(c)) { seen.add(c); out.add(c); down.push(c); }
  }
  return out;
}
