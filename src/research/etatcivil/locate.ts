/**
 * Where to find a person's acts: for each life event, the commune, its
 * département (hence the archives service that holds the registers), the
 * years to browse and the decennial tables (tables décennales) that index
 * them. Tables cover ten-year periods starting in years ending in 3
 * (1803–1812, 1813–1822…), the first one running from 1792 to 1802.
 */
import type { TreeData } from '../../model/types';
import type { Estimates } from '../estimate';
import { searchWindow } from '../estimate';
import { dateRange } from '../../model/dates';
import { countryOf } from '../geo';
import { departementOf, type Departement } from './departments';

export interface ActLead {
  type: 'birth' | 'marriage' | 'death';
  place?: string;
  dept?: Departement;
  from: number;
  to: number;
  /** The years are an estimate, not a recorded date. */
  estimated: boolean;
  /** Decennial table periods to look in, e.g. "1883–1892". */
  tables: string[];
}

export function decennialTables(from: number, to: number): string[] {
  const out: string[] = [];
  for (let y = Math.max(from, 1792); y <= to; ) {
    const start = y <= 1802 ? 1792 : y - ((y - 3) % 10 + 10) % 10;
    const end = start === 1792 ? 1802 : start + 9;
    out.push(`${start}–${end}`);
    y = end + 1;
    if (out.length > 4) break;
  }
  return out;
}

const french = (place?: string) => !place || countryOf(place) === undefined || countryOf(place) === 'fr';

export function actLeads(t: TreeData, id: string, est: Estimates): ActLead[] {
  const p = t.persons[id];
  if (!p) return [];
  const leads: ActLead[] = [];
  const add = (type: ActLead['type'], date: string | undefined, win: { from: number; to: number } | null, place?: string) => {
    const r = dateRange(date);
    const from = r ? Math.floor(r.min) : win?.from, to = r ? Math.floor(r.max) : win?.to;
    if (from === undefined || to === undefined || from > 1990 || !french(place)) return;
    const f = Math.max(from, 1792), tt = Math.min(to, new Date().getFullYear());
    if (tt < 1792 && type !== 'birth') return;
    leads.push({ type, place, dept: departementOf(place), from: f > tt ? from : f, to: tt, estimated: !r || r.max - r.min > 2, tables: decennialTables(f, tt) });
  };
  add('birth', p.birth?.date, searchWindow(est.birth.get(id)), p.birth?.place);
  for (const f of Object.values(t.families).filter((x) => x.partners.includes(id))) {
    const b = est.birth.get(id)?.est;
    add('marriage', f.marriage?.date, b !== undefined ? { from: Math.round(b + 18), to: Math.round(b + 35) } : null, f.marriage?.place ?? p.birth?.place);
  }
  if (p.death?.date || p.death?.place || p.deceased) add('death', p.death?.date, searchWindow(est.death.get(id)), p.death?.place);
  return leads;
}
