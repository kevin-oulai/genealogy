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
  personname?: string; relationtype?: string; _relationtype?: string; eventtype?: string; sourcetype?: string;
  eventdate?: { day?: number; month?: number; year?: number }; eventplace?: string[] | string; url?: string;
}

/**
 * A2A relation labels ("Vader van de bruidegom", "Mother of the bride", "Overledene",
 * "other:(ex-)partner"…) → what the person is, and whose relative (the main subject,
 * the groom or the bride). Labels come in Dutch, English, French or German.
 */
export type RelKind = 'principal' | 'father' | 'mother' | 'partner' | 'other';
export type Side = 'main' | 'groom' | 'bride';
export function relInfo(raw?: string): { kind: RelKind; side: Side } {
  const s = (raw ?? '').toLowerCase().replace(/^other:\s*/, '');
  const side: Side = /bruidegom|groom|époux|epoux|bräutigam|brautigam/.test(s) ? 'groom' : /bruid|bride|épouse|epouse|braut/.test(s) ? 'bride' : 'main';
  if (/^(vader|father|père|pere|vater)/.test(s)) return { kind: 'father', side };
  if (/^(moeder|mother|mère|mere|mutter)/.test(s)) return { kind: 'mother', side };
  if (/^(bruidegom|groom|bruid|bride|époux|epoux|épouse|epouse|bräutigam|brautigam|braut)\b/.test(s)) return { kind: 'principal', side };
  if (/(partner|echtgeno|spouse|conjoint|ehe|weduw|widow|veuf|veuve|witwe)/.test(s)) return { kind: 'partner', side };
  if (/^(kind|child|dopeling|gedoopte|enfant|baptized|baptised|geborene|täufling|nouveau|overledene|deceased|défunt|defunt|verstorbene|begravene|buried|geregistreerde|registered|inschrijving|hoofd|head|persoon in akte|person in record)/.test(s)) return { kind: 'principal', side };
  return { kind: 'other', side };
}

const asArray = <T,>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const txt = (x: unknown): string => (typeof x === 'string' ? x : x && typeof x === 'object' && '#text' in (x as object) ? String((x as { '#text': unknown })['#text']) : x === undefined || x === null ? '' : String(x));

function a2aDate(d: unknown): string | undefined {
  if (!d || typeof d !== 'object') return undefined;
  const o = d as Record<string, unknown>;
  const y = +txt(o.Year ?? o.year), m = +txt(o.Month ?? o.month), da = +txt(o.Day ?? o.day);
  if (!y) return undefined;
  return normalizeDate(m && da ? `${y}-${String(m).padStart(2, '0')}-${String(da).padStart(2, '0')}` : m ? `${y}-${String(m).padStart(2, '0')}` : String(y));
}

export interface A2APerson { pid: string; raw: string; kind: RelKind; side: Side; person: ExtPerson }

/** Parse an A2A record (records/show.json): every person with their relation to the event. */
export function parseA2A(rec: Record<string, unknown>, recUrl?: string) {
  const root = (rec.A2A ?? rec) as Record<string, unknown>;
  const persons = asArray(root.Person as Record<string, unknown> | Record<string, unknown>[]);
  const rels = asArray(root.RelationEP as Record<string, unknown> | Record<string, unknown>[]);
  const event = (asArray(root.Event as Record<string, unknown>)[0] ?? {}) as Record<string, unknown>;
  const source = (root.Source ?? {}) as Record<string, unknown>;
  const eventType = txt(event.EventType);
  // marriage records often carry the date on the source (the act) rather than the event
  const eventDate = a2aDate(event.EventDate) ?? a2aDate(source.SourceDate);
  const eventYear = +(eventDate?.match(/\d{4}/)?.[0] ?? 0);
  const eventPlace = txt((event.EventPlace as Record<string, unknown> | undefined)?.Place) || txt((source.SourcePlace as Record<string, unknown> | undefined)?.Place);
  const isBirth = /geboorte|birth|doop|baptism|naissance|bapt|geburt|taufe/i.test(eventType);
  const isDeath = /overlijden|death|décès|deces|tod|begraaf|burial|sterbe/i.test(eventType);
  const roleBy = new Map<string, string>();
  for (const r of rels) roleBy.set(txt(r.PersonKeyRef), txt(r.RelationType));
  const people: A2APerson[] = [];
  for (const p of persons) {
    const pid = txt(p['@pid'] ?? p.pid);
    const name = (p.PersonName ?? {}) as Record<string, unknown>;
    const prefix = txt(name.PersonNamePrefixLastName);
    const raw = roleBy.get(pid) ?? txt(p.RelationType);
    const { kind, side } = relInfo(raw);
    const sexRaw = txt(p.Gender).toLowerCase();
    const ext: ExtPerson = {
      ref: pid,
      given: txt(name.PersonNameFirstName),
      surname: [prefix, txt(name.PersonNameLastName)].filter(Boolean).join(' '),
      sex: /^(man|male|m$|homme|männlich)/.test(sexRaw) ? 'M' : /^(vrouw|female|f$|femme|frau|weiblich)/.test(sexRaw) ? 'F'
        : kind === 'father' || (kind === 'principal' && side === 'groom') ? 'M' : kind === 'mother' || (kind === 'principal' && side === 'bride') ? 'F' : 'U',
      birthDate: a2aDate(p.BirthDate),
      birthPlace: txt((p.BirthPlace as Record<string, unknown> | undefined)?.Place) || undefined,
      url: recUrl,
      role: raw,
    };
    // an age at the event pins the birth to a two-year window
    const age = parseInt(txt((p.Age as Record<string, unknown> | undefined)?.PersonAgeLiteral ?? (p.Age as Record<string, unknown> | undefined)?.PersonAgeYears), 10);
    if (!ext.birthDate && eventYear && age >= 0 && age < 120) ext.birthDate = `BET ${eventYear - age - 1} AND ${eventYear - age}`;
    if (kind === 'principal' && side === 'main' && isBirth) { ext.birthDate ??= eventDate; ext.birthPlace ??= eventPlace || undefined; }
    if (kind === 'principal' && side === 'main' && isDeath) { ext.deathDate = eventDate; ext.deathPlace = eventPlace || undefined; }
    people.push({ pid, raw, kind, side, person: ext });
  }
  return { eventType, eventDate, eventPlace, people };
}

