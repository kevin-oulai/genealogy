import type { Sex } from '../model/types';

/** A person as described by an external source, normalised. */
export interface ExtPerson {
  /** Provider-specific id (stable), used for expansion and citations. */
  ref: string;
  given: string;
  surname: string;
  sex: Sex;
  /** Canonical GEDCOM-style dates. */
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  url?: string;
  fatherRef?: string;
  motherRef?: string;
  spouseRefs?: string[];
  /** Role in a record (e.g. "father" of the record's principal). */
  role?: string;
}

/** One search hit: a principal person plus the relatives the source names. */
export interface Candidate {
  provider: string;
  key: string;
  title: string;
  url?: string;
  /** e.g. "Birth record, Amsterdam 1851" or "WikiTree profile". */
  kind: string;
  principal: ExtPerson;
  father?: ExtPerson;
  mother?: ExtPerson;
  spouses: ExtPerson[];
  children: ExtPerson[];
  /** Can this candidate be expanded into a multi-generation pedigree? */
  expandable: boolean;
  /** Further facts the source gives, shown with the hit (label is translated, value is the source's text). */
  details?: { label: string; value: string }[];
}

/** A connected set of external people, keyed by ref. */
export interface ExtGraph {
  provider: string;
  people: Record<string, ExtPerson>;
}

export interface SearchQuery {
  given: string;
  surname: string;
  sex: Sex;
  birth?: { from: number; to: number; est?: number };
  death?: { from: number; to: number; est?: number };
  birthPlace?: string;
  father?: { given: string; surname: string };
  mother?: { given: string; surname: string };
  spouse?: { given: string; surname: string };
}

export type SourceType = 'record' | 'index' | 'kb' | 'tree';

export interface Provider {
  id: string;
  name: string;
  description: string;
  homepage: string;
  /** Kind of coverage, shown to the user. */
  coverage: string;
  /** The API sends no CORS headers for third-party sites: browsers reach it only through a proxy. */
  needsProxy?: boolean;
  /**
   * What kind of evidence the source gives, for weighing conflicting facts:
   * record = transcribed original register entry; index = official extract;
   * kb = curated knowledge base; tree = user-contributed family tree.
   */
  sourceType: SourceType;
  /** Can this person plausibly be in the source? (skips pointless searches, with a reason) */
  relevance?(q: SearchQuery): { ok: boolean; reason?: string };
  search(q: SearchQuery, signal?: AbortSignal): Promise<Candidate[]>;
  /** Fetch ancestors and/or descendants of a person, n generations each way. */
  expand?(ref: string, up: number, down: number, signal?: AbortSignal): Promise<ExtGraph>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly kind: 'network' | 'cors' | 'http' | 'parse') { super(message); }
}
