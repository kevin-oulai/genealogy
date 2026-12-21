/**
 * Core data model. Deliberately GEDCOM-shaped (individuals + family/union
 * records) so import/export is lossless for the supported fields, while
 * staying a plain serialisable JSON object (easy to persist locally or in
 * Supabase as a single JSONB document per tree).
 */
export type Sex = 'M' | 'F' | 'X' | 'U';

export interface LifeEvent {
  /** Canonical GEDCOM-style date string, e.g. "ABT 1850", "3 MAR 1850". */
  date?: string;
  place?: string;
}

export interface Person {
  id: string;
  given: string;
  surname: string;
  sex: Sex;
  birth?: LifeEvent;
  death?: LifeEvent;
  /** Explicitly deceased even without a death date. */
  deceased?: boolean;
  occupation?: string;
  notes?: string;
  /** Small data-URL thumbnail (resized client-side). */
  photo?: string;
  /** Citations: where the information came from. */
  sources?: Source[];
}

export interface Source {
  title: string;
  url?: string;
  /** Provider id when imported by the research assistant. */
  provider?: string;
  ref?: string;
  note?: string;
  /** Images of the document (page URLs, or "media:…" pictures kept on this device). */
  images?: string[];
}

export type ChildRelation = 'birth' | 'adopted' | 'foster' | 'step';
export type UnionType = 'married' | 'partner' | 'divorced' | 'separated';

export interface Family {
  id: string;
  /** 0, 1 or 2 partners. Order is not meaningful. */
  partners: string[];
  children: string[];
  /** Non-birth child relations (absence means 'birth'). */
  childRel?: Record<string, ChildRelation>;
  type?: UnionType;
  marriage?: LifeEvent;
}

export interface TreeData {
  version: 1;
  persons: Record<string, Person>;
  families: Record<string, Family>;
  /** Root person used to anchor generations and the default view. */
  homeId?: string;
}

export interface TreeMeta {
  id: string;
  name: string;
  updatedAt: number;
  count: number;
}

export const emptyTree = (): TreeData => ({ version: 1, persons: {}, families: {} });

let counter = 0;
export function uid(prefix: string): string {
  counter = (counter + 1) % 1e6;
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${rnd}`;
}
