import { ProviderError } from './types';

/**
 * Fetch helper for third-party genealogy APIs: timeout, abort, a small
 * session cache (APIs ask clients to cache), and an optional CORS proxy
 * prefix (e.g. a Supabase Edge Function) for sources that do not send CORS
 * headers.
 */
const cache = new Map<string, { at: number; data: unknown }>();
const TTL = 6 * 3600_000;
let proxy = '';
try { proxy = localStorage.getItem('roots:proxy') ?? ''; } catch { /* ignore */ }
export const setProxy = (p: string) => { proxy = p; try { localStorage.setItem('roots:proxy', p); } catch { /* ignore */ } };
export const getProxy = () => proxy;

export async function getJson<T>(url: string, opts: { signal?: AbortSignal; body?: URLSearchParams; timeout?: number; headers?: Record<string, string>; useProxy?: boolean } = {}): Promise<T> {
  const key = url + (opts.body ? '?' + opts.body.toString() : '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data as T;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? 20000);
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  const target = opts.useProxy && proxy ? proxy + encodeURIComponent(url) : url;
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
