/**
 * data.bnf.fr — the Bibliothèque nationale de France's authority records,
 * published as open linked data (Licence Ouverte) with a CORS-enabled
 * SPARQL endpoint. It describes over two million people who wrote,
 * engraved, composed, were printed or written about: far beyond the
 * "notable" threshold of Wikidata (country priests, local notables,
 * printers, engineers, soldiers who left memoirs), each with exact
 * birth and death dates and places checked by librarians, plus a short
 * biographical note that often names the occupation or a relative.
 */
import { getJson } from '../net';
import type { Candidate, ExtPerson, Provider, SearchQuery } from '../types';
import { frDate, surnameKey } from './frdata';
import { fold } from '../text';

const SPARQL = 'https://data.bnf.fr/sparql';

interface Binding { [k: string]: { value: string } | undefined }
const v = (b: Binding, k: string) => b[k]?.value;

/** BnF dates: "1821-04-23", "1730", "18..", "15..?" → GEDCOM, vague centuries dropped. */
export const bnfDate = (s?: string) => (s && /^\d{4}(-\d{2}-\d{2})?$/.test(s) ? frDate(s) : undefined);
/** "Lille (Nord)" → "Lille, Nord"; "Paris (France)" → "Paris, France". */
export const bnfPlace = (s?: string) => s?.replace(/\s*\(([^)]+)\)\s*$/, ', $1').trim() || undefined;

const lit = (s: string) => `"${s.replace(/["\\]/g, '')}"`;
const cap = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());

/** Surname forms as the BnF writes them ("de Gaulle" is filed under "Gaulle", given name "Charles de"). */
export function surnameForms(surname: string): string[] {
  const forms = new Set([surname.trim(), cap(surname.trim()), cap(surnameKey(surname))]);
  return [...forms].filter(Boolean);
}

export function bnfQuery(q: SearchQuery): string {
  const given = fold(q.given.split(/\s+/)[0] ?? '');
  return `PREFIX foaf: <http://xmlns.com/foaf/0.1/>
PREFIX bio: <http://vocab.org/bio/0.1/>
PREFIX rdag2: <http://rdvocab.info/ElementsGr2/>
SELECT ?p ?fn ?gn ?b ?d ?bp ?dp ?note ?sex WHERE {
  VALUES ?fn { ${surnameForms(q.surname).map(lit).join(' ')} }
  ?p foaf:familyName ?fn ; foaf:givenName ?gn .
  ${given ? `FILTER(CONTAINS(LCASE(STR(?gn)), ${lit(given)}))` : ''}
  OPTIONAL { ?p bio:birth ?b } OPTIONAL { ?p bio:death ?d }
  OPTIONAL { ?p rdag2:placeOfBirth ?bp } OPTIONAL { ?p rdag2:placeOfDeath ?dp }
  OPTIONAL { ?p foaf:gender ?sex }
  OPTIONAL { ?p rdag2:biographicalInformation ?note }
} LIMIT 120`;
}

