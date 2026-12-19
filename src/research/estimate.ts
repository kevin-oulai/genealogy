/**
 * Life-date estimation for people without recorded dates.
 *
 * Two layers:
 *
 * 1. HARD bounds — a Simple Temporal Network (Dechter, Meiri & Pearl 1991).
 *    Every biological fact becomes a difference constraint `x_j − x_i ≤ c`
 *    (a parent is 13–75 years older than a child, a child is born before
 *    the mother's death, nobody lives past 110, recorded dates bound their
 *    variables…). The tightest feasible interval of every variable is the
 *    shortest-path distance to/from a zero node, computed with SPFA
 *    (Bellman–Ford). A negative cycle proves the recorded data impossible.
 *
 * 2. SOFT point estimate — a Gaussian model of typical gaps (parents ~29
 *    years older, spouses ~3 years apart, siblings close). The maximum a
 *    posteriori estimate is a weighted least-squares problem; we solve it
 *    with projected Gauss–Seidel inside the hard bounds and report a local
 *    posterior standard deviation.
 *
 * The result drives research queries ("born c. 1838, search 1830–1846"),
 * shows estimated lifespans and feeds the record-matching model.
 */
import { dateRange } from '../model/dates';
import type { TreeData } from '../model/types';

export interface Estimate {
  /** Hard feasible interval (may be ±Infinity when unconstrained). */
  lo: number;
  hi: number;
  /** Most likely value, undefined when no dated relative anchors the person. */
  est?: number;
  /** Approximate standard deviation of `est`. */
  sd?: number;
  /** True when the value comes from a recorded date. */
  recorded: boolean;
}

export interface Estimates {
  birth: Map<string, Estimate>;
  death: Map<string, Estimate>;
  /** People involved in contradictory constraints (negative cycle). */
  conflicts: string[];
}

const NOW = new Date().getFullYear() + new Date().getMonth() / 12;

/** Biological limits (years). Deliberately generous: hard bounds must never exclude reality. */
export const LIMITS = {
  minParentAge: 13,
  maxMotherAge: 55,
  maxFatherAge: 80,
  maxParentAge: 80,
  maxLifespan: 110,
  maxSpouseGap: 45,
  maxSiblingGap: 40,
  posthumousFather: 0.8,
  minMarriageAge: 12,
};

/** Typical values for the soft model: [mean gap, standard deviation]. */
const SOFT = {
  motherAge: [27, 6] as const,
  fatherAge: [31, 7] as const,
  parentAge: [29, 7] as const,
  husbandOlder: [3, 5] as const,
  spouseGap: [0, 6] as const,
  siblingGap: [0, 7] as const,
  lifespan: [64, 18] as const,
  marriageAge: [25, 5] as const,
};

type V = number; // variable index

