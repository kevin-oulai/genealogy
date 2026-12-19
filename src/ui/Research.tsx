/**
 * Research assistant.
 *
 * Overview: pedigree completeness per generation and a prioritised to-do
 * list. Person mode: queries the open genealogy sources in parallel,
 * ranks every hit with the record-linkage model (with the evidence shown,
 * so the user can judge), and grafts what they accept onto the tree as a
 * single undoable step, with a dry-run preview for multi-generation imports.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { produce } from 'immer';
import { ArrowLeft, Check, ChevronDown, ExternalLink, Loader2, Search, Telescope, TriangleAlert, Users, UserPlus, Link2, GitBranch, Heart, AlertOctagon, Settings2 } from 'lucide-react';
import { fullName, lifespan } from '../model/people';
import { formatDate } from '../model/dates';
import type { TreeData } from '../model/types';
import { useStore } from '../store/store';
import { useT, type Vars } from '../i18n';
import { Dialog, MiniAvatar } from './common';
import type { Estimates } from '../research/estimate';
import { completeness, researchPlan, type Task } from '../research/plan';
import { getProxy, setProxy } from '../research/net';
import { PROVIDERS, isAvailable, buildQuery, externalSearchLinks, findRecords, type ProviderOutcome, type RankedCandidate } from '../research/index';
import { candidateGraph, importGraph, type ImportReport } from '../research/import';
import { ProviderError, type ExtGraph, type ExtPerson, type Provider } from '../research/types';
import { setWikidataLanguage } from '../research/providers/wikidata';
import { setOpenArchLanguage } from '../research/providers/openarch';

type T = ReturnType<typeof useT>;
const LS_PROV = 'roots:providers';
const loadEnabled = (): Set<string> => {
  try { const v = JSON.parse(localStorage.getItem(LS_PROV) ?? 'null'); if (Array.isArray(v)) return new Set(v); } catch { /* ignore */ }
  return new Set(PROVIDERS.map((p) => p.id));
};

export function ResearchDialog({ personId, estimates, onClose }: { personId: string | null; estimates: Estimates; onClose: () => void }) {
  const t = useT();
  const tree = useStore((s) => s.tree);
  const [target, setTarget] = useState<string | null>(personId && tree.persons[personId] ? personId : null);
  const valid = target && tree.persons[target] ? target : null;
  return (
    <Dialog open onClose={onClose} className="research-dlg" title={
      <span className="rs-title">
        {valid && <button className="icon-btn" onClick={() => setTarget(null)} aria-label={t('Back to research plan')}><ArrowLeft size={18} /></button>}
        <Telescope size={18} aria-hidden="true" /> {valid ? t('Find records for {name}', { name: fullName(tree.persons[valid]) }) : t('Research assistant')}
      </span>
    }>
      {valid ? <PersonResearch key={valid} id={valid} tree={tree} estimates={estimates} t={t} onClose={onClose} onGo={setTarget} />
        : <Overview tree={tree} estimates={estimates} t={t} onPick={setTarget} onClose={onClose} />}
    </Dialog>
  );
}

// ------------------------------------------------------------------ overview

const TASK_TEXT: Record<Task['kind'], string> = {
  conflict: 'Dates of {name} conflict with relatives',
  parents: 'Find the parents of {name}',
  birth: 'Find when and where {name} was born',
  death: 'Find when {name} died',
  children: 'Look for more children of {name}',
};

