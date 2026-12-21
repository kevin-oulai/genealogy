/**
 * Comparing a transcribed act with the tree, and grafting it on.
 *
 * The act becomes a record-linkage candidate like any search hit (so the
 * same Fellegi–Sunter score and timeline checks apply), its facts are set
 * against the tree one by one (confirms / new / more precise / conflict),
 * and the user picks which ones to add. Relatives are merged into people
 * already in the tree when the linkage model says they are the same, and
 * everything written cites the act, with the transcription kept as the
 * citation's note.
 */
import { dateRange } from '../../model/dates';
import { addPartner } from '../../model/ops';
import type { Source, TreeData } from '../../model/types';
import type { Estimates } from '../estimate';
import { fuseFacts, type FactField, type Identity, type Scored } from '../crosscheck';
import { importGraph, localForMatch, extForMatch, SAME_PERSON } from '../import';
import { researchContext, scoreCandidate } from '../index';
import { comparePlace, scoreMatch } from '../match';
import type { Candidate, ExtGraph, ExtPerson } from '../types';
import { birthFromAge, parentsOf, principals, spousesOf, type Act, type ActPerson } from './acte';

export const PROVIDER_NAME = 'État civil';
const KIND_LABEL: Record<NonNullable<Act['type']>, string> = { birth: 'Birth act (état civil)', marriage: 'Marriage act (état civil)', death: 'Death act (état civil)' };
const ACTE: Record<NonNullable<Act['type']>, string> = { birth: 'naissance', marriage: 'mariage', death: 'décès' };

/** Stable key of an act, used as the citation reference. */
export const actKey = (act: Act, p?: ActPerson) =>
  `ec:${act.type ?? 'act'}:${(act.commune ?? act.event.place ?? '').split(',')[0]}:${act.date ?? act.event.date ?? ''}:${p ? `${p.given} ${p.surname}` : ''}`.toLowerCase();

const refOf = (act: Act, p: ActPerson) => `${actKey(act)}#${p.i}`;

function ext(act: Act, p: ActPerson): ExtPerson {
  const e: ExtPerson = { ref: refOf(act, p), given: p.given, surname: p.surname, sex: p.sex, role: p.role };
  if (p.birthDate) e.birthDate = p.birthDate;
  else if (p.age !== undefined) e.birthDate = birthFromAge(p.age, act.date);
  if (p.birthPlace) e.birthPlace = p.birthPlace;
  if (p.deathDate) e.deathDate = p.deathDate;
  else if (p.deceased && act.date) e.deathDate = `BEF ${act.date}`;
  return e;
}

/** The act as a search hit about principal `pi` (the child, the deceased, or one spouse). */
export function actCandidate(act: Act, pi: number): Candidate {
  const p = act.persons[pi];
  const principal = ext(act, p);
  if (act.type === 'birth' && (p.role === 'subject')) {
    if (act.event.date) principal.birthDate = act.event.date;
    if (act.event.place) principal.birthPlace = act.event.place;
    if (act.death?.date) principal.deathDate = act.death.date;
    if (act.death?.place) principal.deathPlace = act.death.place;
  }
  if (act.type === 'death' && p.role === 'subject') {
    principal.deathDate = act.event.date ?? principal.deathDate;
    if (act.event.place) principal.deathPlace = act.event.place;
  }
  const { father, mother } = parentsOf(act, pi);
  const spouses = spousesOf(act, pi).map((s) => ({ ...ext(act, s), role: 'spouse' }));
  const name = `${p.given} ${p.surname}`.trim();
  return {
    provider: 'etatcivil', key: refOf(act, p), title: name,
    kind: act.type ? KIND_LABEL[act.type] : 'Civil registration act',
    principal,
    father: father ? { ...ext(act, father), role: 'father' } : undefined,
    mother: mother ? { ...ext(act, mother), role: 'mother' } : undefined,
    spouses, children: [], expandable: false,
  };
}

export type ActField = FactField | 'occupation' | 'marriage' | 'marriagePlace' | 'spouseParents';
export interface ActFact {
  field: ActField;
  value: string;
  tree?: string;
  status: 'confirms' | 'new' | 'refines' | 'conflict';
  /** Can be written into the tree. */
  applicable: boolean;
}

export interface ActAnalysis {
  /** Index (in act.persons) of the person who matches the researched person. */
  pi: number;
  hit: Scored;
  identity: Identity;
  facts: ActFact[];
}

/**
 * Compare the act with person `id`: pick which of its principals is them
 * (for a marriage, the groom or the bride), score the match, and list the
 * facts it would confirm, add or contradict.
 */
