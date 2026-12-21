import { dateRange } from '../model/dates';
import { indexOf } from '../model/people';
import type { TreeData } from '../model/types';
import type { Estimates } from './estimate';
import { searchWindow } from './estimate';
import { localForMatch, extForMatch } from './import';
import { scoreMatch, toProbability, type MatchResult, type Person4Match } from './match';
import { timelineFit, type Scored } from './crosscheck';
import { databnf } from './providers/databnf';
import { frdata } from './providers/frdata';
import { matchid } from './providers/matchid';
import { openarch } from './providers/openarch';
import { wikidata } from './providers/wikidata';
import { wikitree } from './providers/wikitree';
import type { Candidate, ExtPerson, Provider, SearchQuery } from './types';
import { ProviderError } from './types';
import { getProxy, pool } from './net';

/** Whether the browser can reach a provider (proxy configured where needed). */
export const isAvailable = (p: Provider) => !p.needsProxy || !!getProxy();

export const PROVIDERS: Provider[] = [openarch, matchid, frdata, databnf, wikidata, wikitree];

export function buildQuery(t: TreeData, id: string, est: Estimates): SearchQuery {
  const p = t.persons[id];
  const idx = indexOf(t);
  const pf = idx.parentFams.get(id)?.[0];
  const par = (sex: 'M' | 'F') => {
    const q = pf?.partners.find((x) => t.persons[x]?.sex === sex);
    return q ? { given: t.persons[q].given, surname: t.persons[q].surname } : undefined;
  };
  const spouseId = (idx.ownFams.get(id) ?? []).flatMap((f) => f.partners).find((x) => x !== id);
  const range = (d: string | undefined, e: ReturnType<typeof est.birth.get>) => {
    const r = dateRange(d);
    if (r) return { from: Math.floor(r.min), to: Math.ceil(r.max), est: r.mid };
    const w = searchWindow(e);
    return w ? { ...w, est: e?.est } : undefined;
  };
  return {
    given: p.given, surname: p.surname, sex: p.sex,
    birth: range(p.birth?.date, est.birth.get(id)),
    death: p.death?.date ? range(p.death.date, est.death.get(id)) : undefined,
    birthPlace: p.birth?.place,
    father: par('M'), mother: par('F'),
    spouse: spouseId ? { given: t.persons[spouseId].given, surname: t.persons[spouseId].surname } : undefined,
  };
}

export type RankedCandidate = Scored;
export interface ProviderOutcome { provider: Provider; ok: boolean; skipped?: string; error?: ProviderError | Error; count: number }

const asRel = (e?: ExtPerson) => (e ? { given: e.given, surname: e.surname } : undefined);

/** Everything the scorer needs about the person being researched. */
export interface ResearchContext { tree: TreeData; id: string; query: SearchQuery; ours: Person4Match }
export function researchContext(t: TreeData, id: string, est: Estimates): ResearchContext {
  return { tree: t, id, query: buildQuery(t, id, est), ours: localForMatch(t, id, est) };
}

/** Linkage score of one hit: names, dates, places (geo-aware), relatives, plus its fit with the family timeline. */
export function scoreCandidate(ctx: ResearchContext, c: Candidate): MatchResult {
  const cand = { ...extForMatch(c.principal), father: asRel(c.father), mother: asRel(c.mother), spouses: c.spouses.map((s) => asRel(s)!) };
  const base = scoreMatch(ctx.ours, cand);
  const tl = timelineFit(ctx.tree, ctx.id, c.principal);
  if (!tl.length) return base;
  const evidence = [...base.evidence, ...tl].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  const score = base.score + tl.reduce((s, e) => s + e.weight, 0);
  return { score, probability: toProbability(score), evidence };
}

/** Re-score after new knowledge (e.g. geocodes arrived); keeps object identity of the hits. */
export function rescore(ctx: ResearchContext, results: Scored[]): Scored[] {
  return results.map((r) => ({ ...r, match: scoreCandidate(ctx, r) })).sort((a, b) => b.match.score - a.match.score);
}

/** Places worth geocoding to sharpen the place comparisons of these results (ours first). */
export function placesToGeocode(ctx: ResearchContext, results: Scored[]): string[] {
  const ours = [ctx.ours.birthPlace, ctx.ours.deathPlace].filter((x): x is string => !!x);
  const theirs = results.filter((r) => r.match.probability >= 0.02)
    .flatMap((r) => [ctx.ours.birthPlace ? r.principal.birthPlace : undefined, ctx.ours.deathPlace ? r.principal.deathPlace : undefined])
    .filter((x): x is string => !!x);
  return ours.length ? [...ours, ...theirs] : [];
}