function Overview({ tree, estimates, t, onPick, onClose }: { tree: TreeData; estimates: Estimates; t: T; onPick: (id: string) => void; onClose: () => void }) {
  const select = useStore((s) => s.select);
  const root = tree.homeId && tree.persons[tree.homeId] ? tree.homeId : Object.keys(tree.persons)[0];
  const comp = useMemo(() => (root ? completeness(tree, root, 7) : []), [tree, root]);
  const tasks = useMemo(() => researchPlan(tree, root, estimates), [tree, root, estimates]);
  const [shown, setShown] = useState(12);
  if (!root) return <div className="dlg-body"><p className="muted">{t('Add someone to your tree first.')}</p></div>;
  const totalKnown = comp.reduce((a, c) => a + c.known, 0), totalPossible = comp.reduce((a, c) => a + c.possible, 0);
  return (
    <div className="dlg-body research">
      <section>
        <h3 className="rs-h">{t('Pedigree of {name}', { name: fullName(tree.persons[root]) })}</h3>
        <p className="muted small">{t('{known} of {possible} direct ancestors known over {gens} generations.', { known: totalKnown, possible: totalPossible, gens: comp.length })}</p>
        <div className="completeness" role="list">
          {comp.map((c) => {
            const pct = c.known / c.possible;
            return (
              <div key={c.generation} className="comp-row" role="listitem" aria-label={`${genName(c.generation, t)}: ${c.known}/${c.possible}`}>
                <span className="g">{genName(c.generation, t)}</span>
                <span className="bar"><span style={{ width: `${Math.max(pct * 100, c.known ? 2 : 0)}%` }} className={pct >= 1 ? 'full' : ''} /></span>
                <span className="n">{c.known}/{c.possible}</span>
              </div>
            );
          })}
        </div>
      </section>
      <section>
        <h3 className="rs-h">{t('Suggested next steps')}</h3>
        {tasks.length === 0 && <p className="muted">{t('Nothing obvious left to research — impressive!')}</p>}
        <ol className="tasks">
          {tasks.slice(0, shown).map((task) => {
            const p = tree.persons[task.personId];
            const e = estimates.birth.get(task.personId);
            const hint = p.birth?.date ? lifespan(p) : e?.est !== undefined ? t('born about {year} (estimated)', { year: Math.round(e.est) }) : lifespan(p);
            return (
              <li key={task.id} className={`task ${task.kind}`}>
                <span className={`rel-item sex-${p.sex}`} style={{ background: 'none', padding: 0, minHeight: 0 }}><MiniAvatar p={p} /></span>
                <span className="t">
                  <b>{task.kind === 'conflict' && <AlertOctagon size={14} color="var(--danger)" style={{ verticalAlign: '-2px', marginRight: 4 }} />}{t(TASK_TEXT[task.kind], { name: fullName(p) })}</b>
                  <small>{[task.generation > 0 ? genName(task.generation, t) : null, hint].filter(Boolean).join(' · ')}</small>
                </span>
                {task.kind === 'conflict'
                  ? <button className="btn sm" onClick={() => { onClose(); select(task.personId, { center: true, panel: true }); }}>{t('Review')}</button>
                  : <button className="btn sm" onClick={() => onPick(task.personId)}><Search size={14} /> {t('Search')}</button>}
              </li>
            );
          })}
        </ol>
        {tasks.length > shown && <button className="btn sm ghost" onClick={() => setShown((n) => n + 20)}>{t('Show more ({count})', { count: tasks.length - shown })}</button>}
      </section>
      <p className="muted small">{t('Tip: dates you do not know are estimated from relatives (parents are typically 20–40 years older than their children) to focus searches.')}</p>
    </div>
  );
}

function genName(g: number, t: T) {
  if (g === 1) return t('Parents');
  if (g === 2) return t('Grandparents');
  if (g === 3) return t('Great-grandparents');
  return t('Generation {n}', { n: g });
}

// ------------------------------------------------------------------ person

interface Status { state: 'idle' | 'running' | 'done' | 'error'; count?: number; error?: string }

