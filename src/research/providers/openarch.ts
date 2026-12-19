/**
 * Open Archives (openarchieven.nl / openarch.nl) — hundreds of millions of
 * indexed civil-registration and church records (births, baptisms,
 * marriages, deaths, burials), mainly Netherlands & Belgium with growing
 * French, German and other European coverage. Records name the parents of
 * a child and of the bride and groom, which is exactly the evidence needed
 * to find the next generation.
 *
 * The parser is deliberately tolerant: it understands the A2A record model
 * (Person / Event / RelationEP) the API returns.
 */
import { normalizeDate } from '../../model/dates';
import { getJson } from '../net';
import type { Candidate, ExtPerson, Provider, SearchQuery } from '../types';

const API = 'https://api.openarch.nl/1.1';
let lang = 'en';
export const setOpenArchLanguage = (l: string) => { lang = ['nl', 'en', 'fr', 'de'].includes(l) ? l : 'en'; };

interface Doc {
  pid?: string; identifier?: string; archive_code?: string; archive_org?: string; archive?: string;
  personname?: string; relationtype?: string; eventtype?: string; sourcetype?: string;
  eventdate?: { day?: number; month?: number; year?: number }; eventplace?: string[] | string; url?: string;
}

/** Normalise role labels (Dutch/English/French/German) to our vocabulary. */
export function roleOf(r?: string): 'principal' | 'father' | 'mother' | 'groom' | 'bride' | 'deceased' | 'spouse' | 'other' {
  const s = (r ?? '').toLowerCase();
  if (/^(kind|child|dopeling|enfant|kind \(?doop|baptized|geborene|täufling|nouveau)/.test(s)) return 'principal';
  if (/^(vader|father|père|pere|vater)/.test(s)) return 'father';
  if (/^(moeder|mother|mère|mere|mutter)/.test(s)) return 'mother';
  if (/^(bruidegom|groom|époux|epoux|bräutigam|brautigam)/.test(s)) return 'groom';
  if (/^(bruid|bride|épouse|epouse|braut)/.test(s)) return 'bride';
  if (/^(overledene|deceased|défunt|defunt|verstorbene|begravene)/.test(s)) return 'deceased';
  if (/(echtgeno|spouse|partner|conjoint|ehe)/.test(s)) return 'spouse';
  return 'other';
}

const asArray = <T,>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const txt = (x: unknown): string => (typeof x === 'string' ? x : x && typeof x === 'object' && '#text' in (x as object) ? String((x as { '#text': unknown })['#text']) : x === undefined || x === null ? '' : String(x));

function a2aDate(d: unknown): string | undefined {
  if (!d || typeof d !== 'object') return undefined;
  const o = d as Record<string, unknown>;
  const y = +txt(o.Year ?? o.year), m = +txt(o.Month ?? o.month), da = +txt(o.Day ?? o.day);
  if (!y) return undefined;
  return normalizeDate([da || '', m ? String(m).padStart(2, '0') : '', y].filter(Boolean).length === 3 ? `${y}-${String(m).padStart(2, '0')}-${String(da).padStart(2, '0')}` : m ? `${y}-${String(m).padStart(2, '0')}` : String(y));
}

/** Parse an A2A record (records/show.json) into people keyed by role. */
export function parseA2A(rec: Record<string, unknown>, recUrl?: string) {
  const root = (rec.A2A ?? rec) as Record<string, unknown>;
  const persons = asArray(root.Person as Record<string, unknown> | Record<string, unknown>[]);
  const rels = asArray(root.RelationEP as Record<string, unknown> | Record<string, unknown>[]);
  const event = (asArray(root.Event as Record<string, unknown>)[0] ?? {}) as Record<string, unknown>;
  const eventType = txt(event.EventType);
  const eventDate = a2aDate(event.EventDate);
  const eventPlace = txt((event.EventPlace as Record<string, unknown> | undefined)?.Place);
  const roleBy = new Map<string, string>();
  for (const r of rels) roleBy.set(txt(r.PersonKeyRef), txt(r.RelationType));
  const people: { role: ReturnType<typeof roleOf>; person: ExtPerson }[] = [];
  for (const p of persons) {
    const pid = txt(p['@pid'] ?? p.pid);
    const name = (p.PersonName ?? {}) as Record<string, unknown>;
    const prefix = txt(name.PersonNamePrefixLastName);
    const raw = roleBy.get(pid) ?? txt(p.RelationType);
    const role = roleOf(raw);
    const sexRaw = txt(p.Gender).toLowerCase();
    const ext: ExtPerson = {
      ref: pid,
      given: txt(name.PersonNameFirstName),
      surname: [prefix, txt(name.PersonNameLastName)].filter(Boolean).join(' '),
      sex: /^(man|male|m|homme)/.test(sexRaw) ? 'M' : /^(vrouw|female|f|femme|frau)/.test(sexRaw) ? 'F' : role === 'father' || role === 'groom' ? 'M' : role === 'mother' || role === 'bride' ? 'F' : 'U',
      birthDate: a2aDate(p.BirthDate),
      birthPlace: txt((p.BirthPlace as Record<string, unknown> | undefined)?.Place) || undefined,
      url: recUrl,
      role: raw,
    };
    // the record's event is the birth/death of its principal
    if (role === 'principal' && /geboorte|birth|doop|baptism|naissance|bapt/i.test(eventType)) { ext.birthDate ??= eventDate; ext.birthPlace ??= eventPlace || undefined; }
    if (role === 'deceased') { ext.deathDate = eventDate; ext.deathPlace = eventPlace || undefined; }
    people.push({ role, person: ext });
  }
  return { eventType, eventDate, eventPlace, people };
}

export const openarch: Provider = {
  id: 'openarch',
  name: 'Open Archives',
  description: 'Indexed civil & church records (births, marriages, deaths) naming parents.',
  homepage: 'https://www.openarchieven.nl',
  coverage: 'Mainly Netherlands & Belgium, growing European coverage',

  async search(q: SearchQuery, signal) {
    const period = q.birth ? `${q.birth.from}-${q.birth.to}` : undefined;
    const name = `${q.given.split(/\s+/)[0]} ${q.surname}`.trim() + (period ? ` ${period}` : '');
    const res = await getJson<{ response?: { docs?: Doc[] } }>(
      `${API}/records/search.json?name=${encodeURIComponent(name)}&number_show=30&lang=${lang}`, { signal });
    const docs = (res.response?.docs ?? []).filter((d) => d.identifier && d.archive_code).slice(0, 12);
    // fetch full records to obtain the parents' names
    const out: Candidate[] = [];
    await Promise.all(docs.map(async (d) => {
      try {
        const rec = await getJson<Record<string, unknown>>(`${API}/records/show.json?archive=${encodeURIComponent(d.archive_code!)}&identifier=${encodeURIComponent(d.identifier!)}&lang=${lang}`, { signal });
        const url = d.url ?? `https://www.openarchieven.nl/${d.archive_code}:${d.identifier}`;
        const parsed = parseA2A(rec, url);
        const nameOf = fold(d.personname ?? '');
        // principal = the person whose name was searched (child, groom, bride, deceased)
        const principalEntry = parsed.people.find((p) => fold(`${p.person.given} ${p.person.surname}`) === nameOf)
          ?? parsed.people.find((p) => p.role === 'principal' || p.role === 'deceased')
          ?? parsed.people[0];
        if (!principalEntry) return;
        const principal = principalEntry.person;
        const others = parsed.people.filter((p) => p !== principalEntry);
        // parents in a marriage record are the parents of the bride or groom: A2A lists them via relation types
        // like "Vader van de bruidegom"; roleOf maps them to father/mother, so pick those whose surname fits best
        const sideOk = (raw?: string) => {
          const r = (raw ?? '').toLowerCase();
          const ofGroom = /bruidegom|groom|époux|epoux|bräutigam/.test(r), ofBride = !ofGroom && /bruid|bride|épouse|epouse|braut/.test(r);
          if (principalEntry.role === 'groom') return !ofBride;
          if (principalEntry.role === 'bride') return !ofGroom;
          return true;
        };
        const father = others.find((p) => p.role === 'father' && sideOk(p.person.role))?.person;
        const mother = others.find((p) => p.role === 'mother' && sideOk(p.person.role))?.person;
        const spouse = principalEntry.role === 'groom' ? others.find((p) => p.role === 'bride')?.person : principalEntry.role === 'bride' ? others.find((p) => p.role === 'groom')?.person : others.find((p) => p.role === 'spouse')?.person;
        const year = d.eventdate?.year;
        const place = asArray(d.eventplace)[0];
        out.push({
          provider: 'openarch', key: `openarch:${d.archive_code}:${d.identifier}`,
          title: `${principal.given} ${principal.surname}`.trim(), url,
          kind: [d.sourcetype || d.eventtype || parsed.eventType, place, year].filter(Boolean).join(', '),
          principal, father, mother, spouses: spouse ? [spouse] : [], children: [], expandable: false,
        });
      } catch { /* skip unreadable record */ }
    }));
    return out;
  },
};

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
