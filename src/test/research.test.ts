import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { estimateDates, searchWindow } from '../research/estimate';
import { addChild, addParents, addPartner, createPerson } from '../model/ops';
import { emptyTree } from '../model/types';

describe('date estimation (STN + soft model)', () => {
  it('bounds and estimates undated parents from a dated child', () => {
    let kid = '', dad = '', mom = '';
    const t = produce(emptyTree(), (t) => {
      kid = createPerson(t, { given: 'Kid', birthDate: '1900' });
      [dad, mom] = addParents(t, kid, { create: { given: 'Dad', sex: 'M' } }, { create: { given: 'Mom', sex: 'F' } });
    });
    const e = estimateDates(t);
    const d = e.birth.get(dad)!, m = e.birth.get(mom)!;
    expect(d.hi).toBeCloseTo(1900 + 1 - 13, 0); // 1900 is a year range: latest 1900.99 − 13
    expect(d.lo).toBeCloseTo(1900 - 80, 0);
    expect(m.lo).toBeCloseTo(1900 - 55, 0);
    expect(d.est!).toBeGreaterThan(1862);
    expect(d.est!).toBeLessThan(1874);
    expect(m.est!).toBeGreaterThan(d.est!); // mothers typically younger
    expect(d.recorded).toBe(false);
    const w = searchWindow(d)!;
    expect(w.from).toBeLessThan(d.est!);
    expect(w.to).toBeLessThanOrEqual(1888);
  });

  it('propagates through several generations and siblings', () => {
    let gp = '', sib = '';
    const t = produce(emptyTree(), (t) => {
      const a = createPerson(t, { given: 'A', birthDate: '1950' });
      const [p] = addParents(t, a, { create: { given: 'P', sex: 'M' } });
      [gp] = addParents(t, p, { create: { given: 'GP', sex: 'M' } });
      sib = addChild(t, gp, null, { create: { given: 'Sib' } });
    });
    const e = estimateDates(t);
    expect(e.birth.get(gp)!.est!).toBeGreaterThan(1870);
    expect(e.birth.get(gp)!.est!).toBeLessThan(1905);
    expect(e.birth.get(gp)!.hi).toBeLessThanOrEqual(1951 - 26 + 0.01);
    expect(Math.abs(e.birth.get(sib)!.est! - (e.birth.get(gp)!.est! + 31))).toBeLessThan(8);
  });

  it('uses death dates and marriage dates as constraints', () => {
    let kid = '';
    const t = produce(emptyTree(), (t) => {
      const mom = createPerson(t, { given: 'Mom', sex: 'F', deathDate: '1880' });
      const { familyId } = addPartner(t, mom, { create: { given: 'Dad', sex: 'M' } });
      t.families[familyId].marriage = { date: '1860' };
      kid = addChild(t, mom, familyId, { create: { given: 'Kid' } });
    });
    const e = estimateDates(t);
    expect(e.birth.get(kid)!.hi).toBeLessThanOrEqual(1881);
    expect(e.birth.get(kid)!.est!).toBeGreaterThan(1855);
  });

  it('detects impossible data', () => {
    const t = produce(emptyTree(), (t) => {
      const kid = createPerson(t, { given: 'Kid', birthDate: '1900' });
      addParents(t, kid, { create: { given: 'Dad', sex: 'M', birthDate: '1950' } });
    });
    expect(estimateDates(t).conflicts.length).toBeGreaterThan(0);
  });

  it('leaves unanchored people unestimated', () => {
    let a = '';
    const t = produce(emptyTree(), (t) => { a = createPerson(t, { given: 'A' }); addParents(t, a, { create: { given: 'B' } }); });
    expect(estimateDates(t).birth.get(a)!.est).toBeUndefined();
  });
});

