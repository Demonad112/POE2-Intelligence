/**
 * Cloudflare Pages Function: GET /api/trade/leagues
 *
 * Fetches & caches active Path of Exile 2 leagues and live Divine / Exalted / Chaos
 * exchange rates. NEVER returns hardcoded or fabricated prices — if live rate feeds
 * are unreachable, returns an explicit error with timestamp so callers handle it honestly.
 */

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface Env {
  TRADE_CACHE?: KVNamespaceLike;
}

interface LeagueInfo {
  id: string;
  text: string;
}

interface LiveRatesPayload {
  league: string;
  fetchedAt: string;
  source: string;
  divineInExalts: number;
  divineInChaos: number;
  exaltedInChaos: number;
  mirrorInDivines?: number;
}

interface LeaguesResponseBody {
  leagues: LeagueInfo[];
  selectedLeague: string;
  rates: LiveRatesPayload | null;
  ratesError?: string;
  fetchedAt: string;
  cacheTtlSeconds: number;
  cached: boolean;
  cacheBackend: 'kv' | 'none';
}

const CACHE_TTL_SECONDS = 600; // 10 minutes
const UA = 'POE2-Intelligence/0.3 (+https://poe2-intelligence.pages.dev)';

function json(body: unknown, status = 200, cacheControl = 'public, max-age=180'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

async function fetchActivePoe2Leagues(): Promise<LeagueInfo[]> {
  // Primary: official PoE2 Trade2 leagues endpoint
  try {
    const res = await fetch('https://www.pathofexile.com/api/trade2/data/leagues', {
      headers: {
        Accept: 'application/json',
        'User-Agent': UA,
      },
    });
    if (res.ok) {
      const data = (await res.json()) as { result?: Array<{ id?: string; text?: string; realm?: string }> };
      const poe2 = (data.result ?? [])
        .filter((l) => l.id && (!l.realm || l.realm === 'poe2'))
        .map((l) => ({ id: String(l.id), text: String(l.text ?? l.id) }));
      if (poe2.length > 0) return poe2;
    }
  } catch {
    // Fall through to poe2scout leagues endpoint
  }

  // Secondary: poe2scout live leagues list
  const scoutRes = await fetch('https://poe2scout.com/api/leagues', {
    headers: { Accept: 'application/json', 'User-Agent': UA },
  });
  if (!scoutRes.ok) {
    throw new Error(`Could not fetch active PoE2 leagues (HTTP ${scoutRes.status}).`);
  }
  const scoutData = (await scoutRes.json()) as Array<{ value?: string; id?: string; name?: string }>;
  const list = (Array.isArray(scoutData) ? scoutData : [])
    .map((l) => {
      const id = String(l.value ?? l.id ?? l.name ?? '').trim();
      return id ? { id, text: id } : null;
    })
    .filter((x): x is LeagueInfo => Boolean(x));

  if (list.length === 0) {
    throw new Error('Upstream league feed returned an empty league list.');
  }
  return list;
}

async function fetchLiveCurrencyRates(league: string): Promise<LiveRatesPayload> {
  const fetchedAt = new Date().toISOString();

  // Primary: poe2scout live currency overview (prices denominated in Exalted Orbs)
  try {
    const url = `https://poe2scout.com/api/items/currency/currency?league=${encodeURIComponent(league)}&page=1&perPage=100`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': UA },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        items?: Array<{ text?: string; name?: string; apiId?: string; currentPrice?: number }>;
      };
      const items = data.items ?? [];
      const findPriceInEx = (needle: RegExp): number | null => {
        const hit = items.find(
          (i) => needle.test(String(i.text ?? i.name ?? '')) || needle.test(String(i.apiId ?? ''))
        );
        return typeof hit?.currentPrice === 'number' && hit.currentPrice > 0 ? hit.currentPrice : null;
      };
      const divineEx = findPriceInEx(/^divine(\s+orb)?$/i);
      const chaosEx = findPriceInEx(/^chaos(\s+orb)?$/i);
      const mirrorEx = findPriceInEx(/^mirror(\s+of\s+kalandra)?$/i);

      if (divineEx && divineEx > 0 && chaosEx && chaosEx > 0) {
        const exaltedInChaos = Number((1 / chaosEx).toFixed(4));
        const divineInChaos = Number((divineEx / chaosEx).toFixed(2));
        return {
          league,
          fetchedAt,
          source: 'poe2scout.com',
          divineInExalts: Number(divineEx.toFixed(2)),
          divineInChaos,
          exaltedInChaos,
          mirrorInDivines: mirrorEx ? Number((mirrorEx / divineEx).toFixed(1)) : undefined,
        };
      }
    }
  } catch {
    // Fall through to poe.ninja PoE2 economy API
  }

  // Secondary: poe.ninja PoE2 currency overview
  const ninjaUrl = `https://poe.ninja/poe2/api/economy/temp/overview?leagueName=${encodeURIComponent(league)}&overviewName=Currency`;
  const ninjaRes = await fetch(ninjaUrl, {
    headers: { Accept: 'application/json', 'User-Agent': UA },
  });
  if (!ninjaRes.ok) {
    throw new Error(`Live currency rate feeds unavailable for "${league}" (HTTP ${ninjaRes.status}).`);
  }
  const ninjaData = (await ninjaRes.json()) as {
    lines?: Array<{ id?: string; primaryValue?: number }>;
    items?: Array<{ id?: string; name?: string }>;
    core?: { primary?: string; rates?: Record<string, number> };
  };

  // poe.ninja PoE2 core rates object maps currency -> primary value
  const coreRates = ninjaData.core?.rates;
  if (coreRates && typeof coreRates.divine === 'number' && typeof coreRates.chaos === 'number') {
    const primary = String(ninjaData.core?.primary ?? 'exalted').toLowerCase();
    if (primary === 'exalted' && coreRates.divine > 0 && coreRates.chaos > 0) {
      // core.rates values are units per 1 primary (or primary per unit depending on feed)
      const divineInExalts = coreRates.divine < 1 ? 1 / coreRates.divine : coreRates.divine;
      const exaltedInChaos = coreRates.chaos;
      const divineInChaos = divineInExalts * exaltedInChaos;
      return {
        league,
        fetchedAt,
        source: 'poe.ninja',
        divineInExalts: Number(divineInExalts.toFixed(2)),
        divineInChaos: Number(divineInChaos.toFixed(2)),
        exaltedInChaos: Number(exaltedInChaos.toFixed(4)),
      };
    }
  }

  throw new Error(`Could not parse live Divine/Exalted/Chaos rates for "${league}" from upstream feeds.`);
}

