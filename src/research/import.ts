/**
 * Grafting external data onto the tree.
 *
 * `importGraph` walks an external pedigree breadth-first from a person the
 * user has confirmed as identical to one of theirs, and for every external
 * relative decides — with the record-linkage model — whether that relative
 * already exists locally (reuse it, fill gaps) or must be created. This
 * makes repeated imports idempotent, handles pedigree collapse (the same
 * ancestor reached twice) and never overwrites the user's data.
 */
import { addChild, addParent, addPartner, createPerson } from '../model/ops';
import type { Person, Source, TreeData } from '../model/types';
import { scoreMatch, type Person4Match } from './match';
import type { Candidate, ExtGraph, ExtPerson } from './types';
import type { Estimates } from './estimate';
import type { FusedFact } from './crosscheck';
import { searchWindow } from './estimate';

/** Minimum probability to treat an existing relative as the same person. */
export const SAME_PERSON = 0.6;

export function extForMatch(e: ExtPerson): Person4Match {
  return { given: e.given, surname: e.surname, sex: e.sex, birth: e.birthDate, death: e.deathDate, birthPlace: e.birthPlace, deathPlace: e.deathPlace };
}

/** Our person, as the matcher sees them (with estimated dates when unrecorded). */
export function localForMatch(t: TreeData, id: string, est?: Estimates): Person4Match {
  const p = t.persons[id];
  const fams = Object.values(t.families);
  const parentFam = fams.find((f) => f.children.includes(id));
  const parent = (sex: 'M' | 'F') => {
    const pid = parentFam?.partners.find((q) => t.persons[q]?.sex === sex);
    return pid ? { given: t.persons[pid].given, surname: t.persons[pid].surname } : undefined;
  };
  const spouses = fams.filter((f) => f.partners.includes(id)).flatMap((f) => f.partners.filter((q) => q !== id)).map((q) => ({ given: t.persons[q].given, surname: t.persons[q].surname }));
  const birth = p.birth?.date ?? (est ? searchWindow(est.birth.get(id)) ?? undefined : undefined);
  const deathW = est?.death.get(id);
  const death = p.death?.date ?? (deathW && !deathW.recorded && deathW.est !== undefined && (p.deceased) ? searchWindow(deathW) ?? undefined : undefined);
  return {
    given: p.given, surname: p.surname, sex: p.sex, birth: birth ?? undefined, death: death ?? undefined,
    birthPlace: p.birth?.place, deathPlace: p.death?.place,
    father: parent('M'), mother: parent('F'), spouses,
    altSurnames: p.sex === 'F' ? spouses.map((s) => s.surname).filter(Boolean) : undefined,
  };
}

function citation(e: ExtPerson, _provider: string, providerName: string): Source {
  const name = [e.given, e.surname].filter(Boolean).join(' ') || e.ref;
  const s: Source = { title: e.role ? `${name} (${e.role})` : name, provider: providerName, ref: e.ref };
  if (e.url) s.url = e.url;
  return s;
}

function addSource(p: Person, s: Source) {
  p.sources ??= [];
  if (!p.sources.some((x) => (x.url && x.url === s.url) || (x.provider === s.provider && x.ref === s.ref && s.ref))) p.sources.push(s);
}

/** Fill empty fields only — never overwrite what the user entered. */
export function fillGaps(p: Person, e: ExtPerson) {
  if (!p.given && e.given) p.given = e.given;
  if (!p.surname && e.surname) p.surname = e.surname;
  if (p.sex === 'U' && e.sex !== 'U') p.sex = e.sex;
  if (e.birthDate || e.birthPlace) {
    p.birth ??= {};
    if (!p.birth.date && e.birthDate) p.birth.date = e.birthDate;
    if (!p.birth.place && e.birthPlace) p.birth.place = e.birthPlace;
  }
  if (e.deathDate || e.deathPlace) {
    p.death ??= {};
    if (!p.death.date && e.deathDate) p.death.date = e.deathDate;
    if (!p.death.place && e.deathPlace) p.death.place = e.deathPlace;
  }
}