import { compareGiven, compareSurname, jaroWinkler, phoneticKey, scoreMatch } from '../research/match';
describe('record linkage', () => {
  it('jaro-winkler', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 2);
    expect(jaroWinkler('dixon', 'dicksonx')).toBeCloseTo(0.813, 2);
  });
  it('phonetic keys collapse spelling variants', () => {
    expect(phoneticKey('Dupont')).toBe(phoneticKey('Dupond'));
    expect(phoneticKey('Meyer')).toBe(phoneticKey('Mayer'));
    expect(phoneticKey('Schmidt')).toBe(phoneticKey('Schmitt'));
    expect(phoneticKey('Philippe')).toBe(phoneticKey('Filipe'));
    expect(phoneticKey('Laurent')).not.toBe(phoneticKey('Martin'));
  });
  it('compares names across languages', () => {
    expect(compareGiven('Jean Baptiste', 'Johann')).toBe('equivalent');
    expect(compareGiven('Marie Louise', 'Louise')).toBe('exact');
    expect(compareGiven('J.', 'John')).toBe('initial');
    expect(compareGiven('Pierre', 'Paul')).toBe('different');
    expect(compareSurname('Van der Berg', 'Berg')).toBe('equivalent');
    expect(compareSurname('Lefèvre', 'LEFEBVRE')).not.toBe('different');
  });
  it('scores a strong match above a namesake', () => {
    const ours = { given: 'Jean', surname: 'Dupont', sex: 'M' as const, birth: { from: 1830, to: 1846, est: 1838 }, birthPlace: 'Lyon, France', father: { given: 'Pierre', surname: 'Dupont' } };
    const good = scoreMatch(ours, { given: 'Jean Baptiste', surname: 'Dupond', sex: 'M', birth: '1839', birthPlace: 'Lyon', father: { given: 'Pierre', surname: 'Dupond' } });
    const namesake = scoreMatch(ours, { given: 'Jean', surname: 'Dupont', sex: 'M', birth: '1790', birthPlace: 'Paris', father: { given: 'Louis', surname: 'Dupont' } });
    const woman = scoreMatch(ours, { given: 'Jeanne', surname: 'Dupont', sex: 'F', birth: '1838' });
    expect(good.probability).toBeGreaterThan(0.95);
    expect(namesake.probability).toBeLessThan(0.05);
    expect(woman.probability).toBeLessThan(0.2);
    expect(good.evidence.find((e) => e.field === 'father')!.weight).toBeGreaterThan(0);
  });
});