export const onRequestGet = async (context: { request: Request; env: Env }): Promise<Response> => {
  const url = new URL(context.request.url);
  const requestedLeague = url.searchParams.get('league')?.trim() ?? '';
  const bypassCache = url.searchParams.get('refresh') === '1';

  const kv = context.env?.TRADE_CACHE;
  const cacheKey = `trade2:leagues:${requestedLeague.toLowerCase() || 'default'}`;

  if (kv && !bypassCache) {
    try {
      const hit = await kv.get(cacheKey);
      if (hit) {
        const parsed = JSON.parse(hit) as LeaguesResponseBody;
        return json({ ...parsed, cached: true, cacheBackend: 'kv' });
      }
    } catch {
      // Proceed to live fetch on KV read error
    }
  }

  let leagues: LeagueInfo[];
  try {
    leagues = await fetchActivePoe2Leagues();
  } catch (err: any) {
    return json(
      {
        error: err?.message ?? 'Failed to fetch active PoE2 leagues.',
        fetchedAt: new Date().toISOString(),
      },
      502,
      'no-store'
    );
  }

  const selectedLeague =
    (requestedLeague && leagues.find((l) => l.id.toLowerCase() === requestedLeague.toLowerCase())?.id) ||
    requestedLeague ||
    leagues[0].id;

  let rates: LiveRatesPayload | null = null;
  let ratesError: string | undefined;
  try {
    rates = await fetchLiveCurrencyRates(selectedLeague);
  } catch (err: any) {
    ratesError = err?.message ?? 'Live exchange rates unavailable.';
  }

  const payload: LeaguesResponseBody = {
    leagues,
    selectedLeague,
    rates,
    ratesError,
    fetchedAt: new Date().toISOString(),
    cacheTtlSeconds: CACHE_TTL_SECONDS,
    cached: false,
    cacheBackend: kv ? 'kv' : 'none',
  };

  if (kv && rates) {
    try {
      await kv.put(cacheKey, JSON.stringify(payload), { expirationTtl: CACHE_TTL_SECONDS });
    } catch {
      // Ignore non-fatal KV write failure
    }
  }

  return json(payload, 200, rates ? 'public, max-age=180' : 'no-store');
};
