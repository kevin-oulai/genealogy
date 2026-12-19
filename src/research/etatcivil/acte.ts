/**
 * Reading French civil-registration acts (état civil, 1792–today, and
 * most parish acts before it) from a transcription.
 *
 * Acts follow a legal formula, so a deterministic reader goes a long way
 * without any AI:
 *
 *  1. Dates are found in words, figures, parish abbreviations and the
 *     Republican calendar (`numbers.ts`); each date is then attached to what
 *     it dates — the act itself, the event, or a person's own birth.
 *  2. Person names are capitalised runs of words (place names are recognised
 *     by what precedes them: "à", "commune de", "rue"…).
 *  3. Each name's *role* comes from the formula words between it and the
 *     previous name — "fils de", "et de", "époux de", "en présence de",
 *     "a comparu", "prénoms de", "déclaré que"… — read by a small state
 *     machine that knows the shape of birth, marriage and death acts.
 *  4. The words after a name describe that person: age, occupation,
 *     residence, birth date and place, "feu" (deceased), relationship to the
 *     principal ("fils du défunt").
 *
 * Every field keeps the character span it came from, so the interface can
 * show what was understood and the user can correct the transcription.
 */
import { NUMPH, addDays, aligned, findDates, ged, numberValue, resolveYears, type DateMention } from './numbers';
import { isGiven, sexOfGiven } from './names';
import { departementOf } from './departments';
import type { Sex } from '../../model/types';

export type ActType = 'birth' | 'marriage' | 'death';
export type Role = 'subject' | 'groom' | 'bride' | 'father' | 'mother' | 'spouse' | 'declarant' | 'witness' | 'officer' | 'other';

export interface ActPerson {
  i: number;
  role: Role;
  /** For father/mother/spouse: index of the person they relate to. */
  of?: number;
  given: string;
  surname: string;
  sex: Sex;
  age?: number;
  occupation?: string;
  residence?: string;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deceased?: boolean;
  /** "fils du défunt", "voisin"…: how a declarant or witness relates to the principal. */
  relation?: string;
  span: [number, number];
}

export interface ActEvent { date?: string; place?: string }

export interface Act {
  type?: ActType;
  /** Registration date. */
  date?: string;
  commune?: string;
  /** Birth, marriage or death the act records. */
  event: ActEvent;
  persons: ActPerson[];
  /** Marginal notes of a birth act ("Marié à Paris le … avec …", "Décédé à … le …"). */
  marriage?: ActEvent & { spouse?: number };
  death?: ActEvent;
  /** Things the reader could not settle, for the user to check (keys are translatable). */
  notes: { key: string; vars?: Record<string, string | number> }[];
}

