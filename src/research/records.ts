/**
 * Where else to look: a knowledge base of record types by country and
 * period, turned into concrete, person-specific suggestions.
 *
 * Genealogists plan research from what records *exist* for a time and
 * place: civil registration started in France in 1792 but in England only in
 * 1837; censuses list a family every 10 years with ages, so knowing someone
 * was born c.1840 means looking for a 10-year-old in 1851. Given a person's
 * (estimated) life window and country, this produces the records that should
 * mention them, with the expected age at each census.
 */
import { dateRange } from '../model/dates';
import { indexOf } from '../model/people';
import type { TreeData } from '../model/types';
import type { Estimates } from './estimate';
import { searchWindow } from './estimate';
import { countryOf } from './geo';

export interface RecordSuggestion {
  id: string;
  /** English key (translated by the UI). */
  title: string;
  detail: string;
  vars?: Record<string, string | number>;
  /** e.g. "1851 · age ~10" entries for censuses, or a single year for registers. */
  when: string[];
  url?: string;
  /** Searched automatically by the assistant. */
  auto?: boolean;
}

interface Def {
  id: string; title: string; detail: string; from: number; to?: number;
  /** Event the record is about: is the person's birth/marriage/death/lifetime inside the coverage? */
  event: 'birth' | 'death' | 'life' | 'marriage';
  census?: number[]; sex?: 'M' | 'F'; url?: string; auto?: boolean;
  /** Military: born within [from, to], registered at age `at`. */
  cohort?: { at: number };
}

const every = (a: number, b: number, step: number, skip: number[] = []) => { const o: number[] = []; for (let y = a; y <= b; y += step) if (!skip.includes(y)) o.push(y); return o; };
const UK_CENSUS = [1841, 1851, 1861, 1871, 1881, 1891, 1901, 1911, 1921];

