import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATASETS, bornPhrase, nameCase, datasetMisfit, familySituation, frDate, frdata, leonorePlace, nameFits, relevantDatasets, splitFrName, surnameKey } from '../research/providers/frdata';
import { bnfDate, bnfName, bnfPlace, bnfQuery, bnfRows, databnf, noteRelatives } from '../research/providers/databnf';
import type { SearchQuery } from '../research/types';
import leonore from './fixtures/frdata-leonore.json';
import varRows from './fixtures/frdata-var.json';
import nevers from './fixtures/frdata-nevers.json';
import bnf from './fixtures/databnf-gaulle.json';

const ds = (id: string) => DATASETS.find((d) => d.id === id)!;
const Q = (o: Partial<SearchQuery>): SearchQuery => ({ given: 'Charles', surname: 'de Gaulle', sex: 'M', ...o });

afterEach(() => vi.unstubAllGlobals());

describe('French open data: parsing', () => {
  it('reads the date styles of the datasets', () => {
    expect(frDate('1877-01-11')).toBe('11 JAN 1877');
    expect(frDate('02-09-1916')).toBe('2 SEP 1916');
    expect(frDate('26/11/1912')).toBe('26 NOV 1912');
    expect(frDate('1892')).toBe('1892');
    expect(frDate('1921-01-00')).toBe('JAN 1921');
    expect(frDate('n/a')).toBeUndefined();
  });

  it('turns Léonore and memorial places into commune, département, country', () => {
    expect(leonorePlace('Nord, Lille')).toBe('Lille, Nord, France');
    expect(leonorePlace('Hérault')).toBe('Hérault, France');
    expect(leonorePlace('Paris')).toBe('Paris, France');
    expect(leonorePlace('Algérie, Alger, Cherchel')).toBe('Cherchel, Alger, Algérie');
    expect(bornPhrase('Né(e) le/en 10-03-1878 à Annonay (07 - Ardèche, France)')).toEqual({ date: '10 MAR 1878', place: 'Annonay, Ardèche, France' });
  });

  it('splits French names written with an upper-case surname', () => {
    expect(splitFrName('Pétrus Léon DUPONT')).toEqual({ given: 'Pétrus Léon', surname: 'DUPONT' });
    expect(splitFrName('BOURJAC Anne Marie')).toEqual({ given: 'Anne Marie', surname: 'BOURJAC' });
    expect(splitFrName('Virginie Fortunée ÉlisaHONORAT')).toEqual({ given: 'Virginie Fortunée Élisa', surname: 'HONORAT' });
    expect(splitFrName('Joseph', 'GRAS')).toEqual({ given: 'Joseph', surname: 'GRAS' });
  });

  it('writes archive capitals as surnames', () => {
    expect(nameCase('DE GAULLE')).toBe('de Gaulle');
    expect(nameCase('LE GOFF')).toBe('Le Goff');
    expect(nameCase('DE LA TOUR D\'AUVERGNE')).toBe('de la Tour d\'Auvergne');
    expect(nameCase('DUPONT')).toBe('Dupont');
    expect(nameCase('FRÉDÉRIC-MOREAU')).toBe('Frédéric-Moreau');
    expect(nameCase('McLeod')).toBe('McLeod');
  });

  it('reads parents, wife and marriage from a memorial’s family situation', () => {
    const f = familySituation('Fils de Clair Marius et de Virginie Fortunée ÉlisaHONORAT, marié le 26/11/1912 à Puget-Ville (83) avec Delphine Louise CHIAVAZZA', 'ROUX');
    expect(f.father).toEqual({ given: 'Clair Marius', surname: 'ROUX' });
    expect(f.mother).toEqual({ given: 'Virginie Fortunée Élisa', surname: 'HONORAT' });
    expect(f.spouse).toEqual({ given: 'Delphine Louise', surname: 'CHIAVAZZA' });
    expect(f.marriageDate).toBe('26 NOV 1912');
    expect(f.marriagePlace).toBe('Puget-Ville, Var');
    // "Marie" is a given name, not "marié"
    expect(familySituation('Fils de Auguste et de Fanie Marie VACHER', 'ABBAT').mother).toEqual({ given: 'Fanie Marie', surname: 'VACHER' });
    expect(familySituation("Fils d'AUDIBERT Marie Joséphine Augustine", 'AUDIBERT').father).toEqual({ given: 'Marie Joséphine Augustine', surname: 'AUDIBERT' });
    expect(familySituation("Fils d'AUDIBERT Marie Joséphine", 'MARTIN').mother).toEqual({ given: 'Marie Joséphine', surname: 'AUDIBERT' });
    expect(familySituation('Fils de Jean- Baptiste et de feu Louise LaurenceSAUVAIRE. X était son frère.', 'A').mother).toEqual({ given: 'Louise Laurence', surname: 'SAUVAIRE' });
    expect(familySituation('Fils de Pierre et de Rosalie Marie GIRAUD, mariéavec Honorine PEIRÉ', 'A').spouse).toEqual({ given: 'Honorine', surname: 'PEIRÉ' });
  });

  it('maps dataset rows to candidates', () => {
    const l = ds('leonore').row(leonore.data.find((r) => r.prenoms.startsWith('Charles André'))!)!;
    expect(l.principal).toMatchObject({ given: 'Charles André Joseph Marie', surname: 'de Gaulle', sex: 'M', birthDate: '22 NOV 1890', birthPlace: 'Lille, Nord, France' });
    expect(l.url).toMatch(/leonore\.archives-nationales/);

    const v = ds('mpf-var').row(varRows.data[0])!;
    expect(v.principal).toMatchObject({ surname: 'Abbat', birthDate: '9 SEP 1894', birthPlace: 'Salernes, Var, France', deathDate: '8 JUN 1918', deathPlace: 'Saint-Jans-Cappel, Nord, France' });
    expect(v.father).toMatchObject({ given: 'Auguste Hermentaire', surname: 'Abbat', sex: 'M', role: 'father' });
    expect(v.mother).toMatchObject({ given: 'Fanie Marie', surname: 'Vacher', sex: 'F' });

    const n = ds('nevers-n1921').row(nevers.data[0])!;
    expect(n.principal).toMatchObject({ given: 'Louis', surname: 'Renaudat', birthDate: '2 JAN 1921', birthPlace: 'Nevers, Nièvre, France' });
    expect(n.father).toMatchObject({ given: 'Auguste Louis', surname: 'Renaudat' });
    expect(n.mother).toMatchObject({ given: 'Maria', surname: 'Agoyer' });
    expect(n.details?.[0]).toEqual({ label: 'Reference', value: 'AD58 - 4 E 194/190' });
  });
});

