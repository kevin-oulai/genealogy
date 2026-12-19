import { describe, expect, it, beforeEach } from 'vitest';
import { produce } from 'immer';
import { addChild, addParents, addPartner, createPerson } from '../model/ops';
import { emptyTree, type TreeData } from '../model/types';
import { estimateDates } from '../research/estimate';
import { comparePlace, scoreMatch } from '../research/match';
import { _resetGeo, countryOf, distanceKm, peekGeo, seedGeo, usStateOf } from '../research/geo';
import { mDate, mPerson, matchidRelevance, type MPerson } from '../research/providers/matchid';
import { fuseFacts, groupIdentities, timelineFit, type Scored } from '../research/crosscheck';
import { cleanOcr, minePage, spotNames, tokenize, type DocQuery } from '../research/newspapers';
import { suggestRecords } from '../research/records';
import { researchContext, scoreCandidate } from '../research/index';
import type { Candidate, ExtPerson } from '../research/types';

import dupont from './fixtures/matchid-dupont.json';
import hartigan from './fixtures/loc-hartigan.txt?raw';

beforeEach(() => _resetGeo());

describe('geography', () => {
  it('haversine distance', () => {
    expect(distanceKm({ lat: 48.8566, lon: 2.3522 }, { lat: 45.764, lon: 4.8357 })).toBeGreaterThan(385);
    expect(distanceKm({ lat: 48.8566, lon: 2.3522 }, { lat: 45.764, lon: 4.8357 })).toBeLessThan(400);
  });
  it('scores places by distance once coordinates are known', () => {
    seedGeo('Saint-Girons, Ariège', { lat: 42.98, lon: 1.146, cc: 'fr' });
    seedGeo('Eycheil, France', { lat: 42.96, lon: 1.18, cc: 'fr' }); // ~3 km
    seedGeo('Castres', { lat: 43.61, lon: 2.24, cc: 'fr' }); // ~110 km
    seedGeo('Girona, Spain', { lat: 41.98, lon: 2.82, cc: 'es' });
    seedGeo('Lille', { lat: 50.63, lon: 3.06, cc: 'fr' });
    expect(comparePlace('Saint-Girons, Ariège', 'Eycheil, France')!.w).toBeGreaterThanOrEqual(1.8);
    expect(comparePlace('Saint-Girons, Ariège', 'Castres')!.key).toBe('{place}, {km} km away');
    expect(comparePlace('Saint-Girons, Ariège', 'Castres')!.w).toBeLessThan(0);
    expect(comparePlace('Saint-Girons, Ariège', 'Girona, Spain')!.key).toBe('{place}, another country');
    expect(comparePlace('Saint-Girons, Ariège', 'Lille')!.w).toBe(-3);
    // without coordinates: words
    expect(comparePlace('Thiès, Senegal', 'Thiès')!.w).toBe(2.5);
  });
  it('detects countries and US states from text', () => {
    expect(countryOf('Lyon, Rhône, France')).toBe('fr');
    expect(countryOf('Gent, België')).toBe('be');
    expect(countryOf('Dayton, Ohio, USA')).toBe('us');
    expect(countryOf('Springfield, IL')).toBe('us');
    expect(countryOf('Glasgow, Lanarkshire, Scotland')).toBe('gb-sct');
    expect(countryOf('Somewhere')).toBeUndefined();
    expect(usStateOf('Dayton, Ohio, USA')).toBe('ohio');
    expect(usStateOf('Springfield, IL')).toBe('illinois');
  });
});

