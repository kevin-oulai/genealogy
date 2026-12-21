// CORS relay for genealogy APIs that only allow their own website as origin
// (currently WikiTree, the matchID INSEE deaths API and the Léonore base). Deliberately narrow: an allowlist of target hosts,
// GET/POST only, no cookies, small bodies, and only the app's origins.
//
// Deploy:  supabase functions deploy cors-proxy --no-verify-jwt
// Use:     https://<project>.supabase.co/functions/v1/cors-proxy  (paste into
//          the app's research panel → Connection settings, or build with
//          VITE_CORS_PROXY set to it)
// Origins: the defaults below, or override with the ALLOWED_ORIGINS secret
// (comma-separated; "*" allows any origin).

const TARGETS = new Set(['api.wikitree.com', 'deces.matchid.io', 'www.leonore.archives-nationales.culture.gouv.fr']);
const DEFAULT_ORIGINS = 'https://kevin-oulai.github.io,http://localhost:5173,http://localhost:4173';
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || DEFAULT_ORIGINS).split(',').map((s) => s.trim()).filter((s) => s && s !== '*');
const MAX_BODY = 16_000;

const cors = (origin: string | null) => {
  const allow = !ORIGINS.length ? '*' : origin && ORIGINS.includes(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
};

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const headers = cors(origin);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (ORIGINS.length && !headers['Access-Control-Allow-Origin']) return new Response('Origin not allowed', { status: 403, headers });
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers });

  let target: URL;
  try { target = new URL(new URL(req.url).searchParams.get('url') ?? ''); } catch { return new Response('Missing or invalid url', { status: 400, headers }); }
  if (target.protocol !== 'https:' || !TARGETS.has(target.hostname)) return new Response('Target not allowed', { status: 403, headers });

  const body = req.method === 'POST' ? await req.text() : undefined;
  if (body && body.length > MAX_BODY) return new Response('Body too large', { status: 413, headers });

  const upstream = await fetch(target, {
    method: req.method,
    body,
    headers: {
      'content-type': req.headers.get('content-type') ?? 'application/x-www-form-urlencoded',
      'user-agent': 'RootsFamilyTree/1.0 (open-source family tree app)',
    },
    redirect: 'error',
  }).catch(() => null);
  if (!upstream) return new Response('Upstream unreachable', { status: 502, headers });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { ...headers, 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'public, max-age=3600' },
  });
});