import { importGraph } from '../research/import';
import type { ExtGraph } from '../research/types';
import { parentsOf, childrenOf, partnersOf } from '../model/people';
describe('pedigree import', () => {
  const graph: ExtGraph = {
    provider: 'test',
    people: {
      k: { ref: 'k', given: 'Jean', surname: 'Martin', sex: 'M', birthDate: '1900', fatherRef: 'f', motherRef: 'm' },
      f: { ref: 'f', given: 'Paul', surname: 'Martin', sex: 'M', birthDate: '1870', fatherRef: 'gf' },
      m: { ref: 'm', given: 'Rose', surname: 'Petit', sex: 'F', birthDate: '1874' },
      gf: { ref: 'gf', given: 'Louis', surname: 'Martin', sex: 'M', birthDate: 'ABT 1840', deathDate: '1910', deathPlace: 'Lyon' },
      s: { ref: 's', given: 'Anne', surname: 'Roux', sex: 'F', birthDate: '1902' },
      c1: { ref: 'c1', given: 'Marc', surname: 'Martin', sex: 'M', birthDate: '1925', fatherRef: 'k', motherRef: 's' },
      c2: { ref: 'c2', given: 'Claire', surname: 'Martin', sex: 'F', birthDate: '1928', fatherRef: 'k', motherRef: 's' },
    },
  };
  it('adds missing ancestors, reuses existing ones, and is idempotent', () => {
    let kid = '', dad = '';
    const t0 = produce(emptyTree(), (t) => {
      kid = createPerson(t, { given: 'Jean', surname: 'Martin', sex: 'M', birthDate: '1900' });
      [dad] = addParents(t, kid, { create: { given: 'Paul', surname: 'Martin', sex: 'M' } }); // no date: gets filled
    });
    let rep: ReturnType<typeof importGraph> | undefined;
    const t1 = produce(t0, (t) => { rep = importGraph(t, graph, 'Test', 'k', kid, { up: true, down: false }); });
    expect(rep!.created).toHaveLength(2); // mother, grandfather
    expect(rep!.matched).toContain(dad);
    expect(t1.persons[dad].birth?.date).toBe('1870');
    expect(t1.persons[dad].sources?.[0].provider).toBe('Test');
    expect(parentsOf(t1, kid)).toHaveLength(2);
    expect(parentsOf(t1, dad)).toHaveLength(1);
    expect(Object.keys(t1.persons)).toHaveLength(4);
    const t2 = produce(t1, (t) => { rep = importGraph(t, graph, 'Test', 'k', kid, { up: true, down: false }); });
    expect(rep!.created).toHaveLength(0);
    expect(Object.keys(t2.persons)).toHaveLength(4);
  });
  it('adds descendants with their other parent, matching existing children', () => {
    let kid = '';
    const t0 = produce(emptyTree(), (t) => {
      kid = createPerson(t, { given: 'Jean', surname: 'Martin', sex: 'M', birthDate: '1900' });
      addChild(t, kid, null, { create: { given: 'Marc', surname: 'Martin', sex: 'M', birthDate: 'c. 1925' } });
    });
    const t1 = produce(t0, (t) => { importGraph(t, graph, 'Test', 'k', kid, { up: false, down: true }); });
    expect(childrenOf(t1, kid)).toHaveLength(2);
    expect(partnersOf(t1, kid)).toHaveLength(1);
    expect(Object.keys(t1.persons)).toHaveLength(4); // Jean, Marc (matched), Claire, Anne
    // Marc is now child of Jean & Anne
    const marc = Object.values(t1.persons).find((p) => p.given === 'Marc')!;
    expect(parentsOf(t1, marc.id)).toHaveLength(2);
  });
  it('refuses to put a conflicting parent', () => {
    let kid = '';
    const t0 = produce(emptyTree(), (t) => {
      kid = createPerson(t, { given: 'Jean', surname: 'Martin', sex: 'M', birthDate: '1900' });
      addParents(t, kid, { create: { given: 'Albert', surname: 'Durand', sex: 'M', birthDate: '1850' } });
    });
    let rep: ReturnType<typeof importGraph> | undefined;
    produce(t0, (t) => { rep = importGraph(t, graph, 'Test', 'k', kid, { up: true, down: false }); });
    expect(rep!.skipped.some((s) => s.ext.ref === 'f')).toBe(true);
  });
});

import { exportGedcom, importGedcom } from '../io/gedcom';
describe('sources in GEDCOM', () => {
  it('round-trips citations through SOUR records', () => {
    const t = produce(emptyTree(), (d) => {
      const a = createPerson(d, { given: 'Jan', surname: 'Visser', sex: 'M', birthDate: '1851' });
      d.persons[a].sources = [
        { title: 'Jan Visser (1851–1910)', url: 'https://www.wikitree.com/wiki/Visser-1', provider: 'WikiTree', ref: 'Visser-1' },
        { title: 'Birth record, Amsterdam 1851', provider: 'Open Archives', note: 'Father: Pieter' },
      ];
      const b = createPerson(d, { given: 'Pieter', surname: 'Visser', sex: 'M' });
      d.persons[b].sources = [{ title: 'Birth record, Amsterdam 1851', provider: 'Open Archives' }];
    });
    const ged = exportGedcom(t);
    expect(ged.match(/^0 @S\d+@ SOUR/gm)?.length).toBe(2); // shared source record
    const back = importGedcom(ged).tree;
    const jan = Object.values(back.persons).find((p) => p.given === 'Jan')!;
    expect(jan.sources).toEqual([
      { title: 'Jan Visser (1851–1910)', url: 'https://www.wikitree.com/wiki/Visser-1', provider: 'WikiTree', note: 'Visser-1' },
      { title: 'Birth record, Amsterdam 1851', provider: 'Open Archives', note: 'Father: Pieter' },
    ]);
    expect(importGedcom(ged).stats.skipped).toEqual([]);
  });
});

