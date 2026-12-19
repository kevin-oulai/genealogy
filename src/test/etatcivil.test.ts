import { describe, expect, it, beforeEach } from 'vitest';
import { produce } from 'immer';
import { addParents, addPartner, createPerson } from '../model/ops';
import { emptyTree, type TreeData } from '../model/types';
import { estimateDates } from '../research/estimate';
import { _resetGeo } from '../research/geo';
import { aligned, findDates, fromRepublican, numberValue, resolveYears } from '../research/etatcivil/numbers';
import { readAct, splitName } from '../research/etatcivil/acte';
import { departementOf } from '../research/etatcivil/departments';
import { analyseAct, importAct } from '../research/etatcivil/compare';

// illustrative transcriptions written in the formulas of the period (not verbatim copies of real acts)
import naissance1890 from './fixtures/actes/naissance-1890.txt?raw';
import deces1970 from './fixtures/actes/deces-1970.txt?raw';
import mariage1846 from './fixtures/actes/mariage-1846.txt?raw';
import decesAn12 from './fixtures/actes/deces-an12.txt?raw';
import naissance1923 from './fixtures/actes/naissance-1923.txt?raw';

beforeEach(() => _resetGeo());

const who = (act: ReturnType<typeof readAct>, role: string, of?: number) =>
  act.persons.filter((p) => p.role === role && (of === undefined || p.of === of)).map((p) => `${p.given} ${p.surname}`.trim());

describe('numbers and dates in words', () => {
  it('reads French numbers', () => {
    expect(numberValue('mil huit cent quatre-vingt-dix')).toBe(1890);
    expect(numberValue('mil sept cent quatre vingt douze')).toBe(1792);
    expect(numberValue('mil neuf cent soixante-dix')).toBe(1970);
    expect(numberValue('quarante et un')).toBe(41);
    expect(numberValue('soixante et onze')).toBe(71);
    expect(numberValue('quatre-vingts')).toBe(80);
    expect(numberValue('dix-huit cent quinze')).toBe(1815);
    expect(numberValue('deux mille')).toBe(2000);
    expect(numberValue('1er')).toBe(1);
  });
  it('converts the Republican calendar', () => {
    expect(fromRepublican(12, 2, 15)).toEqual({ y: 1803, m: 11, d: 7 }); // 15 brumaire XII
    expect(fromRepublican(8, 2, 18)).toEqual({ y: 1799, m: 11, d: 9 }); // 18 brumaire VIII (the coup)
    expect(fromRepublican(2, 11, 9)).toEqual({ y: 1794, m: 7, d: 27 }); // 9 thermidor II
  });
  it('finds dates written in every style', () => {
    const ds = findDates(aligned("le douze 7bre 1750, et le premier janvier mil huit cent, le neuf thermidor an deux"));
    resolveYears(ds);
    expect(ds.map((d) => [d.d, d.m, d.y])).toEqual([[12, 9, 1750], [1, 1, 1800], [27, 7, 1794]]);
  });
});

describe('names and places', () => {
  it('splits given names and surname', () => {
    expect(splitName(['Henri', 'Charles', 'Alexandre', 'de', 'Gaulle'])).toEqual({ given: 'Henri Charles Alexandre', surname: 'de Gaulle' });
    expect(splitName(['Jean', 'Baptiste', 'DUPONT'])).toEqual({ given: 'Jean Baptiste', surname: 'Dupont' });
    expect(splitName(['DUPONT', 'Jean'])).toEqual({ given: 'Jean', surname: 'Dupont' });
    expect(splitName(['Jean', 'Martin'])).toEqual({ given: 'Jean', surname: 'Martin' });
    expect(splitName(['Charles', 'André'], true)).toEqual({ given: 'Charles André', surname: '' });
  });
  it('finds the département of a place', () => {
    expect(departementOf('Lille, Nord, France')?.code).toBe('59');
    expect(departementOf('Le Puy (43)')?.code).toBe('43');
    expect(departementOf('Yssingeaux, Haute-Loire')?.code).toBe('43');
    expect(departementOf('Paris 14e')?.code).toBe('75');
    expect(departementOf('Rouen, Seine-Inférieure')?.code).toBe('76');
    expect(departementOf('Bastia (2B)')?.code).toBe('2B');
  });
});

