/**
 * Geography for record linkage.
 *
 * Place strings in genealogy are messy ("Paris 14e", "St-Girons (09)",
 * "Thiès, Sénégal", a parish name…), so comparing words is a weak signal.
 * Turning places into coordinates lets the matcher reason about distance:
 * two neighbouring villages agree far better than two towns that happen to
 * share a word.
 *
 * Coordinates come from three places, cheapest first:
 *  1. a persistent cache (localStorage), shared by every search;
 *  2. sources that already return them (the INSEE death index geocodes every
 *     commune; Wikidata places carry P625) — "seeded" into the cache for free;
 *  3. OpenStreetMap Nominatim, strictly rate-limited to 1 request/second as
 *     its usage policy requires, with a fallback to the broader part of the
 *     place string when the exact one is unknown (marked approximate).
 */
import { fold } from './text';

export interface GeoPoint {
  lat: number;
  lon: number;
  /** ISO 3166-1 alpha-2, lower case. */
  cc?: string;
  /** First-level region (US state, French région…), as Nominatim names it. */
  region?: string;
  /** French département code ("59", "2A", "974") when known. */
  dept?: string;
  /** Resolved from a broader part of the place string: treat distances loosely. */
  approx?: boolean;
}

const LS = 'roots:geo';
const MAX = 3000;
const cache = new Map<string, GeoPoint | null>();
let loaded = false;
let lang = 'en';
export const setGeoLanguage = (l: string) => { lang = l; };

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(LS) ?? '{}') as Record<string, GeoPoint | null>;
    for (const [k, v] of Object.entries(raw)) cache.set(k, v);
  } catch { /* no storage */ }
}
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const entries = [...cache.entries()].slice(-MAX);
      localStorage.setItem(LS, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* quota or no storage */ }
  }, 300);
}

/** Cache key: folded, punctuation-insensitive, without postcodes/department numbers. */
export const placeKey = (place: string) => fold(place.replace(/\(\s*\d{1,3}\s*\)|\b\d{4,5}\b/g, ' ')).replace(/\s+/g, ' ').trim();

/** Cached coordinates for a place, if known (synchronous: used while scoring). */
export function peekGeo(place?: string): GeoPoint | undefined {
  if (!place) return undefined;
  load();
  return cache.get(placeKey(place)) ?? undefined;
}
export const isGeoKnown = (place: string) => { load(); return cache.has(placeKey(place)); };

/** Record coordinates a source gave us (never overrides a precise entry with an approximate one). */
export function seedGeo(place: string | undefined, p: GeoPoint) {
  if (!place || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
  load();
  const k = placeKey(place);
  const old = cache.get(k);
  if (old && !old.approx) return;
  cache.set(k, p);
  save();
}

// ------------------------------------------------------------------ distance
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ------------------------------------------------------------------ Nominatim
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
let chain: Promise<unknown> = Promise.resolve();
let last = 0;
/** Serialise requests ≥ 1.1 s apart (Nominatim policy: max 1/s). */
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    return fn();
  });
  chain = run.catch(() => undefined);
  return run;
}

interface NomHit { lat: string; lon: string; address?: { country_code?: string; state?: string; region?: string; 'ISO3166-2-lvl6'?: string } }
async function nominatim(q: string, signal?: AbortSignal): Promise<GeoPoint | null> {
  const url = `${NOMINATIM}?format=jsonv2&limit=1&addressdetails=1&accept-language=${lang}&q=${encodeURIComponent(q)}`;
  const res = await throttled(() => (signal?.aborted ? Promise.reject(new DOMException('aborted', 'AbortError')) : fetch(url, { signal })));
  if (!res.ok) throw new Error(`geocoder ${res.status}`);
  const hits = (await res.json()) as NomHit[];
  const h = hits[0];
  if (!h) return null;
  const g: GeoPoint = { lat: +h.lat, lon: +h.lon, cc: h.address?.country_code, region: h.address?.state ?? h.address?.region };
  const d = /^FR-(\w{2,3})$/.exec(h.address?.['ISO3166-2-lvl6'] ?? '');
  if (d) g.dept = d[1];
  return g;
}

const inflight = new Map<string, Promise<GeoPoint | null>>();
/**
 * Geocode a free-text place. Unknown places are cached as `null` so they are
 * never asked twice. When the full string is unknown the broader part
 * ("X, Ariège, France" → "Ariège, France") is tried and marked approximate.
 */
