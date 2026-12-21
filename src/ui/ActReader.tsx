/**
 * Reading a French civil-registration act (état civil) the user found in
 * the archives: where to look, a transcription box, what the reader
 * understood (with roles the user can correct), how the act compares with
 * the tree, and one undoable step to add what it proves.
 */
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ExternalLink, Plus, ScrollText, TriangleAlert } from 'lucide-react';
import { formatDate } from '../model/dates';
import { fullName } from '../model/people';
import { useStore } from '../store/store';
import type { Estimates } from '../research/estimate';
import { readAct, type Act, type ActPerson, type ActType, type Role } from '../research/etatcivil/acte';
import { analyseAct, importAct, relativesInAct, type ActField, type ActFact } from '../research/etatcivil/compare';
import { actLeads } from '../research/etatcivil/locate';
import { ETAT_CIVIL_LIST } from '../research/etatcivil/departments';
import { geocode, isGeoKnown } from '../research/geo';
import { EvidenceList } from './Evidence';
import { ActImage, type ActImageValue } from './ActImage';
import type { T } from './Research';

const TYPE_LABEL: Record<ActType, string> = { birth: 'Birth', marriage: 'Marriage', death: 'Death' };
const ROLE_LABEL: Record<Role, string> = {
  subject: 'Person of the act', groom: 'Groom', bride: 'Bride', father: 'Father', mother: 'Mother', spouse: 'Spouse',
  declarant: 'Declarant', witness: 'Witness', officer: 'Registrar', other: 'Other',
};
const ACT_FIELD: Record<ActField, string> = {
  birth: 'Birth', birthPlace: 'Birthplace', death: 'Death', deathPlace: 'Place of death', father: 'Father', mother: 'Mother',
  spouse: 'Partner', occupation: 'Occupation', marriage: 'Marriage', marriagePlace: 'Place of marriage', spouseParents: 'Partner’s parents',
};
const ACT_STATUS: Record<ActFact['status'], string> = { confirms: 'Confirms your tree', new: 'Not in your tree', refines: 'More precise', conflict: 'Contradicts your tree' };
const isDate = (f: ActField) => f === 'birth' || f === 'death' || f === 'marriage';

/** Apply the user's role corrections to a freshly read act. */
function withRoles(act: Act, roles: Record<number, Role>): Act {
  if (!Object.keys(roles).length) return act;
  const persons = act.persons.map((p) => ({ ...p, role: roles[p.i] ?? p.role }));
  const principal = persons.find((p) => p.role === 'subject') ?? persons.find((p) => p.role === 'groom');
  for (const p of persons) {
    if (roles[p.i] === undefined) continue;
    if (p.role === 'father' || p.role === 'mother' || p.role === 'spouse') p.of = p.of !== undefined && persons[p.of] && ['subject', 'groom', 'bride'].includes(persons[p.of].role) ? p.of : principal?.i;
    if (p.role === 'father' || p.role === 'groom') p.sex = 'M';
    if (p.role === 'mother' || p.role === 'bride') p.sex = 'F';
  }
  return { ...act, persons };
}