describe('reading acts', () => {
  it('old-style birth act with a marginal marriage', () => {
    const a = readAct(naissance1890);
    expect(a.type).toBe('birth');
    expect(a.date).toBe('23 NOV 1890');
    expect(a.event).toEqual({ date: '22 NOV 1890', place: 'Lille, Nord, France' });
    const child = a.persons.find((p) => p.role === 'subject')!;
    expect(child).toMatchObject({ given: 'Charles André Joseph Marie', surname: 'de Gaulle', sex: 'M' });
    expect(who(a, 'father', child.i)).toEqual(['Henri Charles Alexandre de Gaulle']); // "de lui déclarant"
    expect(who(a, 'mother', child.i)).toEqual(['Jeanne Caroline Marie Maillot']);
    expect(a.persons.find((p) => p.role === 'father')).toMatchObject({ age: 41, occupation: 'professeur' });
    expect(who(a, 'witness')).toEqual(['Gustave de Corbie', 'Jules Émile Maillot']);
    expect(a.persons.find((p) => p.given === 'Jules Émile')?.relation).toBe("oncle de l'enfant");
    expect(a.marriage).toMatchObject({ date: '7 APR 1921', place: 'Calais, Pas-de-Calais, France' });
    expect(who(a, 'spouse', child.i)).toEqual(['Yvonne Charlotte Anne Marie Vendroux']);
    expect(who(a, 'officer')).toEqual(['Charles Delesalle']);
  });
  it('modern death act', () => {
    const a = readAct(deces1970);
    expect(a.type).toBe('death');
    expect(a.date).toBe('10 NOV 1970');
    expect(a.event.date).toBe('9 NOV 1970');
    expect(a.event.place).toBe('Colombey-les-Deux-Églises, Haute-Marne, France');
    const s = a.persons.find((p) => p.role === 'subject')!;
    expect(s).toMatchObject({ surname: 'de Gaulle', birthDate: '22 NOV 1890', birthPlace: 'Lille, Nord, France' });
    expect(a.persons.filter((p) => p.role === 'father' || p.role === 'mother').every((p) => p.deceased)).toBe(true);
    expect(who(a, 'spouse', s.i)).toEqual(['Yvonne Charlotte Anne Marie Vendroux']);
    expect(a.persons.find((p) => p.role === 'declarant')).toMatchObject({ given: 'Philippe', age: 49, occupation: 'officier de marine', relation: 'fils du défunt' });
  });
  it('marriage act: both spouses and both families', () => {
    const a = readAct(mariage1846);
    expect(a.type).toBe('marriage');
    expect(a.event.date).toBe('12 MAY 1846');
    const g = a.persons.find((p) => p.role === 'groom')!, b = a.persons.find((p) => p.role === 'bride')!;
    expect(g).toMatchObject({ given: 'Jean Baptiste', surname: 'Dupont', age: 27, occupation: 'cultivateur', birthDate: '3 MAR 1819' });
    expect(b).toMatchObject({ given: 'Rosalie', surname: 'Martin', age: 22, birthPlace: 'Valenciennes, Nord, France' });
    expect(who(a, 'father', g.i)).toEqual(['Louis Joseph Dupont']);
    expect(a.persons.find((p) => p.role === 'mother' && p.of === g.i)).toMatchObject({ surname: 'Leroy', deceased: true });
    expect(who(a, 'father', b.i)).toEqual(['Pierre Martin']);
    expect(who(a, 'mother', b.i)).toEqual(['Marie Anne Petit']);
    expect(who(a, 'witness')).toEqual(['Antoine Dupont', 'Jacques Leclercq']);
  });
  it('Republican-calendar death act with relative day', () => {
    const a = readAct(decesAn12);
    expect(a.type).toBe('death');
    expect(a.date).toBe('7 NOV 1803');
    expect(a.event.date).toBe('6 NOV 1803'); // "décédée hier"
    const s = a.persons.find((p) => p.role === 'subject')!;
    expect(s).toMatchObject({ given: 'Marie Jeanne', surname: 'Lambert', sex: 'F', age: 70 });
    expect(a.persons.find((p) => p.role === 'spouse')).toMatchObject({ given: 'Nicolas', sex: 'M', deceased: true });
    expect(who(a, 'declarant')).toEqual(['Pierre Durand', 'François Caron']);
  });
  it('modern birth act with given names only', () => {
    const a = readAct(naissance1923);
    const c = a.persons.find((p) => p.role === 'subject')!;
    expect(c).toMatchObject({ given: 'Germaine Louise', surname: 'Bertrand', sex: 'F' });
    expect(a.event.date).toBe('4 FEB 1923');
    expect(a.event.place).toBe('Amiens, Somme, France');
    expect(a.persons.find((p) => p.role === 'father')?.residence).toBe('Amiens, Somme, France');
  });
  it('a birth late in December registered in January belongs to the previous year', () => {
    const a = readAct("L'an mil huit cent cinquante, le deux janvier, par devant nous, maire de la commune de Rodez, est comparu Pierre BRUN, âgé de trente ans, cordonnier, lequel nous a présenté un enfant du sexe féminin, né le trente et un décembre, de lui déclarant et de Marie VIDAL, son épouse, auquel il a donné les prénoms de Rose.");
    expect(a.event.date).toBe('31 DEC 1849');
    expect(a.persons.find((p) => p.role === 'subject')).toMatchObject({ given: 'Rose', surname: 'Brun', sex: 'F' });
  });
});