export function geocode(place: string, signal?: AbortSignal): Promise<GeoPoint | null> {
  load();
  const k = placeKey(place);
  if (!k) return Promise.resolve(null);
  if (cache.has(k)) return Promise.resolve(cache.get(k) ?? null);
  const pending = inflight.get(k);
  if (pending) return pending;
  const p = (async () => {
    const clean = place.replace(/\(\s*\d{1,3}\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
    let hit = await nominatim(clean, signal);
    if (!hit) {
      const parts = clean.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1) {
        const broad = await nominatim(parts.slice(1).join(', '), signal);
        if (broad) hit = { ...broad, approx: true };
      }
    }
    cache.set(k, hit);
    save();
    return hit;
  })().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

/**
 * Geocode the places that are not known yet, best first, within a budget.
 * Resolves when done (or aborted); `onEach` fires after every new answer so
 * callers can re-score progressively.
 */
export async function geocodeMany(places: string[], budget: number, signal?: AbortSignal, onEach?: () => void): Promise<number> {
  load();
  const todo = [...new Map(places.filter(Boolean).map((p) => [placeKey(p), p])).entries()]
    .filter(([k]) => k && !cache.has(k)).slice(0, budget).map(([, p]) => p);
  let n = 0;
  for (const p of todo) {
    if (signal?.aborted) break;
    try { await geocode(p, signal); n++; onEach?.(); } catch { if (signal?.aborted) break; }
  }
  return n;
}

// ------------------------------------------------------------------ countries
/** Country names (several languages) and US states → ISO code, for when no geocode is available. */
const COUNTRY_WORDS: Record<string, string> = {};
const add = (cc: string, words: string) => words.split('|').forEach((w) => { COUNTRY_WORDS[fold(w)] = cc; });
add('fr', 'france|frankreich|francia|frankrijk|fr');
add('be', 'belgique|belgium|belgie|belgië|belgien|bélgica|belgica');
add('nl', 'nederland|netherlands|pays-bas|niederlande|holland|países bajos|paises bajos');
add('lu', 'luxembourg|luxemburg|luxemburgo');
add('de', 'deutschland|germany|allemagne|alemania|preussen|preußen|prussia|prusse|bayern|bavaria|baden|württemberg|wurttemberg|sachsen|saxony|hessen');
add('ch', 'suisse|schweiz|switzerland|svizzera|suiza');
add('it', 'italia|italy|italie|italien');
add('es', 'españa|espana|spain|espagne|spanien');
add('pt', 'portugal');
add('gb', 'england|angleterre|inglaterra|wales|united kingdom|uk|great britain|royaume-uni|reino unido|großbritannien|grossbritannien');
add('gb-sct', 'scotland|écosse|ecosse|escocia|schottland');
add('ie', 'ireland|irlande|irlanda|irland|eire');
add('us', 'usa|united states|united states of america|états-unis|etats-unis|estados unidos|vereinigte staaten|us');
add('ca', 'canada|kanada|québec|quebec|ontario|nova scotia|new brunswick|nouveau-brunswick|manitoba');
add('sn', 'sénégal|senegal');
add('dz', 'algérie|algerie|algeria|algerien');
add('ma', 'maroc|morocco|marruecos|marokko');
add('pl', 'polska|poland|pologne|polen|polonia');
add('at', 'österreich|osterreich|austria|autriche');
const US_STATES = 'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia';
const US_ABBR = 'al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc';
const STATE_BY_ABBR = Object.fromEntries(US_ABBR.split('|').map((a, i) => [a, US_STATES.split('|')[i]]));
for (const s of US_STATES.split('|')) COUNTRY_WORDS[s] = 'us';

/** Country of a place: from its geocode, else from its last comma-separated part. */
export function countryOf(place?: string): string | undefined {
  if (!place) return undefined;
  const parts = place.split(',').map((s) => fold(s)).filter(Boolean);
  // explicit words win over geocodes for UK nations (Nominatim says "gb" for all)
  for (let i = parts.length - 1; i >= 0; i--) {
    const w = parts[i];
    if (COUNTRY_WORDS[w] === 'gb-sct') return 'gb-sct';
    if (i === parts.length - 1 && w.length === 2 && STATE_BY_ABBR[w] && parts.length > 1 && w !== 'ca' && w !== 'de' && w !== 'in') return 'us';
  }
  const g = peekGeo(place);
  if (g?.cc) return g.cc === 'gb' && g.region === 'Scotland' ? 'gb-sct' : g.cc;
  for (let i = parts.length - 1; i >= 0; i--) if (COUNTRY_WORDS[parts[i]]) return COUNTRY_WORDS[parts[i]];
  return undefined;
}

/** US state of a place (for newspaper filtering), lower case. */
export function usStateOf(place?: string): string | undefined {
  if (!place) return undefined;
  const parts = place.split(',').map((s) => fold(s)).filter(Boolean);
  for (const w of parts.reverse()) {
    if (US_STATES.split('|').includes(w)) return w;
    if (STATE_BY_ABBR[w] && w !== 'ca' && w !== 'de' && w !== 'in') return STATE_BY_ABBR[w];
  }
  const g = peekGeo(place);
  if (g?.cc === 'us' && g.region) return fold(g.region);
  return undefined;
}

/** Test hook. */
export function _resetGeo() { cache.clear(); loaded = true; }
