/**
 * French death index (INSEE "fichier des personnes décédées"), searched via
 * the open-source matchID API (deces.matchid.io). It covers about 27 million
 * deaths registered in France since 1970, each with full birth date, birth
 * commune (or country, for people born abroad) and death date and commune,
 * geocoded. It is an official civil-registration extract, so it is the
 * strongest single source for anyone who died in France after 1970, and its
 * coordinates feed the geo cache for free.
 *
 * The API sends no CORS headers for other sites, so it goes through the
 * relay (supabase/functions/cors-proxy). Its fair-use limit is 1 request/s;
 * we make one request per search.
 */
import { seedGeo } from '../geo';
import { getJson } from '../net';
import type { Candidate, ExtPerson, Provider, SearchQuery } from '../types';

const API = 'https://deces.matchid.io/deces/api/v1/search';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

interface MLocation { city?: string | string[]; departmentCode?: string; country?: string; countryCode?: string; latitude?: number; longitude?: number }
interface MEvent { date?: string; age?: number; certificateId?: string; location?: MLocation }
export interface MPerson { id: string; name: { first?: string[] | string; last?: string }; sex?: string; birth?: MEvent; death?: MEvent; source?: string }
interface MResponse { response?: { total?: number; persons?: MPerson[] } }

/** "19201113" → "13 NOV 1920"; zero month/day (unknown) degrade precision. */
export function mDate(s?: string): string | undefined {
  const m = s?.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return undefined;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (!y) return undefined;
  if (mo >= 1 && mo <= 12 && d >= 1) return `${d} ${MON[mo - 1]} ${y}`;
  if (mo >= 1 && mo <= 12) return `${MON[mo - 1]} ${y}`;
  return String(y);
}

/** "Saint-Girons, France" / "Alger, Algérie"; coordinates are seeded into the geo cache. */
export function mPlace(l?: MLocation): string | undefined {
  if (!l) return undefined;
  const city = Array.isArray(l.city) ? l.city[0] : l.city;
  const country = l.country ?? (l.countryCode === 'FRA' ? 'France' : undefined);
  const place = [city, country].filter(Boolean).join(', ') || undefined;
  if (place && l.latitude !== undefined && l.longitude !== undefined) {
    seedGeo(place, { lat: l.latitude, lon: l.longitude, cc: l.countryCode === 'FRA' ? 'fr' : undefined, approx: !city, ...(l.departmentCode && l.countryCode === 'FRA' ? { dept: l.departmentCode } : {}) });
  }
  return place;
}

export function mPerson(p: MPerson): ExtPerson {
  const first = Array.isArray(p.name.first) ? p.name.first.join(' ') : p.name.first ?? '';
  return {
    ref: p.id,
    given: first,
    surname: p.name.last ?? '',
    sex: p.sex === 'M' ? 'M' : p.sex === 'F' ? 'F' : 'U',
    birthDate: mDate(p.birth?.date),
    birthPlace: mPlace(p.birth?.location),
    deathDate: mDate(p.death?.date),
    deathPlace: mPlace(p.death?.location),
    url: `https://deces.matchid.io/id/${encodeURIComponent(p.id)}`,
  };
}

const range = (w?: { from: number; to: number }) => (w ? `${Math.floor(w.from)}-${Math.max(Math.ceil(w.to), Math.floor(w.from) + 1)}` : undefined);

/** Could this person be in a 1970+ French death index at all? */
export function matchidRelevance(q: SearchQuery): { ok: boolean; reason?: string } {
  const now = new Date().getFullYear();
  if (q.death && q.death.to < 1970) return { ok: false, reason: 'Died before 1970' };
  if (q.birth && q.birth.from < now - 125 && q.birth.to < 1865) return { ok: false, reason: 'Born too early to appear (deaths since 1970)' };
  return { ok: true };
}

export const matchid: Provider = {
  id: 'matchid',
  name: 'INSEE deaths',
  description: 'French national death index (INSEE), every death registered in France since 1970.',
  homepage: 'https://deces.matchid.io',
  coverage: 'France, deaths 1970 to today',
  needsProxy: true,
  sourceType: 'index',
  relevance: matchidRelevance,

  async search(q: SearchQuery, signal) {
    const given = q.given.split(/\s+/)[0];
    if (!given || !q.surname) return [];
    const params = new URLSearchParams({ firstName: given, lastName: q.surname, size: '25' });
    const b = range(q.birth);
    if (b) params.set('birthDate', b);
    const d = range(q.death);
    if (d) params.set('deathDate', d);
    if (q.sex === 'M' || q.sex === 'F') params.set('sex', q.sex);
    const res = await getJson<MResponse>(`${API}?${params}`, { signal, useProxy: true });
    return (res.response?.persons ?? []).map((p): Candidate => {
      const principal = mPerson(p);
      return {
        provider: 'matchid', key: `matchid:${p.id}`, title: `${principal.given} ${principal.surname}`.trim(), url: principal.url,
        kind: 'Death registration (INSEE)',
        principal, spouses: [], children: [], expandable: false,
      };
    });
  },
};
