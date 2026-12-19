import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxied, setProxy, getProxy } from '../research/net';
import { isAvailable } from '../research/index';
import { wikitree } from '../research/providers/wikitree';
import { openarch } from '../research/providers/openarch';

describe('CORS proxy', () => {
  afterEach(() => { setProxy(''); vi.unstubAllGlobals(); });

  it('builds proxy URLs', () => {
    expect(proxied('https://x.supabase.co/functions/v1/cors-proxy', 'https://api.wikitree.com/api.php'))
      .toBe('https://x.supabase.co/functions/v1/cors-proxy?url=https%3A%2F%2Fapi.wikitree.com%2Fapi.php');
    expect(proxied('https://p.example/?u=', 'https://a.b/c')).toBe('https://p.example/?u=https%3A%2F%2Fa.b%2Fc');
    expect(proxied('https://p.example/x?k=1', 'https://a.b')).toBe('https://p.example/x?k=1&url=https%3A%2F%2Fa.b');
  });

  it('marks WikiTree unavailable until a proxy is set, then routes through it', async () => {
    expect(isAvailable(wikitree)).toBe(false);
    expect(isAvailable(openarch)).toBe(true);
    setProxy('https://x.supabase.co/functions/v1/cors-proxy');
    expect(getProxy()).toContain('supabase');
    expect(isAvailable(wikitree)).toBe(true);
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { calls.push(String(u)); return new Response(JSON.stringify([{ matches: [], total: 0 }]), { status: 200 }); });
    await wikitree.search({ given: 'Proxyprobe', surname: 'Test', sex: 'U' });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.startsWith('https://x.supabase.co/functions/v1/cors-proxy?url=https%3A%2F%2Fapi.wikitree.com'))).toBe(true);
  });
});
