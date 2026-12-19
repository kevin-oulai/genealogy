/**
 * Wikidata — structured, CORS-enabled open data. Strong for notable people
 * and nobility (father P22, mother P25, spouse P26, child P40), with deep
 * ancestries often available. Queried through the entity search API and
 * the SPARQL endpoint.
 */
import { seedGeo } from '../geo';
import { getJson } from '../net';
import type { Candidate, ExtGraph, ExtPerson, Provider, SearchQuery } from '../types';

const SPARQL = 'https://query.wikidata.org/sparql';
const SEARCH = 'https://www.wikidata.org/w/api.php';
let lang = 'en';
export const setWikidataLanguage = (l: string) => { lang = l; };

interface Binding { [k: string]: { value: string; type?: string; datatype?: string } | undefined }

const qid = (uri?: string) => uri?.split('/').pop();
const v = (b: Binding, k: string) => b[k]?.value;

/** Wikidata time "+1850-03-04T00:00:00Z" with precision → GEDCOM date. */
export function wdDate(value?: string, precision?: string): string | undefined {
  if (!value) return undefined;
  const m = value.match(/^([+-]?)(\d+)-(\d{2})-(\d{2})/);
  if (!m || m[1] === '-') return undefined;
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const y = +m[2], mo = +m[3], d = +m[4];
  const p = precision ? +precision : 11;
  if (p >= 11 && mo && d) return `${d} ${MON[mo - 1]} ${y}`;
  if (p === 10 && mo) return `${MON[mo - 1]} ${y}`;
  if (p === 9) return String(y);
  if (p === 8) return `BET ${Math.floor(y / 10) * 10} AND ${Math.floor(y / 10) * 10 + 9}`;
  return `ABT ${y}`;
}

const sparql = (query: string, signal?: AbortSignal) =>
  getJson<{ results: { bindings: Binding[] } }>(`${SPARQL}?format=json&query=${encodeURIComponent(query)}`, { signal, headers: { Accept: 'application/sparql-results+json' }, timeout: 45000 });

const PERSON_FIELDS = `
  OPTIONAL { ?p wdt:P735 ?gn . }
  OPTIONAL { ?p wdt:P734 ?fn . }
  OPTIONAL { ?p p:P569/psv:P569 ?bv . ?bv wikibase:timeValue ?birth ; wikibase:timePrecision ?bprec . }
  OPTIONAL { ?p p:P570/psv:P570 ?dv . ?dv wikibase:timeValue ?death ; wikibase:timePrecision ?dprec . }
  OPTIONAL { ?p wdt:P19 ?bplace . OPTIONAL { ?bplace wdt:P625 ?bcoord . } }
  OPTIONAL { ?p wdt:P20 ?dplace . OPTIONAL { ?dplace wdt:P625 ?dcoord . } }
  OPTIONAL { ?p wdt:P21 ?sex . }
  OPTIONAL { ?p wdt:P22 ?father . }
  OPTIONAL { ?p wdt:P25 ?mother . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "${'${LANG}'},en,fr,de,es,it,nl". }`;

const SELECT = 'SELECT ?p ?pLabel ?gnLabel ?fnLabel ?birth ?bprec ?death ?dprec ?bplaceLabel ?dplaceLabel ?bcoord ?dcoord ?sex ?father ?mother';

/** "Point(lon lat)" → geo cache, so distances work for Wikidata places without geocoding. */
function seedPoint(label?: string, wkt?: string) {
  const m = wkt?.match(/Point\(([-\d.]+) ([-\d.]+)\)/);
  if (label && m && !/^Q\d+$/.test(label)) seedGeo(label, { lat: +m[2], lon: +m[1] });
}

