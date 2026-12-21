/**
 * Images of the documents themselves, shown inside the app.
 *
 * Displaying an image needs no CORS (an <img> may load any public picture);
 * only the lists of pages are fetched as data:
 *  - Léonore (Archives nationales): every digitised Legion of Honour file,
 *    page by page, from the base's own JSON API (through the relay, as it
 *    sends no CORS headers). These files usually hold a certified copy of
 *    the birth act, and often the marriage or death act.
 *  - IIIF: the international standard for archive images. Any register a
 *    departmental archive (or Gallica, or a foreign archive) publishes as a
 *    IIIF manifest opens here, with the page where a date should be.
 *  - The user's own photos or screenshots of an act, kept on this device.
 */
import { dateRange } from '../model/dates';
import { getJson } from './net';
import { frDate, leonorePlace, nameCase } from './providers/frdata';

export interface DocPage { src: string; thumb?: string; label?: string }
export interface DocSet { title: string; pages: DocPage[]; url?: string; provider?: string; facts?: { label: string; value: string; date?: boolean }[] }

/* ── Léonore ─────────────────────────────────────────────────────────── */

const LEONORE = 'https://www.leonore.archives-nationales.culture.gouv.fr';
interface LeonoreNotice {
  nom?: string; prenom?: string; dateNaissance?: string; dateDeces?: string; lieuNaissance?: string; lieuDeces?: string;
  occupation?: string; sitFam?: string | null; coteDossier?: string; images?: string[]; urlWikidata?: string;
}

export const leonoreId = (ref: string) => ref.match(/^(?:frdata:)?leonore:(\d+)$/)?.[1];

/** Pages and extra facts of one Legion of Honour file. */
export function leonorePages(n: LeonoreNotice, id: string): DocSet {
  const clean = (s?: string | null) => s?.replace(/\s*\[source [^\]]*\]\s*/gi, '').replace(/\s+/g, ' ').trim() || undefined;
  const facts: NonNullable<DocSet['facts']> = [
    ['Birth', frDate(n.dateNaissance), true],
    ['Death', frDate(n.dateDeces), true],
    ['Birthplace', leonorePlace(n.lieuNaissance)],
    ['Place of death', clean(n.lieuDeces)],
    ['Occupation', clean(n.occupation)],
    ['Family situation', clean(n.sitFam)],
    ['Reference', n.coteDossier],
  ].filter((x): x is [string, string, boolean?] => !!x[1]).map(([label, value, date]) => ({ label, value, ...(date ? { date } : {}) }));
  return {
    title: [n.prenom, nameCase(n.nom ?? '')].filter(Boolean).join(' ') || `Léonore ${id}`,
    url: `${LEONORE}/ui/notice/${id}`,
    provider: 'Léonore (Archives nationales)',
    pages: (n.images ?? []).map((p, i) => ({ src: LEONORE + p, label: String(i + 1) })),
    facts,
  };
}

export async function leonoreDossier(id: string, signal?: AbortSignal): Promise<DocSet> {
  const res = await getJson<{ data?: LeonoreNotice }>(`${LEONORE}/api/v1/notice?id=${encodeURIComponent(id)}`, { signal, useProxy: true, timeout: 30000 });
  return leonorePages(res.data ?? {}, id);
}

/* ── IIIF ────────────────────────────────────────────────────────────── */

type J = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const idOf = (o: unknown) => (o && typeof o === 'object' ? str((o as J).id) ?? str((o as J)['@id']) : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v ? [v] : []);

/** A IIIF label in any version: "x", {"fr": ["x"]}, [{"@value": "x"}]. */
export function iiifLabel(l: unknown): string | undefined {
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return iiifLabel(l[0]);
  if (l && typeof l === 'object') {
    const o = l as J;
    if (o['@value']) return str(o['@value']);
    const v = o.fr ?? o.none ?? o.en ?? Object.values(o)[0];
    return iiifLabel(v);
  }
  return undefined;
}

/** Image URL of a canvas at a given size, through its Image API service when there is one. */
function canvasImage(service: string | undefined, direct: string | undefined, size: string): string | undefined {
  if (service) return `${service.replace(/\/info\.json$/, '').replace(/\/$/, '')}/full/${size}/0/default.jpg`;
  return direct;
}