export function estimateDates(t: TreeData): Estimates {
  const ids = Object.keys(t.persons);
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const Z = 2 * n; // zero node
  const B = (id: string) => 2 * index.get(id)!;
  const D = (id: string) => 2 * index.get(id)! + 1;
  const N = 2 * n + 1;

  // ---------- hard constraints: edge u→v with weight w means x_v − x_u ≤ w ----------
  const adj: { to: number; w: number }[][] = Array.from({ length: N }, () => []);
  const radj: { to: number; w: number }[][] = Array.from({ length: N }, () => []);
  const le = (v: V, u: V, w: number) => { // x_v − x_u ≤ w
    adj[u].push({ to: v, w });
    radj[v].push({ to: u, w });
  };
  const between = (x: V, lo: number, hi: number) => { le(x, Z, hi); le(Z, x, -lo); };

  // ---------- soft constraints: x_a − x_b ≈ mean (sd) ----------
  interface Soft { a: V; b: V; mean: number; w: number }
  const soft: Soft[] = [];
  const prior = (a: V, b: V, [mean, sd]: readonly [number, number]) => soft.push({ a, b, mean, w: 1 / (sd * sd) });
  const anchor: { x: V; mean: number; w: number }[] = [];

  const recorded = new Set<V>();
  const deathKnown = new Set<V>();
  for (const p of Object.values(t.persons)) {
    const b = B(p.id), d = D(p.id);
    le(b, d, 0); // birth ≤ death
    le(d, b, LIMITS.maxLifespan); // death − birth ≤ 110
    le(b, Z, NOW);
    le(d, Z, NOW + 1);
    const br = dateRange(p.birth?.date);
    if (br) { between(b, br.min, br.max); recorded.add(b); anchor.push({ x: b, mean: br.mid, w: precision(br) }); }
    const dr = dateRange(p.death?.date);
    if (dr) { between(d, dr.min, dr.max); recorded.add(d); deathKnown.add(d); anchor.push({ x: d, mean: dr.mid, w: precision(dr) }); }
    if (p.death?.date || p.deceased) prior(d, b, SOFT.lifespan);
  }

  for (const f of Object.values(t.families)) {
    const parents = f.partners.filter((p) => t.persons[p]);
    for (const c of f.children) {
      if (!t.persons[c]) continue;
      const rel = f.childRel?.[c];
      const biological = !rel || rel === 'birth';
      for (const pid of parents) {
        const sex = t.persons[pid].sex;
        if (biological) {
          le(B(pid), B(c), -LIMITS.minParentAge); // B_p − B_c ≤ −13
          le(B(c), B(pid), sex === 'F' ? LIMITS.maxMotherAge : sex === 'M' ? LIMITS.maxFatherAge : LIMITS.maxParentAge);
          le(B(c), D(pid), sex === 'F' ? 0 : LIMITS.posthumousFather); // born before parent's death
          prior(B(c), B(pid), sex === 'F' ? SOFT.motherAge : sex === 'M' ? SOFT.fatherAge : SOFT.parentAge);
        } else {
          le(B(pid), B(c), -LIMITS.minParentAge + 3);
          prior(B(c), B(pid), [32, 10]);
        }
      }
    }
    // siblings
    const kids = f.children.filter((c) => t.persons[c]);
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      le(B(kids[i]), B(kids[j]), LIMITS.maxSiblingGap);
      le(B(kids[j]), B(kids[i]), LIMITS.maxSiblingGap);
      if (parents.length === 0 || kids.length <= 6) prior(B(kids[i]), B(kids[j]), SOFT.siblingGap);
    }
    // partners
    if (parents.length === 2) {
      const [a, b] = parents;
      le(B(a), B(b), LIMITS.maxSpouseGap);
      le(B(b), B(a), LIMITS.maxSpouseGap);
      const sa = t.persons[a].sex, sb = t.persons[b].sex;
      if (sa === 'M' && sb === 'F') prior(B(b), B(a), SOFT.husbandOlder);
      else if (sa === 'F' && sb === 'M') prior(B(a), B(b), SOFT.husbandOlder);
      else prior(B(a), B(b), SOFT.spouseGap);
    }
    const mr = dateRange(f.marriage?.date);
    if (mr) for (const pid of parents) {
      le(B(pid), Z, mr.max - LIMITS.minMarriageAge);
      anchor.push({ x: B(pid), mean: mr.mid - SOFT.marriageAge[0], w: 1 / SOFT.marriageAge[1] ** 2 });
    }
  }

  // ---------- SPFA shortest paths for bounds ----------
  const conflicts = new Set<string>();
  const EPS = 1e-4; // ~1 hour: float noise must never look like a contradiction
  /** Bellman–Ford/SPFA from Z; returns distances, or the variables on a negative cycle. */
  const spfa = (g: typeof adj, skip: Uint8Array): { dist: Float64Array; cycle: number[] | null } => {
    const dist = new Float64Array(N).fill(Infinity);
    const pred = new Int32Array(N).fill(-1);
    const inQ = new Uint8Array(N);
    const count = new Uint32Array(N);
    dist[Z] = 0;
    const q: number[] = [Z];
    inQ[Z] = 1;
    for (let head = 0; head < q.length; head++) {
      const u = q[head];
      inQ[u] = 0;
      for (const { to, w } of g[u]) {
        if (skip[to] || dist[u] + w >= dist[to] - EPS) continue;
        dist[to] = dist[u] + w;
        pred[to] = u;
        if (++count[to] > N) {
          // walk back N steps to land on the cycle, then collect it
          let c = to;
          for (let k = 0; k < N && pred[c] >= 0; k++) c = pred[c];
          const cyc: number[] = [];
          const start = c;
          do { cyc.push(c); c = pred[c]; } while (c >= 0 && c !== start && cyc.length <= N);
          return { dist, cycle: cyc };
        }
        if (!inQ[to]) { inQ[to] = 1; q.push(to); }
      }
    }
    return { dist, cycle: null };
  };
  // Contradictions make every distance meaningless, so: find a negative cycle,
  // flag the people on it, set their variables aside, and solve again.
  const skip = new Uint8Array(N);
  let up: Float64Array, down: Float64Array;
  for (let round = 0; ; round++) {
    const r1 = spfa(adj, skip);
    const r2 = r1.cycle ? r1 : spfa(radj, skip);
    const cyc = r1.cycle ?? r2.cycle;
    if (!cyc || round > 20) { up = r1.dist; down = r2.dist; break; }
    for (const v of cyc) if (v !== Z) { conflicts.add(ids[v >> 1]); skip[v] = 1; }
  }
  const lo = new Float64Array(N), hi = new Float64Array(N);
  for (let v = 0; v < N; v++) { hi[v] = up[v]; lo[v] = -down[v]; }
  // variables set aside keep only their own recorded range
  for (let v = 0; v < 2 * n; v++) if (skip[v]) {
    const p = t.persons[ids[v >> 1]];
    const r = dateRange(v & 1 ? p.death?.date : p.birth?.date);
    lo[v] = r ? r.min : -Infinity; hi[v] = r ? r.max : Infinity;
  }
  for (let v = 0; v < 2 * n; v++) if (lo[v] > hi[v] + 1e-3) conflicts.add(ids[v >> 1]);

  // ---------- soft MAP estimate: projected Gauss–Seidel ----------
  const x = new Float64Array(N).fill(NaN);
  const terms: { other: V; sign: 1 | -1; mean: number; w: number }[][] = Array.from({ length: N }, () => []);
  for (const s of soft) {
    terms[s.a].push({ other: s.b, sign: 1, mean: s.mean, w: s.w }); // x_a ≈ x_b + mean
    terms[s.b].push({ other: s.a, sign: -1, mean: s.mean, w: s.w }); // x_b ≈ x_a − mean
  }
  const anchors: { mean: number; w: number }[][] = Array.from({ length: N }, () => []);
  for (const a of anchor) anchors[a.x].push(a);
  const clamp = (v: V, val: number) => Math.min(hi[v], Math.max(lo[v], val));
  // initialise by BFS from anchored variables
  const queue: V[] = [];
  for (let v = 0; v < 2 * n; v++) if (anchors[v].length) {
    x[v] = clamp(v, anchors[v].reduce((s, a) => s + a.mean * a.w, 0) / anchors[v].reduce((s, a) => s + a.w, 0));
    queue.push(v);
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const v = queue[qi];
    for (const tm of terms[v]) if (Number.isNaN(x[tm.other])) {
      x[tm.other] = clamp(tm.other, x[v] - tm.sign * tm.mean);
      queue.push(tm.other);
    }
  }
  const sdOf = new Float64Array(N).fill(NaN);
  for (let it = 0; it < 60; it++) {
    let delta = 0;
    for (let v = 0; v < 2 * n; v++) {
      if (Number.isNaN(x[v])) continue;
      let s = 0, w = 0;
      for (const a of anchors[v]) { s += a.mean * a.w; w += a.w; }
      for (const tm of terms[v]) {
        if (Number.isNaN(x[tm.other])) continue;
        s += (x[tm.other] + tm.sign * tm.mean) * tm.w; w += tm.w;
      }
      if (!w) continue;
      const nv = clamp(v, s / w);
      delta = Math.max(delta, Math.abs(nv - x[v]));
      x[v] = nv;
      sdOf[v] = 1 / Math.sqrt(w);
    }
    if (delta < 0.01) break;
  }

  const birth = new Map<string, Estimate>(), death = new Map<string, Estimate>();
  ids.forEach((id, i) => {
    const b = 2 * i, d = b + 1;
    birth.set(id, mk(b));
    death.set(id, mk(d));
  });
  function mk(v: V): Estimate {
    const e: Estimate = { lo: lo[v], hi: hi[v], recorded: recorded.has(v) };
    if (!Number.isNaN(x[v])) {
      e.est = x[v];
      // local posterior sd, widened because neighbours are estimates too
      e.sd = Math.min(25, (sdOf[v] || 10) * (recorded.has(v) ? 1 : 1.6));
    }
    return e;
  }
  return { birth, death, conflicts: [...conflicts] };
}

function precision(r: { min: number; max: number }) {
  const sd = Math.max(0.3, (r.max - r.min) / 4);
  return 1 / (sd * sd);
}

/** A practical search window for an estimate: est ± 2 sd, clipped to the hard bounds. */
export function searchWindow(e: Estimate | undefined): { from: number; to: number } | null {
  if (!e) return null;
  if (e.est === undefined) return isFinite(e.lo) && isFinite(e.hi) && e.hi - e.lo < 60 ? { from: Math.floor(e.lo), to: Math.ceil(e.hi) } : null;
  const sd = e.sd ?? 5;
  const from = Math.max(e.lo, e.est - 2 * sd), to = Math.min(e.hi, e.est + 2 * sd);
  return { from: Math.floor(from), to: Math.ceil(to) };
}
