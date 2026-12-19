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
import { ArrowLeft, Check, ChevronDown, ExternalLink, Loader2, Search, Telescope, TriangleAlert, Users, UserPlus, Link2, GitBranch, Heart, AlertOctagon, Settings2, MinusCircle, ShieldCheck, Plus, Newspaper, Landmark } from 'lucide-react';
import { fullName, lifespan } from '../model/people';
import { formatDate } from '../model/dates';
import type { TreeData } from '../model/types';
import { useStore } from '../store/store';
import { useT, type Vars } from '../i18n';
import { Dialog, MiniAvatar } from './common';
import type { Estimates } from '../research/estimate';
import { completeness, researchPlan, type Task } from '../research/plan';
import { getProxy, setProxy } from '../research/net';
import { PROVIDERS, isAvailable, buildQuery, externalSearchLinks, findRecords, placesToGeocode, rescore, researchContext, type ProviderOutcome, type RankedCandidate, type ResearchContext } from '../research/index';
import { applyFacts, candidateGraph, importGraph, type ImportReport } from '../research/import';
import { fuseFacts, groupIdentities, type FactField, type FusedFact, type Identity } from '../research/crosscheck';
import { docQuery, newspaperRelevance, searchNewspapers, type DocHit } from '../research/newspapers';
import { suggestRecords } from '../research/records';
import { geocodeMany, setGeoLanguage } from '../research/geo';
import { searchWindow } from '../research/estimate';
import type { Evidence } from '../research/match';
import { ProviderError, type ExtGraph, type ExtPerson, type Provider } from '../research/types';
import { setWikidataLanguage } from '../research/providers/wikidata';
import { setOpenArchLanguage } from '../research/providers/openarch';

type T = ReturnType<typeof useT>;
const LS_PROV = 'roots:providers';
/** Source ids known when the selection was saved: sources added later start enabled. */
const KNOWN_V1 = ['wikitree', 'openarch', 'wikidata'];
const ALL_SOURCES = () => [...PROVIDERS.map((p) => p.id), 'news'];
const loadEnabled = (): Set<string> => {
  try {
    const v = JSON.parse(localStorage.getItem(LS_PROV) ?? 'null') as string[] | { on: string[]; seen: string[] } | null;
    if (v) {
      const on = Array.isArray(v) ? v : v.on, seen = Array.isArray(v) ? KNOWN_V1 : v.seen;
      return new Set([...on, ...ALL_SOURCES().filter((id) => !seen.includes(id))]);
    }
  } catch { /* ignore */ }
  return new Set(ALL_SOURCES());
};
const saveEnabled = (s: Set<string>) => { try { localStorage.setItem(LS_PROV, JSON.stringify({ on: [...s], seen: ALL_SOURCES() })); } catch { /* ignore */ } };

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

interface Status { state: 'idle' | 'running' | 'done' | 'error' | 'skipped'; count?: number; error?: string; note?: string }
interface NewsState { state: 'idle' | 'running' | 'done' | 'error' | 'skipped'; hits: DocHit[]; note?: string }

/** Pseudo-provider chip for the newspaper miner (not a person source). */
const NEWS = {
  id: 'news', name: 'US newspapers',
  description: 'Library of Congress, Chronicling America: US newspapers 1770–1963, read for mentions of the person and their family.',
  coverage: 'United States, 1770–1963',
};