/** "Julien-Philippe de Gaulle (1801-1883)" → name and life years; the surname is the child's when it ends the name, else the last word (with its particle). */
export function bnfName(raw: string, family: string): ExtPerson | undefined {
  const life = raw.match(/\((\d{4})\s*-\s*(\d{4})?\)/);
  const name = raw.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();
  if (!name || !/^\p{Lu}/u.test(name) || name.split(' ').length > 8) return undefined;
  const f = fold(family), words = name.split(' ');
  let cut = words.length - 1;
  for (let i = 1; i < words.length; i++) if (fold(words.slice(i).join(' ')) === f) { cut = i; break; }
  while (cut > 1 && /^(de|du|des|la|le|d'|von|van)$/i.test(words[cut - 1])) cut--;
  const given = words.slice(0, cut).join(' '), surname = words.slice(cut).join(' ');
  return { ref: '', given: words.length > 1 ? given : name, surname: words.length > 1 ? surname : '', sex: 'U', birthDate: life?.[1], deathDate: life?.[2] };
}

/** Relatives named in a BnF biographical note ("Fils de X (1801-1883) et de Y", "Épouse de Z"). */
export function noteRelatives(note: string, family: string): { father?: ExtPerson; mother?: ExtPerson; spouse?: ExtPerson } {
  const out: ReturnType<typeof noteRelatives> = {};
  const par = note.match(/\b(?:fils|fille)\s+(?:de|d['’])\s*(.+?)\s+et\s+(?:de|d['’])\s*(.+?)(?=\.\s|;|\s-\s|\.?$)/i);
  if (par) {
    const fa = bnfName(par[1], family), mo = bnfName(par[2], family);
    if (fa) out.father = { ...fa, sex: 'M', role: 'father' };
    if (mo) out.mother = { ...mo, sex: 'F', role: 'mother' };
  }
  for (const sp of note.matchAll(/(?:^|[\s.;,-])(?:époux|épouse|veuve|veuf|mari|femme)\s+(?:de|d['’])\s*(.+?)(?=[.,;]|\s-\s|$)/gi)) {
    const x = bnfName(sp[1], '');
    if (x) { out.spouse = { ...x, role: 'spouse' }; break; }
  }
  return out;
}

export function bnfRows(rows: Binding[]): Candidate[] {
  const by = new Map<string, Candidate>();
  for (const b of rows) {
    const uri = v(b, 'p');
    if (!uri) continue;
    const note = v(b, 'note');
    const hit = by.get(uri);
    if (hit) {
      if (note && (hit.details?.length ?? 0) < 3 && !hit.details?.some((d) => d.value === note)) hit.details = [...(hit.details ?? []), { label: 'Note', value: note }];
      continue;
    }
    const url = uri.replace(/#about$/, '').replace(/^http:/, 'https:');
    const ark = url.split('/').pop() ?? uri;
    let given = v(b, 'gn') ?? '', surname = v(b, 'fn') ?? '';
    // "Charles de" + "Gaulle" → the particle goes back with the surname
    const part = given.match(/\s+(de|du|des|d'|de la|von|van)$/i);
    if (part) { given = given.slice(0, part.index).trim(); surname = `${part[1]} ${surname}`; }
    const sex = v(b, 'sex');
    const principal: ExtPerson = {
      ref: ark, given, surname, sex: sex === 'male' ? 'M' : sex === 'female' ? 'F' : 'U',
      birthDate: bnfDate(v(b, 'b')), birthPlace: bnfPlace(v(b, 'bp')),
      deathDate: bnfDate(v(b, 'd')), deathPlace: bnfPlace(v(b, 'dp')),
      url,
    };
    by.set(uri, {
      provider: 'databnf', key: `databnf:${ark}`, title: `${given} ${surname}`.trim(), url,
      kind: 'BnF authority record', principal, spouses: [], children: [], expandable: false,
      details: note ? [{ label: 'Note', value: note }] : undefined,
    });
  }
  for (const c of by.values()) {
    for (const d of c.details ?? []) {
      const r = noteRelatives(d.value, c.principal.surname);
      const ref = (k: string) => `${c.principal.ref}:${k}`;
      if (r.father && !c.father) c.father = { ...r.father, ref: ref('f') };
      if (r.mother && !c.mother) c.mother = { ...r.mother, ref: ref('m') };
      if (r.spouse && !c.spouses.length) c.spouses = [{ ...r.spouse, ref: ref('s'), sex: c.principal.sex === 'M' ? 'F' : c.principal.sex === 'F' ? 'M' : 'U' }];
    }
  }
  return [...by.values()];
}

export const databnf: Provider = {
  id: 'databnf',
  name: 'BnF (data.bnf.fr)',
  description: 'Authority records of the French national library: over two million people with dates, places and a short biography, checked by librarians.',
  homepage: 'https://data.bnf.fr',
  coverage: 'Mainly France, all periods: anyone who wrote, published or was written about',
  sourceType: 'kb',
  relevance(q) {
    if (!q.surname) return { ok: false, reason: 'No surname' };
    if (q.birth && q.birth.from > 2005) return { ok: false, reason: 'Born too recently' };
    return { ok: true };
  },
  async search(q, signal) {
    const res = await getJson<{ results: { bindings: Binding[] } }>(`${SPARQL}?format=${encodeURIComponent('application/json')}&query=${encodeURIComponent(bnfQuery(q))}`, { signal, timeout: 30000 });
    return bnfRows(res.results?.bindings ?? []);
  },
};