function create(t: TreeData, e: ExtPerson): string {
  const id = createPerson(t, { given: e.given, surname: e.surname, sex: e.sex, birthDate: e.birthDate, birthPlace: e.birthPlace, deathDate: e.deathDate });
  if (e.deathPlace) t.persons[id].death = { ...(t.persons[id].death ?? {}), place: e.deathPlace };
  if (!e.deathDate && e.deathPlace) t.persons[id].deceased = true;
  return id;
}

/** Best existing local person among `pool` for external `e`, if likely the same. */
function bestLocal(t: TreeData, pool: string[], e: ExtPerson): string | undefined {
  let best: string | undefined, bestP = 0;
  for (const id of pool) {
    if (!t.persons[id]) continue;
    const r = scoreMatch(localForMatch(t, id), extForMatch(e));
    if (r.probability > bestP) { bestP = r.probability; best = id; }
  }
  return bestP >= SAME_PERSON ? best : undefined;
}

export interface ImportReport { created: string[]; matched: string[]; skipped: { ext: ExtPerson; reason: string }[] }

export function importGraph(
  t: TreeData,
  g: ExtGraph,
  providerName: string,
  rootExt: string,
  rootLocal: string,
  dir: { up: boolean; down: boolean },
): ImportReport {
  const map = new Map<string, string>([[rootExt, rootLocal]]);
  const report: ImportReport = { created: [], matched: [], skipped: [] };
  const kids = new Map<string, string[]>();
  for (const p of Object.values(g.people)) for (const par of [p.fatherRef, p.motherRef]) if (par) (kids.get(par) ?? kids.set(par, []).get(par)!).push(p.ref);

  const rootP = t.persons[rootLocal];
  const rootE = g.people[rootExt];
  if (rootP && rootE) { fillGaps(rootP, rootE); addSource(rootP, citation(rootE, g.provider, providerName)); }

  const parentFamsOf = (id: string) => Object.values(t.families).filter((f) => f.children.includes(id));
  const ownFamsOf = (id: string) => Object.values(t.families).filter((f) => f.partners.includes(id));

  const link = (ext: ExtPerson, local: string, isNew: boolean) => {
    map.set(ext.ref, local);
    const p = t.persons[local];
    if (!isNew) { fillGaps(p, ext); report.matched.push(local); } else report.created.push(local);
    addSource(p, citation(ext, g.provider, providerName));
  };

  // each queue item: [extRef, direction it was reached in]
  const queue: [string, 'root' | 'up' | 'down'][] = [[rootExt, 'root']];
  const seen = new Set<string>([rootExt]);
  for (let qi = 0; qi < queue.length; qi++) {
    const [ref, how] = queue[qi];
    const e = g.people[ref];
    const local = map.get(ref)!;
    if (!e || !t.persons[local]) continue;

    if (how === 'root') {
      for (const sref of e.spouseRefs ?? []) {
        const se = g.people[sref];
        if (!se || map.has(sref)) continue;
        let sl = bestLocal(t, ownFamsOf(local).flatMap((f) => f.partners.filter((x) => x !== local)), se);
        if (sl) link(se, sl, false); else { sl = create(t, se); link(se, sl, true); }
        addPartner(t, local, { existing: sl });
        seen.add(sref);
      }
    }

    if (dir.up && how !== 'down') {
      for (const pref of [e.fatherRef, e.motherRef]) {
        const pe = pref ? g.people[pref] : undefined;
        if (!pe) continue;
        let pl = map.get(pe.ref);
        const existingParents = parentFamsOf(local).flatMap((f) => f.partners);
        if (!pl) {
          pl = bestLocal(t, existingParents.filter((x) => t.persons[x].sex === pe.sex || t.persons[x].sex === 'U' || pe.sex === 'U'), pe);
          if (pl) link(pe, pl, false);
        }
        if (!pl) {
          const sameSexSlotTaken = existingParents.some((x) => t.persons[x].sex === pe.sex && pe.sex !== 'U');
          if (sameSexSlotTaken) { report.skipped.push({ ext: pe, reason: 'conflicting parent already recorded' }); continue; }
          pl = create(t, pe);
          link(pe, pl, true);
        }
        if (!existingParents.includes(pl)) {
          try { addParent(t, local, { existing: pl }); } catch (err) { report.skipped.push({ ext: pe, reason: (err as Error).message }); continue; }
        }
        if (!seen.has(pe.ref)) { seen.add(pe.ref); queue.push([pe.ref, 'up']); }
      }
    }

    if (dir.down && how !== 'up') {
      for (const cref of kids.get(ref) ?? []) {
        const ce = g.people[cref];
        if (!ce) continue;
        const otherRef = ce.fatherRef === ref ? ce.motherRef : ce.fatherRef;
        const oe = otherRef ? g.people[otherRef] : undefined;
        // resolve the co-parent to a local partner (match or create)
        let famId: string | null = null;
        if (oe) {
          let ol = map.get(oe.ref);
          if (!ol) {
            ol = bestLocal(t, ownFamsOf(local).flatMap((f) => f.partners.filter((x) => x !== local)), oe);
            if (ol) link(oe, ol, false);
            else { ol = create(t, oe); link(oe, ol, true); }
          }
          famId = addPartner(t, local, { existing: ol }).familyId;
        }
        let cl = map.get(cref);
        if (!cl) {
          const pool = famId ? t.families[famId].children : ownFamsOf(local).flatMap((f) => f.children);
          cl = bestLocal(t, pool, ce);
          if (cl) link(ce, cl, false);
          else { cl = create(t, ce); link(ce, cl, true); }
        }
        const fam = famId ? t.families[famId] : undefined;
        if (!(fam ? fam.children.includes(cl) : ownFamsOf(local).some((f) => f.children.includes(cl!)))) {
          try { addChild(t, local, famId, { existing: cl }); } catch (err) { report.skipped.push({ ext: ce, reason: (err as Error).message }); continue; }
        }
        if (!seen.has(cref)) { seen.add(cref); queue.push([cref, 'down']); }
      }
    }
  }
  return report;
}