function PersonResearch({ id, tree, estimates, t, onClose, onGo }: { id: string; tree: TreeData; estimates: Estimates; t: T; onClose: () => void; onGo: (id: string) => void }) {
  const p = tree.persons[id];
  const [enabled, setEnabled] = useState(loadEnabled);
  const [proxy, setProxyState] = useState(getProxy);
  const [showConn, setShowConn] = useState(false);
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [results, setResults] = useState<RankedCandidate[]>([]);
  const [news, setNews] = useState<NewsState>({ state: 'idle', hits: [] });
  const [refining, setRefining] = useState(false);
  const [running, setRunning] = useState(false);
  const [showUnlikely, setShowUnlikely] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const live = useRef<RankedCandidate[]>([]);
  const q = useMemo(() => buildQuery(tree, id, estimates), [tree, id, estimates]);
  const links = useMemo(() => externalSearchLinks(q), [q]);
  const records = useMemo(() => suggestRecords(tree, id, estimates), [tree, id, estimates]);
  const identities = useMemo(() => groupIdentities(results), [results]);
  const facts = useMemo(() => (identities[0] && identities[0].probability >= 0.6 ? fuseFacts(tree, id, identities[0]) : []), [identities, tree, id]);

  const runNews = (ctx: ResearchContext, ac: AbortController) => {
    const dq = docQuery(ctx, { death: searchWindow(estimates.death.get(id)) ?? undefined });
    const rel = newspaperRelevance(ctx, dq);
    if (!rel.ok) { setNews({ state: 'skipped', hits: [], note: rel.reason }); return; }
    setNews({ state: 'running', hits: [] });
    searchNewspapers(ctx, dq, ac.signal)
      .then((hits) => { if (!ac.signal.aborted) setNews({ state: 'done', hits }); })
      .catch((e) => { if (!ac.signal.aborted) setNews({ state: 'error', hits: [], note: e instanceof ProviderError && (e.kind === 'cors' || e.kind === 'network') ? t('Could not reach {name}. You may be offline, or the service blocked the request.', { name: t(NEWS.name) }) : t('{name} returned an error ({detail}).', { name: t(NEWS.name), detail: (e as Error).message }) }); });
  };

  const run = async () => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setWikidataLanguage(t.locale);
    setOpenArchLanguage(t.locale);
    setGeoLanguage(t.locale);
    const provs = PROVIDERS.filter((x) => enabled.has(x.id) && isAvailable(x));
    setRunning(true);
    setResults([]);
    live.current = [];
    setStatus(Object.fromEntries(provs.map((x) => [x.id, { state: 'running' }])));
    // use the tree as it is now (the user may have just added someone)
    const st = useStore.getState().tree;
    const ctx = researchContext(st, id, estimates);
    if (enabled.has(NEWS.id)) runNews(ctx, ac); else setNews({ state: 'idle', hits: [] });
    try {
      await findRecords(st, id, estimates, provs, ac.signal, (o: ProviderOutcome, partial) => {
        if (ac.signal.aborted) return;
        const unreachable = o.error instanceof ProviderError && (o.error.kind === 'cors' || o.error.kind === 'network');
        setStatus((s) => ({ ...s, [o.provider.id]: o.skipped ? { state: 'skipped', note: o.skipped } : o.ok ? { state: 'done', count: o.count } : { state: 'error', error: unreachable ? '\u0000' + o.provider.name : errorText(o.error, o.provider, t) } }));
        live.current = partial;
        setResults(partial);
      });
      if (!ac.signal.aborted) setRunning(false);
      // sharpen place comparisons with coordinates (rate-limited geocoder), re-ranking as answers arrive
      const places = placesToGeocode(ctx, live.current);
      if (places.length && !ac.signal.aborted) {
        setRefining(true);
        await geocodeMany(places, 10, ac.signal, () => {
          if (ac.signal.aborted) return;
          live.current = rescore(ctx, live.current);
          setResults(live.current);
        });
        if (!ac.signal.aborted) setRefining(false);
      }
    } catch { /* aborted */ }
  };

  useEffect(() => { run(); return () => abort.current?.abort(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (pid: string) => setEnabled((s) => {
    const n = new Set(s);
    if (n.has(pid)) n.delete(pid); else n.add(pid);
    saveEnabled(n);
    return n;
  });

  const likely = identities.filter((r) => r.probability >= 0.05);
  const unlikely = identities.filter((r) => r.probability < 0.05);
  const birthText = p.birth?.date ? formatDate(p.birth.date) : q.birth ? t('{from}–{to} (estimated)', { from: q.birth.from, to: q.birth.to }) : null;
  const chips: { id: string; name: string; description: string; coverage: string; ok: boolean; st?: Status }[] = [
    ...PROVIDERS.map((prov) => ({ id: prov.id, name: prov.name, description: prov.description, coverage: prov.coverage, ok: isAvailable(prov), st: status[prov.id] })),
    { ...NEWS, ok: true, st: news.state === 'idle' ? undefined : { state: news.state, count: news.hits.length, note: news.note, error: news.state === 'error' ? news.note : undefined } },
  ];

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
        {chips.map((c) => {
          const st = c.st;
          const on = enabled.has(c.id) && c.ok;
          return (
            <label key={c.id} className={`prov ${on ? 'on' : ''} ${c.ok ? '' : 'off'} ${st?.state ?? ''}`}
              title={!c.ok ? t('{name} only accepts requests from its own website. Set up a connection proxy to search it from here.', { name: c.name })
                : st?.state === 'skipped' ? `${t('Not searched')}: ${t(st.note ?? '')}` : `${t(c.description)} — ${t(c.coverage)}`}>
              <input type="checkbox" checked={on} disabled={!c.ok} onChange={() => toggle(c.id)} />
              <span className="nm">{t(c.name)}</span>
              {!c.ok && <button type="button" className="needs" onClick={(e) => { e.preventDefault(); setShowConn(true); }}>{t('needs proxy')}</button>}
              {st?.state === 'running' && <Loader2 size={14} className="spin" aria-label={t('Searching…')} />}
              {st?.state === 'done' && <span className="cnt">{st.count}</span>}
              {st?.state === 'skipped' && <MinusCircle size={14} className="skip" aria-label={`${t('Not searched')}: ${t(st.note ?? '')}`} />}
              {st?.state === 'error' && <TriangleAlert size={14} color="var(--warn)" aria-label={st.error?.replace('\u0000', '') ?? ''} />}
            </label>
          );
        })}
        <button className="btn sm ghost" onClick={() => setShowConn((v) => !v)} aria-expanded={showConn} aria-label={t('Connection settings')} title={t('Connection settings')}><Settings2 size={14} /></button>
        <button className="btn sm primary" onClick={run} disabled={running || !chips.some((c) => enabled.has(c.id) && c.ok)}>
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
        const skipped = chips.filter((c) => c.st?.state === 'skipped' && enabled.has(c.id));
        return (
          <>
            {unreachable.length > 0 && <p className="rs-error"><TriangleAlert size={14} /> {t('Could not reach {name}. You may be offline, or the service blocked the request.', { name: unreachable.map(([pid]) => PROVIDERS.find((x) => x.id === pid)?.name ?? pid).join(', ') })}</p>}
            {other.map(([pid, s]) => <p key={pid} className="rs-error"><TriangleAlert size={14} /> {s.error}</p>)}
            {news.state === 'error' && <p className="rs-error"><TriangleAlert size={14} /> {news.note}</p>}
            {skipped.length > 0 && <p className="muted small rs-skipped">{t('Not searched')}: {skipped.map((c) => `${t(c.name)} (${t(c.st?.note ?? '')})`).join(' · ')}</p>}
          </>
        );
      })()}

      <p className="muted small privacy">{t('Searching sends this person’s name, dates and places to the selected services. Nothing else leaves your device.')}</p>

      {facts.length > 0 && <FactsPanel facts={facts} idn={identities[0]} id={id} t={t} />}

      <div className="candidates" aria-live="polite" aria-busy={running}>
        {refining && <p className="muted small refining"><Loader2 size={12} className="spin" /> {t('Locating places to compare distances…')}</p>}
        {!running && results.length === 0 && Object.values(status).some((s) => s.state === 'done') && <p className="muted">{t('No records found in these sources. Try the sites below, or add a date or place to narrow the search.')}</p>}
        {likely.map((c) => <CandidateCard key={c.key} idn={c} id={id} t={t} onGo={onGo} />)}
        {unlikely.length > 0 && (
          <>
            <button className="btn sm ghost" onClick={() => setShowUnlikely((v) => !v)} aria-expanded={showUnlikely}>
              <ChevronDown size={14} style={{ transform: showUnlikely ? 'rotate(180deg)' : undefined }} /> {t('{count} unlikely results', { count: unlikely.length })}
            </button>
            {showUnlikely && unlikely.map((c) => <CandidateCard key={c.key} idn={c} id={id} t={t} onGo={onGo} />)}
          </>
        )}
      </div>

      {(news.state === 'running' || news.hits.length > 0) && <NewsSection news={news} id={id} t={t} />}

      {records.country && <RecordsSection r={records} t={t} />}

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

