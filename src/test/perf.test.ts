import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { layoutTree } from '../layout/layout';
import { addChild, addPartner, createPerson } from '../model/ops';
import { emptyTree, type TreeData } from '../model/types';

/** Deterministic pseudo-random population where families intermarry across branches. */
export function population(gens: number, founders: number, seed = 7): TreeData {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  return produce(emptyTree(), (t) => {
    let gen = Array.from({ length: founders }, (_, i) => createPerson(t, { given: `F${i}`, sex: i % 2 ? 'F' : 'M', birthDate: '1800' }));
    for (let g = 1; g <= gens; g++) {
      const pool = [...gen].sort(() => rnd() - 0.5);
      const next: string[] = [];
      for (let i = 0; i + 1 < pool.length; i += 2) {
        if (rnd() < 0.15) continue; // some stay single
        const { familyId } = addPartner(t, pool[i], { existing: pool[i + 1] });
        const kids = 1 + Math.floor(rnd() * 3.2);
        for (let k = 0; k < kids; k++) next.push(addChild(t, pool[i], familyId, { create: { given: `G${g}-${k}`, sex: rnd() < 0.5 ? 'M' : 'F', birthDate: String(1800 + g * 28 + k * 2) } }));
        // occasional remarriage
        if (rnd() < 0.08) {
          const { familyId: f2 } = addPartner(t, pool[i], { create: { given: 'Second', birthDate: String(1800 + g * 28 - 25) } });
          next.push(addChild(t, pool[i], f2, { create: { given: `H${g}` } }));
        }
      }
      gen = next.slice(0, 1200);
    }
  });
}

describe('layout at scale', () => {
  it('lays out ~2-3k intermarried people quickly without overlaps', () => {
    const t = population(7, 500);
    const n = Object.keys(t.persons).length;
    const t0 = performance.now();
    const L = layoutTree(t, undefined, Object.keys(t.persons)[0]);
    const ms = performance.now() - t0;
    console.log(`persons=${n} layout=${ms.toFixed(0)}ms`);
    expect(L.nodes.size).toBe(n);
    const rows = new Map<number, number[]>();
    for (const v of L.nodes.values()) (rows.get(v.y) ?? rows.set(v.y, []).get(v.y)!).push(v.x);
    for (const xs of rows.values()) { xs.sort((a, b) => a - b); for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThan(195); }
    expect(ms).toBeLessThan(4000);
  });
});

import { estimateDates } from '../research/estimate';
import { researchPlan } from '../research/plan';
describe('research performance', () => {
  it('estimates dates and plans for thousands of people in well under a second', () => {
    const t = population(7, 500);
    const t0 = performance.now();
    const e = estimateDates(t);
    const plan = researchPlan(t, Object.keys(t.persons)[0], e);
    const ms = performance.now() - t0;
    console.log(`estimate+plan ${Object.keys(t.persons).length} people: ${ms.toFixed(0)} ms, ${e.conflicts.length} conflicts, ${plan.length} tasks`);
    expect(ms).toBeLessThan(1500);
  });
});
