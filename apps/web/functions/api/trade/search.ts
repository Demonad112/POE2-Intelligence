/**
 * Cloudflare Pages Function: POST /api/trade/search
 *
 * Rate-limit-aware Path of Exile 2 official Trade API search + item-fetch proxy.
 * - Respects official `X-Rate-Limit-Ip`, `X-Rate-Limit-Ip-State`, `X-Rate-Limit-Account`,
 *   `X-Rate-Limit-Account-State`, and `Retry-After` headers.
 * - Uses Cloudflare KV (`TRADE_CACHE`) for short-TTL search result caching and rate-limit
 *   cooldown enforcement (gracefully degrades if `TRADE_CACHE` is not bound).
 * - Optional user `POESESSID` pass-through ONLY via request header `X-PoE-Session-Id` —
 *   NEVER logged, NEVER included in cache keys, and NEVER persisted server-side.
 */

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface Env {
  TRADE_CACHE?: KVNamespaceLike;
}

interface RateLimitSnapshot {
  policy?: string;
  ipLimit?: string;
  ipState?: string;
  retryAfterSeconds?: number;
  nearLimit: boolean;
}

const SEARCH_CACHE_TTL_SECONDS = 180; // 3 minutes
const COOLDOWN_KEY = 'trade2:ratelimit:cooldown';
const POE_ORIGIN = 'https://www.pathofexile.com';
const UA = 'POE2-Intelligence/0.3 (+https://poe2-intelligence.pages.dev)';

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function parseRateLimitHeaders(headers: Headers): RateLimitSnapshot {
  const ipLimit = headers.get('x-rate-limit-ip') ?? undefined;
  const ipState = headers.get('x-rate-limit-ip-state') ?? undefined;
  const retryAfterRaw = headers.get('retry-after');
  const retryAfterSeconds = retryAfterRaw ? Math.max(1, Number(retryAfterRaw) || 60) : undefined;

  let nearLimit = false;
  if (ipLimit && ipState) {
    const limits = ipLimit.split(',').map((s) => s.split(':').map(Number));
    const states = ipState.split(',').map((s) => s.split(':').map(Number));
    for (let i = 0; i < Math.min(limits.length, states.length); i++) {
      const [maxHits] = limits[i];
      const [curHits, , activePenalty] = states[i];
      if ((activePenalty && activePenalty > 0) || (maxHits > 0 && curHits >= maxHits - 1)) {
        nearLimit = true;
      }
    }
  }

  return {
    policy: headers.get('x-rate-limit-policy') ?? undefined,
    ipLimit,
    ipState,
    retryAfterSeconds,
    nearLimit,
  };
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sanitizeLeague(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (!/^[A-Za-z0-9 _'-]+$/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeSessionId(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9]{16,128}$/.test(trimmed)) return null;
  return trimmed;
}

function mapListingToCandidate(raw: any, league: string, queryId: string) {
  const listing = raw?.listing ?? {};
  const item = raw?.item ?? {};
  const price = listing?.price;
  if (!price || typeof price.amount !== 'number' || !price.currency) {
    return null;
  }

  const rarityMap: Record<number, string> = {
    0: 'NORMAL',
    1: 'MAGIC',
    2: 'RARE',
    3: 'UNIQUE',
  };

  return {
    id: String(raw.id ?? ''),
    name: String(item.name ?? '').replace(/<<[^>]+>>/g, '').trim(),
    baseType: String(item.baseType ?? item.typeLine ?? '').replace(/<<[^>]+>>/g, '').trim(),
    rarity: rarityMap[Number(item.frameType)] ?? 'RARE',
    itemLevel: typeof item.ilvl === 'number' ? item.ilvl : undefined,
    corrupted: Boolean(item.corrupted),
    price: {
      amount: price.amount,
      currency: String(price.currency),
      type: price.type ? String(price.type) : undefined,
    },
    whisper: typeof listing.whisper === 'string' ? listing.whisper : undefined,
    listingUrl: `${POE_ORIGIN}/trade2/search/poe2/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`,
    indexedAt: typeof listing.indexed === 'string' ? listing.indexed : undefined,
    seller: typeof listing.account?.name === 'string' ? listing.account.name : undefined,
    implicitMods: Array.isArray(item.implicitMods) ? item.implicitMods : [],
    explicitMods: Array.isArray(item.explicitMods) ? item.explicitMods : [],
    enchantMods: Array.isArray(item.enchantMods) ? item.enchantMods : [],
    fracturedMods: Array.isArray(item.fracturedMods) ? item.fracturedMods : [],
    runeMods: Array.isArray(item.runeMods) ? item.runeMods : [],
    properties: Array.isArray(item.properties) ? item.properties : [],
    requirements: Array.isArray(item.requirements) ? item.requirements : [],
  };
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> => {
  let body: any;
  try {
    body = await context.request.json();
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }

  const league = sanitizeLeague(body?.league);
  if (!league) {
    return json({ error: 'Invalid or missing "league" field.' }, 400);
  }

  const tradeQuery = body?.query;
  if (!tradeQuery || typeof tradeQuery !== 'object' || typeof tradeQuery.query !== 'object') {
    return json({ error: 'Invalid or missing PoE2 trade "query" payload.' }, 400);
  }

  const limit = Math.max(1, Math.min(10, Number(body?.limit ?? 6) || 6));
  const kv = context.env?.TRADE_CACHE;

  // Optional user-provided POESESSID strictly via request header (never logged or persisted)
  const rawSessionHeader = context.request.headers.get('X-PoE-Session-Id');
  const sessionId = sanitizeSessionId(rawSessionHeader);
  if (rawSessionHeader && !sessionId) {
    return json({ error: 'Invalid X-PoE-Session-Id header format.' }, 400);
  }

  // Check KV cooldown before hitting GGG servers
  if (kv) {
    try {
      const cooldownUntilRaw = await kv.get(COOLDOWN_KEY);
      if (cooldownUntilRaw) {
        const waitSec = Math.ceil((Number(cooldownUntilRaw) - Date.now()) / 1000);
        if (waitSec > 0) {
          return json(
            {
              error: `PoE2 Trade API rate-limit cooldown active. Retry in ${waitSec}s or use Paste Trade Item Text offline mode.`,
              retryAfterSeconds: waitSec,
            },
            429,
            { 'Retry-After': String(waitSec) }
          );
        }
      }
    } catch {
      // Ignore KV read failure
    }
  }

  // Cache key depends ONLY on public query params (never includes POESESSID)
  const cacheHash = await sha256Hex(JSON.stringify({ league, query: tradeQuery, limit }));
  const cacheKey = `trade2:search:${cacheHash}`;

  if (kv) {
    try {
      const cached = await kv.get(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        return json({ ...parsed, cached: true, cacheBackend: 'kv' });
      }
    } catch {
      // Proceed to live fetch
    }
  }

  const upstreamHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': UA,
    Origin: POE_ORIGIN,
    Referer: `${POE_ORIGIN}/trade2/search/poe2/${encodeURIComponent(league)}`,
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (sessionId) {
    upstreamHeaders.Cookie = `POESESSID=${sessionId}`;
  }

  const searchUrl = `${POE_ORIGIN}/api/trade2/search/poe2/${encodeURIComponent(league)}`;
  let searchRes: Response;
  try {
    searchRes = await fetch(searchUrl, {
      method: 'POST',
      headers: upstreamHeaders,
      body: JSON.stringify(tradeQuery),
    });
  } catch (err: any) {
    return json({ error: `Failed to reach PoE2 Trade API: ${err?.message ?? 'network error'}` }, 502);
  }

  const searchRateLimit = parseRateLimitHeaders(searchRes.headers);
  if (searchRes.status === 429 || searchRateLimit.retryAfterSeconds) {
    const retrySec = searchRateLimit.retryAfterSeconds ?? 30;
    if (kv) {
      await kv.put(COOLDOWN_KEY, String(Date.now() + retrySec * 1000), { expirationTtl: Math.max(60, retrySec) }).catch(() => {});
    }
    return json(
      {
        error: `PoE2 Trade API rate limit hit (HTTP 429). Retry after ${retrySec}s or use Paste Trade Item Text offline mode.`,
        retryAfterSeconds: retrySec,
        rateLimit: searchRateLimit,
      },
      429,
      { 'Retry-After': String(retrySec) }
    );
  }

  if (searchRes.status === 401 || searchRes.status === 403) {
    return json(
      {
        error: `PoE2 Trade API rejected the request (HTTP ${searchRes.status}). Provide a fresh POESESSID header or use Paste Trade Item Text offline mode.`,
        rateLimit: searchRateLimit,
      },
      searchRes.status
    );
  }

  if (!searchRes.ok) {
    const snippet = (await searchRes.text()).slice(0, 200);
    return json(
      {
        error: `PoE2 Trade search failed (HTTP ${searchRes.status}): ${snippet}`,
        rateLimit: searchRateLimit,
      },
      searchRes.status
    );
  }

  const searchData = (await searchRes.json()) as { id?: string; result?: string[]; total?: number };
  const queryId = String(searchData.id ?? '');
  const resultIds = (searchData.result ?? []).slice(0, limit);
  const publicSearchUrl = queryId
    ? `${POE_ORIGIN}/trade2/search/poe2/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`
    : `${POE_ORIGIN}/trade2/search/poe2/${encodeURIComponent(league)}`;

  if (resultIds.length === 0) {
    const emptyPayload = {
      league,
      queryId,
      total: Number(searchData.total ?? 0),
      searchUrl: publicSearchUrl,
      fetchedAt: new Date().toISOString(),
      cached: false,
      cacheBackend: kv ? 'kv' : 'none',
      rateLimit: searchRateLimit,
      listings: [],
    };
    return json(emptyPayload);
  }

  // Respectful pacing between search and fetch
  await new Promise((r) => setTimeout(r, 450));

  const fetchUrl = `${POE_ORIGIN}/api/trade2/fetch/${resultIds.join(',')}?query=${encodeURIComponent(queryId)}`;
  const fetchHeaders: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': UA,
    Referer: publicSearchUrl,
  };
  if (sessionId) {
    fetchHeaders.Cookie = `POESESSID=${sessionId}`;
  }

  let fetchRes: Response;
  try {
    fetchRes = await fetch(fetchUrl, { method: 'GET', headers: fetchHeaders });
  } catch (err: any) {
    return json({ error: `PoE2 Trade item fetch failed: ${err?.message ?? 'network error'}` }, 502);
  }

  const fetchRateLimit = parseRateLimitHeaders(fetchRes.headers);
  if (fetchRes.status === 429 || fetchRateLimit.retryAfterSeconds) {
    const retrySec = fetchRateLimit.retryAfterSeconds ?? 30;
    if (kv) {
      await kv.put(COOLDOWN_KEY, String(Date.now() + retrySec * 1000), { expirationTtl: Math.max(60, retrySec) }).catch(() => {});
    }
    return json(
      {
        error: `PoE2 Trade item fetch rate-limited (HTTP 429). Retry after ${retrySec}s.`,
        retryAfterSeconds: retrySec,
        rateLimit: fetchRateLimit,
      },
      429,
      { 'Retry-After': String(retrySec) }
    );
  }

  if (!fetchRes.ok) {
    const snippet = (await fetchRes.text()).slice(0, 200);
    return json(
      {
        error: `PoE2 Trade item fetch failed (HTTP ${fetchRes.status}): ${snippet}`,
        rateLimit: fetchRateLimit,
      },
      fetchRes.status
    );
  }

  const fetchData = (await fetchRes.json()) as { result?: any[] };
  const listings = (fetchData.result ?? [])
    .map((entry) => mapListingToCandidate(entry, league, queryId))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const payload = {
    league,
    queryId,
    total: Number(searchData.total ?? listings.length),
    searchUrl: publicSearchUrl,
    fetchedAt: new Date().toISOString(),
    cached: false,
    cacheBackend: kv ? 'kv' : 'none',
    rateLimit: fetchRateLimit,
    listings,
  };

  if (kv) {
    await kv.put(cacheKey, JSON.stringify(payload), { expirationTtl: SEARCH_CACHE_TTL_SECONDS }).catch(() => {});
  }

  return json(payload);
};