/**
 * Relatives of one person in a record, seen from that person. The person searched for
 * is often not the record's subject: "Father of the groom" in a marriage record gives us
 * his wife (the groom's mother) and a son, not parents.
 */
export function relativesOf(people: A2APerson[], self: A2APerson) {
  const find = (kind: RelKind, side: Side) => people.filter((p) => p !== self && p.kind === kind && p.side === side).map((p) => p.person);
  const subject = (side: Side) => find('principal', side)[0];
  const other = (side: Side): Side => (side === 'groom' ? 'bride' : 'groom');
  const s = self.side;
  switch (self.kind) {
    case 'principal':
      return {
        father: find('father', s)[0], mother: find('mother', s)[0],
        spouses: s === 'main' ? find('partner', 'main') : [subject(other(s)), ...find('partner', s)].filter(Boolean) as ExtPerson[],
        children: [] as ExtPerson[],
      };
    case 'father': return { father: undefined, mother: undefined, spouses: find('mother', s), children: [subject(s)].filter(Boolean) as ExtPerson[] };
    case 'mother': return { father: undefined, mother: undefined, spouses: find('father', s), children: [subject(s)].filter(Boolean) as ExtPerson[] };
    case 'partner': return { father: undefined, mother: undefined, spouses: [subject(s)].filter(Boolean) as ExtPerson[], children: [] as ExtPerson[] };
    default: return { father: undefined, mother: undefined, spouses: [] as ExtPerson[], children: [] as ExtPerson[] };
  }
}

export const openarch: Provider = {
  id: 'openarch',
  name: 'Open Archives',
  description: 'Indexed civil & church records (births, marriages, deaths) naming parents.',
  homepage: 'https://www.openarchieven.nl',
  coverage: 'Mainly Netherlands & Belgium, growing European coverage',
  sourceType: 'record',
  // civil records become public after 75–100 years
  relevance: (q) => (q.birth && q.birth.from > 1950 && (!q.death || q.death.from > 1950) ? { ok: false, reason: 'Records this recent are not public yet' } : { ok: true }),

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
        // the hit: same person id, else same name (and role if ambiguous)
        const nameOf = fold(d.personname ?? '');
        const byName = parsed.people.filter((p) => fold(`${p.person.given} ${p.person.surname}`) === nameOf);
        const self = parsed.people.find((p) => d.pid && p.pid === d.pid)
          ?? byName.find((p) => p.kind === relInfo(d._relationtype ?? d.relationtype).kind) ?? byName[0]
          ?? parsed.people.find((p) => p.kind === 'principal') ?? parsed.people[0];
        if (!self) return;
        const rel = relativesOf(parsed.people, self);
        const year = d.eventdate?.year;
        const place = asArray(d.eventplace)[0];
        const subject = self.kind === 'principal' ? undefined : rel.children[0] ?? rel.spouses[0];
        const roleText = self.kind === 'principal' && self.side === 'main' ? '' : (d.relationtype || self.raw);
        out.push({
          provider: 'openarch', key: `openarch:${d.archive_code}:${d.identifier}:${self.pid}`,
          title: `${self.person.given} ${self.person.surname}`.trim(), url,
          kind: [d.sourcetype || d.eventtype || parsed.eventType, place, year].filter(Boolean).join(', ')
            + (roleText ? ` · ${roleText}${subject ? `: ${subject.given} ${subject.surname}`.trimEnd() : ''}` : ''),
          principal: self.person, father: rel.father, mother: rel.mother, spouses: rel.spouses, children: rel.children, expandable: false,
        });
      } catch { /* skip unreadable record */ }
    }));
    return out;
  },
};

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