const KB: Record<string, Def[]> = {
  fr: [
    { id: 'fr-parish', title: 'Parish registers', detail: 'Baptisms, marriages and burials kept by the parish before civil registration.', from: 1539, to: 1792, event: 'birth', url: 'https://francearchives.gouv.fr/fr/' },
    { id: 'fr-civil', title: 'Civil registration (état civil)', detail: 'Births, marriages and deaths by commune, free on the departmental archives websites (births and marriages over 75 years old).', from: 1792, event: 'life', url: 'https://francearchives.gouv.fr/fr/' },
    { id: 'fr-tables', title: 'Ten-year indexes (tables décennales)', detail: 'Alphabetical index of each commune’s births, marriages and deaths per decade: the quickest way to find an exact date.', from: 1802, event: 'life' },
    { id: 'fr-census', title: 'Census lists', detail: 'Household lists with names and ages, every five years; held by the departmental archives.', from: 1836, to: 1936, event: 'life', census: [1836, 1841, 1846, 1851, 1856, 1861, 1866, 1872, 1876, 1881, 1886, 1891, 1896, 1901, 1906, 1911, 1921, 1926, 1931, 1936] },
    { id: 'fr-military', title: 'Military registers (registres matricules)', detail: 'Every man was registered at 20, with a physical description, addresses and service: class of {year}.', from: 1847, to: 1921, event: 'birth', sex: 'M', cohort: { at: 20 } },
    { id: 'fr-mpf', title: 'Died for France 1914–1918 (Mémoire des hommes)', detail: 'If he died in the Great War: an index card with birth date and place, unit and place of death; free online, and partly searched here.', from: 1864, to: 1901, event: 'birth', sex: 'M', url: 'https://www.memoiredeshommes.sga.defense.gouv.fr' },
    { id: 'fr-insee', title: 'INSEE death index', detail: 'Every death registered in France since 1970.', from: 1970, event: 'death', auto: true, url: 'https://deces.matchid.io' },
  ],
  be: [
    { id: 'be-parish', title: 'Parish registers', detail: 'Baptisms, marriages and burials kept by the parish before civil registration.', from: 1560, to: 1796, event: 'birth', url: 'https://search.arch.be' },
    { id: 'be-civil', title: 'Civil registration', detail: 'Births, marriages and deaths by municipality, searchable at the State Archives of Belgium.', from: 1796, event: 'life', url: 'https://search.arch.be', auto: true },
    { id: 'be-pop', title: 'Population registers', detail: 'Continuous household registers recording every move, birth and death.', from: 1846, event: 'life' },
  ],
  nl: [
    { id: 'nl-dtb', title: 'Church registers (DTB)', detail: 'Baptisms, marriages and burials before civil registration.', from: 1580, to: 1811, event: 'birth', url: 'https://www.openarchieven.nl' },
    { id: 'nl-civil', title: 'Civil registration', detail: 'Births, marriages and deaths, largely indexed and free online.', from: 1811, event: 'life', auto: true, url: 'https://www.openarchieven.nl' },
    { id: 'nl-pop', title: 'Population registers', detail: 'Continuous household registers recording every move, birth and death.', from: 1850, event: 'life' },
  ],
  lu: [{ id: 'lu-civil', title: 'Civil registration', detail: 'Births, marriages and deaths by commune.', from: 1796, event: 'life' }],
  de: [
    { id: 'de-church', title: 'Church books (Kirchenbücher)', detail: 'Baptisms, marriages and burials by parish; Catholic books are often free on Matricula.', from: 1550, to: 1876, event: 'birth', url: 'https://data.matricula-online.eu' },
    { id: 'de-civil', title: 'Civil registration (Standesamt)', detail: 'Births, marriages and deaths by registry office (1874 in Prussia, 1876 nationwide; earlier west of the Rhine).', from: 1874, event: 'life' },
  ],
  at: [{ id: 'at-church', title: 'Church books (Kirchenbücher)', detail: 'Baptisms, marriages and burials by parish; Catholic books are often free on Matricula.', from: 1550, event: 'birth', url: 'https://data.matricula-online.eu' }],
  pl: [{ id: 'pl-church', title: 'Church and civil-religious registers', detail: 'Indexed and partly online at the Polish State Archives.', from: 1600, event: 'life', url: 'https://www.szukajwarchiwach.gov.pl' }],
  ch: [
    { id: 'ch-church', title: 'Church books (Kirchenbücher)', detail: 'Baptisms, marriages and burials by parish.', from: 1550, to: 1876, event: 'birth' },
    { id: 'ch-civil', title: 'Civil registration', detail: 'Births, marriages and deaths by commune of origin.', from: 1876, event: 'life' },
  ],
  it: [
    { id: 'it-parish', title: 'Parish registers', detail: 'Baptisms, marriages and burials kept by the parish before civil registration.', from: 1563, event: 'birth' },
    { id: 'it-civil', title: 'Civil registration (stato civile)', detail: 'Births, marriages and deaths by comune (1806–1815 under Napoleon, then from 1866), free on the Antenati portal.', from: 1806, event: 'life', url: 'https://antenati.cultura.gov.it' },
  ],
  es: [
    { id: 'es-parish', title: 'Parish registers', detail: 'Baptisms, marriages and burials kept by the parish before civil registration.', from: 1563, event: 'birth' },
    { id: 'es-civil', title: 'Civil registry (Registro Civil)', detail: 'Births, marriages and deaths by municipality.', from: 1871, event: 'life' },
  ],
  pt: [
    { id: 'pt-parish', title: 'Parish registers', detail: 'Baptisms, marriages and burials, digitised by the district archives.', from: 1563, to: 1911, event: 'birth', url: 'https://digitarq.arquivos.pt' },
    { id: 'pt-civil', title: 'Civil registration', detail: 'Births, marriages and deaths by municipality.', from: 1911, event: 'life' },
  ],
  gb: [
    { id: 'gb-parish', title: 'Parish registers', detail: 'Baptisms, marriages and burials kept by the parish before civil registration.', from: 1538, event: 'birth', url: 'https://www.freereg.org.uk' },
    { id: 'gb-civil', title: 'Civil registration (GRO indexes)', detail: 'Births, marriages and deaths in England and Wales from July 1837; the indexes are free.', from: 1837, event: 'life', url: 'https://www.freebmd.org.uk' },
    { id: 'gb-census', title: 'Census returns', detail: 'Every household every ten years, with names, ages and birthplaces.', from: 1841, to: 1921, event: 'life', census: UK_CENSUS, url: 'https://www.freecen.org.uk' },
    { id: 'gb-1939', title: '1939 Register', detail: 'A wartime list of the civilian population with exact birth dates.', from: 1939, to: 1939, event: 'life', census: [1939] },
  ],
  'gb-sct': [
    { id: 'sct-opr', title: 'Old parish registers', detail: 'Baptisms, banns and burials of the Church of Scotland.', from: 1553, to: 1854, event: 'birth', url: 'https://www.scotlandspeople.gov.uk' },
    { id: 'sct-civil', title: 'Statutory registers', detail: 'Births, marriages and deaths from 1855, unusually detailed (parents’ marriage, cause of death).', from: 1855, event: 'life', url: 'https://www.scotlandspeople.gov.uk' },
    { id: 'sct-census', title: 'Census returns', detail: 'Every household every ten years, with names, ages and birthplaces.', from: 1841, to: 1921, event: 'life', census: UK_CENSUS },
  ],
  ie: [
    { id: 'ie-parish', title: 'Church registers', detail: 'Catholic parish registers mostly begin 1800–1830; many are free online.', from: 1740, event: 'birth', url: 'https://registers.nli.ie' },
    { id: 'ie-civil', title: 'Civil registration', detail: 'Births and deaths from 1864 (non-Catholic marriages from 1845); free images.', from: 1845, event: 'life', url: 'https://civilrecords.irishgenealogy.ie' },
    { id: 'ie-census', title: 'Census returns', detail: 'The 1901 and 1911 censuses survive in full and are free; earlier ones were mostly destroyed.', from: 1901, to: 1911, event: 'life', census: [1901, 1911], url: 'https://nationalarchives.ie' },
    { id: 'ie-griffith', title: 'Griffith’s Valuation', detail: 'Every landholder and householder, a substitute for the lost censuses.', from: 1847, to: 1864, event: 'life' },
  ],
  us: [
    { id: 'us-census', title: 'Federal census', detail: 'Every ten years; everyone in the household is named from 1850 (most of 1890 was lost). Free on FamilySearch.', from: 1790, to: 1950, event: 'life', census: every(1790, 1950, 10, [1890]), url: 'https://www.familysearch.org/search/collection/list?keywords=census' },
    { id: 'us-vital', title: 'State vital records', detail: 'Birth and death certificates; statewide registration began between ~1840 and 1920 depending on the state.', from: 1840, event: 'life' },
    { id: 'us-ww1', title: 'WWI draft registration', detail: 'Every man born 1872–1900 registered in 1917–18, with exact birth date and address.', from: 1872, to: 1900, event: 'birth', sex: 'M', cohort: { at: 0 } },
    { id: 'us-ww2', title: 'WWII “old man’s draft”', detail: 'Men born 1877–1897 registered in 1942, with exact birth date and birthplace.', from: 1877, to: 1897, event: 'birth', sex: 'M', cohort: { at: 0 } },
    { id: 'us-news', title: 'Historic newspapers', detail: 'Obituaries, weddings and local news, 1770–1963.', from: 1770, to: 1963, event: 'life', auto: true, url: 'https://www.loc.gov/collections/chronicling-america/' },
    { id: 'us-ssdi', title: 'Social Security Death Index', detail: 'Most deaths 1962–2014 of people with a Social Security number.', from: 1962, to: 2014, event: 'death' },
  ],
  ca: [
    { id: 'ca-census', title: 'Census returns', detail: 'Names and ages of everyone in the household, free at Library and Archives Canada.', from: 1851, to: 1931, event: 'life', census: [1851, 1861, 1871, 1881, 1891, 1901, 1911, 1921, 1931], url: 'https://recherche-collection-search.bac-lac.gc.ca' },
    { id: 'ca-qc', title: 'Quebec parish registers', detail: 'Catholic baptisms, marriages and burials, exceptionally complete from the 17th century.', from: 1621, event: 'life' },
  ],
  sn: [{ id: 'sn-civil', title: 'Colonial civil registers', detail: 'Births, marriages and deaths of Saint-Louis, Gorée, Dakar and Rufisque, partly copied in the French overseas archives (ANOM).', from: 1770, to: 1912, event: 'life' }],
  dz: [{ id: 'dz-civil', title: 'Colonial civil registers', detail: 'Births, marriages and deaths of the colonial period, partly copied in the French overseas archives (ANOM).', from: 1830, to: 1912, event: 'life' }],
};