describe('other formulas', () => {
  it('parish baptism with an abbreviated month and "né d’hier"', () => {
    const a = readAct("Le douze 7bre mil sept cent cinquante a été baptisé Jean, né d'hier, fils légitime de Pierre GIRARD, laboureur, et de Marie BLANC, son épouse. Le parrain a été Jean BLANC, oncle maternel, la marraine Anne GIRARD, qui ont déclaré ne savoir signer.");
    expect(a.type).toBe('birth');
    expect(a.event.date).toBe('11 SEP 1750');
    expect(a.persons.find((p) => p.role === 'subject')).toMatchObject({ given: 'Jean', surname: 'Girard', sex: 'M' });
    expect(who(a, 'father')).toEqual(['Pierre Girard']);
    expect(who(a, 'mother')).toEqual(['Marie Blanc']);
    expect(who(a, 'witness')).toEqual(['Jean Blanc', 'Anne Girard']);
  });
  it('death act with figures, widower and two declarants', () => {
    const a = readAct("Acte de décès. Le 3 mars 1902, à 8 heures du matin, est décédé en son domicile à Rodez, Pierre Auguste COMBES, âgé de 74 ans, cultivateur, né à Espalion, fils de feu Jean COMBES et de feue Marie VERNHES, veuf de Rose ALBOUY. Dressé le 4 mars 1902 sur la déclaration de Louis COMBES, 45 ans, cultivateur, fils du défunt, et de Jean MAZARS, 50 ans, voisin.");
    expect(a).toMatchObject({ type: 'death', date: '4 MAR 1902', event: { date: '3 MAR 1902', place: 'Rodez, Aveyron, France' } });
    expect(a.persons.find((p) => p.role === 'spouse')).toMatchObject({ given: 'Rose', surname: 'Albouy', deceased: true });
    expect(a.persons.filter((p) => p.role === 'declarant').map((p) => p.relation)).toEqual(['fils du défunt', 'voisin']);
  });
});

