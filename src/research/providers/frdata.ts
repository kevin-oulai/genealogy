/**
 * French public open data: nominative datasets published on data.gouv.fr
 * under the Licence Ouverte (Etalab), searched live through the platform's
 * tabular API (tabular-api.data.gouv.fr), which turns every published CSV
 * into a filterable, CORS-enabled JSON endpoint.
 *
 * Unlike the commercial sites, which index the archives' scans under reuse
 * agreements and keep the result behind a paywall, these are the archives'
 * and towns' own indexes, free to reuse:
 *  - Léonore (Archives nationales): 381,000 Legion of Honour files since
 *    1802, each with full birth date and birthplace, national coverage;
 *  - "Morts pour la France" memorials of the Great War (Loire-Atlantique,
 *    Var, Lorient, the Traces de soldats datasprint), some of them naming
 *    the soldier's parents and wife: a relatives lead as much as a death;
 *  - the Livre d'or of state teachers killed or wounded in 1914–1918;
 *  - volunteer transcriptions of civil registers (Nevers), with parents.
 *
 * The catalogue is declarative: each dataset says which columns to filter,
 * who can be in it (birth years, sex, département) and how a row becomes a
 * candidate, so adding a newly published list is a few lines. Only the
 * datasets that can contain the person are queried, in parallel.
 */
import { departementByCode, departementByName, departementOf } from '../etatcivil/departments';
import { countryOf } from '../geo';
import { getJson, pool } from '../net';
import { fold } from '../text';
import type { Candidate, ExtPerson, Provider, SearchQuery } from '../types';

const API = 'https://tabular-api.data.gouv.fr/api/resources';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

type Row = Record<string, string | number | boolean | null | undefined>;
const s = (r: Row, k: string) => { const v = r[k]; return v === null || v === undefined || v === '' ? undefined : String(v).replace(/\u00a0/g, ' ').trim() || undefined; };

