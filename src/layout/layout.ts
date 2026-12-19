/**
 * Family-graph layout engine.
 *
 * Genealogies are not trees: people have two parents, several partners,
 * half-siblings and (with pedigree collapse) cousin marriages. Classic tree
 * layouts (Reingold–Tilford) cannot express that, and generic graph layouts
 * ignore genealogical conventions (couples side by side, siblings grouped,
 * generations on rows). This engine is a Sugiyama-style layered layout
 * specialised for kinship:
 *
 *  1. Generation assignment — BFS from the home person using kinship
 *     constraints (partner = same row, child = row below).
 *  2. Couple blocks — partners in a row are fused into rigid "blocks"
 *     (A–B–C for a person with two partners) so couples never separate.
 *  3. Ordering — DFS seed order (children by birth date), then alternating
 *     barycenter sweeps over blocks to minimise edge crossings, keeping the
 *     best ordering seen. Blocks are flipped so each partner sits on the
 *     side of their own parents.
 *  4. Coordinates — Gauss–Seidel relaxation where every block wants to be
 *     centred under its parents' union and over its children; each row is
 *     solved *exactly* with weighted isotonic regression (PAV, see pav.ts),
 *     which yields the least-squares optimal, overlap-free placement.
 *  5. Edge routing — orthogonal "bus" connectors with rounded corners;
 *     overlapping buses in the same row get separate lanes.
 *
 * Disconnected components are laid out independently and packed side by side.
 */
import { sortKey } from '../model/dates';
import type { Family, TreeData } from '../model/types';
import { placeRow } from './pav';

export interface LayoutOptions {
  cardW: number;
  cardH: number;
  partnerGap: number;
  siblingGap: number;
  groupGap: number;
  rowGap: number;
  componentGap: number;
}

export const defaultLayoutOptions: LayoutOptions = {
  cardW: 196,
  cardH: 76,
  partnerGap: 28,
  siblingGap: 22,
  groupGap: 56,
  rowGap: 84,
  componentGap: 120,
};

export interface NodeBox { id: string; x: number; y: number; gen: number }

export interface EdgePath {
  key: string;
  d: string;
  kind: 'partner' | 'child';
  famId: string;
  /** For child edges: the child. For partner edges: undefined. */
  childId?: string;
  /** People this edge connects (for highlighting). */
  ends: [string, string] | [string];
  dashed?: boolean;
}