export function ActReader({ id, estimates, t }: { id: string; estimates: Estimates; t: T }) {
  const tree = useStore((s) => s.tree);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [image, setImage] = useState<ActImageValue>({ images: [] });
  const [type, setType] = useState<ActType | ''>('');
  const [roles, setRoles] = useState<Record<number, Role>>({});
  const [forced, setForced] = useState<number | undefined>();
  const [off, setOff] = useState<Set<ActField>>(new Set());
  const [done, setDone] = useState<string | null>(null);
  const [why, setWhy] = useState(false);
  const deferred = useDeferredValue(text);
  const [geoTick, setGeoTick] = useState(0);
  const leads = useMemo(() => actLeads(tree, id, estimates), [tree, id, estimates, geoTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // communes the built-in list does not know: ask the geocoder for their département
  useEffect(() => {
    const todo = [...new Set(leads.filter((l) => !l.dept && l.place && !isGeoKnown(l.place)).map((l) => l.place!))].slice(0, 3);
    let live = true;
    (async () => { for (const pl of todo) { try { await geocode(pl); if (live) setGeoTick((x) => x + 1); } catch { /* offline */ } } })();
    return () => { live = false; };
  }, [leads]);
  const raw = useMemo(() => (deferred.trim().length > 30 ? readAct(deferred, type || undefined) : null), [deferred, type]);
  const act = useMemo(() => (raw ? withRoles(raw, roles) : null), [raw, roles]);
  const analysis = useMemo(() => (act ? analyseAct(tree, id, estimates, act, forced) : null), [act, tree, id, estimates, forced]);
  const others = useMemo(() => (act ? relativesInAct(tree, act) : []), [act, tree]);

  const edit = (v: string) => { setText(v); setRoles({}); setForced(undefined); setDone(null); };
  const chosen = analysis ? new Set(analysis.facts.filter((f) => f.applicable && !off.has(f.field)).map((f) => f.field)) : new Set<ActField>();

  const add = () => {
    if (!act || !analysis) return;
    let r = { created: 0, matched: 0, facts: 0 };
    const name = fullName(useStore.getState().tree.persons[id]);
    const ok = useStore.getState().apply(t('Added a civil registration act for {name}', { name }), (d) => { r = importAct(d, id, act, analysis, chosen, text, image.url, image.images); }, { silent: true });
    if (!ok) return;
    const msg = t('Act saved as a source. Facts: {facts} · people added: {created} · already in your tree: {matched}', { facts: r.facts, created: r.created, matched: r.matched });
    useStore.getState().toast(msg, { undoable: true });
    setDone(msg);
  };

  const pct = analysis ? Math.round(analysis.hit.match.probability * 100) : 0;
  const principals = act?.persons.filter((p) => p.role === 'groom' || p.role === 'bride') ?? [];

  return (
    <section className="act-reader">
      <h3 className="rs-h"><ScrollText size={15} /> {t('Read a civil registration act')}</h3>
      <p className="muted small">{t('Found their act in the archives? Type or paste its text: the people, dates and places are picked out and compared with your tree.')}</p>

      {leads.length > 0 && (
        <ul className="act-leads">
          {leads.map((l, i) => (
            <li key={i}>
              <b>{t(TYPE_LABEL[l.type])}</b>
              <span>{[l.place?.split(',')[0], l.from === l.to ? String(l.from) : `${l.from}–${l.to}`].filter(Boolean).join(' · ')}{l.estimated && <small className="muted"> ({t('estimated')})</small>}</span>
              {l.dept
                ? <a href={l.dept.archives} target="_blank" rel="noreferrer noopener">{t('{name} archives', { name: l.dept.name })} <ExternalLink size={11} /></a>
                : <a href={ETAT_CIVIL_LIST} target="_blank" rel="noreferrer noopener">{l.place ? t('Which archives hold {place}?', { place: l.place.split(',')[0] }) : t('Departmental archives online')} <ExternalLink size={11} /></a>}
              {l.tables.length > 0 && <small className="tables">{t('Start with the decennial tables (tables décennales) {years}', { years: l.tables.join(', ') })}</small>}
            </li>
          ))}
        </ul>
      )}

      {!open ? (
        <button className="btn sm" onClick={() => setOpen(true)}><ScrollText size={14} /> {t('Transcribe an act')}</button>
      ) : (
        <div className="act-form">
          <div className="act-type" role="radiogroup" aria-label={t('Kind of act')}>
            {(['', 'birth', 'marriage', 'death'] as const).map((k) => (
              <label key={k} className={type === k ? 'on' : ''}>
                <input type="radio" name="act-type" checked={type === k} onChange={() => { setType(k); setRoles({}); setForced(undefined); }} />
                {k === '' ? t('Detect') + (raw?.type && !type ? ` (${t(TYPE_LABEL[raw.type])})` : '') : t(TYPE_LABEL[k])}
              </label>
            ))}
          </div>
          <ActImage target={(type || raw?.type) === 'death' ? tree.persons[id]?.death?.date : (type || raw?.type) === 'marriage' ? undefined : tree.persons[id]?.birth?.date} onChange={setImage} />
          <label className="sr-only" htmlFor="act-text">{t('Text of the act')}</label>
          <textarea id="act-text" className="input" rows={8} value={text} onChange={(e) => edit(e.target.value)} spellCheck={false}
            placeholder={'L’an mil huit cent quarante-six, le douze mai, … sont comparus Jean Baptiste DUPONT, cultivateur, âgé de vingt-sept ans, … fils de Louis Joseph DUPONT et de Marie LEROY…'} />
          <small className="muted">{t('Tip: write names with capitals, surnames in CAPITALS if you can. Dates may stay in words, as in the act (Republican calendar included).')}</small>

          {act && (
            <div className="act-read" aria-live="polite">
              <p className="act-sum">
                <b>{act.type ? t(TYPE_LABEL[act.type]) : t('Unknown kind of act')}</b>
                {act.event.date && <> · {formatDate(act.event.date)}</>}
                {act.event.place && <> · {act.event.place}</>}
                {act.date && act.date !== act.event.date && <small className="muted"> · {t('registered on {date}', { date: formatDate(act.date) })}</small>}
              </p>
              {act.persons.length === 0
                ? <p className="muted small">{t('No names found yet: names must start with a capital letter.')}</p>
                : (
                  <table className="act-people">
                    <thead><tr><th>{t('Role')}</th><th>{t('Name')}</th><th>{t('Details')}</th></tr></thead>
                    <tbody>
                      {act.persons.map((p) => (
                        <tr key={p.i} className={p.role === 'officer' || p.role === 'other' ? 'minor' : ''}>
                          <td>
                            <select className="select input" value={p.role} aria-label={t('Role of {name}', { name: `${p.given} ${p.surname}`.trim() })}
                              onChange={(e) => setRoles((r) => ({ ...r, [p.i]: e.target.value as Role }))}>
                              {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
                            </select>
                            {p.of !== undefined && act.persons[p.of] && (p.role === 'father' || p.role === 'mother' || p.role === 'spouse') && <small className="of">{t('of {name}', { name: act.persons[p.of].given.split(' ')[0] || act.persons[p.of].surname })}</small>}
                          </td>
                          <td><b>{`${p.given} ${p.surname}`.trim()}</b>{p.deceased && <small className="dec"> †</small>}</td>
                          <td><small>{details(p, t)}</small></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              {act.notes.map((n, i) => <p key={i} className="rs-error small"><TriangleAlert size={13} /> {t(n.key, n.vars)}</p>)}
            </div>
          )}

          {act && analysis && (
            <div className="facts act-compare">
              <header>
                <div>
                  <b>{t('Compared with your tree')}</b>
                  {principals.length === 2 && (
                    <span className="act-who">
                      {t('This act is about')}:
                      {principals.map((p) => (
                        <label key={p.i}><input type="radio" name="act-who" checked={analysis.pi === p.i} onChange={() => setForced(p.i)} /> {`${p.given} ${p.surname}`.trim()}</label>
                      ))}
                    </span>
                  )}
                </div>
                <div className={`conf act-conf ${pct >= 90 ? 'high' : pct >= 60 ? 'good' : pct >= 25 ? 'mid' : 'low'}`}>
                  <span className="pct">{pct}%</span>
                  <span className="meter"><span style={{ width: `${Math.max(pct, 3)}%` }} /></span>
                  <small>{pct >= 60 ? t('Probably the same person') : pct >= 25 ? t('Possible match') : t('Unlikely')}</small>
                </div>
              </header>
              <button className="ev-toggle" onClick={() => setWhy((o) => !o)} aria-expanded={why}>
                <ChevronDown size={13} style={{ transform: why ? 'rotate(180deg)' : undefined }} /> {t('Why this score?')}
              </button>
              {why && <EvidenceList ev={analysis.hit.match.evidence} t={t} />}
              {pct < 25 && <p className="rs-error small"><TriangleAlert size={13} /> {t('This act does not seem to be about {name}. Check the names and dates before adding anything.', { name: fullName(tree.persons[id]) })}</p>}
              <table className="facts-table">
                <thead><tr><th /><th>{t('Fact')}</th><th>{t('Your tree')}</th><th>{t('The act')}</th><th /></tr></thead>
                <tbody>
                  {analysis.facts.map((f) => (
                    <tr key={f.field} className={f.status}>
                      <td>{f.applicable && <input type="checkbox" checked={!off.has(f.field)} aria-label={t('Add {fact}', { fact: t(ACT_FIELD[f.field]) })}
                        onChange={() => setOff((s) => { const n = new Set(s); if (n.has(f.field)) n.delete(f.field); else n.add(f.field); return n; })} />}</td>
                      <th scope="row">{t(ACT_FIELD[f.field])}</th>
                      <td>{f.tree ? (isDate(f.field) ? formatDate(f.tree) : f.tree) : <span className="muted">—</span>}</td>
                      <td><b>{isDate(f.field) ? formatDate(f.value) : f.value}</b></td>
                      <td><span className={`st ${f.status}`}>{t(ACT_STATUS[f.status])}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {others.length > 0 && (
                <p className="muted small act-others">
                  {t('Also named')}: {others.map(({ p, local, sameSurname }) => (
                    <span key={p.i} className={local ? 'known' : sameSurname ? 'kin' : ''} title={local ? t('Already in your tree') : sameSurname ? t('Same surname as people in your tree: maybe a relative') : undefined}>
                      {`${p.given} ${p.surname}`.trim()}{p.relation ? ` (${p.relation})` : ''}{local ? ' ✓' : ''}
                    </span>
                  ))}
                </p>
              )}
              <div className="row">
                <button className="btn sm primary" disabled={!!done} onClick={add}>
                  {done ? <Check size={14} /> : <Plus size={14} />} {done ? t('Added') : chosen.size ? t('Add {count} facts and save the act as a source', { count: chosen.size }) : t('Save the act as a source')}
                </button>
              </div>
              {done && <p className="muted small">{done}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function details(p: ActPerson, t: T): string {
  return [
    p.age !== undefined ? t('{count} years old', { count: p.age }) : '',
    p.occupation ?? '',
    p.birthDate || p.birthPlace ? `${t('born')} ${[p.birthDate ? formatDate(p.birthDate) : '', p.birthPlace?.split(',')[0] ?? ''].filter(Boolean).join(', ')}` : '',
    p.deathDate ? `${t('died')} ${formatDate(p.deathDate)}` : '',
    p.residence ? `${t('lives in')} ${p.residence.split(',')[0]}` : '',
    p.relation ?? '',
  ].filter(Boolean).join(' · ');
}