function rows2people(rows: Binding[]): Record<string, ExtPerson> {
  const out: Record<string, ExtPerson> = {};
  for (const b of rows) {
    const id = qid(v(b, 'p'))!;
    const label = v(b, 'pLabel') ?? id;
    if (out[id]) continue; // first row wins (OPTIONAL multiplicity)
    let given = v(b, 'gnLabel') ?? '', surname = v(b, 'fnLabel') ?? '';
    if (/^Q\d+$/.test(given)) given = '';
    if (/^Q\d+$/.test(surname)) surname = '';
    if (!given && !surname) {
      // fall back to splitting the label; nobility ("Louis XIV of France") keeps the whole label as given name
      const parts = label.replace(/\s*\(.*\)$/, '').split(' ');
      if (parts.length > 1 && !/\b(of|de|von|van|d'|I|V|X)\b/.test(label)) { surname = parts.pop()!; given = parts.join(' '); } else given = label;
    } else if (!given) given = label.replace(new RegExp(`\\s*${surname}$`), '');
    const sexQ = qid(v(b, 'sex'));
    seedPoint(v(b, 'bplaceLabel'), v(b, 'bcoord'));
    seedPoint(v(b, 'dplaceLabel'), v(b, 'dcoord'));
    out[id] = {
      ref: id, given, surname,
      sex: sexQ === 'Q6581097' ? 'M' : sexQ === 'Q6581072' ? 'F' : 'U',
      birthDate: wdDate(v(b, 'birth'), v(b, 'bprec')),
      deathDate: wdDate(v(b, 'death'), v(b, 'dprec')),
      birthPlace: v(b, 'bplaceLabel'),
      deathPlace: v(b, 'dplaceLabel'),
      fatherRef: qid(v(b, 'father')), motherRef: qid(v(b, 'mother')),
      url: `https://www.wikidata.org/wiki/${id}`,
    };
  }
  return out;
}

const fields = () => PERSON_FIELDS.replace('${LANG}', lang);

export const wikidata: Provider = {
  id: 'wikidata',
  name: 'Wikidata',
  description: 'Open knowledge base; best for notable people, nobility and royalty.',
  homepage: 'https://www.wikidata.org',
  coverage: 'Notable people worldwide',
  sourceType: 'kb',
  // notable people are mostly in Wikidata from the 15th century to ~2000 births
  relevance: (q) => (q.birth && q.birth.from > 1990 ? { ok: false, reason: 'Born too recently to be in an encyclopedia' } : { ok: true }),

  async search(q: SearchQuery, signal) {
    const name = `${q.given.split(/\s+/)[0]} ${q.surname}`.trim();
    const res = await getJson<{ search?: { id: string }[] }>(
      `${SEARCH}?action=wbsearchentities&format=json&origin=*&type=item&limit=30&language=${lang}&uselang=${lang}&search=${encodeURIComponent(name)}`, { signal });
    const ids = (res.search ?? []).map((s) => s.id);
    if (!ids.length) return [];
    const query = `${SELECT} ?spouse WHERE {
      VALUES ?p { ${ids.map((i) => 'wd:' + i).join(' ')} }
      ?p wdt:P31 wd:Q5 .
      OPTIONAL { ?p wdt:P26 ?spouse . }
      ${fields()}
    }`;
    const rows = (await sparql(query, signal)).results.bindings;
    const people = rows2people(rows);
    // spouses come back one per row: collect them all
    for (const b of rows) {
      const id = qid(v(b, 'p'))!, sp = qid(v(b, 'spouse'));
      if (sp && people[id]) (people[id].spouseRefs ??= []).includes(sp) || people[id].spouseRefs!.push(sp);
    }
    // names of parents and spouses (spouses are strong match evidence)
    const parentIds = [...new Set(Object.values(people).flatMap((p) => [p.fatherRef, p.motherRef, ...(p.spouseRefs ?? []).slice(0, 4)]).filter((x): x is string => !!x))];
    let parents: Record<string, ExtPerson> = {};
    if (parentIds.length) {
      const pq = `${SELECT} WHERE { VALUES ?p { ${parentIds.map((i) => 'wd:' + i).join(' ')} } ${fields()} }`;
      parents = rows2people((await sparql(pq, signal).catch(() => ({ results: { bindings: [] } }))).results.bindings);
    }
    return ids.filter((id) => people[id]).map((id): Candidate => {
      const p = people[id];
      return {
        provider: 'wikidata', key: `wikidata:${id}`, title: `${p.given} ${p.surname}`.trim(), url: p.url, kind: 'Wikidata entry',
        principal: p, father: p.fatherRef ? parents[p.fatherRef] : undefined, mother: p.motherRef ? parents[p.motherRef] : undefined,
        spouses: (p.spouseRefs ?? []).map((r) => parents[r]).filter((x): x is ExtPerson => !!x), children: [], expandable: true,
      };
    });
  },

  async expand(ref, up, down, signal) {
    const people: Record<string, ExtPerson> = {};
    // Property paths are unbounded in Blazegraph; cap rows and trim by depth client-side.
    if (up > 0) {
      const q = `${SELECT} WHERE { wd:${ref} (wdt:P22|wdt:P25)* ?p . ${fields()} } LIMIT 1500`;
      Object.assign(people, trimDepth(rows2people((await sparql(q, signal)).results.bindings), ref, up, 'up'));
    }
    if (down > 0) {
      const q = `${SELECT} WHERE { wd:${ref} wdt:P40* ?p . ${fields()} } LIMIT 1500`;
      const desc = trimDepth(rows2people((await sparql(q, signal)).results.bindings), ref, down, 'down');
      Object.assign(people, desc);
      // co-parents (spouses) of descendants
      const missing = [...new Set(Object.values(desc).filter((p) => p.ref !== ref).flatMap((p) => [p.fatherRef, p.motherRef]).filter((x): x is string => !!x && !people[x]))];
      if (missing.length) {
        const mq = `${SELECT} WHERE { VALUES ?p { ${missing.slice(0, 300).map((i) => 'wd:' + i).join(' ')} } ${fields()} }`;
        const co = rows2people((await sparql(mq, signal)).results.bindings);
        for (const p of Object.values(co)) { delete p.fatherRef; delete p.motherRef; people[p.ref] = p; }
      }
    }
    if (!people[ref]) {
      const q = `${SELECT} WHERE { VALUES ?p { wd:${ref} } ${fields()} }`;
      Object.assign(people, rows2people((await sparql(q, signal)).results.bindings));
    }
    return { provider: 'wikidata', people } satisfies ExtGraph;
  },
};

/** Keep people within `depth` generations of `root` (BFS over parent links). */
export function trimDepth(people: Record<string, ExtPerson>, root: string, depth: number, dir: 'up' | 'down'): Record<string, ExtPerson> {
  const children = new Map<string, string[]>();
  for (const p of Object.values(people)) for (const par of [p.fatherRef, p.motherRef]) if (par) (children.get(par) ?? children.set(par, []).get(par)!).push(p.ref);
  const keep = new Map<string, number>([[root, 0]]);
  const q = [root];
  for (let i = 0; i < q.length; i++) {
    const cur = q[i], d = keep.get(cur)!;
    if (d >= depth) continue;
    const next = dir === 'up' ? [people[cur]?.fatherRef, people[cur]?.motherRef] : children.get(cur) ?? [];
    for (const n of next) if (n && people[n] && !keep.has(n)) { keep.set(n, d + 1); q.push(n); }
  }
  const out: Record<string, ExtPerson> = {};
  for (const id of keep.keys()) out[id] = { ...people[id] };
  // drop dangling parent links beyond the cut for the 'up' direction
  if (dir === 'up') for (const p of Object.values(out)) {
    if (p.fatherRef && !out[p.fatherRef]) delete p.fatherRef;
    if (p.motherRef && !out[p.motherRef]) delete p.motherRef;
  }
  return out;
}