export function analyseAct(t: TreeData, id: string, est: Estimates, act: Act, forced?: number): ActAnalysis | null {
  const ps = principals(act);
  if (!ps.length || !t.persons[id]) return null;
  const ctx = researchContext(t, id, est);
  const scored = ps.map((p) => {
    const c = actCandidate(act, p.i);
    return { pi: p.i, hit: { ...c, providerName: PROVIDER_NAME, sourceType: 'record' as const, match: scoreCandidate(ctx, c) } };
  });
  const best = (forced !== undefined ? scored.find((s) => s.pi === forced) : undefined) ?? scored.sort((a, b) => b.hit.match.score - a.hit.match.score)[0];
  const identity: Identity = { key: best.hit.key, lead: best.hit, members: [best.hit], score: best.hit.match.score, probability: best.hit.match.probability, corroboration: [] };
  const fused = fuseFacts(t, id, identity);
  const facts: ActFact[] = fused.map((f) => ({
    field: f.field, value: f.value, tree: f.tree, status: f.status,
    // relatives: added when missing; a different person already in the slot is left alone
    applicable: f.status === 'new' || f.status === 'refines',
  }));
  const p = t.persons[id];
  const me = act.persons[best.pi];
  if (me.occupation && !/^sans\s+(?:profession|etat|état)$/i.test(me.occupation)) {
    const same = p.occupation && p.occupation.trim().toLowerCase() === me.occupation.trim().toLowerCase();
    facts.push({ field: 'occupation', value: me.occupation, tree: p.occupation, status: !p.occupation ? 'new' : same ? 'confirms' : 'conflict', applicable: !p.occupation });
  }
  // the marriage: the act itself, or a marginal note on a birth act
  const mar = act.type === 'marriage' ? act.event : act.type === 'birth' && me.role === 'subject' ? act.marriage : undefined;
  if (mar?.date || mar?.place) {
    const fam = familyWith(t, id, best.hit.spouses[0]);
    const tm = fam?.marriage;
    if (mar.date) {
      const a = dateRange(tm?.date), b = dateRange(mar.date);
      const status = !tm?.date ? 'new' : a && b && a.min <= b.max + 0.5 && b.min <= a.max + 0.5 ? (b.max - b.min < (a.max - a.min) * 0.5 ? 'refines' : 'confirms') : 'conflict';
      facts.push({ field: 'marriage', value: mar.date, tree: tm?.date, status, applicable: status === 'new' || status === 'refines' });
    }
    if (mar.place) {
      const c = tm?.place ? comparePlace(tm.place, mar.place) : null;
      const status = !tm?.place ? 'new' : c && c.w > 0 ? 'confirms' : 'conflict';
      facts.push({ field: 'marriagePlace', value: mar.place, tree: tm?.place, status, applicable: status === 'new' });
    }
  }
  if (act.type === 'marriage') {
    const sp = spousesOf(act, best.pi)[0];
    const sparents: { father?: ActPerson; mother?: ActPerson } = sp ? parentsOf(act, sp.i) : {};
    const names = [sparents.father, sparents.mother].filter(Boolean).map((x) => `${x!.given} ${x!.surname}`.trim());
    if (names.length) facts.push({ field: 'spouseParents', value: names.join(' & '), status: 'new', applicable: true });
  }
  return { pi: best.pi, hit: best.hit, identity, facts };
}

/** The family of `id` with the partner who best matches `sp`, if any. */
function familyWith(t: TreeData, id: string, sp?: ExtPerson) {
  const fams = Object.values(t.families).filter((f) => f.partners.includes(id));
  if (!sp) return fams.length === 1 ? fams[0] : undefined;
  let best: (typeof fams)[number] | undefined, bp = 0;
  for (const f of fams) for (const q of f.partners) {
    if (q === id || !t.persons[q]) continue;
    const r = scoreMatch(localForMatch(t, q), extForMatch(sp));
    if (r.probability > bp) { bp = r.probability; best = f; }
  }
  return bp >= SAME_PERSON ? best : undefined;
}

export function actSource(act: Act, p: ActPerson, transcription: string, url?: string, images?: string[]): Source {
  const name = `${p.given} ${p.surname}`.trim();
  const where = (act.commune ?? act.event.place ?? '').split(',')[0];
  const title = [act.type ? `Acte de ${ACTE[act.type]}${name ? ` de ${name}` : ''}` : 'Acte d’état civil', where, act.date].filter(Boolean).join(', ');
  const s: Source = { title, provider: PROVIDER_NAME, ref: actKey(act), note: transcription.trim().slice(0, 4000) };
  if (url) s.url = url;
  if (images?.length) s.images = images;
  return s;
}

export interface ActImport { created: number; matched: number; facts: number }

/**
 * Write the chosen facts of the act into the tree (inside a store `apply`).
 * Relatives go through the pedigree importer, so people already in the tree
 * are reused; only empty fields of existing people are filled.
 */
