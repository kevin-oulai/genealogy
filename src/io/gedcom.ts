/**
 * GEDCOM import/export.
 *
 * Import accepts GEDCOM 5.5 / 5.5.1 / 7.0 (UTF-8, UTF-16 and ANSI decoded
 * by the caller; ANSEL is rare and decoded as Latin-1 best-effort), with
 * CONC/CONT continuation, FAMC/PEDI child relations and the common events.
 * Unsupported records are skipped and reported. Export writes GEDCOM 5.5.1
 * (the most widely supported version) in UTF-8.
 */
import { normalizeDate } from '../model/dates';
import type { ChildRelation, Family, Person, Sex, Source, TreeData } from '../model/types';
import { emptyTree, uid } from '../model/types';

interface Node { level: number; xref?: string; tag: string; value: string; children: Node[] }

export function parseLines(text: string): Node[] {
  const roots: Node[] = [];
  const stack: Node[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  for (const raw of lines) {
    const line = raw.replace(/^\s+/, '');
    if (!line) continue;
    const m = line.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?:\s(.*))?$/);
    if (!m) continue;
    const node: Node = { level: +m[1], xref: m[2], tag: m[3].toUpperCase(), value: m[4] ?? '', children: [] };
    if (node.tag === 'CONC' || node.tag === 'CONT') {
      const parent = stack[node.level - 1];
      if (parent) parent.value += (node.tag === 'CONT' ? '\n' : '') + node.value;
      continue;
    }
    stack.length = node.level;
    if (node.level === 0) roots.push(node);
    else stack[node.level - 1]?.children.push(node);
    stack[node.level] = node;
  }
  return roots;
}

const child = (n: Node, tag: string) => n.children.find((c) => c.tag === tag);
const children = (n: Node, tag: string) => n.children.filter((c) => c.tag === tag);
const val = (n: Node | undefined) => n?.value.trim() ?? '';

export interface ImportResult { tree: TreeData; stats: { persons: number; families: number; skipped: string[] } }

