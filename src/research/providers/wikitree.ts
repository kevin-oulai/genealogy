/**
 * WikiTree — a free, collaborative single world tree (~40M profiles) with a
 * public, read-only API (https://github.com/wikitree/wikitree-api). Public
 * profiles need no authentication.
 */
import { getJson } from '../net';
import type { Candidate, ExtGraph, ExtPerson, Provider, SearchQuery } from '../types';

const API = 'https://api.wikitree.com/api.php';
const APP_ID = 'RootsFamilyTree';
const FIELDS = 'Id,Name,FirstName,MiddleName,RealName,LastNameAtBirth,LastNameCurrent,BirthDate,DeathDate,BirthLocation,DeathLocation,Gender,Father,Mother,DataStatus,IsLiving';

interface WTPerson {
  Id: number; Name?: string; FirstName?: string; MiddleName?: string; RealName?: string; LastNameAtBirth?: string; LastNameCurrent?: string;
  BirthDate?: string; DeathDate?: string; BirthLocation?: string; DeathLocation?: string; Gender?: string;
  Father?: number | null; Mother?: number | null; DataStatus?: Record<string, string>; IsLiving?: number;
}

/** "1853-04-00" + DataStatus "guess"/"before"/"after" → "ABT APR 1853" */
export function wtDate(d?: string, status?: string): string | undefined {
  if (!d) return undefined;
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || m[1] === '0000') return undefined;
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const y = +m[1], mo = +m[2], da = +m[3];
  const core = [da && mo ? da : null, mo ? MON[mo - 1] : null, y].filter((x) => x !== null).join(' ');
  const q = status === 'guess' ? 'ABT ' : status === 'before' ? 'BEF ' : status === 'after' ? 'AFT ' : '';
  return q + core;
}

export function wtPerson(p: WTPerson): ExtPerson {
  return {
    ref: String(p.Id),
    given: [p.FirstName || p.RealName, p.MiddleName].filter(Boolean).join(' '),
    surname: p.LastNameAtBirth || p.LastNameCurrent || '',
    sex: p.Gender === 'Male' ? 'M' : p.Gender === 'Female' ? 'F' : 'U',
    birthDate: wtDate(p.BirthDate, p.DataStatus?.BirthDate),
    deathDate: wtDate(p.DeathDate, p.DataStatus?.DeathDate),
    birthPlace: p.BirthLocation || undefined,
    deathPlace: p.DeathLocation || undefined,
    url: p.Name ? `https://www.wikitree.com/wiki/${encodeURIComponent(p.Name)}` : undefined,
    fatherRef: p.Father ? String(p.Father) : undefined,
    motherRef: p.Mother ? String(p.Mother) : undefined,
  };
}

const call = <T,>(params: Record<string, string | number | undefined>, signal?: AbortSignal) => {
  const body = new URLSearchParams({ appId: APP_ID });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') body.set(k, String(v));
  return getJson<T>(API, { body, signal, useProxy: true });
};

async function getPeople(keys: string[], extra: Record<string, number> = {}, signal?: AbortSignal): Promise<Record<string, WTPerson>> {
  if (!keys.length) return {};
  const res = await call<[{ people?: Record<string, WTPerson> }]>({ action: 'getPeople', keys: keys.join(','), fields: FIELDS, limit: 1000, ...extra }, signal);
  const people = res?.[0]?.people ?? {};
  // negative ids are privacy placeholders
  for (const k of Object.keys(people)) if (+k < 0 || !people[k].Name) delete people[k];
  return people;
}

export const wikitree: Provider = {
  id: 'wikitree',
  name: 'WikiTree',
  description: 'Free collaborative world family tree with sourced profiles.',
  homepage: 'https://www.wikitree.com',
  // api.wikitree.com only allows wikitree.com origins (verified Dec 2026)
  needsProxy: true,
  sourceType: 'tree',
  coverage: 'Worldwide, ~40 million profiles',

  async search(q: SearchQuery, signal) {
    const year = q.birth ? Math.round(q.birth.est ?? (q.birth.from + q.birth.to) / 2) : undefined;
    const spread = q.birth ? Math.min(20, Math.max(2, Math.ceil((q.birth.to - q.birth.from) / 2))) : undefined;
    const res = await call<[{ matches?: WTPerson[]; status?: unknown }]>({
      action: 'searchPerson',
      FirstName: q.given.split(/\s+/)[0],
      LastName: q.surname,
      BirthDate: year,
      dateSpread: spread,
      dateInclude: year ? 'neither' : undefined,
      Gender: q.sex === 'M' ? 'Male' : q.sex === 'F' ? 'Female' : undefined,
      fatherFirstName: q.father?.given.split(/\s+/)[0],
      motherFirstName: q.mother?.given.split(/\s+/)[0],
      limit: 25,
      fields: FIELDS,
    }, signal);
    const matches = (res?.[0]?.matches ?? []).filter((m) => m.Name);
    // one batched call for the parents of every hit, so candidates can be compared on parents' names
    const parentIds = [...new Set(matches.flatMap((m) => [m.Father, m.Mother]).filter((x): x is number => !!x && x > 0).map(String))];
    const parents = parentIds.length ? await getPeople(parentIds, {}, signal).catch(() => ({} as Record<string, WTPerson>)) : {};
    return matches.map((m): Candidate => {
      const principal = wtPerson(m);
      const f = m.Father ? parents[String(m.Father)] : undefined;
      const mo = m.Mother ? parents[String(m.Mother)] : undefined;
      return {
        provider: 'wikitree', key: `wikitree:${m.Id}`, title: `${principal.given} ${principal.surname}`.trim(),
        url: principal.url, kind: 'WikiTree profile', principal,
        father: f ? wtPerson(f) : undefined, mother: mo ? wtPerson(mo) : undefined,
        spouses: [], children: [], expandable: true,
      };
    });
  },

  async expand(ref, up, down, signal) {
    const people: Record<string, ExtPerson> = {};
    const add = (ps: Record<string, WTPerson>) => { for (const p of Object.values(ps)) people[String(p.Id)] = wtPerson(p); };
    if (up > 0) add(await getPeople([ref], { ancestors: Math.min(up, 25) }, signal));
    if (down > 0) add(await getPeople([ref], { descendants: Math.min(down, 10) }, signal));
    if (!up && !down) add(await getPeople([ref], {}, signal));
    // fetch the other parent of descendants (spouses), who are not descendants themselves
    if (down > 0) {
      const missing = [...new Set(Object.values(people).filter((p) => p.ref !== ref).flatMap((p) => [p.fatherRef, p.motherRef]).filter((r): r is string => !!r && !people[r]))];
      if (missing.length) add(await getPeople(missing.slice(0, 900), {}, signal));
    }
    return { provider: 'wikitree', people } satisfies ExtGraph;
  },
};