/** Query all relevant providers in parallel and rank every hit with the linkage model. */
export async function findRecords(
  t: TreeData, id: string, est: Estimates, providers: Provider[], signal?: AbortSignal,
  onProgress?: (o: ProviderOutcome, partial: Scored[]) => void,
): Promise<{ results: Scored[]; outcomes: ProviderOutcome[]; ctx: ResearchContext }> {
  const ctx = researchContext(t, id, est);
  const results: Scored[] = [];
  const outcomes = await pool(providers, 6, async (prov): Promise<ProviderOutcome> => {
    const rel = prov.relevance?.(ctx.query);
    if (rel && !rel.ok) {
      const o = { provider: prov, ok: true, skipped: rel.reason ?? 'Not relevant', count: 0 };
      onProgress?.(o, [...results]);
      return o;
    }
    try {
      const hits = await prov.search(ctx.query, signal);
      for (const c of hits) results.push({ ...c, providerName: prov.name, sourceType: prov.sourceType, match: scoreCandidate(ctx, c) });
      results.sort((a, b) => b.match.score - a.match.score);
      const o = { provider: prov, ok: true, count: hits.length };
      onProgress?.(o, [...results]);
      return o;
    } catch (e) {
      if (signal?.aborted) throw e;
      const o = { provider: prov, ok: false, error: e as Error, count: 0 };
      onProgress?.(o, [...results]);
      return o;
    }
  });
  return { results, outcomes, ctx };
}

/** Deep links to the big genealogy sites, prefilled with the query (no API needed). */
export function externalSearchLinks(q: SearchQuery): { name: string; url: string }[] {
  const g = encodeURIComponent(q.given.split(/\s+/)[0] ?? ''), s = encodeURIComponent(q.surname ?? '');
  const from = q.birth?.from, to = q.birth?.to, mid = q.birth?.est ? Math.round(q.birth.est) : from && to ? Math.round((from + to) / 2) : undefined;
  const place = q.birthPlace ? encodeURIComponent(q.birthPlace.split(',')[0]) : '';
  const fs = new URLSearchParams({ 'q.givenName': q.given, 'q.surname': q.surname });
  if (from) { fs.set('q.birthLikeDate.from', String(from)); fs.set('q.birthLikeDate.to', String(to)); }
  if (q.birthPlace) fs.set('q.birthLikePlace', q.birthPlace);
  if (q.father) { fs.set('q.fatherGivenName', q.father.given); fs.set('q.fatherSurname', q.father.surname); }
  if (q.mother) { fs.set('q.motherGivenName', q.mother.given); fs.set('q.motherSurname', q.mother.surname); }
  return [
    { name: 'FamilySearch', url: `https://www.familysearch.org/search/record/results?${fs}` },
    { name: 'WikiTree', url: `https://www.wikitree.com/index.php?title=Special:SearchPerson&wpFirst=${g}&wpLast=${s}` },
    { name: 'Geneanet', url: `https://www.geneanet.org/fonds/individus/?go=1&nom=${s}&prenom=${g}${from ? `&type_periode=between&from=${from}&to=${to}` : ''}${place ? `&place__0__=${place}` : ''}` },
    { name: 'Ancestry', url: `https://www.ancestry.com/search/?name=${g}_${s}${mid ? `&birth=${mid}` : ''}` },
    { name: 'MyHeritage', url: `https://www.myheritage.com/research?formId=master&formMode=1&action=query&qname=Name+fn.${g}+ln.${s}${mid ? `&qevents-event1=Event+et.birth+ey.${mid}` : ''}` },
    { name: 'Find a Grave', url: `https://www.findagrave.com/memorial/search?firstname=${g}&lastname=${s}${mid ? `&birthyear=${mid}&birthyearfilter=5` : ''}` },
    { name: 'Google', url: `https://www.google.com/search?q=${encodeURIComponent(`"${q.given.split(/\s+/)[0]} ${q.surname}" ${mid ?? ''} ${q.birthPlace?.split(',')[0] ?? ''} genealogy`.replace(/\s+/g, ' ').trim())}` },
  ];
}

export { ProviderError };