describe('comparing an act with the tree', () => {
  const tree = (): { t: TreeData; id: string } => {
    let id = '';
    const t = produce(emptyTree(), (d) => {
      id = createPerson(d, { given: 'Charles', surname: 'de Gaulle', sex: 'M', birthDate: '1890', birthPlace: 'Lille, France' });
      addParents(d, id, { create: { given: 'Henri', surname: 'de Gaulle', sex: 'M' } });
    });
    return { t, id };
  };
  it('scores the act, lists its facts and imports the chosen ones with a citation', () => {
    const { t, id } = tree();
    const act = readAct(naissance1890);
    const an = analyseAct(t, id, estimateDates(t), act)!;
    expect(an.hit.match.probability).toBeGreaterThan(0.95);
    const f = Object.fromEntries(an.facts.map((x) => [x.field, x]));
    expect(f.birth).toMatchObject({ value: '22 NOV 1890', status: 'refines' });
    expect(f.father.status).toBe('confirms');
    expect(f.mother.status).toBe('new');
    expect(f.spouse.status).toBe('new');
    expect(f.marriage).toMatchObject({ value: '7 APR 1921', status: 'new' });
    const chosen = new Set(an.facts.filter((x) => x.applicable).map((x) => x.field));
    let res = { created: 0, matched: 0, facts: 0 };
    const t2 = produce(t, (d) => { res = importAct(d, id, act, an, chosen, naissance1890); });
    expect(res.created).toBe(2); // mother and wife; the father was already there
    const p = t2.persons[id];
    expect(p.birth?.date).toBe('22 NOV 1890');
    expect(p.sources?.[0]).toMatchObject({ provider: 'État civil', title: 'Acte de naissance de Charles André Joseph Marie de Gaulle, Lille, 23 NOV 1890' });
    expect(p.sources?.[0].note).toContain('quatre-vingt-dix');
    const fams = Object.values(t2.families);
    expect(fams.find((x) => x.partners.includes(id))?.marriage).toEqual({ date: '7 APR 1921', place: 'Calais, Pas-de-Calais, France' });
    const parents = fams.find((x) => x.children.includes(id))!.partners.map((q) => t2.persons[q].given);
    expect(parents.sort()).toEqual(['Henri', 'Jeanne Caroline Marie']);
    // the existing father got the act as a source, without a second copy of the transcription
    const fa = Object.values(t2.persons).find((x) => x.given === 'Henri')!;
    expect(fa.sources?.length).toBe(1);
    expect(fa.sources?.[0].note).toBeUndefined();
  });
  it('picks the right spouse in a marriage act and adds the in-laws', () => {
    let id = '';
    const t = produce(emptyTree(), (d) => {
      id = createPerson(d, { given: 'Rosalie', surname: 'Martin', sex: 'F', birthDate: 'ABT 1824' });
      addPartner(d, id, { create: { given: 'Jean-Baptiste', surname: 'Dupont', sex: 'M' } });
    });
    const act = readAct(mariage1846);
    const an = analyseAct(t, id, estimateDates(t), act)!;
    expect(act.persons[an.pi].role).toBe('bride');
    const f = Object.fromEntries(an.facts.map((x) => [x.field, x]));
    expect(f.spouse.status).toBe('confirms');
    expect(f.occupation).toMatchObject({ value: 'couturière', status: 'new' });
    const t2 = produce(t, (d) => { importAct(d, id, act, an, new Set(['father', 'mother', 'spouseParents', 'marriage', 'occupation']), mariage1846); });
    const husband = Object.values(t2.persons).find((x) => x.given === 'Jean-Baptiste')!;
    const inlaws = Object.values(t2.families).find((x) => x.children.includes(husband.id))!.partners.map((q) => t2.persons[q].given).sort();
    expect(inlaws).toEqual(['Louis Joseph', 'Marie Catherine']);
    expect(Object.values(t2.persons).find((x) => x.given === 'Marie Catherine')?.death?.date).toBe('BEF 12 MAY 1846');
    expect(t2.persons[id].occupation).toBe('couturière');
    expect(Object.values(t2.families).find((x) => x.partners.includes(id))?.marriage?.date).toBe('12 MAY 1846');
  });
});
