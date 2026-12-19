import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { formatDate, normalizeDate, setNumericDateOrder, sortKey } from '../model/dates';
import { placeRow } from '../layout/pav';
import { layoutTree, defaultLayoutOptions as O } from '../layout/layout';
import { sampleTree } from '../model/sample';
import { addChild, addParents, addPartner, createPerson, deletePerson, mergePersons } from '../model/ops';
import { emptyTree } from '../model/types';

describe('dates', () => {
  setNumericDateOrder('DMY');
  const cases: [string, string][] = [
    ['1850', '1850'],
    ['c. 1850', 'ABT 1850'],
    ['about 1850', 'ABT 1850'],
    ['~1850', 'ABT 1850'],
    ['1850?', 'ABT 1850'],
    ['before 1900', 'BEF 1900'],
    ['after 3 March 1850', 'AFT 3 MAR 1850'],
    ['1850s', 'BET 1850 AND 1859'],
    ['1850-1860', 'BET 1850 AND 1860'],
    ['1850–55', 'BET 1850 AND 1855'],
    ['between 1850 and 1860', 'BET 1850 AND 1860'],
    ['3 March 1850', '3 MAR 1850'],
    ['March 3, 1850', '3 MAR 1850'],
    ['1er mars 1850', '1 MAR 1850'],
    ['4 août 1789', '4 AUG 1789'],
    ['1850-03-04', '4 MAR 1850'],
    ['04/03/1850', '4 MAR 1850'],
    ['13/03/1850', '13 MAR 1850'],
    ['03/13/1850', '13 MAR 1850'],
    ['ABT 1850', 'ABT 1850'],
    ['BET 1 JAN 1850 AND 1860', 'BET 1 JAN 1850 AND 1860'],
    ['mar 1850', 'MAR 1850'],
    ['Christmas 1850', '(Christmas 1850)'],
    ['31 Feb 1850', '(31 Feb 1850)'],
  ];
  for (const [input, out] of cases) it(`normalises "${input}"`, () => expect(normalizeDate(input)).toBe(out));
  it('formats', () => {
    expect(formatDate('ABT 1850')).toBe('c. 1850');
    expect(formatDate('BET 1850 AND 1859')).toBe('1850–1859');
    expect(formatDate('(Christmas 1850)')).toBe('Christmas 1850');
  });
  it('sorts fuzzy dates sensibly', () => {
    expect(sortKey('BEF 1850')).toBeLessThan(sortKey('1850'));
    expect(sortKey('1850')).toBeLessThan(sortKey('AFT 1850'));
    expect(sortKey('MAR 1850')).toBeLessThan(sortKey('4 APR 1850'));
  });
});

describe('PAV row placement', () => {
  it('keeps desired positions when feasible', () => {
    expect(placeRow([0, 100, 200], [1, 1, 1], [50, 50])).toEqual([0, 100, 200]);
  });
  it('resolves overlaps with least squares', () => {
    const xs = placeRow([0, 0, 0], [1, 1, 1], [10, 10]);
    expect(xs).toEqual([-10, 0, 10]);
  });
  it('respects weights', () => {
    const xs = placeRow([0, 0], [3, 1], [10]);
    expect(xs[1] - xs[0]).toBeCloseTo(10);
    expect(xs[0]).toBeCloseTo(-2.5);
  });
});

function noOverlaps(nodes: Map<string, { x: number; y: number }>) {
  const rows = new Map<number, number[]>();
  for (const n of nodes.values()) (rows.get(n.y) ?? rows.set(n.y, []).get(n.y)!).push(n.x);
  for (const xs of rows.values()) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(O.cardW + Math.min(O.partnerGap, O.siblingGap) - 0.01);
  }
}