/** FamilySearch Research Wiki country guides, for everything the KB does not cover. */
const WIKI: Record<string, string> = {
  fr: 'France', be: 'Belgium', nl: 'Netherlands', lu: 'Luxembourg', de: 'Germany', at: 'Austria', ch: 'Switzerland', it: 'Italy', es: 'Spain', pt: 'Portugal',
  gb: 'England', 'gb-sct': 'Scotland', ie: 'Ireland', us: 'United_States', ca: 'Canada', sn: 'Senegal', dz: 'Algeria', ma: 'Morocco', pl: 'Poland',
};
export const researchGuide = (cc: string) => (WIKI[cc] ? `https://www.familysearch.org/en/wiki/${WIKI[cc]}_Genealogy` : undefined);

type W = { from: number; to: number };
function window(date: string | undefined, e: Parameters<typeof searchWindow>[0]): W | null {
  const r = dateRange(date);
  if (r) return { from: r.min, to: r.max };
  return searchWindow(e);
}

/** Where the person lived: their own places first, then their parents' and partners'. */
export function countryOfPerson(t: TreeData, id: string): string | undefined {
  const p = t.persons[id];
  const idx = indexOf(t);
  const own = [p.birth?.place, p.death?.place, ...(idx.ownFams.get(id) ?? []).map((f) => f.marriage?.place)];
  const rel = [...(idx.parentFams.get(id) ?? []).flatMap((f) => f.partners), ...(idx.ownFams.get(id) ?? []).flatMap((f) => f.partners)]
    .flatMap((r) => [t.persons[r]?.birth?.place, t.persons[r]?.death?.place]);
  for (const pl of [...own, ...rel]) { const c = countryOf(pl); if (c) return c; }
  return undefined;
}