/** "1877-01-11", "02-09-1916", "02/09/1916", "1892" → GEDCOM date. */
export function frDate(v?: string): string | undefined {
  if (!v) return undefined;
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let y: number, mo = 0, d = 0;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else if ((m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; } else if ((m = v.match(/^(\d{4})$/))) y = +m[1]; else return undefined;
  if (y < 1000 || y > 2100) return undefined;
  if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${d} ${MON[mo - 1]} ${y}`;
  if (mo >= 1 && mo <= 12) return `${MON[mo - 1]} ${y}`;
  return String(y);
}
const ymd = (y?: unknown, m?: unknown, d?: unknown) => (y ? frDate(`${y}-${String(m ?? 0).padStart(2, '0')}-${String(d ?? 0).padStart(2, '0')}`) : undefined);

/** "83 - Var" / "9131 - Belgique" → "Var, France" / "Belgique". */
function deptOrCountry(v?: string): string | undefined {
  const m = v?.match(/^\s*(\d+[AB]?)\s*-\s*(.+)$/i);
  if (!m) return v || undefined;
  return m[1].length <= 3 ? `${m[2].trim()}, France` : m[2].trim();
}
const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(', ') || undefined;

/** Léonore's "Département, Commune[, lieu-dit]" (or "Pays, Ville") → "Commune, Département, France". */
export function leonorePlace(v?: string): string | undefined {
  if (!v) return undefined;
  const parts = v.split(',').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return undefined;
  if (/^paris$/i.test(parts[0])) return 'Paris, France';
  const dept = departementByName(parts[0]);
  if (dept) return join(parts[1], dept.name, 'France');
  return parts.reverse().join(', ');
}

/** "Né(e) le/en 10-03-1878 à Annonay (07 - Ardèche, France)" → date and place. */
export function bornPhrase(v?: string): { date?: string; place?: string } {
  const m = v?.match(/n[ée]\(?e?\)?\s+le\/en\s+([\d/-]+)(?:\s+à\s+(.+))?$/i);
  if (!m) return {};
  const p = m[2]?.match(/^(.+?)\s*\((?:\d+[AB]?\s*-\s*)?([^)]*)\)\s*$/);
  return { date: frDate(m[1]), place: p ? join(p[1], p[2]) : m[2]?.trim() };
}

const isUpperWord = (w: string) => w.length > 1 && w === w.toUpperCase() && /\p{Lu}/u.test(w);

/** "Marie Philomène MEISSONNIER" / "BOURJAC Anne Marie" / "Joseph" → given + surname (default: the family name). */
export function splitFrName(v: string, family?: string): { given: string; surname: string } {
  const words = v.replace(/\bfeue?\b/gi, '').replace(/([a-zéèêëàâîïôöûüç])(\p{Lu}{2,})/gu, '$1 $2').split(/\s+/).filter(Boolean);
  const up = words.filter(isUpperWord), low = words.filter((w) => !isUpperWord(w));
  if (up.length && low.length) return { given: low.join(' '), surname: up.join(' ') };
  if (up.length && !low.length) return { given: '', surname: up.join(' ') };
  return { given: words.join(' '), surname: family ?? '' };
}

/**
 * The family situation of a memorial record: "Fils de Siméon Marius et de
 * Joséphine Magdeleine RAYNAUD, marié le 22/10/1898 à La Crau avec Marie
 * Julie PASTOUREL" → parents (the father bears the soldier's surname) and
 * the wife, with the marriage date and place when given.
 */
/** "marié(e)", but not the given name Marie (accentless "marie" only before "le <date>" or "avec"). */
const MARRIED = /\bmari(?:ée?|e(?=\s+(?:le\s+\d|avec\b)))/;

export function familySituation(v: string | undefined, surname: string): { father?: { given: string; surname: string }; mother?: { given: string; surname: string }; spouse?: { given: string; surname: string }; marriageDate?: string; marriagePlace?: string } {
  if (!v) return {};
  const text = v.replace(/\u00a0/g, ' ').replace(/(mariée?)(avec|le|à)/gi, '$1 $2').replace(/à(\p{Lu})/gu, 'à $1').replace(/(\p{L})-\s+/gu, '$1-').replace(/\s+/g, ' ');
  const out: ReturnType<typeof familySituation> = {};
  const par = text.match(new RegExp(String.raw`\b(?:fils|fille)\s+(?:de|d['’])\s*(.+?)(?=,|\.|;|${MARRIED.source}|$)`, 'i'));
  if (par) {
    const both = par[1].split(/\s+et\s+(?:de\s+|d['’]\s*)/i);
    if (both.length >= 2) {
      const f = splitFrName(both[0].trim(), surname);
      out.father = { given: f.given, surname: f.surname || surname };
      out.mother = splitFrName(both[1].trim());
    } else {
      // only one parent named: an upper-case surname different from the child's means the mother
      const one = splitFrName(both[0].trim(), surname);
      if (one.surname && fold(one.surname) !== fold(surname)) out.mother = one; else out.father = { given: one.given, surname: surname };
    }
  }
  const mar = text.match(new RegExp(`${MARRIED.source}(.*?)(?=\\.|;|$)`, 'i'))?.[1] ?? '';
  const spouse = mar.match(/\bavec\s+(.+?)(?=\s+le\s+\d|\s+à\s|,|$)/i)?.[1];
  if (spouse) out.spouse = splitFrName(spouse.trim());
  const md = mar.match(/\ble\s+(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1];
  if (md) out.marriageDate = frDate(md);
  const mp = mar.match(/(?:^|\s)à\s+(.+?)(?=\s+avec\b|\s+le\s+\d|,|$)/i)?.[1];
  if (mp) out.marriagePlace = mp.replace(/\s*\((\d{2,3})\)/, (_x, c) => { const d = departementByCode(c); return d ? `, ${d.name}` : ''; }).trim();
  return out;
}

export interface Dataset {
  id: string;
  /** data.gouv.fr resource (one CSV) */
  resource: string;
  dataset: string;
  /** The dataset's own (French) name, shown as is. */
  name: string;
  publisher: string;
  /** Translated kind label of the hits. */
  kind: string;
  /** Who can be in it: birth years, death years, sex, the départements it is about (any of birth/death place). */
  scope: { born?: [number, number]; died?: [number, number]; sex?: 'M' | 'F'; depts?: string[] };
  /** Filter columns: surname (contains), given name (contains, optional) */
  surnameCol: string;
  givenCol?: string;
  /** The surname column holds the whole name ("Pétrus Léon DUPONT"). */
  fullNameCol?: boolean;
  row(r: Row): Omit<Candidate, 'provider' | 'key' | 'kind' | 'expandable'> | null;
}

/** Archives write surnames in capitals ("DE GAULLE", "VACHER"); the tree uses "de Gaulle", "Vacher". */
export function nameCase(s: string): string {
  if (!s || s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase())
    .replace(/(^|\s)(De|Du|Des|La|Le|D')(?=\s|\p{Lu})/gu, (_m, a: string, p: string) => a + p.toLowerCase())
    .replace(/^(la|le) /, (m) => m[0].toUpperCase() + m.slice(1));
}
const person = (ref: string, given: string, surname: string, sex: 'M' | 'F' | 'U', extra: Partial<ExtPerson> = {}): ExtPerson => ({ ref, given, surname: nameCase(surname), sex, ...extra });
const rel = (ref: string, role: string, n?: { given: string; surname: string }, sex: 'M' | 'F' | 'U' = 'U'): ExtPerson | undefined =>
  n && (n.given || n.surname) ? person(ref, n.given, n.surname, sex, { role }) : undefined;
const sexOf = (v?: string): 'M' | 'F' | 'U' => (v && /^(h|m)/i.test(v) ? 'M' : v && /^f/i.test(v) ? 'F' : 'U');
const title = (p: ExtPerson) => `${p.given} ${p.surname}`.trim();
const WW1: [number, number] = [1914, 1921];
const details = (...kv: [string, string | undefined][]) => { const d = kv.filter((x): x is [string, string] => !!x[1]).map(([label, value]) => ({ label, value })); return d.length ? d : undefined; };

export const DATASETS: Dataset[] = [
  {
    id: 'leonore', resource: 'ef819de2-d61b-49d0-a54b-5a4f92a1bb72', dataset: '6ae89a8f9da71cfdf8726fc7',
    name: 'Base Léonore', publisher: 'Archives nationales', kind: 'Legion of Honour file (Léonore)',
    scope: { born: [1700, 1960], died: [1802, 1977] },
    surnameCol: 'nom', givenCol: 'prenoms',
    row(r) {
      const id = s(r, 'id_legionnaire') ?? String(r.__id);
      const url = s(r, 'url_leonore');
      const p = person(`leonore:${id}`, s(r, 'prenoms') ?? '', s(r, 'nom') ?? '', sexOf(s(r, 'sexe')), {
        birthDate: frDate(s(r, 'date_naissance')), birthPlace: leonorePlace(s(r, 'lieu_naissance')), url,
      });
      return { title: title(p), url, principal: p, spouses: [], children: [], details: details(['Reference', s(r, 'cote')]) };
    },
  },
  {
    id: 'mpf-var', resource: 'b541fd98-5779-4d88-9ac1-c67184dcdfcf', dataset: '5be413e98b4c415296306b04',
    name: 'Première Guerre mondiale – Les soldats du Var', publisher: 'Réseau Canopé', kind: 'Died for France 1914–1918 (memorial)',
    scope: { born: [1860, 1902], died: WW1, sex: 'M', depts: ['83'] },
    surnameCol: 'Nom', givenCol: 'Prenoms',
    row(r) {
      const id = s(r, 'Id') ?? String(r.__id);
      const surname = s(r, 'Nom') ?? '';
      const fam = familySituation(s(r, 'Situation_Familiale'), surname);
      const url = undefined;
      const p = person(`mpf-var:${id}`, s(r, 'Prenoms') ?? '', surname, 'M', {
        birthDate: frDate(s(r, 'Naissance_Date')), birthPlace: join(s(r, 'Naissance_Commune'), deptOrCountry(s(r, 'Naissance_Departement_Pays'))),
        deathDate: frDate(s(r, 'Deces_Date')), deathPlace: join(s(r, 'Deces_Commune'), deptOrCountry(s(r, 'Deces_Departement_Pays'))),
      });
      return {
        title: title(p), url, principal: p,
        father: rel(`${p.ref}:f`, 'father', fam.father, 'M'), mother: rel(`${p.ref}:m`, 'mother', fam.mother, 'F'),
        spouses: [rel(`${p.ref}:s`, 'spouse', fam.spouse, 'F')].filter((x): x is ExtPerson => !!x), children: [],
        details: fam.marriageDate || fam.marriagePlace ? [{ label: 'Marriage', value: [fam.marriageDate, fam.marriagePlace].filter(Boolean).join(', ') }] : undefined,
      };
    },
  },
  {
    id: 'mpf-44', resource: 'dfc976d3-f4cc-43fc-be14-48539495f173', dataset: '5b6067279ce2e73938a40d9f',
    name: 'Mémorial virtuel des morts pour la France de Loire-Atlantique', publisher: 'Département de Loire-Atlantique', kind: 'Died for France 1914–1918 (memorial)',
    scope: { born: [1860, 1902], died: WW1, sex: 'M', depts: ['44'] },
    surnameCol: 'Nom', givenCol: 'Prénom',
    row(r) {
      const p = person(`mpf-44:${r.__id}`, s(r, 'Prénom') ?? '', s(r, 'Nom') ?? '', 'M', {
        birthDate: frDate(s(r, 'Date de naissance')), birthPlace: s(r, 'Lieu de naissance'),
        deathDate: frDate(s(r, 'Date de décès')), deathPlace: join(s(r, 'Lieu de décès'), s(r, 'Département de décès')),
      });
      return { title: title(p), principal: p, spouses: [], children: [], details: details(['Occupation', s(r, 'Profession')], ['Unit', s(r, "Unité d'affectation")]) };
    },
  },
  {
    id: 'mpf-lorient', resource: '41ebf87d-505f-46f5-b26b-814841a9cf41', dataset: '5d78407d9ce2e77dd0a1a62a',
    name: 'Lorientais morts pour la France', publisher: 'Ville de Lorient', kind: 'Died for France (memorial)',
    scope: { born: [1840, 2000], died: [1870, 2025], depts: ['56'] },
    surnameCol: 'nom', givenCol: 'prenom',
    row(r) {
      const p = person(`mpf-lorient:${s(r, 'id') ?? r.__id}`, s(r, 'prenom') ?? '', s(r, 'nom') ?? '', 'U', {
        birthDate: frDate(s(r, 'date_naissance')), birthPlace: s(r, 'commune_naissance') ?? s(r, 'lieu_naissance'),
        deathDate: frDate(s(r, 'date_deces')), deathPlace: s(r, 'lieu_deces'),
      });
      return { title: title(p), principal: p, spouses: [], children: [] };
    },
  },
  {
    id: 'poilus', resource: 'e9f5409a-589a-478c-99da-6aea9b12c70a', dataset: '5be1b7aa8b4c411843cc44c7',
    name: 'Traces de soldats – Les Poilus morts pour la France', publisher: 'Réseau Canopé', kind: 'Died for France 1914–1918 (memorial)',
    scope: { born: [1860, 1902], died: WW1, sex: 'M' },
    surnameCol: 'nom', fullNameCol: true,
    row(r) {
      const n = splitFrName(s(r, 'nom') ?? '');
      const born = bornPhrase(s(r, 'naissance'));
      const url = s(r, 'images-href')?.replace(/^http:/, 'https:');
      const p = person(`poilus:${r.__id}`, n.given, n.surname, 'M', {
        birthDate: born.date, birthPlace: born.place ?? s(r, 'Lieu de naissance'),
        deathDate: frDate(s(r, 'Date de décès')), deathPlace: join(s(r, 'Lieu de décès'), deptOrCountry(s(r, 'Département de décès'))?.replace(/, France$/, '')),
        url,
      });
      return { title: title(p), url, principal: p, spouses: [], children: [] };
    },
  },
  {
    id: 'livre-or', resource: 'ea42ecdc-3fc7-4067-96c9-035422ef7434', dataset: '5be506d79ce2e71dbb830ff0',
    name: 'Livre d’or des personnels de l’instruction publique 1914–1918', publisher: 'Ministère de l’Éducation nationale', kind: 'Teachers’ roll of honour 1914–1918',
    scope: { born: [1850, 1902], died: [1914, 1980] },
    surnameCol: 'Nom', givenCol: 'Prénom(s)',
    row(r) {
      const killed = /tu[ée]s|mort|d[ée]c[ée]d|disparu/i.test(s(r, 'type de fiche') ?? '');
      const event = frDate(s(r, "date de l'événement"));
      const p = person(`livre-or:${r.__id}`, s(r, 'Prénom(s)') ?? '', (s(r, 'Nom') ?? '').toUpperCase(), sexOf(s(r, 'sexe')), {
        birthDate: frDate(s(r, 'date de naissance')), birthPlace: s(r, 'lieu de naissance'),
        deathDate: killed ? event : undefined, deathPlace: killed ? join(s(r, 'ville / lieu-dit / lieu'), s(r, 'département / Pays')) : undefined,
      });
      return { title: title(p), principal: p, spouses: [], children: [], details: details(['Occupation', s(r, 'fonction et poste')], ['Record', s(r, 'type de fiche')], ['Reference', s(r, 'Ref. Archives nationales')]) };
    },
  },
  ...([
    ['nevers-n1921', '1f012fb7-012a-42e9-b3fd-076cbc60e4ce', 1921],
    ['nevers-n1922', '944a8d1b-db5c-4be4-a339-500fd660e0f2', 1922],
  ] as const).map(([id, resource, year]): Dataset => ({
    id, resource, dataset: '6509ba3cf727975165b4dd5b',
    name: `État civil de Nevers, naissances ${year}`, publisher: 'Relevé bénévole (AD58)', kind: 'Birth register entry (transcription)',
    scope: { born: [year, year], depts: ['58'] },
    surnameCol: 'Nom', givenCol: 'Prénom',
    row(r) {
      const k = (a: string) => s(r, a) ?? s(r, a.replace('è', 'č'));
      const surname = s(r, 'Nom') ?? '';
      const p = person(`${id}:${s(r, "Numéro d'acte") ?? r.__id}`, s(r, 'Prénom') ?? '', surname, sexOf(s(r, 'Sexe')), {
        birthDate: ymd(r['Année'], r['Mois'], r['Jour']), birthPlace: 'Nevers, Nièvre, France',
      });
      return {
        title: title(p), principal: p, spouses: [], children: [],
        father: rel(`${p.ref}:f`, 'father', { given: k('Prénom père') ?? '', surname: k('Nom père') ?? '' }, 'M'),
        mother: rel(`${p.ref}:m`, 'mother', { given: k('Prénom mère') ?? '', surname: k('Nom mère') ?? '' }, 'F'),
        details: details(['Reference', s(r, 'Cote / Source')]),
      };
    },
  })),
  {
    id: 'nevers-d1922', resource: 'a3b89787-35e0-482e-ba91-61cfc10ab16a', dataset: '6509ba3cf727975165b4dd5b',
    name: 'État civil de Nevers, décès 1922', publisher: 'Relevé bénévole (AD58)', kind: 'Death register entry (transcription)',
    scope: { died: [1922, 1922], depts: ['58'] },
    surnameCol: 'Nom', givenCol: 'Prénom',
    row(r) {
      const surname = s(r, 'Nom') ?? '';
      const p = person(`nevers-d1922:${s(r, "Numéro d'acte") ?? r.__id}`, s(r, 'Prénom') ?? '', surname, sexOf(s(r, 'Sexe')), {
        deathDate: ymd(r['Année'], r['Mois'], r['Jour']), deathPlace: 'Nevers, Nièvre, France',
      });
      return {
        title: title(p), principal: p, children: [],
        father: rel(`${p.ref}:f`, 'father', { given: s(r, 'Prénom père') ?? '', surname: s(r, 'Nom père') ?? '' }, 'M'),
        mother: rel(`${p.ref}:m`, 'mother', { given: s(r, 'Prénom mère') ?? '', surname: s(r, 'Nom mère') ?? '' }, 'F'),
        spouses: [rel(`${p.ref}:s`, 'spouse', { given: s(r, 'Prénom conjoint') ?? '', surname: s(r, 'Nom conjoint') ?? '' })].filter((x): x is ExtPerson => !!x),
        details: details(['Reference', s(r, 'Cote / Source')]),
      };
    },
  },
];

const overlaps = (w: { from: number; to: number } | undefined, r?: [number, number]) => !w || !r || (w.to >= r[0] && w.from <= r[1]);

/** Why a dataset cannot hold this person (undefined: it can). */
export function datasetMisfit(d: Dataset, q: SearchQuery): string | undefined {
  if (d.scope.sex && (q.sex === 'M' || q.sex === 'F') && q.sex !== d.scope.sex) return 'sex';
  if (!overlaps(q.birth, d.scope.born)) return 'birth';
  if (!overlaps(q.death, d.scope.died)) return 'death';
  // a died-range dataset can only hold people born early enough to be dead by then
  if (d.scope.died && !d.scope.born && q.birth && (q.birth.from > d.scope.died[1] || q.birth.to < d.scope.died[0] - 110)) return 'birth';
  if (d.scope.depts && q.birthPlace) {
    const dep = departementOf(q.birthPlace);
    if (dep && !d.scope.depts.includes(dep.code)) return 'place';
  }
  return undefined;
}

/** France and the places French people were commonly born in (colonies, overseas): Léonore lists them all. */
const FR_LINKED = new Set(['fr', 'dz', 'tn', 'ma', 're', 'gp', 'mq', 'gf', 'yt', 'pm', 'nc', 'pf', 'wf', 'sn', 'mg', 'vn', 'kh', 'la', 'lb', 'sy', 'be', 'ch', 'lu', 'mc']);

export const relevantDatasets = (q: SearchQuery) => DATASETS.filter((d) => !datasetMisfit(d, q));

/** The most distinctive word of a surname, for the "contains" filter ("de Gaulle" → "Gaulle"). */
export function surnameKey(surname: string): string {
  const words = surname.split(/[\s']+/).filter((w) => !/^(de|du|des|la|le|d|von|van|der|di|da)$/i.test(w));
  return words.sort((a, b) => b.length - a.length)[0] ?? surname;
}

/** Hit filter: the surname key is a whole word of the hit's surname, and the first given names agree on their first letter. */
export function nameFits(q: SearchQuery, p: ExtPerson): boolean {
  const key = fold(surnameKey(q.surname));
  if (!fold(p.surname).split(/[\s'-]+/).includes(key)) return false;
  const g = fold(q.given).split(/[\s-]+/)[0], h = fold(p.given);
  return !g || !h || h.split(/[\s-]+/).some((w) => w[0] === g[0]);
}

interface TabularPage { data: Row[]; meta?: { total?: number } }

async function searchDataset(d: Dataset, q: SearchQuery, signal?: AbortSignal): Promise<Candidate[]> {
  const params = new URLSearchParams({ page_size: '50' });
  params.set(`${d.surnameCol}__contains`, surnameKey(q.surname));
  const given = q.given.split(/\s+/)[0];
  if (d.givenCol && given && given.length > 1) params.set(`${d.givenCol}__contains`, given);
  const res = await getJson<TabularPage>(`${API}/${d.resource}/data/?${params}`, { signal, timeout: 30000 });
  const out: Candidate[] = [];
  for (const r of res.data ?? []) {
    const c = d.row(r);
    if (!c || !nameFits(q, c.principal)) continue;
    out.push({ ...c, provider: 'frdata', key: `frdata:${c.principal.ref}`, kind: d.kind, expandable: false, url: c.url ?? `https://www.data.gouv.fr/datasets/${d.dataset}`, details: [...(c.details ?? []), { label: 'Collection', value: `${d.name} (${d.publisher})` }] });
  }
  return out;
}

export const frdata: Provider = {
  id: 'frdata',
  name: 'data.gouv.fr',
  description: 'Public nominative datasets on data.gouv.fr: Legion of Honour files (Léonore), Great War memorials naming parents and wives, register transcriptions.',
  homepage: 'https://www.data.gouv.fr',
  coverage: 'France: Legion of Honour 1802–1977, soldiers died for France, local transcriptions',
  sourceType: 'index',
  relevance(q) {
    if (!q.surname) return { ok: false, reason: 'No surname' };
    const cc = countryOf(q.birthPlace);
    if (cc && !FR_LINKED.has(cc)) return { ok: false, reason: 'Born outside France' };
    return relevantDatasets(q).length ? { ok: true } : { ok: false, reason: 'Outside the periods and places of these datasets' };
  },
  async search(q, signal) {
    const sets = relevantDatasets(q);
    let failed = 0, lastError: unknown;
    const found = await pool(sets, 4, async (d) => {
      try { return await searchDataset(d, q, signal); } catch (e) {
        if (signal?.aborted) throw e;
        failed++; lastError = e; return [];
      }
    });
    if (sets.length && failed === sets.length) throw lastError;
    return found.flat();
  },
};