describe('layout', () => {
  it('lays out the sample tree without overlaps, with generations on rows', () => {
    const t = sampleTree();
    const L = layoutTree(t, undefined, t.homeId);
    expect(L.nodes.size).toBe(Object.keys(t.persons).length);
    noOverlaps(L.nodes);
    const me = L.nodes.get(t.homeId!)!;
    expect(me.x).toBe(0);
    for (const f of Object.values(t.families)) {
      const ys = f.partners.map((p) => L.nodes.get(p)!.y);
      if (ys.length === 2) expect(ys[0]).toBe(ys[1]);
      for (const c of f.children) for (const p of f.partners) expect(L.nodes.get(c)!.y).toBeGreaterThan(L.nodes.get(p)!.y);
    }
  });

  it('places partners adjacent and children under parents', () => {
    const t = produce(emptyTree(), (t) => {
      const a = createPerson(t, { given: 'A' });
      const { familyId } = addPartner(t, a, { create: { given: 'B' } });
      addChild(t, a, familyId, { create: { given: 'C1' } });
      addChild(t, a, familyId, { create: { given: 'C2' } });
      addChild(t, a, familyId, { create: { given: 'C3' } });
    });
    const L = layoutTree(t, undefined, t.homeId);
    const f = Object.values(t.families)[0];
    const [pa, pb] = f.partners.map((p) => L.nodes.get(p)!);
    expect(Math.abs(pa.x - pb.x)).toBeCloseTo(O.cardW + O.partnerGap);
    const mid = (pa.x + pb.x) / 2;
    const kids = f.children.map((c) => L.nodes.get(c)!.x);
    expect((Math.min(...kids) + Math.max(...kids)) / 2).toBeCloseTo(mid, 0);
  });

  it('handles disconnected components and large random trees', () => {
    const t = produce(emptyTree(), (t) => {
      let gen = [createPerson(t, { given: 'root' })];
      for (let g = 0; g < 6; g++) {
        const next: string[] = [];
        for (const p of gen) {
          const { familyId } = addPartner(t, p, { create: { given: 'sp' } });
          const n = 1 + ((p.length * 7 + g) % 3);
          for (let i = 0; i < n; i++) next.push(addChild(t, p, familyId, { create: { given: 'k' } }));
        }
        gen = next.slice(0, 120);
      }
      createPerson(t, { given: 'loner' });
      const x = createPerson(t, { given: 'island' });
      addParents(t, x, { create: { given: 'ip' } });
    });
    const t0 = performance.now();
    const L = layoutTree(t, undefined, t.homeId);
    const ms = performance.now() - t0;
    expect(L.nodes.size).toBe(Object.keys(t.persons).length);
    noOverlaps(L.nodes);
    expect(ms).toBeLessThan(3000);
  });
});

describe('ops', () => {
  it('deletes and prunes empty families', () => {
    const t = produce(emptyTree(), (t) => {
      const a = createPerson(t, { given: 'A' });
      addPartner(t, a, { create: { given: 'B' } });
    });
    const b = Object.values(t.persons).find((p) => p.given === 'B')!.id;
    const t2 = produce(t, (d) => deletePerson(d, b));
    expect(Object.keys(t2.families)).toHaveLength(0);
  });
  it('merges duplicates and their families', () => {
    let a = '', b = '', c = '';
    const t = produce(emptyTree(), (t) => {
      c = createPerson(t, { given: 'Child' });
      [a] = addParents(t, c, { create: { given: 'John', surname: 'Doe', sex: 'M' } });
      b = createPerson(t, { given: 'John', surname: 'Doe', birthDate: '1900' });
      addChild(t, b, null, { create: { given: 'Child2' } });
    });
    const t2 = produce(t, (d) => mergePersons(d, a, b));
    expect(t2.persons[b]).toBeUndefined();
    expect(t2.persons[a].birth?.date).toBe('1900');
    const fams = Object.values(t2.families).filter((f) => f.partners.includes(a));
    expect(fams).toHaveLength(1);
    expect(fams[0].children).toHaveLength(2);
  });
});