describe('linkage calibration (regressions from live data)', () => {
  it('does not mistake namesakes from a fuzzy index search for Charles de Gaulle', () => {
    const ours = { given: 'Charles', surname: 'de Gaulle', sex: 'M' as const, birth: 'ABT 1890', birthPlace: 'Lille, France' };
    seedGeo('Lille, France', { lat: 50.63, lon: 3.06, cc: 'fr' });
    seedGeo('Ézy-sur-Eure, France', { lat: 48.87, lon: 1.42, cc: 'fr' });
    const galle = scoreMatch(ours, { given: 'Charles', surname: 'Galle', sex: 'M', birth: '12 NOV 1893', birthPlace: 'Ézy-sur-Eure, France' });
    const grave = scoreMatch(ours, { given: 'Charles Gustave Ernest', surname: 'De Grave', sex: 'M', birth: '1891' });
    const real = scoreMatch(ours, { given: 'Charles André Joseph Marie', surname: 'de Gaulle', sex: 'M', birth: '22 NOV 1890', birthPlace: 'Lille, France' });
    expect(galle.probability).toBeLessThan(0.5);
    expect(grave.probability).toBeLessThan(0.05);
    expect(real.probability).toBeGreaterThan(0.95);
  });
  it('weighs date agreement by precision', () => {
    const vague = scoreMatch({ given: 'A', surname: 'B', birth: 'ABT 1890' }, { given: 'A', surname: 'B', birth: '1893' });
    const exact = scoreMatch({ given: 'A', surname: 'B', birth: '1890' }, { given: 'A', surname: 'B', birth: '1890' });
    const w = (r: typeof vague) => r.evidence.find((e) => e.field === 'birth')!.weight;
    expect(w(exact)).toBeGreaterThan(3);
    expect(w(vague)).toBeLessThan(1.5);
    expect(w(vague)).toBeGreaterThan(0);
  });
});

describe('INSEE death index (matchID)', () => {
  const persons = (dupont.response.persons as MPerson[]);
  it('parses dates with unknown parts', () => {
    expect(mDate('19201113')).toBe('13 NOV 1920');
    expect(mDate('19200100')).toBe('JAN 1920');
    expect(mDate('19200000')).toBe('1920');
    expect(mDate('bad')).toBeUndefined();
  });
  it('maps people and seeds commune coordinates', () => {
    const a = mPerson(persons[0]), b = mPerson(persons[1]);
    expect(a).toMatchObject({ given: 'Jean', surname: 'Dupont', sex: 'M', birthDate: '13 NOV 1920', birthPlace: 'Saint-Girons, France', deathDate: '12 FEB 2017', deathPlace: 'Castres, France' });
    expect(a.url).toContain('q3L__ElS5sWJ');
    expect(b.given).toBe('Jean Lucien');
    expect(b.birthPlace).toBe('Paris, France');
    expect(b.deathPlace).toBe('Algérie');
    expect(peekGeo('Saint-Girons, France')).toMatchObject({ cc: 'fr' });
    expect(peekGeo('Algérie')).toBeUndefined(); // no coordinates given
  });
  it('is skipped when the person cannot be in a 1970+ index', () => {
    expect(matchidRelevance({ given: 'A', surname: 'B', sex: 'M', death: { from: 1900, to: 1902 } }).ok).toBe(false);
    expect(matchidRelevance({ given: 'A', surname: 'B', sex: 'M', birth: { from: 1820, to: 1830 } }).ok).toBe(false);
    expect(matchidRelevance({ given: 'A', surname: 'B', sex: 'M', birth: { from: 1900, to: 1905 } }).ok).toBe(true);
  });
});

// a small family: Marie (1850–1880) & Paul (1848) → Jean (1875) → Lucie (1902)
function family() {
  const ids: Record<string, string> = {};
  const t = produce(emptyTree(), (t) => {
    ids.jean = createPerson(t, { given: 'Jean', surname: 'Martin', sex: 'M', birthDate: 'ABT 1875', birthPlace: 'Saint-Girons, Ariège, France' });
    [ids.paul, ids.marie] = addParents(t, ids.jean, { create: { given: 'Paul', surname: 'Martin', sex: 'M', birthDate: '1848' } }, { create: { given: 'Marie', surname: 'Roux', sex: 'F', birthDate: '1850', deathDate: '1880' } });
    const { partnerId } = addPartner(t, ids.jean, { create: { given: 'Rose', surname: 'Blanc', sex: 'F', birthDate: '1878' } });
    ids.rose = partnerId;
    ids.lucie = addChild(t, ids.jean, null, { create: { given: 'Lucie', surname: 'Martin', sex: 'F', birthDate: '1902' } });
  });
  return { t, ids };
}
const ext = (p: Partial<ExtPerson>): ExtPerson => ({ ref: 'x', given: 'Jean', surname: 'Martin', sex: 'M', ...p });

