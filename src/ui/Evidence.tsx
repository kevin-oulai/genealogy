/** The evidence behind a linkage score, one line per comparison with its weight in bits. */
import type { Vars } from '../i18n';
import type { Evidence } from '../research/match';
import type { T } from './Research';

export const FIELD: Record<string, string> = { given: 'First name', surname: 'Surname', sex: 'Sex', birth: 'Birth', death: 'Death', birthplace: 'Birthplace', deathplace: 'Place of death', father: 'Father', mother: 'Mother', spouse: 'Partner',
  timeline: 'Timeline', corroboration: 'Other sources', name: 'Name', relative: 'Relative', place: 'Place', event: 'Event', age: 'Age', date: 'Date' };

/** Translate the enumerated values inside evidence (agreement level, relative role, how a name was found). */
function evText(v: Vars, t: T): Vars {
  const o = { ...v };
  for (const k of ['level', 'role', 'how'] as const) if (o[k] !== undefined) o[k] = t(String(o[k]));
  return o;
}

export function EvidenceList({ ev, t }: { ev: Evidence[]; t: T }) {
  return (
    <ul className="evidence">
      {ev.map((e, i) => (
        <li key={i} className={e.weight > 0.5 ? 'pos' : e.weight < -0.5 ? 'neg' : 'neu'}>
          <span className="w">{e.weight > 0 ? '+' : ''}{e.weight.toFixed(1)}</span>
          <b>{t(FIELD[e.field] ?? e.field)}</b> {t(e.key, evText(e.vars, t))}
        </li>
      ))}
    </ul>
  );
}