import { bloodTerm, relationship } from '../model/relationship';
describe('relationships', () => {
  it('names blood relations', () => {
    expect(bloodTerm(1, 1, 'F')).toBe('sister');
    expect(bloodTerm(2, 2, 'M')).toBe('first cousin');
    expect(bloodTerm(3, 2, 'U')).toBe('first cousin once removed');
    expect(bloodTerm(4, 4, 'U')).toBe('third cousin');
    expect(bloodTerm(2, 1, 'M')).toBe('uncle');
    expect(bloodTerm(3, 1, 'F')).toBe('great-aunt');
    expect(bloodTerm(1, 3, 'M')).toBe('grandnephew');
    expect(bloodTerm(0, 3, 'F')).toBe('great-granddaughter');
    expect(bloodTerm(4, 0, 'M')).toBe('great-great-grandfather');
  });
  it('works on the sample tree', () => {
    const t = sampleTree();
    const by = (n: string) => Object.values(t.persons).find((p) => p.given === n)!.id;
    const me = by('Camille');
    expect(relationship(t, me, by('Hugo')).label).toBe('brother');
    expect(relationship(t, me, by('Léo')).label).toBe('half-brother');
    expect(relationship(t, me, by('Chloé')).label).toBe('first cousin');
    expect(relationship(t, me, by('Louis')).label).toBe('great-grandfather');
    expect(relationship(t, me, by('Thomas')).label).toBe('husband');
    expect(relationship(t, me, by('Claire')).label).toBe('stepmother');
    expect(relationship(t, by('Thomas'), by('Julien')).label).toBe('father-in-law');
    expect(relationship(t, by('Julien'), by('Thomas')).label).toBe('son-in-law');
    expect(relationship(t, me, by('Marc')).label).toBe('uncle (by marriage)');
    const r = relationship(t, me, by('Chloé'));
    expect(r.path[0]).toBe(me);
    expect(r.path[r.path.length - 1]).toBe(by('Chloé'));
    expect(r.path).toHaveLength(5);
  });
});

import { exportGedcom, importGedcom } from '../io/gedcom';
describe('gedcom', () => {
  it('round-trips the sample tree', () => {
    const t = sampleTree();
    const ged = exportGedcom(t);
    const { tree, stats } = importGedcom(ged);
    expect(stats.persons).toBe(Object.keys(t.persons).length);
    expect(stats.families).toBe(Object.keys(t.families).length);
    const noah = Object.values(tree.persons).find((p) => p.given === 'Noah')!;
    const fam = Object.values(tree.families).find((f) => f.children.includes(noah.id))!;
    expect(fam.childRel?.[noah.id]).toBe('adopted');
    const henri = Object.values(tree.persons).find((p) => p.given === 'Henri')!;
    expect(henri.death?.date).toBe('2008');
    expect(henri.birth?.place).toBe('Annecy, France');
    const r1 = relationship(t, Object.values(t.persons).find((p) => p.given === 'Camille')!.id, Object.values(t.persons).find((p) => p.given === 'Antoine')!.id).label;
    const r2 = relationship(tree, Object.values(tree.persons).find((p) => p.given === 'Camille')!.id, Object.values(tree.persons).find((p) => p.given === 'Antoine')!.id).label;
    expect(r2).toBe(r1);
  });
  it('parses foreign GEDCOM with CONC/CONT and slashed names', () => {
    const ged = `0 HEAD\n1 CHAR UTF-8\n0 @N1@ NOTE First line\n1 CONT second\n1 CONC  line\n0 @I1@ INDI\n1 NAME Jean Baptiste /Dupont/ Jr\n1 SEX M\n1 BIRT\n2 DATE ABT 1820\n2 PLAC Paris\n1 NOTE @N1@\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME Marie/Curie/\n1 SEX F\n1 DEAT Y\n0 @I3@ INDI\n1 NAME Kid //\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n2 DATE 12 JUN 1845\n0 TRLR`;
    const { tree } = importGedcom(ged);
    const ps = Object.values(tree.persons);
    expect(ps[0].given).toBe('Jean Baptiste Jr');
    expect(ps[0].surname).toBe('Dupont');
    expect(ps[0].notes).toBe('First line\nsecond line');
    expect(ps[1].deceased).toBe(true);
    const f = Object.values(tree.families)[0];
    expect(f.marriage?.date).toBe('12 JUN 1845');
    expect(f.children).toHaveLength(1);
  });
});
