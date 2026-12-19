/**
 * Pure tree mutations. Every function takes a draft (used with immer's
 * `produce`) so callers get structural sharing for free, which keeps
 * undo/redo snapshots cheap.
 */
import { normalizeDate } from './dates';
import type { ChildRelation, Family, Person, Sex, TreeData } from './types';
import { uid } from './types';

export interface NewPerson {
  given?: string;
  surname?: string;
  sex?: Sex;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deceased?: boolean;
}

/** Either create a new person or reference an existing one. */
export type PersonRef = { existing: string } | { create: NewPerson };

export function createPerson(t: TreeData, np: NewPerson): string {
  const id = uid('I');
  const p: Person = {
    id,
    given: (np.given ?? '').trim(),
    surname: (np.surname ?? '').trim(),
    sex: np.sex ?? 'U',
  };
  const bd = normalizeDate(np.birthDate);
  if (bd || np.birthPlace?.trim()) p.birth = { date: bd, place: np.birthPlace?.trim() || undefined };
  const dd = normalizeDate(np.deathDate);
  if (dd) p.death = { date: dd };
  if (np.deceased) p.deceased = true;
  t.persons[id] = p;
  if (!t.homeId) t.homeId = id;
  return id;
}

const resolve = (t: TreeData, ref: PersonRef) => ('existing' in ref ? ref.existing : createPerson(t, ref.create));

function newFamily(t: TreeData, partners: string[], children: string[] = []): Family {
  const f: Family = { id: uid('F'), partners, children };
  t.families[f.id] = f;
  return f;
}

/** Fresh lookups on the draft (index cache is keyed by object identity). */
const parentFamilies = (t: TreeData, id: string) => Object.values(t.families).filter((f) => f.children.includes(id));
const ownFamilies = (t: TreeData, id: string) => Object.values(t.families).filter((f) => f.partners.includes(id));

/** Would linking `ancestor` as an ancestor of `id` create a cycle? */
export function isDescendant(t: TreeData, of: string, candidate: string): boolean {
  const seen = new Set<string>();
  const stack = [of];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const f of ownFamilies(t, cur)) for (const c of f.children) {
      if (c === candidate) return true;
      if (!seen.has(c)) { seen.add(c); stack.push(c); }
    }
  }
  return false;
}

/**
 * Add a parent. Fills the empty slot of the existing parents' family when
 * there is one; otherwise creates the family. If two parents already exist
 * a second family is created (e.g. adoptive parents).
 */
export function addParent(t: TreeData, childId: string, ref: PersonRef, rel?: ChildRelation): string {
  const pid = resolve(t, ref);
  if (pid === childId) throw new Error('A person cannot be their own parent.');
  if ('existing' in ref && isDescendant(t, childId, pid)) throw new Error('That would make someone their own ancestor.');
  const fams = parentFamilies(t, childId);
  let fam = fams.find((f) => f.partners.length < 2 && !f.partners.includes(pid));
  if (fams.some((f) => f.partners.includes(pid))) return pid;
  if (fam) {
    fam.partners.push(pid);
  } else {
    fam = newFamily(t, [pid], [childId]);
    if (rel && rel !== 'birth') fam.childRel = { [childId]: rel };
  }
  return pid;
}

/** Add both parents at once, sharing a single family. */
export function addParents(t: TreeData, childId: string, father?: PersonRef, mother?: PersonRef): string[] {
  const out: string[] = [];
  if (father) out.push(addParent(t, childId, father));
  if (mother) out.push(addParent(t, childId, mother));
  return out;
}

/** Add a partner. Adopts an existing single-parent family if present. */
export function addPartner(t: TreeData, personId: string, ref: PersonRef, type?: Family['type']): { partnerId: string; familyId: string } {
  const pid = resolve(t, ref);
  if (pid === personId) throw new Error('A person cannot be their own partner.');
  const existing = ownFamilies(t, personId).find((f) => f.partners.includes(pid));
  if (existing) return { partnerId: pid, familyId: existing.id };
  let fam = ownFamilies(t, personId).find((f) => f.partners.length === 1);
  if (fam) fam.partners.push(pid);
  else fam = newFamily(t, [personId, pid]);
  if (type) fam.type = type;
  return { partnerId: pid, familyId: fam.id };
}

/**
 * Add a child to `parentId`. `familyId` selects the union (with which
 * partner); `null` means "other / unknown parent" which reuses or creates
 * a single-parent family.
 */