export interface LayoutResult {
  nodes: Map<string, NodeBox>;
  edges: EdgePath[];
  /** Visible unions, reusable to re-route edges for animated positions. */
  fams: Fam[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  opts: LayoutOptions;
}

export interface Fam {
  id: string;
  partners: string[];
  children: string[];
  src: Family;
}

interface Block {
  persons: string[];
  gen: number;
  x: number; // left edge
  width: number;
  off: number[]; // center offset of each person from left edge
}

export function layoutTree(
  tree: TreeData,
  visible?: Set<string>,
  rootId?: string,
  options: Partial<LayoutOptions> = {},
): LayoutResult {
  const o = { ...defaultLayoutOptions, ...options };
  const isVis = (id: string) => !!tree.persons[id] && (!visible || visible.has(id));

  // ---------- adjacency restricted to visible people ----------
  const fams: Fam[] = [];
  const parentFams = new Map<string, Fam[]>();
  const ownFams = new Map<string, Fam[]>();
  for (const f of Object.values(tree.families)) {
    const partners = f.partners.filter(isVis);
    const children = f.children
      .filter(isVis)
      .map((id, i) => ({ id, i, k: sortKey(tree.persons[id].birth?.date) }))
      .sort((a, b) => (a.k === b.k ? a.i - b.i : a.k - b.k))
      .map((c) => c.id);
    if (partners.length + children.length < 2) continue;
    const fam: Fam = { id: f.id, partners, children, src: f };
    fams.push(fam);
    for (const p of partners) push(ownFams, p, fam);
    for (const c of children) push(parentFams, c, fam);
  }
  const people = Object.keys(tree.persons).filter(isVis);
  const birthKeys = new Map<string, number>();
  const birthKey = (id: string) => {
    let k = birthKeys.get(id);
    if (k === undefined) { k = sortKey(tree.persons[id]?.birth?.date); if (!isFinite(k)) k = 1e9; birthKeys.set(id, k); }
    return k;
  };

  // ---------- connected components ----------
  const comp = new Map<string, number>();
  const comps: string[][] = [];
  const order = rootId && isVis(rootId) ? [rootId, ...people.filter((p) => p !== rootId)] : people;
  for (const start of order) {
    if (comp.has(start)) continue;
    const ci = comps.length;
    const members: string[] = [];
    const stack = [start];
    comp.set(start, ci);
    while (stack.length) {
      const p = stack.pop()!;
      members.push(p);
      for (const q of neighbours(p)) if (!comp.has(q)) { comp.set(q, ci); stack.push(q); }
    }
    comps.push(members);
  }
  function neighbours(p: string): string[] {
    const out: string[] = [];
    for (const f of ownFams.get(p) ?? []) out.push(...f.partners, ...f.children);
    for (const f of parentFams.get(p) ?? []) out.push(...f.partners, ...f.children);
    return out;
  }

  const nodes = new Map<string, NodeBox>();
  const rowH = o.cardH + o.rowGap;
  let cursorX = 0;
  const componentResults: { minX: number; maxX: number; blocks: Block[] }[] = [];

  for (const members of comps) {
    const res = layoutComponent(members, members[0]);
    // pack components left to right
    const shift = cursorX - res.minX;
    for (const b of res.blocks) b.x += shift;
    res.minX += shift; res.maxX += shift;
    cursorX = res.maxX + o.componentGap;
    componentResults.push(res);
    for (const b of res.blocks)
      b.persons.forEach((p, i) => nodes.set(p, { id: p, x: b.x + b.off[i], y: b.gen * rowH, gen: b.gen }));
  }

  // Re-centre so the root (or the first person) sits at x = 0.
  const anchor = (rootId && nodes.get(rootId)) || nodes.values().next().value;
  if (anchor) {
    const dx = anchor.x, dy = anchor.y;
    for (const n of nodes.values()) { n.x -= dx; n.y -= dy; }
  }

  const edges = routeEdges(fams, nodes, o);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes.values()) {
    minX = Math.min(minX, n.x - o.cardW / 2); maxX = Math.max(maxX, n.x + o.cardW / 2);
    minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y + o.cardH);
  }
  if (!nodes.size) { minX = minY = 0; maxX = maxY = 0; }
  return { nodes, edges, fams, bounds: { minX, minY, maxX, maxY }, opts: o };

  // =====================================================================
  function layoutComponent(members: string[], root: string) {
    // ---- 1. generations ----
    const gen = new Map<string, number>([[root, 0]]);
    const queue = [root];
    for (let qi = 0; qi < queue.length; qi++) {
      const p = queue[qi], g = gen.get(p)!;
      const visit = (q: string, gq: number) => { if (!gen.has(q)) { gen.set(q, gq); queue.push(q); } };
      for (const f of ownFams.get(p) ?? []) {
        f.partners.forEach((q) => visit(q, g));
        f.children.forEach((c) => visit(c, g + 1));
      }
      for (const f of parentFams.get(p) ?? []) {
        f.partners.forEach((q) => visit(q, g - 1));
        f.children.forEach((c) => visit(c, g));
      }
    }
    let minGen = Infinity;
    for (const g of gen.values()) minGen = Math.min(minGen, g);
    for (const [k, g] of gen) gen.set(k, g - minGen);

    // ---- 2. couple blocks ----
    const partnerAdj = new Map<string, Set<string>>();
    for (const p of members) partnerAdj.set(p, new Set());
    for (const f of fams) {
      if (f.partners.length === 2) {
        const [a, b] = f.partners;
        if (gen.has(a) && gen.get(a) === gen.get(b)) { partnerAdj.get(a)!.add(b); partnerAdj.get(b)!.add(a); }
      }
    }
    const blockOf = new Map<string, Block>();
    const blocks: Block[] = [];
    for (const p of members) {
      if (blockOf.has(p)) continue;
      // collect partner-connected group
      const group: string[] = [];
      const st = [p];
      const seen = new Set([p]);
      while (st.length) {
        const q = st.pop()!;
        group.push(q);
        for (const r of partnerAdj.get(q)!) if (!seen.has(r)) { seen.add(r); st.push(r); }
      }
      const seq = chainOrder(group, partnerAdj);
      const b: Block = { persons: seq, gen: gen.get(p)!, x: 0, width: 0, off: [] };
      setOffsets(b);
      blocks.push(b);
      for (const q of seq) blockOf.set(q, b);
    }

    const maxGen = Math.max(...blocks.map((b) => b.gen));
    const rows: Block[][] = Array.from({ length: maxGen + 1 }, () => []);

    // ---- 3a. DFS seed ordering (children by birth, then siblings, then parents) ----
    const placed = new Set<Block>();
    const stack: Block[] = [blockOf.get(root)!];
    const pushAll = (bs: Block[]) => { for (let i = bs.length - 1; i >= 0; i--) if (!placed.has(bs[i])) stack.push(bs[i]); };
    while (stack.length) {
      const b = stack.pop()!;
      if (placed.has(b)) continue;
      placed.add(b);
      rows[b.gen].push(b);
      const kids: Block[] = [], sibs: Block[] = [], pars: Block[] = [];
      for (const p of b.persons) {
        for (const f of ownFams.get(p) ?? []) for (const c of f.children) kids.push(blockOf.get(c)!);
        for (const f of parentFams.get(p) ?? []) {
          for (const c of f.children) sibs.push(blockOf.get(c)!);
          for (const q of f.partners) pars.push(blockOf.get(q)!);
        }
      }
      // pushed in reverse priority: last pushed = first visited
      pushAll(pars); pushAll(sibs); pushAll(kids);
    }
    for (const b of blocks) if (!placed.has(b)) rows[b.gen].push(b); // safety

    // ---- 3b. barycenter crossing reduction ----
    const pack = (row: Block[]) => {
      let x = 0;
      for (const b of row) { b.x = x; x += b.width + o.groupGap; }
    };
    rows.forEach(pack);
    const px = (p: string) => { const b = blockOf.get(p)!; return b.x + b.off[b.persons.indexOf(p)]; };
    const anchorX = (f: Fam): number | undefined => {
      if (f.partners.length) return f.partners.reduce((s, p) => s + px(p), 0) / f.partners.length;
      if (f.children.length) return f.children.reduce((s, c) => s + px(c), 0) / f.children.length;
      return undefined;
    };
    const personUpPull = (p: string): number | undefined => {
      const fs = (parentFams.get(p) ?? []).filter((f) => f.partners.length && gen.get(f.partners[0])! < gen.get(p)!);
      if (!fs.length) return undefined;
      return fs.reduce((s, f) => s + anchorX(f)!, 0) / fs.length;
    };
    const personDownPull = (p: string): number | undefined => {
      let s = 0, n = 0;
      for (const f of ownFams.get(p) ?? []) for (const c of f.children) if (gen.get(c)! > gen.get(p)!) { s += px(c); n++; }
      return n ? s / n : undefined;
    };
    const crossings = (): number => {
      let total = 0;
      for (let g = 1; g <= maxGen; g++) {
        const segs: [number, number][] = [];
        for (const b of rows[g]) for (const p of b.persons) for (const f of parentFams.get(p) ?? []) {
          if (!f.partners.length || gen.get(f.partners[0]) !== g - 1) continue;
          segs.push([anchorX(f)!, px(p)]);
        }
        if (segs.length > 2500) continue;
        for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
          const [a1, c1] = segs[i], [a2, c2] = segs[j];
          if ((a1 - a2) * (c1 - c2) < 0) total++;
        }
      }
      return total;
    };
    const snapshot = () => rows.map((r) => r.map((b) => ({ b, persons: [...b.persons] })));
    let best = snapshot();
    let bestC = crossings();
    const iters = members.length > 3000 ? 4 : 12;
    for (let it = 0; it < iters && bestC > 0; it++) {
      const down = it % 2 === 0;
      const range = down ? [...Array(maxGen + 1).keys()].slice(1) : [...Array(maxGen).keys()].reverse();
      for (const g of range) {
        const row = rows[g];
        const keyed = row.map((b, i) => {
          // orient blocks so each partner leans toward their own family
          if (b.persons.length > 1) {
            const first = b.persons[0], last = b.persons[b.persons.length - 1];
            const pf = down ? personUpPull(first) : personDownPull(first);
            const pl = down ? personUpPull(last) : personDownPull(last);
            if (pf !== undefined && pl !== undefined && pf > pl) { b.persons.reverse(); setOffsets(b); }
          }
          let s = 0, n = 0;
          for (const p of b.persons) {
            const v = down ? personUpPull(p) : personDownPull(p);
            if (v !== undefined) { s += v; n++; }
          }
          // tie-break siblings by birth date so they read oldest → youngest
          const born = Math.min(...b.persons.map((p) => (parentFams.get(p)?.length ? birthKey(p) : Infinity)));
          return { b, k: n ? s / n : b.x + b.width / 2, i, born };
        });
        keyed.sort((a, c) => (Math.abs(a.k - c.k) > 0.5 ? a.k - c.k : a.born - c.born || a.i - c.i));
        rows[g] = keyed.map((e) => e.b);
        // Recentre the packed row around the mean key to keep coordinates comparable.
        pack(rows[g]);
      }
      const c = crossings();
      if (c < bestC) { bestC = c; best = snapshot(); }
    }
    // restore best
    best.forEach((r, g) => {
      rows[g] = r.map(({ b, persons }) => { b.persons = persons; setOffsets(b); return b; });
    });

    // ---- 4. coordinate assignment: Gauss–Seidel + exact PAV rows ----
    rows.forEach((row) => {
      pack(row);
      const w = row.length ? row[row.length - 1].x + row[row.length - 1].width : 0;
      for (const b of row) b.x -= w / 2;
    });
    const sharesParents = (a: Block, b: Block) => {
      for (const p of a.persons) for (const f of parentFams.get(p) ?? []) for (const q of b.persons) if (f.children.includes(q)) return true;
      return false;
    };
    const seps = rows.map((row) => row.slice(0, -1).map((b, i) => b.width + (sharesParents(b, row[i + 1]) ? o.siblingGap : o.groupGap)));

    const relax = (g: number) => {
      const row = rows[g];
      if (!row.length) return;
      const desired: number[] = [], weights: number[] = [];
      for (const b of row) {
        let s = b.x * 0.02, w = 0.02; // inertia keeps unconstrained blocks stable
        b.persons.forEach((p, i) => {
          for (const f of parentFams.get(p) ?? []) {
            const a = anchorX(f);
            if (a === undefined) continue;
            // siblings without known parents attract each other (virtual anchor)
            const wt = f.partners.length ? 1 : 0.6;
            s += (a - b.off[i]) * wt; w += wt;
          }
          for (const f of ownFams.get(p) ?? []) {
            const kids = f.children.filter((c) => gen.get(c)! > b.gen);
            if (!kids.length) continue;
            let lo = Infinity, hi = -Infinity;
            for (const c of kids) { const x = px(c); lo = Math.min(lo, x); hi = Math.max(hi, x); }
            const anchorOff = anchorX(f)! - b.x;
            const wt = 1;
            s += ((lo + hi) / 2 - anchorOff) * wt; w += wt;
          }
        });
        desired.push(s / w); weights.push(w);
      }
      const xs = placeRow(desired, weights, seps[g]);
      row.forEach((b, i) => { b.x = xs[i]; });
    };
    const passes = members.length > 3000 ? 12 : members.length > 800 ? 24 : 40;
    for (let it = 0; it < passes; it++) {
      if (it % 2 === 0) for (let g = 0; g <= maxGen; g++) relax(g);
      else for (let g = maxGen; g >= 0; g--) relax(g);
    }

    let minX = Infinity, maxX = -Infinity;
    for (const b of blocks) { minX = Math.min(minX, b.x); maxX = Math.max(maxX, b.x + b.width); }
    return { minX, maxX, blocks };
  }

  function setOffsets(b: Block) {
    b.off = b.persons.map((_, i) => o.cardW / 2 + i * (o.cardW + o.partnerGap));
    b.width = b.persons.length * o.cardW + (b.persons.length - 1) * o.partnerGap;
  }
}