const ageText = (y: number, b: W) => {
  const lo = Math.max(0, Math.floor(y - b.to)), hi = Math.max(0, Math.ceil(y - b.from));
  return hi - lo <= 2 ? `~${Math.max(0, Math.round(y - (b.from + b.to) / 2))}` : `${lo}–${hi}`;
};

export function suggestRecords(t: TreeData, id: string, est: Estimates, country = countryOfPerson(t, id)): { country?: string; guide?: string; suggestions: RecordSuggestion[] } {
  const p = t.persons[id];
  if (!p || !country) return { country, suggestions: [] };
  const defs = KB[country] ?? [];
  const now = new Date().getFullYear();
  const birth = window(p.birth?.date, est.birth.get(id));
  if (!birth) return { country, guide: researchGuide(country), suggestions: [] };
  const deathR = window(p.death?.date, est.death.get(id));
  const living = !p.deceased && !p.death && birth.from > now - 100;
  const death: W = deathR ?? { from: birth.from + 30, to: Math.min(now, birth.to + (living ? now - birth.to : 90)) };
  const marriages = (indexOf(t).ownFams.get(id) ?? []).map((f) => dateRange(f.marriage?.date)).filter(Boolean) as { min: number; max: number }[];
  const out: RecordSuggestion[] = [];
  for (const d of defs) {
    if (d.sex && p.sex !== 'U' && p.sex !== d.sex) continue;
    const to = d.to ?? now;
    const ev: W = d.event === 'birth' ? birth : d.event === 'death' ? death
      : d.event === 'marriage' ? (marriages[0] ? { from: marriages[0].min, to: marriages[0].max } : { from: birth.from + 18, to: birth.to + 40 })
      : { from: birth.from, to: death.to };
    if (ev.to < d.from || ev.from > to) continue;
    const when: string[] = [];
    let vars: Record<string, string | number> | undefined;
    if (d.census) {
      // only censuses taken when they were most likely born and not yet dead
      const mid = (birth.from + birth.to) / 2;
      for (const y of d.census) if (y >= Math.max(birth.from, mid - 1) && y <= death.to + 0.5) when.push(`${y} · ${ageText(y, birth)}`);
      if (!when.length) continue;
    } else if (d.cohort) {
      if (d.cohort.at) {
        const a = Math.floor(birth.from) + d.cohort.at, b = Math.ceil(birth.to) + d.cohort.at;
        vars = { year: a === b || b - a <= 1 ? String(Math.round((birth.from + birth.to) / 2) + d.cohort.at) : `${a}–${b}` };
      }
    } else {
      // the years of the person's events this register would hold
      const a = Math.max(Math.floor(ev.from), d.from), b = Math.min(Math.ceil(ev.to), to);
      when.push(d.event === 'life' ? `${a}–${b}` : a === b ? String(a) : `${a}–${b}`);
    }
    out.push({ id: d.id, title: d.title, detail: d.detail, vars, when, url: d.url, auto: d.auto });
  }
  return { country, guide: researchGuide(country), suggestions: out };
}