function PersonResearch({ id, tree, estimates, t, onClose, onGo }: { id: string; tree: TreeData; estimates: Estimates; t: T; onClose: () => void; onGo: (id: string) => void }) {
  const p = tree.persons[id];
  const [enabled, setEnabled] = useState(loadEnabled);
  const [proxy, setProxyState] = useState(getProxy);
  const [showConn, setShowConn] = useState(false);
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [results, setResults] = useState<RankedCandidate[]>([]);
  const [running, setRunning] = useState(false);
  const [showUnlikely, setShowUnlikely] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const q = useMemo(() => buildQuery(tree, id, estimates), [tree, id, estimates]);
  const links = useMemo(() => externalSearchLinks(q), [q]);

  const run = async () => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setWikidataLanguage(t.locale);
    setOpenArchLanguage(t.locale);
    const provs = PROVIDERS.filter((x) => enabled.has(x.id) && isAvailable(x));
    setRunning(true);
    setResults([]);
    setStatus(Object.fromEntries(provs.map((x) => [x.id, { state: 'running' }])));
    try {
      // use the tree as it is now (the user may have just added someone)
      const st = useStore.getState().tree;
      await findRecords(st, id, estimates, provs, ac.signal, (o: ProviderOutcome, partial) => {
        if (ac.signal.aborted) return;
        const unreachable = o.error instanceof ProviderError && (o.error.kind === 'cors' || o.error.kind === 'network');
        setStatus((s) => ({ ...s, [o.provider.id]: o.ok ? { state: 'done', count: o.count } : { state: 'error', error: unreachable ? '\u0000' + o.provider.name : errorText(o.error, o.provider, t) } }));
        setResults(partial);
      });
    } catch { /* aborted */ }
    if (!ac.signal.aborted) setRunning(false);
  };

  useEffect(() => { run(); return () => abort.current?.abort(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (pid: string) => setEnabled((s) => {
    const n = new Set(s);
    if (n.has(pid)) n.delete(pid); else n.add(pid);
    try { localStorage.setItem(LS_PROV, JSON.stringify([...n])); } catch { /* ignore */ }
    return n;
  });

  const likely = results.filter((r) => r.match.probability >= 0.05);
  const unlikely = results.filter((r) => r.match.probability < 0.05);
  const birthText = p.birth?.date ? formatDate(p.birth.date) : q.birth ? t('{from}–{to} (estimated)', { from: q.birth.from, to: q.birth.to }) : null;

  return (
    <div className="dlg-body research">
      <div className="rs-query">
        <MiniAvatar p={p} />
        <div>
          <b>{fullName(p)}</b>
          <small>
            {[birthText && `${t('Born')}: ${birthText}`, p.birth?.place, q.father && `${t('Father')}: ${q.father.given} ${q.father.surname}`.trim(), q.mother && `${t('Mother')}: ${q.mother.given} ${q.mother.surname}`.trim(), q.spouse && `${t('Partner')}: ${q.spouse.given} ${q.spouse.surname}`.trim()].filter(Boolean).join(' · ')}
          </small>
        </div>
      </div>

      <div className="providers" role="group" aria-label={t('Sources to search')}>
        {PROVIDERS.map((prov) => {
          const st = status[prov.id];
          const ok = isAvailable(prov);
          return (
            <label key={prov.id} className={`prov ${enabled.has(prov.id) && ok ? 'on' : ''} ${ok ? '' : 'off'} ${st?.state ?? ''}`}
              title={ok ? `${t(prov.description)} — ${t(prov.coverage)}` : t('{name} only accepts requests from its own website. Set up a connection proxy to search it from here.', { name: prov.name })}>
              <input type="checkbox" checked={enabled.has(prov.id) && ok} disabled={!ok} onChange={() => toggle(prov.id)} />
              <span className="nm">{prov.name}</span>
              {!ok && <button type="button" className="needs" onClick={(e) => { e.preventDefault(); setShowConn(true); }}>{t('needs proxy')}</button>}
              {st?.state === 'running' && <Loader2 size={14} className="spin" aria-label={t('Searching…')} />}
              {st?.state === 'done' && <span className="cnt">{st.count}</span>}
              {st?.state === 'error' && <TriangleAlert size={14} color="var(--warn)" aria-label={st.error?.replace('\u0000', '') ?? ''} />}
            </label>
          );
        })}
        <button className="btn sm ghost" onClick={() => setShowConn((v) => !v)} aria-expanded={showConn} aria-label={t('Connection settings')} title={t('Connection settings')}><Settings2 size={14} /></button>
        <button className="btn sm primary" onClick={run} disabled={running || !PROVIDERS.some((x) => enabled.has(x.id) && isAvailable(x))}>
          {running ? <Loader2 size={14} className="spin" /> : <Search size={14} />} {running ? t('Searching…') : t('Search again')}
        </button>
      </div>
      {showConn && (
        <form className="rs-conn" onSubmit={(e) => { e.preventDefault(); setProxy(proxy); setProxyState(getProxy()); setShowConn(false); run(); }}>
          <label htmlFor="rs-proxy">{t('Connection proxy')}</label>
          <div className="row">
            <input id="rs-proxy" type="url" inputMode="url" placeholder="https://<project>.supabase.co/functions/v1/cors-proxy" value={proxy} onChange={(e) => setProxyState(e.target.value)} />
            <button className="btn sm primary" type="submit">{t('Save')}</button>
          </div>
          <small>{t('Some sources (WikiTree) only answer their own website. A small proxy you control relays the request; see the README for a ready-made Supabase function. Leave empty to disable.')}</small>
        </form>
      )}
      {(() => {
        // same message from several sources (typically: offline) → one line
        const errs = Object.entries(status).filter(([, s]) => s.state === 'error');
        const unreachable = errs.filter(([, s]) => s.error?.startsWith('\u0000'));
        const other = errs.filter(([, s]) => !s.error?.startsWith('\u0000'));
        return (
          <>
            {unreachable.length > 0 && <p className="rs-error"><TriangleAlert size={14} /> {t('Could not reach {name}. You may be offline, or the service blocked the request.', { name: unreachable.map(([pid]) => PROVIDERS.find((x) => x.id === pid)?.name ?? pid).join(', ') })}</p>}
            {other.map(([pid, s]) => <p key={pid} className="rs-error"><TriangleAlert size={14} /> {s.error}</p>)}
          </>
        );
      })()}

      <p className="muted small privacy">{t('Searching sends this person’s name, dates and places to the selected services. Nothing else leaves your device.')}</p>

      <div className="candidates" aria-live="polite" aria-busy={running}>
        {!running && results.length === 0 && Object.keys(status).length > 0 && <p className="muted">{t('No records found in these sources. Try the sites below, or add a date or place to narrow the search.')}</p>}
        {likely.map((c) => <CandidateCard key={c.provider + c.key} c={c} id={id} t={t} onGo={onGo} />)}
        {unlikely.length > 0 && (
          <>
            <button className="btn sm ghost" onClick={() => setShowUnlikely((v) => !v)} aria-expanded={showUnlikely}>
              <ChevronDown size={14} style={{ transform: showUnlikely ? 'rotate(180deg)' : undefined }} /> {t('{count} unlikely results', { count: unlikely.length })}
            </button>
            {showUnlikely && unlikely.map((c) => <CandidateCard key={c.provider + c.key} c={c} id={id} t={t} onGo={onGo} />)}
          </>
        )}
      </div>

      <section>
        <h3 className="rs-h">{t('Search elsewhere')}</h3>
        <p className="muted small">{t('Opens the search page of each site, prefilled with what you know.')}</p>
        <div className="ext-links">
          {links.map((l) => <a key={l.name} className="btn sm" href={l.url} target="_blank" rel="noreferrer noopener">{l.name} <ExternalLink size={13} /></a>)}
        </div>
      </section>
      <div className="row" style={{ justifyContent: 'flex-end', flex: 'none' }}>
        <button className="btn" style={{ flex: 'none' }} onClick={onClose}>{t('Done')}</button>
      </div>
    </div>
  );
}

function errorText(e: Error | undefined, prov: Provider, t: T) {
  if (e instanceof ProviderError) {
    if (e.kind === 'cors' || e.kind === 'network') return t('Could not reach {name}. You may be offline, or the service blocked the request.', { name: prov.name });
    if (e.kind === 'http') return t('{name} returned an error ({detail}).', { name: prov.name, detail: e.message });
    return t('{name} sent an unexpected response.', { name: prov.name });
  }
  return t('{name}: {detail}', { name: prov.name, detail: e?.message ?? '?' });
}

// ------------------------------------------------------------------ candidates

function confidence(p: number, t: T): { label: string; cls: string } {
  if (p >= 0.9) return { label: t('Very likely the same person'), cls: 'high' };
  if (p >= 0.6) return { label: t('Probably the same person'), cls: 'good' };
  if (p >= 0.25) return { label: t('Possible match'), cls: 'mid' };
  return { label: t('Unlikely'), cls: 'low' };
}

const FIELD: Record<string, string> = { given: 'First name', surname: 'Surname', sex: 'Sex', birth: 'Birth', death: 'Death', birthplace: 'Birthplace', deathplace: 'Place of death', father: 'Father', mother: 'Mother', spouse: 'Partner' };

function evText(v: Vars, t: T): Vars {
  return v.level ? { ...v, level: t(String(v.level)) } : v;
}

function extLine(e: ExtPerson, t: T) {
  const b = e.birthDate ? formatDate(e.birthDate) : '', d = e.deathDate ? formatDate(e.deathDate) : '';
  return [b || d ? `${b}${d ? ` – ${d}` : ''}` : '', e.birthPlace].filter(Boolean).join(' · ') || t('no dates');
}

function CandidateCard({ c, id, t, onGo }: { c: RankedCandidate; id: string; t: T; onGo: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ graph: ExtGraph; dir: { up: boolean; down: boolean }; report: ImportReport; label: string } | null>(null);
  const [gens, setGens] = useState(3);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const prov = PROVIDERS.find((x) => x.id === c.provider);
  const conf = confidence(c.match.probability, t);
  const pct = Math.round(c.match.probability * 100);

  const commit = (graph: ExtGraph, dir: { up: boolean; down: boolean }, label: string, tag: string) => {
    let report: ImportReport | null = null;
    const ok = useStore.getState().apply(label, (d) => { report = importGraph(d, graph, prov?.name ?? c.provider, c.principal.ref || 'principal', id, dir); }, { silent: true });
    if (!ok || !report) return;
    const r = report as ImportReport;
    useStore.getState().toast(t('{label}: {created} added, {matched} already in tree', { label, created: r.created.length, matched: r.matched.length }) + (r.skipped.length ? ` · ${t('{count} skipped', { count: r.skipped.length })}` : ''), { undoable: true });
    setDone((x) => [...x, tag]);
  };

  const dryRun = (graph: ExtGraph, dir: { up: boolean; down: boolean }): ImportReport => {
    let report: ImportReport = { created: [], matched: [], skipped: [] };
    produce(useStore.getState().tree, (d) => { report = importGraph(d, graph, prov?.name ?? c.provider, c.principal.ref || 'principal', id, dir); });
    return report;
  };

  const principalOnly = (): ExtGraph => {
    const pr = { ...c.principal, ref: c.principal.ref || 'principal' };
    delete pr.fatherRef; delete pr.motherRef; delete pr.spouseRefs;
    return { provider: c.provider, people: { [pr.ref]: pr } };
  };
  const recordGraph = (keep: 'parents' | 'spouses'): ExtGraph => {
    const g = candidateGraph(c);
    const root = g.people[c.principal.ref || 'principal'];
    if (keep === 'parents') { for (const s of root.spouseRefs ?? []) delete g.people[s]; root.spouseRefs = []; }
    else { for (const r of [root.fatherRef, root.motherRef]) if (r) delete g.people[r]; delete root.fatherRef; delete root.motherRef; }
    return g;
  };

  const expand = async (dir: 'up' | 'down') => {
    if (!prov?.expand) return;
    setBusy(dir); setErr(null);
    try {
      const graph = await prov.expand(c.principal.ref, dir === 'up' ? gens : 0, dir === 'down' ? Math.min(gens, 4) : 0);
      const d = { up: dir === 'up', down: dir === 'down' };
      setPreview({ graph, dir: d, report: dryRun(graph, d), label: dir === 'up' ? t('Imported ancestors from {source}', { source: prov.name }) : t('Imported descendants from {source}', { source: prov.name }) });
    } catch (e) {
      setErr(errorText(e as Error, prov, t));
    }
    setBusy(null);
  };

  const hasParents = !!(c.father || c.mother);
  return (
    <article className={`cand ${conf.cls}`}>
      <header>
        <div className="cand-title">
          <b>{c.title}</b>
          <small>{prov?.name ?? c.provider} · {t(c.kind)}{c.url && <> · <a href={c.url} target="_blank" rel="noreferrer noopener">{t('View source')} <ExternalLink size={11} /></a></>}</small>
        </div>
        <div className="conf" title={t('Match score {score} (log-likelihood ratio, bits)', { score: c.match.score.toFixed(1) })}>
          <span className="pct">{pct}%</span>
          <span className="meter"><span style={{ width: `${Math.max(pct, 3)}%` }} /></span>
          <small>{conf.label}</small>
        </div>
      </header>
      <div className="cand-body">
        <div className="who"><span className="role">{t('Person')}</span> {extLine(c.principal, t)}</div>
        {c.father && <div className="who"><span className="role">{t('Father')}</span> <b>{`${c.father.given} ${c.father.surname}`.trim()}</b> <small>{extLine(c.father, t)}</small></div>}
        {c.mother && <div className="who"><span className="role">{t('Mother')}</span> <b>{`${c.mother.given} ${c.mother.surname}`.trim()}</b> <small>{extLine(c.mother, t)}</small></div>}
        {c.spouses.map((s) => <div key={s.ref + s.given} className="who"><span className="role">{t('Partner')}</span> <b>{`${s.given} ${s.surname}`.trim()}</b> <small>{extLine(s, t)}</small></div>)}
        {c.children.map((s) => <div key={'c' + s.ref + s.given} className="who"><span className="role">{t('Child')}</span> <b>{`${s.given} ${s.surname}`.trim()}</b> <small>{extLine(s, t)}</small></div>)}
      </div>
      <button className="ev-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined }} /> {t('Why this score?')}
      </button>
      {open && (
        <ul className="evidence">
          {c.match.evidence.map((e, i) => (
            <li key={i} className={e.weight > 0.5 ? 'pos' : e.weight < -0.5 ? 'neg' : 'neu'}>
              <span className="w">{e.weight > 0 ? '+' : ''}{e.weight.toFixed(1)}</span>
              <b>{t(FIELD[e.field] ?? e.field)}</b> {t(e.key, evText(e.vars, t))}
            </li>
          ))}
        </ul>
      )}
      {preview ? (
        <div className="preview">
          <p>
            <b>{t('Preview')}:</b> {t('{created} new people, {matched} already in your tree', { created: preview.report.created.length, matched: preview.report.matched.length })}
            {preview.report.skipped.length > 0 && <> · {t('{count} skipped (conflicting with your data)', { count: preview.report.skipped.length })}</>}
          </p>
          <div className="row">
            <button className="btn sm" onClick={() => setPreview(null)}>{t('Cancel')}</button>
            <button className="btn sm primary" disabled={!preview.report.created.length && !preview.report.matched.length} onClick={() => { commit(preview.graph, preview.dir, preview.label, preview.dir.up ? 'up' : 'down'); setPreview(null); }}><Check size={14} /> {t('Import')}</button>
          </div>
        </div>
      ) : (
        <div className="cand-actions">
          <button className="btn sm" disabled={done.includes('link')} onClick={() => commit(principalOnly(), { up: false, down: false }, t('Linked {name} to a record', { name: fullName(useStore.getState().tree.persons[id]) }), 'link')}>
            {done.includes('link') ? <Check size={14} /> : <Link2 size={14} />} {t('Same person: save source')}
          </button>
          {hasParents && <button className="btn sm" disabled={done.includes('parents')} onClick={() => commit(recordGraph('parents'), { up: true, down: false }, t('Added parents from {source}', { source: prov?.name ?? c.provider }), 'parents')}>
            {done.includes('parents') ? <Check size={14} /> : <UserPlus size={14} />} {t('Add parents')}
          </button>}
          {c.spouses.length > 0 && <button className="btn sm" disabled={done.includes('spouses')} onClick={() => commit(recordGraph('spouses'), { up: false, down: false }, t('Added partner from {source}', { source: prov?.name ?? c.provider }), 'spouses')}>
            {done.includes('spouses') ? <Check size={14} /> : <Heart size={14} />} {t('Add partner')}
          </button>}
          {c.expandable && prov?.expand && (
            <span className="expand">
              <select className="select input" value={gens} onChange={(e) => setGens(+e.target.value)} aria-label={t('Generations')}>
                {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>{t('{count} generations', { count: n })}</option>)}
              </select>
              <button className="btn sm" disabled={!!busy} onClick={() => expand('up')}>{busy === 'up' ? <Loader2 size={14} className="spin" /> : <GitBranch size={14} style={{ transform: 'rotate(180deg)' }} />} {t('Ancestors')}</button>
              <button className="btn sm" disabled={!!busy} onClick={() => expand('down')}>{busy === 'down' ? <Loader2 size={14} className="spin" /> : <Users size={14} />} {t('Descendants')}</button>
            </span>
          )}
        </div>
      )}
      {err && <p className="rs-error"><TriangleAlert size={14} /> {err}</p>}
      {done.includes('parents') && <ParentsLinks id={id} onGo={onGo} t={t} />}
    </article>
  );
}

function ParentsLinks({ id, onGo, t }: { id: string; onGo: (id: string) => void; t: T }) {
  const tree = useStore((s) => s.tree);
  const parents = Object.values(tree.families).filter((f) => f.children.includes(id)).flatMap((f) => f.partners);
  if (!parents.length) return null;
  return (
    <p className="next-gen">
      {t('Keep going:')} {parents.map((pid) => <button key={pid} className="linkish" onClick={() => onGo(pid)}>{t('search for {name}', { name: fullName(tree.persons[pid]) })}</button>)}
    </p>
  );
}