describe('timeline fit (cross-validation against the tree)', () => {
  const { t, ids } = family();
  it('accepts a candidate that fits the family', () => {
    const ev = timelineFit(t, ids.jean, ext({ birthDate: '12 MAR 1874', deathDate: '1940' }));
    expect(ev).toHaveLength(1);
    expect(ev[0].weight).toBeGreaterThan(0);
  });
  it('rejects a namesake born after his mother died', () => {
    const ev = timelineFit(t, ids.jean, ext({ birthDate: '1885' }));
    expect(ev.some((e) => e.key === 'born after {name} died' && e.weight <= -8)).toBe(true);
  });
  it('rejects one who died before his child was born, or was too young to be a father', () => {
    expect(timelineFit(t, ids.jean, ext({ birthDate: '1872', deathDate: '1899' })).some((e) => e.key === 'died before {name} was born')).toBe(true);
    expect(timelineFit(t, ids.jean, ext({ birthDate: '1895' })).some((e) => e.key.startsWith('would have been'))).toBe(true);
  });
  it('flows into the match score', () => {
    const est = estimateDates(t);
    const ctx = researchContext(t, ids.jean, est);
    const good: Candidate = { provider: 'p', key: 'a', title: '', kind: '', principal: ext({ birthDate: '1875', birthPlace: 'Saint-Girons' }), spouses: [], children: [], expandable: false };
    const bad: Candidate = { ...good, key: 'b', principal: ext({ birthDate: '1881', birthPlace: 'Saint-Girons' }) };
    expect(scoreCandidate(ctx, good).probability).toBeGreaterThan(0.9);
    expect(scoreCandidate(ctx, bad).probability).toBeLessThan(0.2);
  });
});

describe('identities across sources and fact fusion', () => {
  const { t, ids } = family();
  const est = estimateDates(t);
  const ctx = researchContext(t, ids.jean, est);
  const mk = (provider: string, sourceType: Scored['sourceType'], p: Partial<ExtPerson>, extra: Partial<Candidate> = {}): Scored => {
    const c: Candidate = { provider, key: `${provider}:${p.ref ?? 'x'}`, title: '', kind: 'k', principal: ext(p), spouses: [], children: [], expandable: false, ...extra };
    return { ...c, providerName: provider.toUpperCase(), sourceType, match: scoreCandidate(ctx, c) };
  };
  const rec = mk('openarch', 'record', { ref: 'r1', birthDate: '12 MAR 1875', birthPlace: 'Saint-Girons, France' }, { father: ext({ ref: 'f', given: 'Paul' }), mother: ext({ ref: 'm', given: 'Marie', surname: 'Roux', sex: 'F' }) });
  const tree = mk('wikitree', 'tree', { ref: 'w1', birthDate: '1875', birthPlace: 'Saint-Girons', deathDate: '3 JUN 1950', deathPlace: 'Toulouse' });
  const kb = mk('wikidata', 'kb', { ref: 'k1', birthDate: '1876', deathDate: '1951' });
  const namesake = mk('openarch', 'record', { ref: 'r2', birthDate: '1846', birthPlace: 'Lille' });
  const all = [rec, tree, kb, namesake].sort((a, b) => b.match.score - a.match.score);

  it('clusters hits that describe the same individual, not namesakes', () => {
    const idn = groupIdentities(all);
    const top = idn[0];
    // Wikidata's 1876–1951 is within a year of the others: plausibly the same man, with a slip
    expect(top.members.map((m) => m.provider).sort()).toEqual(['openarch', 'wikidata', 'wikitree']);
    expect(top.corroboration.length).toBe(2);
    expect(top.score).toBeGreaterThan(top.lead.match.score);
    expect(idn.find((i) => i.members.includes(namesake))!.members).toHaveLength(1);
  });
  it('fuses facts by reliability and compares them with the tree', () => {
    const top = groupIdentities(all)[0];
    const facts = Object.fromEntries(fuseFacts(t, ids.jean, top).map((f) => [f.field, f]));
    expect(facts.birth.value).toBe('12 MAR 1875');
    expect(facts.birth.status).toBe('refines'); // tree says ABT 1875
    expect(facts.birth.conflicts.map((c) => c.value)).toEqual(['1876']);
    expect(facts.birthPlace.status).toBe('confirms');
    expect(facts.death.value).toBe('3 JUN 1950');
    expect(facts.death.status).toBe('new');
    expect(facts.death.conflicts).toHaveLength(1);
    expect(facts.mother.status).toBe('confirms');
  });
});