import { sampleTree } from '../model/sample';
import { dateRange } from '../model/dates';
describe('estimation regressions', () => {
  it('day-precision dates form a valid interval', () => {
    const r = dateRange('12 APR 1992')!;
    expect(r.max).toBeGreaterThan(r.min);
    expect(r.max - r.min).toBeLessThan(0.01);
  });
  it('a consistent tree has no conflicts, and a contradiction flags only those involved', () => {
    const t = sampleTree();
    expect(estimateDates(t).conflicts).toEqual([]);
    const bad = produce(t, (d) => {
      const kid = Object.values(d.persons).find((p) => p.given === 'Lina')!;
      kid.birth = { date: '1900' }; // born decades before her parents
    });
    const c = estimateDates(bad).conflicts.map((id) => bad.persons[id].given);
    expect(c.length).toBeGreaterThan(0);
    expect(c.length).toBeLessThan(6);
    expect(c).not.toContain('Louis');
  });
});

import { parseA2A, relativesOf, relInfo } from '../research/providers/openarch';
import marriage from './fixtures/openarch-marriage.json';
import death from './fixtures/openarch-death.json';
describe('Open Archives A2A records (real samples)', () => {
  it('reads relation labels in several languages', () => {
    expect(relInfo('Vader van de bruidegom')).toEqual({ kind: 'father', side: 'groom' });
    expect(relInfo('Moeder van de bruid')).toEqual({ kind: 'mother', side: 'bride' });
    expect(relInfo('Bruid')).toEqual({ kind: 'principal', side: 'bride' });
    expect(relInfo('Mother of the groom')).toEqual({ kind: 'mother', side: 'groom' });
    expect(relInfo('Overledene')).toEqual({ kind: 'principal', side: 'main' });
    expect(relInfo('other:(ex-)partner')).toEqual({ kind: 'partner', side: 'main' });
  });
  it('sees relatives from the searched person, not from the record subject', () => {
    const m = parseA2A(marriage as Record<string, unknown>);
    expect(m.eventDate).toBe('31 JAN 1852'); // from the act when the event has no date
    const fatherOfGroom = m.people.find((p) => p.person.given === 'Evert Jan')!;
    const r = relativesOf(m.people, fatherOfGroom);
    expect(r.father).toBeUndefined();
    expect(r.spouses.map((s) => s.given)).toEqual(['Jacoba Johanna']);
    expect(r.children.map((s) => s.given)).toEqual(['Hendrik Jan']);
    const groom = m.people.find((p) => p.person.given === 'Hendrik Jan')!;
    const g = relativesOf(m.people, groom);
    expect([g.father?.given, g.mother?.given, g.spouses[0]?.given]).toEqual(['Evert Jan', 'Jacoba Johanna', 'Marritje']);
    expect(groom.person.birthDate).toBe('BET 1824 AND 1825'); // aged 27 in 1852
    expect(groom.person.sex).toBe('M');
    const bride = m.people.find((p) => p.person.given === 'Marritje')!;
    expect(relativesOf(m.people, bride).father?.given).toBe('Gerrit');
  });
  it('dates the death of the deceased only', () => {
    const d = parseA2A(death as Record<string, unknown>);
    const deceased = d.people.find((p) => p.person.given === 'Harmen')!;
    expect(deceased.person.deathDate).toBe('15 MAR 1851');
    expect(deceased.person.birthDate).toBe('BET 1794 AND 1795');
    const father = d.people.find((p) => p.person.given === 'Gerrit Jan')!;
    expect(father.person.deathDate).toBeUndefined();
    expect(relativesOf(d.people, father).children[0].given).toBe('Harmen');
    expect(relativesOf(d.people, deceased).spouses[0].given).toBe('Jenneken');
  });
});