describe('French open data: which datasets to ask', () => {
  it('asks only the datasets that can hold the person', () => {
    const ids = (q: SearchQuery) => relevantDatasets(q).map((d) => d.id);
    // a man born 1890 in Lille: Léonore, the national WW1 lists, the teachers; not the Var or Nevers lists
    expect(ids(Q({ birth: { from: 1888, to: 1892 }, birthPlace: 'Lille, Nord, France' }))).toEqual(['leonore', 'poilus', 'livre-or']);
    // born in the Var: the Var memorial too
    expect(ids(Q({ birth: { from: 1888, to: 1892 }, birthPlace: 'Salernes, Var, France' }))).toContain('mpf-var');
    // a woman: no soldiers' lists
    expect(ids(Q({ sex: 'F', birth: { from: 1888, to: 1892 } }))).not.toContain('mpf-var');
    // born 1650: nothing
    expect(ids(Q({ birth: { from: 1640, to: 1660 } }))).toEqual([]);
    expect(datasetMisfit(ds('nevers-n1921'), Q({ birth: { from: 1921, to: 1921 }, birthPlace: 'Nevers' }))).toBeUndefined();
    expect(frdata.relevance!(Q({ birthPlace: 'Amsterdam, Netherlands' })).ok).toBe(false);
    expect(frdata.relevance!(Q({ birth: { from: 1600, to: 1620 } })).ok).toBe(false);
  });

  it('filters by the distinctive surname word and keeps only real name matches', () => {
    expect(surnameKey('de Gaulle')).toBe('Gaulle');
    expect(surnameKey('Le Goff')).toBe('Goff');
    expect(nameFits(Q({}), { ref: '', given: 'Charles André', surname: 'GAULLE DE', sex: 'M' })).toBe(true);
    expect(nameFits(Q({ surname: 'Martin', given: 'Jean' }), { ref: '', given: 'Jean', surname: 'CAUMARTIN', sex: 'M' })).toBe(false);
    expect(nameFits(Q({ surname: 'Martin', given: 'Jean' }), { ref: '', given: 'Pierre', surname: 'MARTIN', sex: 'M' })).toBe(false);
  });

  it('queries the tabular API of each relevant dataset and survives one failing', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      calls.push(String(u));
      if (String(u).includes(ds('leonore').resource)) return new Response(JSON.stringify(leonore), { status: 200 });
      return new Response('down', { status: 502 });
    });
    const hits = await frdata.search(Q({ given: 'Charles', birth: { from: 1889, to: 1891 }, birthPlace: 'Lille, Nord, France' }));
    expect(calls.length).toBe(3);
    expect(calls[0]).toContain('nom__contains=Gaulle');
    expect(calls[0]).toContain('prenoms__contains=Charles');
    expect(hits.map((h) => h.principal.birthDate)).toContain('22 NOV 1890');
    expect(hits[0]).toMatchObject({ provider: 'frdata', kind: 'Legion of Honour file (Léonore)' });
    expect(hits[0].details?.at(-1)?.label).toBe('Collection');
  });
});