// ------------------------------------------------------------------ cross-check

const FACT_LABEL: Record<FactField, string> = { birth: 'Birth', birthPlace: 'Birthplace', death: 'Death', deathPlace: 'Place of death', father: 'Father', mother: 'Mother', spouse: 'Partner' };
const STATUS_LABEL: Record<FusedFact['status'], string> = { confirms: 'Confirms your tree', new: 'Not in your tree', refines: 'More precise', conflict: 'Contradicts your tree' };
const showFact = (f: FusedFact, v: string) => (f.field === 'birth' || f.field === 'death' ? formatDate(v) : v);

function FactsPanel({ facts, idn, id, t }: { facts: FusedFact[]; idn: Identity; id: string; t: T }) {
  const [applied, setApplied] = useState(false);
  const applicable = facts.filter((f) => (f.status === 'new' || f.status === 'refines') && ['birth', 'birthPlace', 'death', 'deathPlace'].includes(f.field));
  const sources = new Set(idn.members.map((m) => m.providerName + m.principal.ref)).size;
  const apply = () => {
    let n = 0;
    const ok = useStore.getState().apply(t('Added facts from {count} sources', { count: sources }), (d) => { n = applyFacts(d, id, applicable); }, { silent: true });
    if (ok) { useStore.getState().toast(t('{count} facts added, with their sources', { count: n }), { undoable: true }); setApplied(true); }
  };
  return (
    <section className="facts" aria-label={t('What the sources say')}>
      <header>
        <h3 className="rs-h"><ShieldCheck size={15} /> {t('What the sources say')}</h3>
        <small className="muted">{sources > 1 ? t('{count} independent records describe this person; their facts are cross-checked below.', { count: sources }) : t('One record matches; add more sources to cross-check its facts.')}</small>
      </header>
      <table>
        <thead><tr><th>{t('Fact')}</th><th>{t('Your tree')}</th><th>{t('Sources')}</th><th /></tr></thead>
        <tbody>
          {facts.map((f) => (
            <tr key={f.field} className={f.status}>
              <th scope="row">{t(FACT_LABEL[f.field])}</th>
              <td>{f.tree ? showFact(f, f.tree) : <span className="muted">—</span>}</td>
              <td>
                <b>{showFact(f, f.value)}</b>
                <small className="by" title={f.sources.map((s) => `${s.member.providerName} · ${t(s.member.kind)}`).join('\n')}>
                  {f.sources.length > 1 ? t('{count} sources agree', { count: f.sources.length }) : f.sources[0].member.providerName}
                </small>
                {f.conflicts.length > 0 && <small className="alt">{t('but')} {f.conflicts.map((c) => `${showFact(f, c.value)} (${c.member.providerName})`).join(', ')}</small>}
              </td>
              <td><span className={`st ${f.status}`}>{t(STATUS_LABEL[f.status])}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      {applicable.length > 0 && (
        <div className="row">
          <button className="btn sm primary" disabled={applied} onClick={apply}>
            {applied ? <Check size={14} /> : <Plus size={14} />} {applied ? t('Added') : t('Add {count} facts to the tree, citing their sources', { count: applicable.length })}
          </button>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ newspapers

function Snippet({ text, highlights }: { text: string; highlights: DocHit['highlights'] }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  highlights.forEach((h, i) => {
    if (h.start > at) parts.push(text.slice(at, h.start));
    parts.push(<mark key={i} className={h.kind}>{text.slice(h.start, h.end)}</mark>);
    at = h.end;
  });
  parts.push(text.slice(at));
  return <blockquote className="snippet">{parts}</blockquote>;
}

const KIND_LABEL: Record<DocHit['kind'], string> = { death: 'Death notice', marriage: 'Wedding', birth: 'Birth', mention: 'Mention' };

function NewsSection({ news, id, t }: { news: NewsState; id: string; t: T }) {
  const [more, setMore] = useState(false);
  const good = news.hits.filter((h) => h.probability >= 0.25), weak = news.hits.filter((h) => h.probability < 0.25);
  return (
    <section className="news">
      <h3 className="rs-h"><Newspaper size={15} /> {t('Newspaper mentions')} {news.state === 'running' && <Loader2 size={13} className="spin" />}</h3>
      <p className="muted small">{news.state === 'running' ? t('Reading historic newspapers (this can take a minute)…') : t('Pages where the name appears, scored by what surrounds it: relatives, places, ages and dates.')}</p>
      {news.state === 'done' && !news.hits.length && <p className="muted small">{t('No page mentions this person.')}</p>}
      {good.map((h) => <NewsCard key={h.key} h={h} id={id} t={t} />)}
      {weak.length > 0 && (
        <>
          <button className="btn sm ghost" onClick={() => setMore((v) => !v)} aria-expanded={more}>
            <ChevronDown size={14} style={{ transform: more ? 'rotate(180deg)' : undefined }} /> {t('{count} weaker mentions', { count: weak.length })}
          </button>
          {more && weak.map((h) => <NewsCard key={h.key} h={h} id={id} t={t} />)}
        </>
      )}
    </section>
  );
}

function NewsCard({ h, id, t }: { h: DocHit; id: string; t: T }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const pct = Math.round(h.probability * 100);
  const save = () => {
    const ok = useStore.getState().apply(t('Saved a newspaper source'), (d) => {
      const per = d.persons[id];
      if (!per) return;
      per.sources ??= [];
      if (!per.sources.some((s) => s.url === h.url)) per.sources.push({ title: `${h.title}, ${h.date}`, url: h.url, provider: 'Chronicling America (Library of Congress)', note: h.snippet.slice(0, 280) });
    });
    if (ok) setSaved(true);
  };
  return (
    <article className={`cand news-card ${pct >= 80 ? 'high' : pct >= 50 ? 'good' : pct >= 25 ? 'mid' : 'low'}`}>
      <header>
        <div className="cand-title">
          <b>{h.title}</b>
          <small>{formatDate(isoToGed(h.date))}{h.place ? ` · ${h.place}` : ''} · <span className={`kind ${h.kind}`}>{t(KIND_LABEL[h.kind])}</span></small>
        </div>
        <div className="conf"><span className="pct">{pct}%</span><span className="meter"><span style={{ width: `${Math.max(pct, 3)}%` }} /></span><small>{t('relevance')}</small></div>
      </header>
      <Snippet text={h.snippet} highlights={h.highlights} />
      <button className="ev-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined }} /> {t('Why this score?')}
      </button>
      {open && <EvidenceList ev={h.evidence} t={t} />}
      <div className="cand-actions">
        <a className="btn sm" href={h.url} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} /> {t('View page')}</a>
        <button className="btn sm" disabled={saved} onClick={save}>{saved ? <Check size={14} /> : <Link2 size={14} />} {t('Save as source')}</button>
      </div>
    </article>
  );
}

const isoToGed = (iso: string) => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${+m[3]} ${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][+m[2] - 1]} ${m[1]}` : iso;
};

// ------------------------------------------------------------------ where to look next

function RecordsSection({ r, t }: { r: ReturnType<typeof suggestRecords>; t: T }) {
  const country = r.country ? countryName(r.country, t) : '';
  return (
    <section className="records">
      <h3 className="rs-h"><Landmark size={15} /> {t('Where to look next')}</h3>
      <p className="muted small">{r.suggestions.length ? t('Records that should mention them, given when and where they lived ({country}).', { country }) : t('Add a birth date or an estimate to see which records cover them.')}</p>
      <ul className="rec-list">
        {r.suggestions.map((s) => (
          <li key={s.id}>
            <div className="rec-h">
              <b>{t(s.title)}</b>
              {s.auto && <span className="auto">{t('searched above')}</span>}
              {s.url && <a href={s.url} target="_blank" rel="noreferrer noopener" aria-label={t('Open {name}', { name: t(s.title) })}><ExternalLink size={12} /></a>}
            </div>
            <small>{t(s.detail, s.vars)}</small>
            {s.when.length > 0 && <div className="when">{s.when.map((w) => <span key={w}>{w}</span>)}</div>}
          </li>
        ))}
      </ul>
      {r.guide && <a className="linkish small" href={r.guide} target="_blank" rel="noreferrer noopener">{t('Research guide for {country} (FamilySearch Wiki)', { country })} <ExternalLink size={11} /></a>}
    </section>
  );
}

const countryName = (cc: string, t: T) => {
  if (cc === 'gb-sct') return t('Scotland');
  try { return new Intl.DisplayNames([t.locale], { type: 'region' }).of(cc.toUpperCase()) ?? cc; } catch { return cc; }
};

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

const FIELD: Record<string, string> = { given: 'First name', surname: 'Surname', sex: 'Sex', birth: 'Birth', death: 'Death', birthplace: 'Birthplace', deathplace: 'Place of death', father: 'Father', mother: 'Mother', spouse: 'Partner',
  timeline: 'Timeline', corroboration: 'Other sources', name: 'Name', relative: 'Relative', place: 'Place', event: 'Event', age: 'Age', date: 'Date' };

/** Translate the enumerated values inside evidence (agreement level, relative role, how a name was found). */
function evText(v: Vars, t: T): Vars {
  const o = { ...v };
  for (const k of ['level', 'role', 'how'] as const) if (o[k] !== undefined) o[k] = t(String(o[k]));
  return o;
}

function extLine(e: ExtPerson, t: T) {
  const b = e.birthDate ? formatDate(e.birthDate) : '', d = e.deathDate ? formatDate(e.deathDate) : '';
  return [b || d ? `${b}${d ? ` – ${d}` : ''}` : '', e.birthPlace].filter(Boolean).join(' · ') || t('no dates');
}

function EvidenceList({ ev, t }: { ev: Evidence[]; t: T }) {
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

function CandidateCard({ idn, id, t, onGo }: { idn: Identity; id: string; t: T; onGo: (id: string) => void }) {
  const c = idn.lead;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ graph: ExtGraph; dir: { up: boolean; down: boolean }; report: ImportReport; label: string } | null>(null);
  const [gens, setGens] = useState(3);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const prov = PROVIDERS.find((x) => x.id === c.provider);
  const conf = confidence(idn.probability, t);
  const pct = Math.round(idn.probability * 100);
  const others = idn.members.slice(1);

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
        <div className="conf" title={t('Match score {score} (log-likelihood ratio, bits)', { score: idn.score.toFixed(1) })}>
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
      {others.length > 0 && (
        <div className="corrob">
          <ShieldCheck size={14} />
          <span>{t('Also found in')}:</span>
          {others.map((m) => (
            <span key={m.key} className="src">
              {m.url ? <a href={m.url} target="_blank" rel="noreferrer noopener">{m.providerName} · {t(m.kind)}</a> : <>{m.providerName} · {t(m.kind)}</>}
            </span>
          ))}
        </div>
      )}
      <button className="ev-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined }} /> {t('Why this score?')}
      </button>
      {open && <EvidenceList ev={[...idn.corroboration, ...c.match.evidence]} t={t} />}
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