/** Route connectors for given node positions (also used per animation frame). */
export function routeEdges(fams: Fam[], nodes: Map<string, NodeBox>, o: LayoutOptions): EdgePath[] {
  const edges: EdgePath[] = [];
  const r = 10;
  const half = o.cardH / 2;
  interface Bus { fam: Fam; ax: number; ay: number; lo: number; hi: number; row: number; kids: NodeBox[]; lane: number }
  const buses: Bus[] = [];

  for (const f of fams) {
    const ps = f.partners.map((p) => nodes.get(p)!).filter(Boolean);
    const kids = f.children.map((c) => nodes.get(c)!).filter(Boolean);
    let ax: number, ay: number;
    if (ps.length === 2) {
      const [a, b] = ps[0].x <= ps[1].x ? [ps[0], ps[1]] : [ps[1], ps[0]];
      const dashed = f.src.type === 'divorced' || f.src.type === 'separated';
      if (a.y === b.y) {
        const between = b.x - a.x > o.cardW + o.partnerGap + 1;
        const y = a.y + half;
        const d = between
          ? `M${a.x},${a.y} C${a.x},${a.y - 46} ${b.x},${b.y - 46} ${b.x},${b.y}`
          : `M${a.x + o.cardW / 2},${y} H${b.x - o.cardW / 2}`;
        edges.push({ key: `p-${f.id}`, d, kind: 'partner', famId: f.id, ends: [a.id, b.id], dashed });
        // Non-adjacent partners (arc above): children drop from the first partner.
        ax = between ? a.x : (a.x + b.x) / 2;
        ay = between ? a.y + o.cardH : y;
      } else {
        edges.push({ key: `p-${f.id}`, d: `M${a.x},${a.y + half} L${b.x},${b.y + half}`, kind: 'partner', famId: f.id, ends: [a.id, b.id], dashed: true });
        const top = a.y <= b.y ? a : b;
        ax = top.x; ay = top.y + o.cardH;
      }
    } else if (ps.length === 1) {
      ax = ps[0].x; ay = ps[0].y + o.cardH;
    } else {
      if (kids.length < 2) continue;
      ax = kids.reduce((s, k) => s + k.x, 0) / kids.length;
      ay = Math.min(...kids.map((k) => k.y)) - o.rowGap / 2 + 10;
    }
    if (!kids.length) continue;
    let lo = ax, hi = ax;
    for (const k of kids) { lo = Math.min(lo, k.x); hi = Math.max(hi, k.x); }
    const rowIdx = Math.round(Math.min(...kids.map((k) => k.y)) / (o.cardH + o.rowGap));
    buses.push({ fam: f, ax, ay, lo, hi, row: rowIdx, kids, lane: 0 });
  }

  // Lane assignment: overlapping buses that feed the same row get distinct heights.
  const byRow = new Map<number, Bus[]>();
  for (const b of buses) push(byRow, b.row, b);
  const laneCount = new Map<number, number>();
  for (const [row, list] of byRow) {
    list.sort((a, b) => a.lo - b.lo);
    const laneEnds: number[] = [];
    for (const b of list) {
      let lane = laneEnds.findIndex((end) => end < b.lo - 28);
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(b.hi); } else laneEnds[lane] = b.hi;
      b.lane = lane;
    }
    laneCount.set(row, laneEnds.length);
  }
  for (const b of buses) {
    const n = laneCount.get(b.row)!;
    const spacing = Math.min(12, (o.rowGap - 30) / Math.max(n, 1));
    const childTop = Math.min(...b.kids.map((k) => k.y));
    const busY = childTop - o.rowGap / 2 + (b.lane - (n - 1) / 2) * spacing;
    const zeroPartner = b.fam.partners.length === 0;
    for (const k of b.kids) {
      const dashed = !!b.fam.src.childRel?.[k.id] && b.fam.src.childRel[k.id] !== 'birth';
      const d = zeroPartner ? orth(b.ax, busY, k.x, busY, k.y, r) : orth(b.ax, b.ay, k.x, busY, k.y, r);
      edges.push({
        key: `c-${b.fam.id}-${k.id}`, d, kind: 'child', famId: b.fam.id, childId: k.id,
        ends: b.fam.partners.length ? [b.fam.partners[0], k.id] : [k.id], dashed,
      });
    }
  }
  return edges;
}