export function importGedcom(text: string): ImportResult {
  const roots = parseLines(text);
  const tree = emptyTree();
  const idMap = new Map<string, string>();
  const skipped = new Set<string>();
  const notes = new Map<string, string>();
  for (const r of roots) if (r.tag === 'NOTE' && r.xref) notes.set(r.xref, r.value);
  const noteText = (n: Node) => (/^@.+@$/.test(n.value.trim()) ? notes.get(n.value.trim()) ?? '' : n.value);
  const sourceRecs = new Map<string, Node>();
  for (const r of roots) if (r.tag === 'SOUR' && r.xref) sourceRecs.set(r.xref, r);
  /** A citation: pointer to a SOUR record (TITL, PUBL/AUTH) or inline text, with PAGE (URL or locator) and NOTE. */
  const citation = (n: Node): Source | null => {
    const rec = /^@.+@$/.test(n.value.trim()) ? sourceRecs.get(n.value.trim()) : undefined;
    const title = rec ? val(child(rec, 'TITL')) || val(child(rec, 'ABBR')) : n.value.trim();
    const page = val(child(n, 'PAGE'));
    const www = val(child(n, 'WWW')) || val(child(n, '_LINK')) || (rec ? val(child(rec, 'WWW')) : '');
    const s: Source = { title: title || page || 'Source' };
    const url = www || (/^https?:\/\//i.test(page) ? page : '');
    if (url) s.url = url;
    if (page && page !== url) s.ref = page;
    const prov = rec ? val(child(rec, 'PUBL')) || val(child(rec, 'AUTH')) : '';
    if (prov) s.provider = prov;
    const note = children(n, 'NOTE').map(noteText).filter(Boolean).join('\n');
    if (note) s.note = note;
    const images = children(n, 'OBJE').map((o) => val(child(o, 'FILE'))).filter((f) => /^https?:\/\//i.test(f));
    if (images.length) s.images = images;
    return title || page || url ? s : null;
  };

  const event = (n: Node | undefined) => {
    if (!n) return undefined;
    const date = normalizeDate(val(child(n, 'DATE')).replace(/^@#D\w+@\s*/, '')); // strip calendar escapes
    const place = val(child(n, 'PLAC')) || undefined;
    if (!date && !place) return n.value.trim().toUpperCase() === 'Y' ? {} : undefined;
    return { date, place };
  };
  const pediMap: [string, string, ChildRelation][] = [];

  for (const r of roots) {
    if (r.tag !== 'INDI' || !r.xref) continue;
    const id = uid('I');
    idMap.set(r.xref, id);
    const nameNode = child(r, 'NAME');
    let given = val(child(nameNode ?? r, 'GIVN')), surname = val(child(nameNode ?? r, 'SURN'));
    if (nameNode && (!given || !surname)) {
      const m = nameNode.value.match(/^([^/]*)\/([^/]*)\/?\s*(.*)$/);
      if (m) {
        given ||= (m[1] + ' ' + m[3]).trim().replace(/\s+/g, ' ');
        surname ||= m[2].trim();
      } else given ||= nameNode.value.trim();
    }
    const sexV = val(child(r, 'SEX')).toUpperCase();
    const sex: Sex = sexV === 'M' || sexV === 'F' || sexV === 'X' ? sexV : 'U';
    const p: Person = { id, given, surname, sex };
    p.birth = event(child(r, 'BIRT')) ?? event(child(r, 'CHR')) ?? event(child(r, 'BAPM'));
    const death = event(child(r, 'DEAT')) ?? event(child(r, 'BURI'));
    if (death) {
      if (death.date || death.place) p.death = death;
      else p.deceased = true;
    }
    if (!p.birth) delete p.birth;
    const occu = val(child(r, 'OCCU'));
    if (occu) p.occupation = occu;
    const ns = children(r, 'NOTE').map(noteText).filter(Boolean);
    if (ns.length) p.notes = ns.join('\n\n');
    const srcs = children(r, 'SOUR').map(citation).filter((s): s is Source => !!s);
    if (srcs.length) p.sources = srcs;
    for (const c of r.children) if (!['NAME', 'SEX', 'BIRT', 'CHR', 'BAPM', 'DEAT', 'BURI', 'OCCU', 'NOTE', 'SOUR', 'FAMS', 'FAMC', 'CHAN', '_UID', 'UID', 'RIN', 'RFN'].includes(c.tag)) skipped.add(`INDI.${c.tag}`);
    for (const fc of children(r, 'FAMC')) {
      const pedi = val(child(fc, 'PEDI')).toLowerCase();
      if (pedi === 'adopted' || pedi === 'foster') pediMap.push([fc.value.trim(), id, pedi]);
    }
    tree.persons[id] = p;
  }

  for (const r of roots) {
    if (r.tag !== 'FAM') continue;
    const partners = [...children(r, 'HUSB'), ...children(r, 'WIFE')].map((n) => idMap.get(n.value.trim())).filter((x): x is string => !!x);
    const kids = children(r, 'CHIL').map((n) => idMap.get(n.value.trim())).filter((x): x is string => !!x);
    if (partners.length + kids.length === 0) continue;
    const f: Family = { id: uid('F'), partners: [...new Set(partners)].slice(0, 2), children: [...new Set(kids)] };
    const marr = event(child(r, 'MARR'));
    if (marr) { f.marriage = marr.date || marr.place ? marr : undefined; f.type = 'married'; }
    if (!f.marriage) delete f.marriage;
    if (child(r, 'DIV')) f.type = 'divorced';
    for (const [famX, pid, rel] of pediMap) if (famX === r.xref && f.children.includes(pid)) (f.childRel ??= {})[pid] = rel;
    for (const c of children(r, 'CHIL')) {
      const rel = val(child(c, '_FREL')).toLowerCase() || val(child(c, '_MREL')).toLowerCase();
      const pid = idMap.get(c.value.trim());
      if (pid && (rel === 'adopted' || rel === 'foster' || rel === 'step')) (f.childRel ??= {})[pid] = rel;
    }
    tree.families[f.id] = f;
  }
  for (const r of roots) if (!['HEAD', 'TRLR', 'INDI', 'FAM', 'NOTE', 'SUBM', 'SOUR'].includes(r.tag)) skipped.add(r.tag);
  tree.homeId = Object.keys(tree.persons)[0];
  return { tree, stats: { persons: Object.keys(tree.persons).length, families: Object.keys(tree.families).length, skipped: [...skipped] } };
}

/** Decode a GEDCOM file's bytes, honouring BOMs and the CHAR header. */
export function decodeGedcom(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 4000));
  const charset = head.match(/1\s+CHAR\s+(\S+)/i)?.[1]?.toUpperCase();
  if (charset && /ANSI|ANSEL|IBM|ASCII|WINDOWS|LATIN/.test(charset)) {
    // Try UTF-8 first: many "ANSI" files are actually UTF-8.
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

// ---------------------------------------------------------------- export

function wrap(level: number, tag: string, value: string, out: string[]) {
  const lines = value.split(/\r\n|\r|\n/);
  lines.forEach((line, i) => {
    const t = i === 0 ? tag : 'CONT';
    const lv = i === 0 ? level : level + 1;
    let rest = line;
    let first = true;
    // keep lines under ~240 chars using CONC
    while (first || rest.length) {
      const chunk = rest.slice(0, 200);
      rest = rest.slice(200);
      out.push(`${first ? lv : level + 1} ${first ? t : 'CONC'}${chunk ? ' ' + chunk : ''}`);
      first = false;
    }
  });
}

export function exportGedcom(t: TreeData, treeName = 'Family tree'): string {
  const out: string[] = [];
  const x = new Map<string, string>();
  let i = 1, j = 1;
  for (const id of Object.keys(t.persons)) x.set(id, `@I${i++}@`);
  for (const id of Object.keys(t.families)) x.set(id, `@F${j++}@`);
  // one SOUR record per distinct (title, provider); citations point to it
  const srcX = new Map<string, { x: string; s: Source }>();
  for (const p of Object.values(t.persons)) for (const s of p.sources ?? []) {
    const k = `${s.title}\u0000${s.provider ?? ''}`;
    if (!srcX.has(k)) srcX.set(k, { x: `@S${srcX.size + 1}@`, s });
  }
  out.push('0 HEAD', '1 SOUR ROOTS', '2 NAME Roots Family Tree Maker', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8');
  out.push(`1 DATE ${new Date().toUTCString().slice(5, 16).toUpperCase()}`);
  out.push(`1 FILE ${treeName.replace(/[^\w .-]/g, '')}.ged`, '1 SUBM @U1@', '0 @U1@ SUBM', '1 NAME Roots user');
  const ev = (lv: number, tag: string, e?: { date?: string; place?: string }, flag = false) => {
    if (!e && !flag) return;
    if (!e?.date && !e?.place) { out.push(`${lv} ${tag} Y`); return; }
    out.push(`${lv} ${tag}`);
    if (e.date) out.push(`${lv + 1} DATE ${e.date}`);
    if (e.place) out.push(`${lv + 1} PLAC ${e.place}`);
  };
  for (const p of Object.values(t.persons)) {
    out.push(`0 ${x.get(p.id)} INDI`);
    out.push(`1 NAME ${p.given} /${p.surname}/`.replace(/\s+\//, ' /').trim());
    if (p.given) out.push(`2 GIVN ${p.given}`);
    if (p.surname) out.push(`2 SURN ${p.surname}`);
    out.push(`1 SEX ${p.sex === 'X' ? 'U' : p.sex}`);
    ev(1, 'BIRT', p.birth);
    ev(1, 'DEAT', p.death, !!p.deceased);
    if (p.occupation) out.push(`1 OCCU ${p.occupation}`);
    if (p.notes) wrap(1, 'NOTE', p.notes, out);
    for (const s of p.sources ?? []) {
      out.push(`1 SOUR ${srcX.get(`${s.title}\u0000${s.provider ?? ''}`)!.x}`);
      if (s.url || s.ref) out.push(`2 PAGE ${s.url ?? s.ref}`);
      if (s.url && s.ref && s.ref !== s.url) out.push(`2 NOTE ${s.ref}`);
      if (s.note) wrap(2, 'NOTE', s.note, out);
      // pictures kept on this device cannot travel in a GEDCOM file; links can
      for (const img of (s.images ?? []).filter((u) => /^https?:\/\//i.test(u))) out.push('2 OBJE', `3 FILE ${img}`, `4 FORM ${(/\.(png|gif|tiff?)(\?|$)/i.exec(img)?.[1] ?? 'jpg').toLowerCase()}`);
    }
    for (const f of Object.values(t.families)) {
      if (f.children.includes(p.id)) {
        out.push(`1 FAMC ${x.get(f.id)}`);
        const rel = f.childRel?.[p.id];
        if (rel === 'adopted' || rel === 'foster') out.push(`2 PEDI ${rel}`);
      }
      if (f.partners.includes(p.id)) out.push(`1 FAMS ${x.get(f.id)}`);
    }
  }
  for (const f of Object.values(t.families)) {
    out.push(`0 ${x.get(f.id)} FAM`);
    const ps = f.partners.map((id) => t.persons[id]).filter(Boolean);
    // HUSB/WIFE by sex where possible (5.5.1 has no neutral partner tag)
    const sorted = [...ps].sort((a, b) => (a.sex === 'F' ? 1 : 0) - (b.sex === 'F' ? 1 : 0));
    sorted.forEach((p, k) => {
      const tag = sorted.length === 2 ? (k === 0 ? 'HUSB' : 'WIFE') : p.sex === 'F' ? 'WIFE' : 'HUSB';
      out.push(`1 ${tag} ${x.get(p.id)}`);
    });
    if (f.type === 'married' || f.marriage) ev(1, 'MARR', f.marriage, true);
    if (f.type === 'divorced') out.push('1 DIV Y');
    for (const c of f.children) out.push(`1 CHIL ${x.get(c)}`);
  }
  for (const { x: sx, s } of srcX.values()) {
    out.push(`0 ${sx} SOUR`);
    wrap(1, 'TITL', s.title, out);
    if (s.provider) out.push(`1 PUBL ${s.provider}`);
  }
  out.push('0 TRLR');
  return out.join('\n') + '\n';
}