describe('data.bnf.fr', () => {
  it('parses dates, places and the particle', () => {
    expect(bnfDate('1821-04-23')).toBe('23 APR 1821');
    expect(bnfDate('17..')).toBeUndefined();
    expect(bnfPlace('Lille (Nord)')).toBe('Lille, Nord');
    const rows = bnfRows(bnf.results.bindings);
    const ch = rows.find((r) => r.principal.birthDate === '22 NOV 1890')!;
    expect(ch.principal).toMatchObject({ given: 'Charles', surname: 'de Gaulle', sex: 'M', deathDate: '9 NOV 1970', birthPlace: 'Lille, Nord' });
    expect(ch.url).toBe('https://data.bnf.fr/ark:/12148/cb11904345m');
  });

  it('reads relatives from the biographical note', () => {
    const r = noteRelatives('Oncle du général de Gaulle. - Fils de Julien-Philippe de Gaulle (1801-1883) et de Joséphine-Marie de Gaulle (1806-1886)', 'de Gaulle');
    expect(r.father).toMatchObject({ given: 'Julien-Philippe', surname: 'de Gaulle', birthDate: '1801', deathDate: '1883', sex: 'M' });
    expect(r.mother).toMatchObject({ given: 'Joséphine-Marie', surname: 'de Gaulle', sex: 'F' });
    expect(noteRelatives('Femme de lettres. - Épouse de Jean Dupuis', 'Martin').spouse).toMatchObject({ given: 'Jean', surname: 'Dupuis' });
    expect(bnfName('Marie de La Tour (1700-1760)', 'Martin')).toMatchObject({ given: 'Marie', surname: 'de La Tour' });
  });

  it('searches every way the BnF files a surname', async () => {
    const q = bnfQuery(Q({}));
    expect(q).toContain('"Gaulle"');
    expect(q).toContain('"De Gaulle"');
    expect(q).toContain('CONTAINS(LCASE(STR(?gn)), "charles")');
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(bnf), { status: 200 }));
    const hits = await databnf.search(Q({ surname: 'De Gaulle ' }));
    expect(hits.length).toBe(2);
  });
});