/** Turn a single search candidate (e.g. a birth record) into a tiny graph rooted at its principal. */
export function candidateGraph(c: Candidate): ExtGraph {
  const people: Record<string, ExtPerson> = {};
  const p = { ...c.principal, ref: c.principal.ref || 'principal' };
  people[p.ref] = p;
  if (c.father) { const f = { ...c.father, ref: c.father.ref || 'father' }; people[f.ref] = f; p.fatherRef = f.ref; }
  if (c.mother) { const m = { ...c.mother, ref: c.mother.ref || 'mother' }; people[m.ref] = m; p.motherRef = m.ref; }
  p.spouseRefs = [];
  c.spouses.forEach((s, i) => { const x = { ...s, ref: s.ref || `spouse${i}` }; people[x.ref] = x; p.spouseRefs!.push(x.ref); });
  // relatives beyond those listed are not part of a single record
  for (const x of Object.values(people)) if (x !== p) { delete x.fatherRef; delete x.motherRef; delete x.spouseRefs; }
  return { provider: c.provider, people };
}

/**
 * Write fused facts (dates and places the sources agree on) into the
 * person, citing every source that supports each one. Only facts that are
 * new or more precise than what the tree holds are applied.
 */
export function applyFacts(t: TreeData, id: string, facts: FusedFact[]): number {
  const p = t.persons[id];
  if (!p) return 0;
  let n = 0;
  for (const f of facts) {
    if (f.status !== 'new' && f.status !== 'refines') continue;
    const ev = f.field === 'birth' || f.field === 'birthPlace' ? (p.birth ??= {}) : f.field === 'death' || f.field === 'deathPlace' ? (p.death ??= {}) : null;
    if (!ev) continue;
    if (f.field === 'birth' || f.field === 'death') ev.date = f.value; else ev.place = f.value;
    n++;
    for (const s of f.sources) addSource(p, citation(s.member.principal, s.member.provider, s.member.providerName));
  }
  return n;
}