// ------------------------------------------------------------------ text preparation
function prepare(raw: string): string {
  return raw.normalize('NFC')
    .replace(/[’‘`´]/g, "'")
    .replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, '$1$2') // words hyphenated across lines
    .replace(/\s+/g, ' ')
    .trim();
}

// ------------------------------------------------------------------ names
const CAPW = `(?:\\p{Lu}[\\p{L}'-]*|d'\\p{Lu}[\\p{L}'-]*)`;
const PART = `(?:de\\s+la|de\\s+l'|de|du|des|le|la|van|von|der|den|ten|ter|di|da|del|dit|dite|y)`;
const NAME_RUN = new RegExp(`${CAPW}(?:\\s+(?:${PART}\\s+)*${CAPW})*`, 'gu');

/** Capitalised words that are formula, titles or institutions — never part of a name. */
const STOP = new Set(`le la les l'an lan l' lequel laquelle lesquels lesquelles lesdits ledit ladite lesdites nous par devant dresse acte
apres maire adjoint adjoints officier officiers etat civil republique francaise francais monsieur madame mademoiselle m mme mlle mr
sieur sr dame demoiselle delle mention mentions commune departement et en est sont ont a au aux de du des il elle ils elles ce cet
cette son sa ses leur lecture faite signe signes sur vu ainsi pour conformement janvier fevrier mars avril mai juin juillet aout
septembre octobre novembre decembre sexe masculin feminin enfant mairie ville an annee temoin temoins declarant declarants comparant
comparants pere mere fils fille veuf veuve epoux epouse ne nee age agee decede decedee demeurant domicilie domiciliee profession
sans ici present presents presente presentes dont avant qui que avons lu approuve rayes rayé nul nuls naissance mariage deces
docteur capitaine lieutenant colonel general professeur notaire cure abbe pretre vicaire aujourd'hui hier lesquelles l'acte
reconnaissance legitimation divorce transcription transcrit transcrite vu jugement tribunal extrait copie conforme registre
registres numero no art article code loi messieurs mesdames dieu eglise paroisse baptise baptisee baptême bapteme inhume inhumee
sepulture parrain marraine vendemiaire brumaire frimaire nivose pluviose ventose germinal floreal prairial messidor thermidor
fructidor un une lesdits apres-midi heures heure matin soir midi minuit president presidente ministre depute senateur chevalier
commandeur ancien ancienne legion honneur conseiller general generale prefet sous-prefet juge`.split(/\s+/).map((w) => aligned(w)));
const PARTICLES = new Set(['de', 'de la', "de l'", 'du', 'des', 'le', 'la', 'van', 'von', 'der', 'den', 'ten', 'ter', 'di', 'da', 'del', 'dit', 'dite', 'y', "d'"]);

const isCaps = (w: string) => w.replace(/[^\p{L}]/gu, '').length >= 2 && w === w.toUpperCase() && /\p{Lu}/u.test(w);

interface Run { start: number; end: number; words: { w: string; start: number }[] }

/** Capitalised runs of words, split at formula words, with their positions. */
function nameRuns(text: string): Run[] {
  const runs: Run[] = [];
  for (const m of text.matchAll(NAME_RUN)) {
    const words: { w: string; start: number }[] = [];
    const re = /\S+/g;
    let x: RegExpExecArray | null;
    while ((x = re.exec(m[0]))) words.push({ w: x[0], start: m.index! + x.index });
    // split at stop words, drop particles at the edges
    let cur: { w: string; start: number }[] = [];
    const flush = () => {
      while (cur.length && PARTICLES.has(aligned(cur[0].w))) cur.shift();
      while (cur.length && PARTICLES.has(aligned(cur[cur.length - 1].w))) cur.pop();
      if (cur.length) runs.push({ start: cur[0].start, end: cur[cur.length - 1].start + cur[cur.length - 1].w.length, words: cur });
      cur = [];
    };
    for (const wd of words) {
      const a = aligned(wd.w).replace(/[.,;:]+$/, '');
      // "Marié", "Décédée" (marginal notes) are not the given name Marie
      const isStop = STOP.has(a) && !(PARTICLES.has(a) && cur.length) || /^(?:Mari|Décéd|Divorc|Né)ée?s?[.,;:]?$/iu.test(wd.w) && /é/i.test(wd.w);
      if (isStop) flush(); else cur.push(wd);
    }
    flush();
  }
  return runs;
}

/** Split a name into given names and surname (capitals, then the given-name lexicon, then position). */
export function splitName(words: string[], givenOnly = false): { given: string; surname: string } {
  const ws = words.map((w) => w.replace(/[.,;:]+$/, ''));
  if (givenOnly) return { given: ws.join(' '), surname: '' };
  let caps = ws.findIndex(isCaps);
  if (caps === 0 && ws.length > 1 && !ws.every(isCaps)) {
    // "DUPONT Jean" (surname first, as in tables and some transcriptions)
    let k = 0;
    while (k < ws.length && (isCaps(ws[k]) || PARTICLES.has(aligned(ws[k])))) k++;
    return { surname: ws.slice(0, k).map(cap).join(' '), given: ws.slice(k).join(' ') };
  }
  if (caps > 0) {
    while (caps > 0 && PARTICLES.has(aligned(ws[caps - 1]))) caps--;
    return { given: ws.slice(0, caps).join(' '), surname: ws.slice(caps).map((w) => PARTICLES.has(aligned(w)) ? w.toLowerCase() : cap(w)).join(' ') };
  }
  if (ws.length === 1) return isGiven(ws[0]) ? { given: ws[0], surname: '' } : { given: '', surname: ws[0] };
  let k = 0;
  while (k < ws.length && isGiven(ws[k])) k++;
  if (k >= ws.length) k = ws.length - 1; // "Jean Martin": the last name is the surname
  if (k === 0) k = ws.length - 1;
  while (k > 0 && PARTICLES.has(aligned(ws[k - 1]))) k--;
  return { given: ws.slice(0, k).join(' '), surname: ws.slice(k).join(' ') };
}
/** "GAULLE" → "Gaulle", "LE BRIS" → "Le Bris", "D'ARTAGNAN" → "d'Artagnan". */
function cap(w: string): string {
  if (!isCaps(w)) return w;
  return w.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/^D'(\p{L})/u, (_, b) => "d'" + b.toUpperCase());
}

// ------------------------------------------------------------------ places
const PLACE_WORD = /^(?:\p{Lu}[\p{L}'-]*|d'\p{Lu}[\p{L}'-]*|Saint-\S+|Sainte-\S+)/u;
const PLACE_LINK = /^(?:sur|sous|en|lès|les|lez|le|la|de|du|des|d'|aux|à|au)$/;
/** The place name written at `pos` in the original text ("Lille (Nord)" → "Lille, Nord, France"). */
export function placeAt(text: string, pos: number): { place?: string; end: number } {
  const rest = text.slice(pos);
  const tokens: string[] = [];
  let i = 0;
  const re = /\s*([^\s,;.()]+)/y;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(rest))) {
    const w = m[1];
    if (PLACE_WORD.test(w) && !STOP.has(aligned(w))) { tokens.push(w); last = re.lastIndex; }
    else if (tokens.length && PLACE_LINK.test(w)) {
      const save = re.lastIndex;
      const nx = /\s*([^\s,;.()]+)/y; nx.lastIndex = save;
      const n2 = nx.exec(rest);
      if (n2 && PLACE_WORD.test(n2[1]) && !STOP.has(aligned(n2[1]))) { tokens.push(w); continue; }
      break;
    } else break;
    i++;
    if (i > 8) break;
  }
  if (!tokens.length) return { end: pos };
  let end = pos + last;
  let place = tokens.join(' ').replace(/\s+-\s+/g, '-');
  const paren = /^\s*\(([^)]{2,40})\)/.exec(text.slice(end));
  let dept: string | undefined;
  if (paren) { dept = paren[1].trim(); end += paren[0].length; }
  const d = departementOf(dept ? `${place} (${dept})` : place);
  if (d && (dept || d.name.toLowerCase() !== place.toLowerCase())) place = `${place}, ${d.name}`;
  else if (dept && !/^\d+$/.test(dept)) place = `${place}, ${dept}`;
  return { place: /,\s*france$/i.test(place) ? place : `${place}, France`, end };
}

// ------------------------------------------------------------------ formula words
const TAIL = (re: string) => new RegExp(`(?:${re})\\s*$`);
const BEFORE_PLACE = TAIL(`\\b(?:a|au|aux|en|dans|pres|vers|rue|place|boulevard|bd|avenue|quai|chemin|impasse|hameau|lieu[\\s-]dit|village|paroisse|canton|arrondissement|departement|commune|ville|mairie|maire|maison|ferme|chateau|faubourg|section|eglise|cimetiere|hopital|hospice|domaine|route|cite|residence)\\s+(?:de\\s+la\\s+|de\\s+l'|du\\s+|des\\s+|de\\s+|d')?(?:la\\s+|le\\s+|les\\s+|l')?|\\(|\\bnee?s?\\s+(?:a|en|au)\\s+`);
const HON = `(?:feue?|feus|defunte?|sieur|sr|dame|monsieur|madame|mademoiselle|demoiselle|m\\.|mme|mlle|messire|maitre|me)?\\s*`;
const PARENT = TAIL(`\\b(?:fils|fille|enfants?)\\b(?:\\s+(?:majeure?|mineure?|legitime|naturel(?:le)?|et|ainee?|cadet(?:te)?|unique|posthume|puine|puinee|issue?))*\\s*,?\\s+(?:de|du|des|d')\\s*${HON}`);
const AND_OF = TAIL(`(?:^|[\\s,])et\\s+(?:de|du|des|d')\\s*${HON}`);
const AND = TAIL(`(?:^|[\\s,;])et\\s+(?:(?:de|du|d'|par)\\s*)?${HON}`);
const SPOUSE = TAIL(`\\b(?:epoux|epouse|veuf|veuve|mari|femme|marie|mariee|conjointe?|divorcee?|separee?)\\s+(?:en\\s+(?:premieres|secondes|troisiemes)\\s+noces\\s+)?(?:legitime\\s+)?(?:de|du|d'|avec|a)\\s*${HON}`);
const MARRIED_WITH = /\b(?:marie|mariee)\s+(?:a|en|au)\s+[^;.]{0,140}\bavec\s*(?:m\.|mme|mlle|monsieur|madame|mademoiselle)?\s*$/;
const WIDOW = /\b(?:veuf|veuve)\s+(?:en\s+\w+\s+noces\s+)?(?:de|d')\s*\S*\s*$/;
const GIVEN_NAMES = TAIL(`\\bprenoms?\\s+(?:de\\s+|d')?|\\b(?:nommee?|appelee?|prenommee?|denommee?)`);
const THAT = TAIL(`\\b(?:declare|declarent|declarer|declaration)\\s+que|\\bque`);
const DEATH_OF = TAIL(`\\bdeces\\s+(?:de|du|d')\\s*${HON}|\\binhume\\s+(?:le\\s+corps\\s+)?(?:de|d')\\s*${HON}`);
const BIRTH_OF = TAIL(`\\bnaissance\\s+(?:de|du|d')\\s*${HON}|\\bbaptise\\s+${HON}|\\bbaptisee\\s+${HON}`);
const DECLARANT_IS_FATHER = /\bde\s+lui[\s,]+(?:declarant|comparant)|\bdu\s+(?:declarant|comparant)\b/;
const COMPARED = /\b(?:(?:est|sont|a|ont)\s+comparus?|comparu(?:e|s|es)?|par[\s-]devant\s+nous|devant\s+nous|sur\s+la\s+declaration\s+(?:de|du)|declaration\s+(?:a\s+nous\s+)?faite\s+par|(?:a\s+nous\s+)?faite\s+par)\b/g;
const WITNESSES = /\b(?:en\s+presence\s+(?:de|du|des)|temoins?\b|assistes?\s+(?:de|du|des)|parrain|marraine)/g;
const IS_BORN = /\b(?:est|sont|etait|a\s+ete)\s+nee?s?\b/g;
const IS_DEAD = /\b(?:est|sont|etait)\s+(?:decedee?s?|morte?s?)\b|\bdecedee?\s+(?:le|hier|ce|aujourd|en|a|au)\b/g;
const OTHER_PART = /\bd'une\s+part\b/g;
const OFFICER_AFTER = /^\s*,?\s*(?:maire|adjoint|officier|premier\s+adjoint|conseiller\s+municipal|cure|vicaire|pretre|desservant)\b/;
const CUT = /\b(?:lequel|laquelle|lesquels|lesquelles|qui\s+nous|nous\s+a|nous\s+ont|a\s+declare|ont\s+declare|a\s+presente|et\s+(?:de|d')\s|et\s+(?:auquel|a\s+laquelle))/;

const lastIndex = (re: RegExp, s: string) => { let k = -1; for (const m of s.matchAll(re)) k = m.index! + m[0].length; return k; };

// ------------------------------------------------------------------ attributes after a name
function attributes(text: string, low: string, from: number, to: number, act: { commune?: string }) {
  let clause = low.slice(from, to);
  const stop = /\.\s+(?=\p{Lu})/u.exec(text.slice(from, to));
  if (stop) clause = clause.slice(0, stop.index);
  const cut = CUT.exec(clause);
  if (cut && cut.index > 0) clause = clause.slice(0, cut.index);
  const end = from + clause.length;
  const out: { age?: number; occupation?: string; residence?: string; birthPlace?: string; sex?: Sex; deceased?: boolean; relation?: string; officer?: boolean } = {};
  const age = new RegExp(`\\bagee?s?\\s+(?:d'environ\\s+|de\\s+(?:environ\\s+)?)?(${NUMPH})\\s+ans\\b`).exec(clause)
    ?? new RegExp(`(?:^|,)\\s*(?:environ\\s+)?(${NUMPH})\\s+ans\\b`).exec(clause);
  if (age) out.age = numberValue(age[1]);
  if (/\bagee\b|\bnee\s+(?:a|en|le)\b|\bdecedee\b|\bdomiciliee\b|\bveuve\b|\bdemoiselle\b|\bfille\s+(?:majeure|mineure|legitime|de|du|d')/.test(clause)) out.sex = 'F';
  else if (/\bage\b|\bne\s+(?:a|en|le)\b|\bdecede\b|\bdomicilie\b|\bveuf\b|\bfils\s+(?:majeur|mineur|legitime|de|du|d')/.test(clause)) out.sex = 'M';
  if (/^\s*,?\s*(?:decedee?s?|defunte?s?)\b/.test(clause)) out.deceased = true;
  if (OFFICER_AFTER.test(clause)) out.officer = true;
  const res = /\b(?:demeurant|domicilies?e?s?|residant|habitant|demeurants)\s+(?:ensemble\s+)?(?:a|en|au|aux|dans)\s+/.exec(clause);
  if (res) {
    const after = clause.slice(res.index + res[0].length);
    if (/^(?:cette|la\s+meme|ladite|notre)\s+(?:commune|ville|paroisse)/.test(after)) out.residence = act.commune;
    else out.residence = placeAt(text, from + res.index + res[0].length).place;
  } else if (/\b(?:demeurant|domicilies?e?s?)\s+(?:audit\s+lieu|ici|en\s+cette\s+(?:commune|ville))/.test(clause)) out.residence = act.commune;
  const born = /\bnee?s?\s+(?:a|en|au)\s+/.exec(clause);
  if (born) out.birthPlace = placeAt(text, from + born.index + born[0].length).place;
  const rel = /\b(?:fils|fille|frere|soeur|gendre|bru|belle[\s-]fille|neveu|niece|petite?[\s-]fils|petite[\s-]fille|cousine?|oncle|tante|beau[\s-]frere|belle[\s-]soeur|beau[\s-]pere|belle[\s-]mere|pere|mere|epoux|epouse|veuf|veuve|voisine?|amie?|aieule?|grand[\s-]pere|grand[\s-]mere)\s+(?:du\s+|de\s+la\s+|de\s+l'|de\s+)(?:dite?\s+)?(?:defunte?|decedee?|enfant|comparante?|declarante?|futur|future|futurs|epoux|epouse|nouveau[\s-]ne|nouvelle[\s-]nee)\b|\b(?:voisine?s?|amie?s?)\b/.exec(clause);
  if (rel) out.relation = text.slice(from + rel.index, from + rel.index + rel[0].length);
  out.occupation = occupation(text, clause, from);
  return { ...out, end };
}

const NOT_OCCUPATION = /^(?:(?:est|sont|ont|nous|il|elle|ils|par|avec|pour|apres|lesdits?|lesquels|lecture)\b|agee?s?\b|nee?s?\b|demeurant|domicilie|residant|habitant|son\s|sa\s|ses\s|leur\s|ici\b|present|fils\b|fille\b|enfant|temoins?\b|veuf\b|veuve\b|epoux\b|epouse\b|mari\b|femme\b|lequel|laquelle|lesquels|et\b|de\b|du\b|des\b|d'|en\b|a\b|au\b|le\b|la\b|les\b|l'|majeure?|mineure?|decedee?|defunte?|feue?|celibataire|du\s+sexe|sexe|qui\b|lesquels|tous\b|toutes\b|voisin|ami|parent|cousin|frere|soeur|neveu|oncle|tante|gendre|bru|beau|belle|domicilies|demeurant|natif|native|originaire|actuellement|maire\b|adjoint\b|departement|canton|arrondissement|[^,]*\b(?:ans|heures?|minutes?)\b)/;
function occupation(text: string, clause: string, from: number): string | undefined {
  const explicit = /\b(?:profession\s+de|exercant\s+la\s+profession\s+de|de\s+profession)\s+([^,;.]{2,40})/.exec(clause);
  if (explicit) return text.slice(from + explicit.index + explicit[0].length - explicit[1].length, from + explicit.index + explicit[0].length).trim();
  if (/\bsans\s+(?:profession|etat)\b/.test(clause)) return 'sans profession';
  let pos = 0;
  for (const part of clause.split(',')) {
    const lead = part.length - part.trimStart().length;
    const p = part.trim();
    const at = pos + lead;
    pos += part.length + 1;
    if (!p || /\d/.test(p) || NOT_OCCUPATION.test(p)) continue;
    const words = p.split(/\s+/);
    if (words.length > 5 || !/^[a-z]/.test(p)) continue;
    return text.slice(from + at, from + at + p.length).trim();
  }
  return undefined;
}

// ------------------------------------------------------------------ act type
function detectType(low: string): ActType | undefined {
  const head = /\bacte\s+de\s+(naissance|mariage|deces)\b/.exec(low);
  if (head) return head[1] === 'naissance' ? 'birth' : head[1] === 'mariage' ? 'marriage' : 'death';
  const score = { birth: 0, marriage: 0, death: 0 };
  score.birth += 3 * (low.match(/\b(?:est|sont)\s+nee?s?\b|\bnous\s+a\s+presente\s+un\s+enfant|\bdu\s+sexe\s+(?:masculin|feminin)|\bprenoms?\s+de\b|\bbaptise/g)?.length ?? 0);
  score.marriage += 3 * (low.match(/\bse\s+prendre\s+pour\s+(?:mari|epoux)|\bunis\s+par\s+le\s+mariage|\bfuturs?\s+epoux|\bfuture\s+epouse|\bcontrat\s+de\s+mariage|\bpublications?\s+de\s+mariage|\bont\s+comparu\s+publiquement/g)?.length ?? 0);
  score.death += 3 * (low.match(/\b(?:est|sont)\s+(?:decedee?s?|morte?s?)\b|\bdefunte?\b|\binhume|\bsepulture|\bdeces\s+de\b/g)?.length ?? 0);
  score.marriage += low.match(/\bmariage\b/g)?.length ?? 0;
  score.death += low.match(/\bdeces\b/g)?.length ?? 0;
  score.birth += low.match(/\bnaissance\b/g)?.length ?? 0;
  const best = (Object.entries(score) as [ActType, number][]).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : undefined;
}

// ------------------------------------------------------------------ the reader
export function readAct(raw: string, forceType?: ActType): Act {
  const text = prepare(raw);
  const low = aligned(text);
  const act: Act = { type: forceType ?? detectType(low), event: {}, persons: [], notes: [] };
  if (!text) return act;

  // the commune of the act
  const com = /\b(?:commune|ville|mairie|maire|municipalite|paroisse)\s+(?:de\s+la\s+|de\s+l'|du\s+|des\s+|de\s+|d')(?=\S)|\bofficier\s+(?:public\s+)?de\s+l'etat\s+civil\s+(?:de\s+la\s+commune\s+)?(?:de\s+|d')(?=\S)/.exec(low);
  if (com) {
    const pa = placeAt(text, com.index + com[0].length);
    act.commune = pa.place;
    // "commune de Lille, département du Nord"
    const dep = /^[^.;]{0,40}?\bdepartement\s+(?:de\s+la\s+|de\s+l'|du\s+|des\s+|de\s+|d')/.exec(low.slice(pa.end));
    if (pa.place && dep && !/,.*,/.test(pa.place)) {
      const d = placeAt(text, pa.end + dep[0].length).place;
      if (d) act.commune = pa.place.replace(/, France$/, '') + ', ' + d;
    }
  }

  // ---- dates
  const dates = findDates(low);
  resolveYears(dates);
  const used = new Set<DateMention>();
  const full = (d: DateMention) => d.y !== undefined && d.m !== undefined && d.d !== undefined;
  // registration date: "L'an …, le …" heading, else "Dressé le …", else the first full date
  let reg: DateMention | undefined;
  const headYear = dates.find((d) => d.yearOnly);
  if (headYear && headYear.start < 80) reg = dates.find((d) => d.start > headYear.start && d.start - headYear.end < 60 && d.m !== undefined && !d.yearOnly);
  if (!reg) {
    const dr = /\b(?:dresse|redige)\s+(?:par\s+nous\s+)?(?:,\s*)?le\s+/.exec(low);
    if (dr) reg = dates.find((d) => d.start >= dr.index && d.start - (dr.index + dr[0].length) < 5 && d.m !== undefined);
  }
  if (!reg) reg = dates.find((d) => full(d) && d.start < 120) ?? dates.find(full);
  if (reg) used.add(reg);
  const regDate = reg && full(reg) ? { y: reg.y!, m: reg.m!, d: reg.d! } : undefined;
  if (reg) act.date = ged(reg);
  // relative dates now that the act date is known
  for (const d of dates) {
    if (!regDate) break;
    if (d.relDay !== undefined) Object.assign(d, addDays(regDate, d.relDay));
    else if (d.relMonth !== undefined && d.d !== undefined) {
      let m = regDate.m + d.relMonth, y = regDate.y;
      if (m < 1) { m = 12; y--; }
      Object.assign(d, { y, m });
    }
  }
  const dateIn = (from: number, to: number, after?: RegExp) => dates.find((d) => !used.has(d) && !d.yearOnly && d.start >= from && d.start < to && d.m !== undefined && (!after || after.test(low.slice(Math.max(from, d.start - 40), d.start))));

  // ---- persons and roles
  const runs = nameRuns(text);
  const persons: ActPerson[] = [];
  let prevEnd = 0;
  let mode: 'none' | 'witness' | 'declarant' | 'parents' = 'none';
  let last: ActPerson | undefined;
  const subject = () => persons.find((p) => p.role === 'subject');
  const focus = () => {
    if (act.type === 'marriage') return [...persons].reverse().find((p) => p.role === 'groom' || p.role === 'bride');
    return subject();
  };
  let declarantIsFather = false;

  // a place, not a person (unless it follows "marié à" / "veuve de")
  const people = runs.filter((r) => {
    const pre = low.slice(Math.max(0, r.start - 45), r.start);
    if (BEFORE_PLACE.test(pre) && !SPOUSE.test(pre)) return false;
    return !(/^\s*\(/.test(low.slice(r.end)) && /\b(?:a|en|au)\s*$/.test(pre));
  });
  for (let ri = 0; ri < people.length; ri++) {
    const r = people[ri];
    const gap = low.slice(prevEnd, r.start);
    const pre = low.slice(Math.max(0, r.start - 45), r.start);
    const words = r.words.map((w) => w.w);
    const nextStart = people[ri + 1]?.start ?? text.length;
    const attr = attributes(text, low, r.end, nextStart, act);
    let role: Role = 'other';
    let of: number | undefined;
    let givenOnly = false;
    let deceased = /\b(?:feue?|feus|defunte?)\s*(?:sieur|dame|monsieur|madame)?\s*$/.test(pre) || attr.deceased;

    if (attr.officer) role = 'officer';
    else if (SPOUSE.test(gap.slice(-60)) || MARRIED_WITH.test(gap)) {
      const tgt = focus() ?? last;
      if (last?.role === 'father' && !/;/.test(gap) && !MARRIED_WITH.test(gap) && !persons.some((x) => x.role === 'mother' && x.of === last!.of)) { role = 'mother'; of = last.of; }
      else { role = 'spouse'; of = tgt?.i; }
      if (WIDOW.test(gap.slice(-50))) deceased = true;
    } else if (PARENT.test(gap.slice(-90))) {
      role = 'father'; mode = 'parents';
      const tgt = act.type === 'birth' ? subject() : focus() ?? last;
      of = tgt?.i;
    } else if (AND_OF.test(gap.slice(-40)) && mode === 'parents' && last) {
      role = last.role === 'father' ? 'mother' : last.role === 'mother' ? 'father' : last.role; of = last.of;
    } else if (GIVEN_NAMES.test(gap.slice(-60)) && act.type !== 'marriage') {
      role = 'subject'; givenOnly = !r.words.some((w) => isCaps(w.w));
    } else if (THAT.test(gap.slice(-30)) && !subject()) {
      role = 'subject';
    } else if (DEATH_OF.test(gap.slice(-50)) || BIRTH_OF.test(gap.slice(-50))) {
      role = 'subject';
    } else if (act.type === 'birth' && subject() && !persons.some((p) => p.role === 'father' && p.of === subject()!.i) && /(?:^|[\s,])(?:de|du|d')\s*$/.test(gap) && gap.length < 80 && !/presence|temoin|declar/.test(gap) && last?.role === 'subject') {
      role = 'father'; of = subject()!.i; mode = 'parents';
    } else if (DECLARANT_IS_FATHER.test(gap) && AND_OF.test(gap.slice(-40))) {
      // "… de lui déclarant et de Jeanne X": the mother; the declarant is the father
      declarantIsFather = true;
      role = 'mother'; mode = 'parents';
    } else {
      // the last formula anchor in the gap decides
      const anchors: [number, string][] = [
        [lastIndex(COMPARED, gap), 'compared'], [lastIndex(WITNESSES, gap), 'witness'], [lastIndex(IS_BORN, gap), 'born'],
        [lastIndex(IS_DEAD, gap), 'dead'], [lastIndex(OTHER_PART, gap), 'otherpart'],
      ];
      const [pos, kind] = anchors.sort((a, b) => b[0] - a[0])[0];
      if (pos >= 0 && kind === 'compared') {
        if (act.type === 'marriage') role = persons.some((p) => p.role === 'groom') ? 'bride' : 'groom';
        else role = 'declarant';
        mode = 'declarant';
      } else if (pos >= 0 && kind === 'witness') { role = 'witness'; mode = 'witness'; }
      else if (pos >= 0 && kind === 'born' && act.type === 'birth' && !subject()) { role = 'subject'; givenOnly = !r.words.some((w) => isCaps(w.w)) && words.every((w) => isGiven(w)); }
      else if (pos >= 0 && kind === 'dead' && act.type === 'death' && !subject()) role = 'subject';
      else if (pos >= 0 && kind === 'otherpart' && act.type === 'marriage') { role = 'bride'; mode = 'none'; }
      else if (act.type === 'marriage' && persons.some((p) => p.role === 'groom') && !persons.some((p) => p.role === 'bride') && (AND.test(gap.slice(-30)) || /;\s*(?:et\s+)?$/.test(gap)) && (/;/.test(gap) || mode === 'parents' || sexOfGiven(words.join(' ')) === 'F' || attr.sex === 'F')) {
        role = 'bride'; mode = 'none';
      } else if (AND.test(gap.slice(-30)) && last && (mode === 'witness' || mode === 'declarant')) role = last.role === 'groom' ? 'bride' : last.role;
      else if (mode === 'witness' && gap.length < 25) role = 'witness';
    }

    const name = splitName(words, givenOnly);
    const sex: Sex = role === 'father' || role === 'groom' ? 'M' : role === 'mother' || role === 'bride' ? 'F'
      : sexOfGiven(name.given) ?? (role === 'spouse' && of !== undefined && persons[of]?.sex !== 'U' ? (persons[of].sex === 'M' ? 'F' : 'M') : attr.sex) ?? 'U';
    if (role === 'father' && (sexOfGiven(name.given) === 'F' || /\b(?:feue|dame|madame|demoiselle|mademoiselle)\s*$/.test(pre))) role = 'mother';
    const p: ActPerson = {
      i: persons.length, role, of, ...name, sex: role === 'mother' ? 'F' : sex, span: [r.start, r.end],
      ...(attr.age !== undefined ? { age: attr.age } : {}),
      ...(attr.occupation ? { occupation: attr.occupation } : {}),
      ...(attr.residence ? { residence: attr.residence } : {}),
      ...(attr.birthPlace ? { birthPlace: attr.birthPlace } : {}),
      ...(deceased ? { deceased: true } : {}),
      ...(attr.relation && (role === 'declarant' || role === 'witness' || role === 'other') ? { relation: attr.relation } : {}),
    };
    // a person's own birth date in their description ("né à Lille le …")
    const bd = dateIn(r.end, attr.end, /\bnee?s?\b[^,;]{0,40}$/);
    if (bd && (role !== 'subject' || act.type !== 'birth')) { p.birthDate = ged(bd); used.add(bd); }
    const dd = dateIn(r.end, attr.end, /\b(?:decedee?|mort|morte)\b[^,;]{0,40}$/);
    if (dd) { p.deathDate = ged(dd); p.deceased = true; used.add(dd); }
    persons.push(p);
    last = p;
    prevEnd = r.end;
    if (role === 'subject' || role === 'groom' || role === 'bride') if (mode === 'parents') mode = 'none';
  }

  // ---- post-processing per act type
  const subj = subject();
  if (act.type === 'birth') {
    if (subj) {
      for (const p of persons) if ((p.role === 'father' || p.role === 'mother') && p.of === undefined) p.of = subj.i;
      if (declarantIsFather && !persons.some((p) => p.role === 'father')) {
        const d = persons.find((p) => p.role === 'declarant');
        if (d) { d.role = 'father'; d.of = subj.i; d.sex = 'M'; }
      }
      const father = persons.find((p) => p.role === 'father' && p.of === subj.i);
      const mother = persons.find((p) => p.role === 'mother' && p.of === subj.i);
      if (!subj.surname) subj.surname = father?.surname || mother?.surname || '';
      const sx = /\bdu\s+sexe\s+(masculin|feminin)/.exec(low);
      if (sx) subj.sex = sx[1] === 'masculin' ? 'M' : 'F';
      else if (/\b(?:est|sont)\s+nee\b|\bune\s+fille\b|\benfant\s+femelle/.test(low)) subj.sex = 'F';
      else if (/\b(?:est)\s+ne\b|\bun\s+(?:fils|garcon)\b|\benfant\s+male/.test(low)) subj.sex = 'M';
      else if (subj.sex === 'U') subj.sex = sexOfGiven(subj.given) ?? 'U';
    } else if (persons.length) act.notes.push({ key: 'The child could not be found: write their given names after “prénoms de”, or the name in capitals.' });
  }
  if (act.type === 'marriage') {
    const g = persons.find((p) => p.role === 'groom'), b = persons.find((p) => p.role === 'bride');
    if (g && b) {
      // parents listed after each spouse belong to that spouse
      for (const p of persons) if ((p.role === 'father' || p.role === 'mother') && p.of === undefined) p.of = p.i > b.i ? b.i : g.i;
    }
    if (!g || !b) act.notes.push({ key: 'Both spouses could not be found: check that the bride follows “et” or “d’une part”.' });
  }
  if (act.type === 'death' && !subj && persons.length) act.notes.push({ key: 'The deceased could not be found: their name usually follows “déclaré que” or “est décédé”.' });
  // an "époux décédés" after the parents: both dead
  for (const p of persons) if (p.role === 'mother' && /^\s*,?[^,]*,?\s*(?:son\s+epoux|ses\s+pere\s+et\s+mere|epoux)\s+decedes\b/.test(low.slice(p.span[1], p.span[1] + 120))) {
    p.deceased = true;
    const f = persons.find((x) => x.role === 'father' && x.of === p.of);
    if (f) f.deceased = true;
  }

  // "…, son épouse, domiciliés à Amiens": both parents
  for (const m of persons) if (m.role === 'mother' && m.residence) {
    const f = persons.find((x) => x.role === 'father' && x.of === m.of);
    if (f && !f.residence && /\b(?:domicilies|demeurant\s+ensemble|demeurants)\b/.test(low.slice(m.span[1], m.span[1] + 200))) f.residence = m.residence;
  }

  // ---- the event
  const kw = act.type === 'birth' ? IS_BORN : act.type === 'death' ? IS_DEAD : null;
  if (act.type === 'marriage') act.event.date = act.date;
  else if (kw) {
    kw.lastIndex = 0;
    const k = kw.exec(low);
    let ev: DateMention | undefined;
    if (k) {
      const after = k.index + k[0].length;
      ev = dates.find((d) => !used.has(d) && !d.yearOnly && d.m !== undefined && d.start >= after - 10 && d.start - after < 160);
      ev ??= [...dates].reverse().find((d) => !d.yearOnly && d.m !== undefined && d.end <= k.index && k.index - d.end < 110 && (!used.has(d) || d === reg));
      const window = low.slice(after, after + 140).split(/[.;]|\b(?:nee?s?|agee?s?|fils|fille|epoux|epouse|veuf|veuve)\b/)[0];
      for (const pm of window.matchAll(/\b(?:a|en|au)\s+/g)) {
        const at = after + pm.index! + pm[0].length;
        if (!/\p{Lu}/u.test(text[at] ?? '')) continue;
        const pa = placeAt(text, at);
        if (pa.place) { act.event.place = pa.place; break; }
      }
    } else {
      // old birth acts: "un enfant … né le vingt-deux de ce mois", "né hier"
      const n = /\bnee?\s+(?:le|hier|d'hier|avant[\s-]hier|d'avant[\s-]hier|aujourd'hui|ce\s+jour|du\s+jour)/.exec(low);
      if (n) ev = dates.find((d) => !used.has(d) && d.start >= n.index && d.start - n.index < 20);
    }
    const own = act.type === 'death' ? subj?.deathDate : undefined;
    if (own) act.event.date = own;
    else if (ev && ev.y !== undefined) {
      // a birth "le vingt décembre" registered on 2 January happened the year before
      if (regDate && ev.m !== undefined && ev.relMonth === undefined && ev.relDay === undefined && !/\d{4}|mil|mille/.test(low.slice(ev.start, ev.end))
        && (ev.m > regDate.m || (ev.m === regDate.m && (ev.d ?? 0) > regDate.d))) ev.y = regDate.y - 1;
      act.event.date = ged(ev);
      used.add(ev);
    } else if (act.date) {
      act.event.date = act.date;
      act.notes.push({ key: act.type === 'birth' ? 'No birth date found: the registration date is used (births were declared within three days).' : 'No date of death found: the registration date is used.' });
    }
    act.event.place ??= act.commune;
  }

  // ---- marginal notes (birth acts)
  if (act.type === 'birth' && subj) {
    const mar = /\b(?:marie|mariee)\s+(?:a|en|au)\s+/.exec(low);
    if (mar) {
      const pa = placeAt(text, mar.index + mar[0].length);
      const md = dates.find((d) => !used.has(d) && d.start >= pa.end && d.start - pa.end < 15);
      const sp = persons.find((p) => p.role === 'spouse' && p.span[0] > mar.index);
      if (sp) sp.of = subj.i;
      act.marriage = { place: pa.place, date: md ? ged(md) : undefined, spouse: sp?.i };
      if (md) used.add(md);
    }
    const dec = /\b(?:decede|decedee)\s+(?:a|en|au)\s+/.exec(low);
    if (dec) {
      const pa = placeAt(text, dec.index + dec[0].length);
      const dd = dates.find((d) => !used.has(d) && d.start >= pa.end && d.start - pa.end < 15);
      act.death = { place: pa.place, date: dd ? ged(dd) : undefined };
      if (dd) used.add(dd);
    }
  }
  if (act.type === 'death' && subj) {
    act.event.place ??= act.commune;
  }

  // the same commune written more or less fully: use the fullest form
  const same = (a?: string) => a?.split(',')[0].trim().toLowerCase();
  const fullest = (pl?: string) => (pl && act.commune && same(pl) === same(act.commune) && act.commune.length > pl.length ? act.commune : pl);
  for (const p of persons) { p.residence = fullest(p.residence); p.birthPlace = fullest(p.birthPlace); if (!p.residence) delete p.residence; if (!p.birthPlace) delete p.birthPlace; }
  act.event.place = fullest(act.event.place);

  act.persons = persons;
  if (!act.type) act.notes.push({ key: 'The kind of act is unclear: choose it above.' });
  return act;
}

// ------------------------------------------------------------------ helpers for consumers
/** Birth-year window implied by an age stated in an act (ages in old acts are approximate). */
export function birthFromAge(age: number, actDate?: string): string | undefined {
  const y = actDate ? +(/\d{4}/.exec(actDate)?.[0] ?? NaN) : NaN;
  if (!Number.isFinite(y)) return undefined;
  const slack = age < 25 ? 0 : age < 50 ? 1 : 2;
  return `BET ${y - age - 1 - slack} AND ${y - age + slack}`;
}

export const parentsOf = (act: Act, i: number) => ({
  father: act.persons.find((p) => p.role === 'father' && p.of === i),
  mother: act.persons.find((p) => p.role === 'mother' && p.of === i),
});
export const spousesOf = (act: Act, i: number) => act.persons.filter((p) => p.role === 'spouse' && p.of === i)
  .concat(act.type === 'marriage' ? act.persons.filter((p) => (p.role === 'groom' || p.role === 'bride') && p.i !== i && (act.persons[i]?.role === 'groom' || act.persons[i]?.role === 'bride')) : []);
/** The people an act is about: the child, the deceased, or both spouses. */
export const principals = (act: Act) => act.persons.filter((p) => p.role === 'subject' || p.role === 'groom' || p.role === 'bride');