export function addChild(t: TreeData, parentId: string, familyId: string | null | undefined, ref: PersonRef, rel?: ChildRelation): string {
  const cid = resolve(t, ref);
  if (cid === parentId) throw new Error('A person cannot be their own child.');
  if ('existing' in ref && isDescendant(t, cid, parentId)) throw new Error('That would make someone their own ancestor.');
  let fam: Family | undefined = familyId ? t.families[familyId] : undefined;
  if (!fam) {
    const own = ownFamilies(t, parentId);
    fam = familyId === null ? own.find((f) => f.partners.length === 1) : own.length === 1 ? own[0] : own.find((f) => f.partners.length === 1);
    if (!fam && familyId === undefined && own.length) fam = own[own.length - 1];
    if (!fam) fam = newFamily(t, [parentId]);
  }
  if (!fam.children.includes(cid)) fam.children.push(cid);
  if (rel && rel !== 'birth') fam.childRel = { ...(fam.childRel ?? {}), [cid]: rel };
  return cid;
}

/** Add a sibling: joins the person's (first) parents' family, creating an anonymous one if needed. */
export function addSibling(t: TreeData, personId: string, ref: PersonRef): string {
  const sid = resolve(t, ref);
  if (sid === personId) throw new Error('A person cannot be their own sibling.');
  let fam = parentFamilies(t, personId)[0];
  if (!fam) fam = newFamily(t, [], [personId]);
  if (!fam.children.includes(sid)) fam.children.push(sid);
  return sid;
}

export function updatePerson(t: TreeData, id: string, patch: Partial<Person>) {
  const p = t.persons[id];
  if (!p) return;
  Object.assign(p, patch);
  for (const k of Object.keys(patch) as (keyof Person)[]) if (patch[k] === undefined) delete p[k];
}

export function updateFamily(t: TreeData, id: string, patch: Partial<Family>) {
  const f = t.families[id];
  if (f) Object.assign(f, patch);
}

/** Drop families that no longer carry any relationship information. */
function pruneFamilies(t: TreeData) {
  for (const f of Object.values(t.families)) {
    const meaningful = f.partners.length + f.children.length >= 2 && !(f.partners.length === 0 && f.children.length < 2);
    if (!meaningful) delete t.families[f.id];
  }
}

export function deletePerson(t: TreeData, id: string) {
  delete t.persons[id];
  for (const f of Object.values(t.families)) {
    f.partners = f.partners.filter((p) => p !== id);
    f.children = f.children.filter((c) => c !== id);
    if (f.childRel) delete f.childRel[id];
  }
  pruneFamilies(t);
  if (t.homeId === id) t.homeId = Object.keys(t.persons)[0];
}

/** Remove a child from a family (unlink from those parents). */
export function unlinkChild(t: TreeData, familyId: string, childId: string) {
  const f = t.families[familyId];
  if (!f) return;
  f.children = f.children.filter((c) => c !== childId);
  if (f.childRel) delete f.childRel[childId];
  pruneFamilies(t);
}

/** Remove a partner from a family (children stay with the remaining parent). */
export function unlinkPartner(t: TreeData, familyId: string, personId: string) {
  const f = t.families[familyId];
  if (!f) return;
  f.partners = f.partners.filter((p) => p !== personId);
  pruneFamilies(t);
}

/**
 * Merge `dupId` into `keepId`: fills empty fields from the duplicate and
 * rewires all relationships, then merges families that became identical.
 */
export function mergePersons(t: TreeData, keepId: string, dupId: string) {
  const keep = t.persons[keepId], dup = t.persons[dupId];
  if (!keep || !dup || keepId === dupId) return;
  for (const k of Object.keys(dup) as (keyof Person)[]) {
    if (k === 'id') continue;
    const kv = keep[k] as unknown;
    if (kv === undefined || kv === '' || (k === 'sex' && kv === 'U')) (keep as any)[k] = dup[k];
  }
  if (dup.notes && keep.notes && dup.notes !== keep.notes) keep.notes = `${keep.notes}\n\n${dup.notes}`;
  for (const f of Object.values(t.families)) {
    f.partners = [...new Set(f.partners.map((p) => (p === dupId ? keepId : p)))];
    f.children = [...new Set(f.children.map((c) => (c === dupId ? keepId : c)))];
    if (f.childRel?.[dupId]) { f.childRel[keepId] = f.childRel[dupId]; delete f.childRel[dupId]; }
  }
  // Merge families sharing the same partner set.
  const byKey = new Map<string, Family>();
  for (const f of Object.values(t.families)) {
    if (f.partners.length === 0) continue;
    const key = [...f.partners].sort().join('|');
    const prev = byKey.get(key);
    if (prev) {
      prev.children = [...new Set([...prev.children, ...f.children])];
      prev.childRel = { ...(f.childRel ?? {}), ...(prev.childRel ?? {}) };
      prev.marriage ??= f.marriage;
      prev.type ??= f.type;
      delete t.families[f.id];
    } else byKey.set(key, f);
  }
  delete t.persons[dupId];
  if (t.homeId === dupId) t.homeId = keepId;
  pruneFamilies(t);
}