/** Pages of a IIIF Presentation manifest (version 2 or 3). */
export function iiifPages(m: J): DocSet {
  const pages: DocPage[] = [];
  const add = (canvas: J, body: unknown) => {
    const b = (body ?? {}) as J;
    const service = idOf(arr(b.service)[0]);
    const direct = idOf(b);
    const src = canvasImage(service, direct, '!2400,2400');
    if (src) pages.push({ src, thumb: canvasImage(service, direct, '!240,240'), label: iiifLabel(canvas.label) });
  };
  // v3: items[] canvases → items[] annotation pages → items[] annotations → body
  for (const c of arr(m.items) as J[]) {
    const anno = (arr((arr(c.items)[0] as J | undefined)?.items)[0] ?? {}) as J;
    add(c, arr(anno.body)[0]);
  }
  // v2: sequences[0].canvases[] → images[0].resource
  if (!pages.length) for (const c of arr((arr(m.sequences)[0] as J | undefined)?.canvases) as J[]) add(c, ((arr(c.images)[0] ?? {}) as J).resource);
  return { title: iiifLabel(m.label) ?? 'IIIF', pages, url: idOf(m) };
}

export async function iiifManifest(url: string, signal?: AbortSignal): Promise<DocSet> {
  const m = await getJson<J>(url, { signal, timeout: 30000 });
  const set = iiifPages(m);
  return { ...set, url: set.url ?? url };
}

/** Does this link look like a IIIF manifest (rather than a picture)? */
export const isManifestUrl = (u: string) => /manifest(\.json)?(\?|$)|\/iiif\/.*\/manifest|iiif.*\.json(\?|$)/i.test(u);
export const isImageUrl = (u: string) => /\.(jpe?g|png|gif|webp|tiff?)(\?|$)|\/full\/[^/]+\/\d+\/default\./i.test(u);

/**
 * Registers are written day by day, so the act of a date sits roughly as far
 * into the register as the date is into its period. Returns the page index
 * (0-based) to open first, from the register's years (or the first and last
 * dates the user read on it) and the date sought.
 */
export function estimatePage(pageCount: number, from: number, to: number, date: string | undefined, skip = { start: 1, end: 1 }): number | undefined {
  const r = dateRange(date);
  if (!r || pageCount < 3 || !(to >= from)) return undefined;
  const span = Math.max(to + 1 - from, 1e-6);
  const frac = Math.min(1, Math.max(0, (r.mid - from) / span));
  const first = Math.min(skip.start, pageCount - 1), last = Math.max(first, pageCount - 1 - skip.end);
  return Math.round(first + frac * (last - first));
}

/** A page whose date the user read, as a fractional year. */
export interface Anchor { page: number; t: number }

/**
 * Interpolation search in a register: between the two read pages that
 * bracket the date sought, the act should be proportionally as far as the
 * date is between theirs. Each reading the user adds narrows the gap, so a
 * 400-page register is usually found in two or three looks.
 */
export function refinePage(anchors: Anchor[], target: number, pageCount: number): number | undefined {
  const a = [...anchors].filter((x) => x.page >= 0 && x.page < pageCount).sort((x, y) => x.page - y.page);
  if (!a.length) return undefined;
  const clamp = (p: number) => Math.min(pageCount - 1, Math.max(0, Math.round(p)));
  // the last page read at or before the date, and the first page read at or after it, further on
  const below = a.filter((x) => x.t <= target);
  const lo = below[below.length - 1];
  const hi = a.find((x) => x.t >= target && (!lo || x.page > lo.page));
  if (!lo) return clamp(a[0].page);
  if (!hi) return clamp(lo.page === a[a.length - 1].page ? lo.page : a[a.length - 1].page);
  if (hi.t === lo.t) return clamp(lo.page);
  return clamp(lo.page + ((target - lo.t) / (hi.t - lo.t)) * (hi.page - lo.page));
}

/** Fractional year of a date ("12 MAY 1846" → 1846.36). */
export const yearOf = (date: string | undefined) => dateRange(date)?.mid;

/* ── Photos kept on this device ──────────────────────────────────────── */

const DB = 'roots-media';
let dbp: Promise<IDBDatabase> | null = null;
const open = () => (dbp ??= new Promise((resolve, reject) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('img');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
}));
const urls = new Map<string, string>();

/** Store a picture (scaled to at most 2400 px, JPEG) and return its "media:" reference. */
export async function saveLocalImage(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.85));
  const id = `media:${crypto.randomUUID()}`;
  const db = await open();
  const tx = db.transaction('img', 'readwrite');
  tx.objectStore('img').put(blob, id);
  await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  urls.set(id, URL.createObjectURL(blob));
  return id;
}

/** A displayable URL for a page source ("media:…" references are read from this device). */
export async function resolveSrc(src: string): Promise<string | undefined> {
  if (!src.startsWith('media:')) return src;
  const hit = urls.get(src);
  if (hit) return hit;
  try {
    const db = await open();
    const blob = await new Promise<Blob | undefined>((res, rej) => { const r = db.transaction('img').objectStore('img').get(src); r.onsuccess = () => res(r.result as Blob | undefined); r.onerror = () => rej(r.error); });
    if (!blob) return undefined;
    const u = URL.createObjectURL(blob);
    urls.set(src, u);
    return u;
  } catch { return undefined; }
}