describe('newspaper mining', () => {
  it('repairs OCR joins and duplicated alternates', () => {
    expect(cleanOcr('Major ThomasHartigan ThomasHartigan I\nHartigan chair-\nman')).toBe('Major Thomas Hartigan I Hartigan chairman');
  });
  it('spots names, initials, surname-first and Mrs. forms', () => {
    const hows = (s: string) => spotNames(tokenize(s), 'Thomas', 'Hartigan').map((h) => h.how);
    expect(hows('yesterday Thomas J. Hartigan arrived')).toEqual(['full name']);
    expect(hows('the estate of Hartigan, Thomas was settled')).toEqual(['surname first']);
    expect(hows('a letter from Thos. Hartigan, Esq.')).toEqual(['full name']);
    expect(hows('T. Hartigan won')).toEqual(['initial']);
    expect(hows('Thomas Smith and Hartigan')).toEqual([]);
    const m = spotNames(tokenize('the funeral of Mrs. John Smith was held'), 'Mary', 'Jones', { given: 'John', surname: 'Smith' });
    expect(m[0].how).toBe('as Mrs.');
  });
  it('scores real OCR: name + place + relatives + fitting age beat a bare mention', () => {
    const page = hartigan;
    const bare = minePage(page, { given: 'Thomas', surname: 'Hartigan', places: [], relatives: [] }, 1908.5)!;
    expect(bare.evidence[0].key).toBe('named on the page ({how})');
    const text = 'DIED. SMITH—At his home in Dayton, May 30, John Henry Smith, aged 67 years. He leaves a widow, Mary Smith, and a son, Albert Smith. Funeral Monday.';
    const q: DocQuery = { given: 'John', surname: 'Smith', sex: 'M', birth: { from: 1844, to: 1846 }, death: { from: 1912, to: 1912 }, places: ['Dayton, Ohio'], relatives: [{ role: 'spouse', given: 'Mary', surname: 'Jones' }, { role: 'child', given: 'Albert', surname: 'Smith' }] };
    const r = minePage(text, q, 1912.4)!;
    expect(r.kind).toBe('death');
    const keys = r.evidence.map((e) => e.key);
    expect(keys).toContain('age {age} fits');
    expect(keys).toContain('mentions {place}');
    expect(keys).toContain('death notice dated when they died');
    expect(r.evidence.filter((e) => e.field === 'relative')).toHaveLength(2);
    expect(r.probability).toBeGreaterThan(0.95);
    expect(r.highlights.some((h) => h.kind === 'age')).toBe(true);
    expect(r.snippet).toContain('John Henry Smith');
    const wrongAge = minePage(text, { ...q, birth: { from: 1880, to: 1882 }, relatives: [] }, 1912.4)!;
    expect(wrongAge.evidence.some((e) => e.field === 'age' && e.weight < 0)).toBe(true);
  });
});

describe('record availability', () => {
  it('suggests French registers, censuses with ages and the military class', () => {
    let id = '';
    const t: TreeData = produce(emptyTree(), (t) => { id = createPerson(t, { given: 'Jean', surname: 'Martin', sex: 'M', birthDate: '1850', birthPlace: 'Lyon, France', deathDate: '1912' }); });
    const r = suggestRecords(t, id, estimateDates(t));
    expect(r.country).toBe('fr');
    const by = Object.fromEntries(r.suggestions.map((s) => [s.id, s]));
    expect(by['fr-census'].when[0]).toBe('1851 · ~1');
    expect(by['fr-census'].when.at(-1)).toBe('1911 · ~61');
    expect(by['fr-military'].vars).toEqual({ year: '1870' });
    expect(by['fr-parish']).toBeUndefined(); // born after 1792
    expect(by['fr-insee']).toBeUndefined(); // died before 1970
    expect(r.guide).toContain('France_Genealogy');
  });
  it('uses relatives’ places and skips men-only records for women', () => {
    let id = '';
    const t: TreeData = produce(emptyTree(), (t) => {
      id = createPerson(t, { given: 'Ann', surname: 'Lee', sex: 'F', birthDate: '1885' });
      addParents(t, id, { create: { given: 'Tom', surname: 'Lee', sex: 'M', birthPlace: 'Dayton, Ohio, USA' } });
    });
    const r = suggestRecords(t, id, estimateDates(t));
    expect(r.country).toBe('us');
    const ids = r.suggestions.map((s) => s.id);
    expect(ids).toContain('us-census');
    expect(ids).not.toContain('us-ww1');
    expect(r.suggestions.find((s) => s.id === 'us-census')!.when).not.toContain('1890 · ~5');
  });
});