/** Orthogonal path (x1,y1) ↓ busY → x2 ↓ y2 with rounded corners. */
function orth(x1: number, y1: number, x2: number, busY: number, y2: number, r: number): string {
  const dx = x2 - x1;
  if (Math.abs(dx) < 1) return `M${x1},${y1} V${y2}`;
  const s = Math.sign(dx);
  const rr = Math.min(r, Math.abs(dx) / 2, Math.abs(busY - y1) || r, Math.abs(y2 - busY));
  if (Math.abs(busY - y1) < 1) {
    return `M${x1},${y1} H${x2 - s * rr} Q${x2},${busY} ${x2},${busY + rr} V${y2}`;
  }
  return `M${x1},${y1} V${busY - rr} Q${x1},${busY} ${x1 + s * rr},${busY} H${x2 - s * rr} Q${x2},${busY} ${x2},${busY + rr} V${y2}`;
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v); else m.set(k, [v]);
}

/** Order a partner-connected group: paths follow the chain, stars put the hub in the middle. */
function chainOrder(group: string[], adj: Map<string, Set<string>>): string[] {
  if (group.length <= 1) return group;
  const inGroup = new Set(group);
  const deg = (p: string) => [...adj.get(p)!].filter((q) => inGroup.has(q)).length;
  const isPath = group.every((p) => deg(p) <= 2) && group.some((p) => deg(p) === 1);
  if (isPath) {
    const start = group.find((p) => deg(p) === 1)!;
    const seq = [start];
    const seen = new Set(seq);
    let cur = start;
    for (;;) {
      const next = [...adj.get(cur)!].find((q) => inGroup.has(q) && !seen.has(q));
      if (!next) break;
      seq.push(next); seen.add(next); cur = next;
    }
    return seq;
  }
  const hub = group.reduce((a, b) => (deg(b) > deg(a) ? b : a));
  const rest: string[] = [];
  const seen = new Set([hub]);
  const q = [hub];
  while (q.length) {
    const c = q.shift()!;
    for (const n of adj.get(c)!) if (inGroup.has(n) && !seen.has(n)) { seen.add(n); rest.push(n); q.push(n); }
  }
  const half = Math.ceil(rest.length / 2);
  return [...rest.slice(0, half).reverse(), hub, ...rest.slice(half)];
}
