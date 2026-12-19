import { ProviderError } from './types';

/**
 * Fetch helper for third-party genealogy APIs: timeout, abort, a small
 * session cache (APIs ask clients to cache), and an optional CORS proxy
 * prefix (e.g. a Supabase Edge Function) for sources that do not send CORS
 * headers.
 */
const cache = new Map<string, { at: number; data: unknown }>();
const TTL = 6 * 3600_000;
// Build-time default (VITE_CORS_PROXY), overridable per browser.
const envProxy: string = (import.meta.env?.VITE_CORS_PROXY as string | undefined) ?? '';
let proxy = envProxy;
try { proxy = localStorage.getItem('roots:proxy') ?? envProxy; } catch { /* ignore */ }
export const setProxy = (p: string) => {
  proxy = p.trim();
  try { if (proxy) localStorage.setItem('roots:proxy', proxy); else localStorage.removeItem('roots:proxy'); } catch { /* ignore */ }
  if (!proxy) proxy = envProxy;
};
export const getProxy = () => proxy;
/** Proxy URL for a target: `…/cors-proxy` → `…/cors-proxy?url=<target>`; a prefix ending in `=` or `/` is used as is. */
export const proxied = (base: string, url: string) =>
  /[=/]$/.test(base) ? base + encodeURIComponent(url) : `${base}${base.includes('?') ? '&' : '?'}url=${encodeURIComponent(url)}`;

export async function getJson<T>(url: string, opts: { signal?: AbortSignal; body?: URLSearchParams; timeout?: number; headers?: Record<string, string>; useProxy?: boolean } = {}): Promise<T> {
  const key = url + (opts.body ? '?' + opts.body.toString() : '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data as T;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? 20000);
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  const target = opts.useProxy && proxy ? proxied(proxy, url) : url;
  let res: Response;
  try {
    res = await fetch(target, { method: opts.body ? 'POST' : 'GET', body: opts.body, signal: ctrl.signal, headers: opts.headers });
  } catch (e) {
    if (ctrl.signal.aborted && !opts.signal?.aborted) throw new ProviderError('The source took too long to answer.', 'network');
    if (opts.signal?.aborted) throw e;
    // fetch() rejects with TypeError for both offline and CORS refusals
    throw new ProviderError(navigator.onLine === false ? 'You are offline.' : 'The source could not be reached (network or browser security restriction).', navigator.onLine === false ? 'network' : 'cors');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new ProviderError(`The source answered with an error (${res.status}).`, 'http');
  let data: T;
  try { data = await res.json(); } catch { throw new ProviderError('The source returned an unexpected answer.', 'parse'); }
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return data;
}

/** Run async tasks with a concurrency limit. */
export async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}