export function importAct(t: TreeData, id: string, act: Act, a: ActAnalysis, chosen: Set<ActField>, transcription: string, url?: string, images?: string[]): ActImport {
  const out: ActImport = { created: 0, matched: 0, facts: 0 };
  const me = act.persons[a.pi];
  const src = actSource(act, me, transcription, url, images);
  const c = a.hit;
  const rootRef = c.principal.ref;
  const p = t.persons[id];
  if (!p) return out;
  // relatives first
  const graph: ExtGraph = { provider: 'etatcivil', people: {} };
  const root: ExtPerson = { ref: rootRef, given: c.principal.given, surname: c.principal.surname, sex: c.principal.sex };
  graph.people[rootRef] = root;
  // relatives the act confirms are linked too, so they get the act as a source
  const want = (f: ActField) => chosen.has(f) || a.facts.some((x) => x.field === f && x.status === 'confirms');
  if (want('father') && c.father) { graph.people[c.father.ref] = { ...c.father }; root.fatherRef = c.father.ref; }
  if (want('mother') && c.mother) { graph.people[c.mother.ref] = { ...c.mother }; root.motherRef = c.mother.ref; }
  if (want('spouse') && c.spouses[0]) { graph.people[c.spouses[0].ref] = { ...c.spouses[0] }; root.spouseRefs = [c.spouses[0].ref]; }
  const touched = new Set<string>([id]);
  if (Object.keys(graph.people).length > 1) {
    const r = importGraph(t, graph, PROVIDER_NAME, rootRef, id, { up: true, down: false });
    out.created += r.created.length; out.matched += r.matched.length;
    [...r.created, ...r.matched].forEach((x) => touched.add(x));
  }
  // the spouse's parents (marriage acts name both families)
  const spLocal = c.spouses[0] ? familyWith(t, id, c.spouses[0])?.partners.find((q) => q !== id) : undefined;
  if (chosen.has('spouseParents') && spLocal && act.type === 'marriage') {
    const sp = spousesOf(act, a.pi)[0];
    const { father, mother }: { father?: ActPerson; mother?: ActPerson } = sp ? parentsOf(act, sp.i) : {};
    const g2: ExtGraph = { provider: 'etatcivil', people: {} };
    const sref = refOf(act, sp!);
    const sroot: ExtPerson = { ref: sref, given: sp!.given, surname: sp!.surname, sex: sp!.sex };
    g2.people[sref] = sroot;
    if (father) { const e = ext(act, father); g2.people[e.ref] = e; sroot.fatherRef = e.ref; }
    if (mother) { const e = ext(act, mother); g2.people[e.ref] = e; sroot.motherRef = e.ref; }
    const r = importGraph(t, g2, PROVIDER_NAME, sref, spLocal, { up: true, down: false });
    out.created += r.created.length; out.matched += r.matched.length;
    [...r.created, ...r.matched, spLocal].forEach((x) => touched.add(x));
  }
  // facts about the person
  const ev = (f: ActField) => (f === 'birth' || f === 'birthPlace' ? (p.birth ??= {}) : (p.death ??= {}));
  for (const f of a.facts) {
    if (!f.applicable || !chosen.has(f.field)) continue;
    if (f.field === 'birth' || f.field === 'death') { ev(f.field).date = f.value; out.facts++; }
    else if (f.field === 'birthPlace' || f.field === 'deathPlace') { ev(f.field).place = f.value; out.facts++; }
    else if (f.field === 'occupation') { p.occupation = f.value; out.facts++; }
    else if (f.field === 'marriage' || f.field === 'marriagePlace') {
      let fam = familyWith(t, id, c.spouses[0]);
      if (!fam && spLocal) fam = t.families[addPartner(t, id, { existing: spLocal }).familyId];
      if (!fam) continue;
      fam.marriage ??= {};
      if (f.field === 'marriage') fam.marriage.date = f.value; else fam.marriage.place = f.value;
      fam.type ??= 'married';
      out.facts++;
    }
  }
  if (act.type === 'death' && me.role === 'subject') p.deceased = true;
  // one citation of the act (with its transcription) on everyone it touched, replacing the importer's generic ones
  for (const x of touched) {
    const per = t.persons[x];
    if (!per) continue;
    per.sources = (per.sources ?? []).filter((s) => !(s.provider === PROVIDER_NAME && s.ref?.startsWith(actKey(act))));
    const cite = { ...src };
    if (x !== id) delete cite.note;
    per.sources.push(cite);
  }
  return out;
}

/** People of the act who may already be in the tree (witnesses and declarants are often relatives). */
export function relativesInAct(t: TreeData, act: Act): { p: ActPerson; local?: string; sameSurname: boolean }[] {
  const surnames = new Set(Object.values(t.persons).map((x) => x.surname.trim().toLowerCase()).filter(Boolean));
  return act.persons.filter((p) => p.role === 'witness' || p.role === 'declarant' || p.role === 'other').map((p) => {
    let local: string | undefined, best = 0;
    for (const q of Object.values(t.persons)) {
      if (q.surname.trim().toLowerCase() !== p.surname.trim().toLowerCase()) continue;
      const r = scoreMatch(localForMatch(t, q.id), extForMatch(ext(act, p)));
      if (r.probability > best) { best = r.probability; local = q.id; }
    }
    return { p, local: best >= 0.5 ? local : undefined, sameSurname: surnames.has(p.surname.trim().toLowerCase()) };
  });
}
