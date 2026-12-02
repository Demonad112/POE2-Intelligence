import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Coins,
  Copy,
  ExternalLink,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CalcResult, DecodedBuild, ViewMode } from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import {
  POB_SLOT_TO_TRADE_CATEGORY,
  buildTradeSearchPlan,
  evaluateTradeCandidates,
  formatCompact,
  formatSignedPct,
  parsePastedTradeItem,
  type CurrencyRates,
  type TradeCandidateInput,
  type TradeRoiEvaluationResult,
  type TradeRoiGoal,
} from '@poe2-intel/analyzer';

interface TradeRoiTabProps {
  engine: CalcEngineAdapter;
  decoded: DecodedBuild;
  baseCalc: CalcResult;
  mode: ViewMode;
  onLoadCode: (code: string, label: string) => void;
}

interface LeagueInfo {
  id: string;
  text: string;
}

interface LeaguesApiResponse {
  leagues: LeagueInfo[];
  selectedLeague: string;
  rates: CurrencyRates | null;
  ratesError?: string;
  fetchedAt: string;
  cacheTtlSeconds: number;
  cached: boolean;
  cacheBackend: 'kv' | 'none';
  error?: string;
}

const SLOTS = Object.keys(POB_SLOT_TO_TRADE_CATEGORY);

export const TradeRoiTab: React.FC<TradeRoiTabProps> = ({
  engine,
  decoded,
  baseCalc,
  mode,
  onLoadCode,
}) => {
  const [leagues, setLeagues] = useState<LeagueInfo[]>([]);
  const [league, setLeague] = useState<string>('');
  const [rates, setRates] = useState<CurrencyRates | null>(null);
  const [ratesMeta, setRatesMeta] = useState<{
    cached: boolean;
    cacheBackend: string;
    cacheTtlSeconds: number;
    fetchedAt: string;
  } | null>(null);
  const [ratesLoading, setRatesLoading] = useState(false);
  const [ratesError, setRatesError] = useState<string | null>(null);

  // Manual rate override strictly for offline fallback when live feed is unreachable
  const [manualDivEx, setManualDivEx] = useState<string>('');
  const [manualDivChaos, setManualDivChaos] = useState<string>('');

  const [slot, setSlot] = useState<string>('Ring 1');
  const [goal, setGoal] = useState<TradeRoiGoal>('dps-per-divine');
  const [budgetAmount, setBudgetAmount] = useState<number>(5);
  const [budgetCurrency, setBudgetCurrency] = useState<'divine' | 'exalted'>('divine');

  // Optional user-supplied POESESSID kept strictly in memory (never stored in localStorage)
  const [showAuth, setShowAuth] = useState(false);
  const [poeSessId, setPoeSessId] = useState('');

  // Offline / Paste Trade Item Text fallback queue
  const [pasteText, setPasteText] = useState('');
  const [pastePriceAmount, setPastePriceAmount] = useState<string>('1');
  const [pastePriceCurrency, setPastePriceCurrency] = useState<'divine' | 'exalted' | 'chaos'>('divine');
  const [pastedQueue, setPastedQueue] = useState<TradeCandidateInput[]>([]);

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchUrl, setSearchUrl] = useState<string | null>(null);
  const [result, setResult] = useState<TradeRoiEvaluationResult | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedWhisperId, setCopiedWhisperId] = useState<string | null>(null);

  const fetchLeaguesAndRates = async (targetLeague?: string, refresh = false) => {
    setRatesLoading(true);
    setRatesError(null);
    try {
      const qs = new URLSearchParams();
      if (targetLeague) qs.set('league', targetLeague);
      if (refresh) qs.set('refresh', '1');
      const res = await fetch(`/api/trade/leagues${qs.toString() ? `?${qs.toString()}` : ''}`);
      const data = (await res.json()) as LeaguesApiResponse;
      if (!res.ok || data.error) {
        throw new Error(data.error || `Failed to load PoE2 leagues (HTTP ${res.status}).`);
      }
      setLeagues(data.leagues ?? []);
      setLeague(data.selectedLeague || data.leagues?.[0]?.id || '');
      setRates(data.rates ?? null);
      setRatesMeta({
        cached: Boolean(data.cached),
        cacheBackend: data.cacheBackend ?? 'none',
        cacheTtlSeconds: data.cacheTtlSeconds ?? 600,
        fetchedAt: data.fetchedAt,
      });
      if (data.ratesError) {
        setRatesError(data.ratesError);
      }
    } catch (e: any) {
      setRatesError(
        e?.message ??
          'Live league/rate API unavailable in local preview. Enter your observed league rates below to use Offline Paste ROI testing.'
      );
    } finally {
      setRatesLoading(false);
    }
  };

  useEffect(() => {
    void fetchLeaguesAndRates();
  }, []);

  const effectiveRates: CurrencyRates | null = useMemo(() => {
    if (rates) return rates;
    const divEx = Number(manualDivEx);
    const divChaos = Number(manualDivChaos);
    if (Number.isFinite(divEx) && divEx > 0 && Number.isFinite(divChaos) && divChaos > 0) {
      return {
        league: league || 'Manual / Offline',
        fetchedAt: new Date().toISOString(),
        source: 'user-entered',
        divineInExalts: divEx,
        divineInChaos: divChaos,
        exaltedInChaos: Number((divChaos / divEx).toFixed(4)),
      };
    }
    return null;
  }, [rates, manualDivEx, manualDivChaos, league]);

  const searchPlan = useMemo(() => {
    if (!effectiveRates) return null;
    return buildTradeSearchPlan(decoded.model, baseCalc, {
      slot,
      goal,
      maxBudgetAmount: Math.max(1, budgetAmount),
      maxBudgetCurrency: budgetCurrency,
      rates: effectiveRates,
    });
  }, [decoded.model, baseCalc, slot, goal, budgetAmount, budgetCurrency, effectiveRates]);

  const handleLiveSearchAndEvaluate = async () => {
    if (!effectiveRates || !searchPlan) {
      setError('Live currency exchange rates are required before evaluating DPS per Divine.');
      return;
    }
    if (!league) {
      setError('Select an active PoE2 league first.');
      return;
    }
    setBusy(true);
    setError(null);
    setStatusMsg(`Querying PoE2 Trade API (${league}) for ${slot} upgrades...`);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (poeSessId.trim()) {
        headers['X-PoE-Session-Id'] = poeSessId.trim();
      }
      const res = await fetch('/api/trade/search', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          league,
          query: searchPlan.query,
          limit: 6,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Trade search failed (HTTP ${res.status}).`);
      }
      setSearchUrl(data.searchUrl ?? null);
      const listings: TradeCandidateInput[] = data.listings ?? [];
      if (listings.length === 0) {
        setResult(null);
        setError(
          'No live trade listings matched this slot & budget filter. Try raising your budget or paste candidate items below.'
        );
        return;
      }

      setStatusMsg(`Splicing ${listings.length} live trade items into PoB2 WASM (${slot})...`);
      const evalRes = await evaluateTradeCandidates(engine, decoded.xml, decoded.model, baseCalc, listings, {
        slot,
        goal,
        rates: effectiveRates,
      });
      setResult(evalRes);
    } catch (e: any) {
      setError(e?.message ?? 'Live trade search failed. Use the Paste Trade Item Text tester below as an offline fallback.');
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  };

  const handleAddPastedCandidate = () => {
    const trimmed = pasteText.trim();
    const amount = Number(pastePriceAmount);
    if (!trimmed) {
      setError('Paste PoE2 item text (Ctrl+C in game or Copy Item on trade site) first.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter a positive item price before adding.');
      return;
    }
    setError(null);
    const cand = parsePastedTradeItem(
      trimmed,
      { amount, currency: pastePriceCurrency },
      `pasted-${Date.now()}-${pastedQueue.length + 1}`
    );
    setPastedQueue((prev) => [...prev, cand]);
    setPasteText('');
  };

  const handleLoadEquippedIntoPaste = () => {
    const equipped = decoded.model.items.equipped.find((it) => it.slot === slot);
    if (!equipped?.rawText) {
      setError(`No equipped item text found in ${slot}.`);
      return;
    }
    setPasteText(equipped.rawText.trim());
    setError(null);
  };

  const handleEvaluatePastedQueue = async () => {
    if (!effectiveRates) {
      setError('Live currency rates are unavailable — enter your observed Exalts/Divine & Chaos/Divine rates above first.');
      return;
    }
    const candidatesToRun: TradeCandidateInput[] = [...pastedQueue];
    if (pasteText.trim()) {
      const amt = Number(pastePriceAmount);
      if (Number.isFinite(amt) && amt > 0) {
        candidatesToRun.push(
          parsePastedTradeItem(pasteText.trim(), { amount: amt, currency: pastePriceCurrency }, `pasted-inline-${Date.now()}`)
        );
      }
    }
    if (candidatesToRun.length === 0) {
      setError('Paste at least one trade item (or add items to the queue) to evaluate.');
      return;
    }

    setBusy(true);
    setError(null);
    setStatusMsg(`Evaluating ${candidatesToRun.length} pasted item(s) inside PoB2 WASM (${slot})...`);
    try {
      const evalRes = await evaluateTradeCandidates(engine, decoded.xml, decoded.model, baseCalc, candidatesToRun, {
        slot,
        goal,
        rates: effectiveRates,
      });
      setResult(evalRes);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to evaluate pasted trade candidates in PoB2.');
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  };

  const copyCode = async (id: string, code: string) => {
    await navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const copyWhisper = async (id: string, whisper: string) => {
    await navigator.clipboard.writeText(whisper);
    setCopiedWhisperId(id);
    setTimeout(() => setCopiedWhisperId(null), 2000);
  };

  return (
    <div className="space-y-5">
      {/* Header & Live League / Exchange Rate Bar */}
      <div className="panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Coins className="h-4 w-4 text-brass-400" />
              {mode === 'beginner'
                ? 'Live Trade & Best Value Upgrade Finder (DPS per Divine)'
                : 'Live Trade Pricing & PoB2 Slot-Swap ROI Engine'}
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              {mode === 'beginner'
                ? 'Tests real trade items directly on your character inside PoB2 so you see the exact damage and survivability gain per Divine Orb before you buy — and warns if an item breaks your resistances or Spirit.'
                : 'Queries /api/trade/leagues + /api/trade/search (KV-cached, X-Rate-Limit-* aware), splices each candidate via swapSlotItemXml into PoB2 v0.23.1 WASM, ranks by measured DPS/EHP per Divine, and verifies round-trip share codes.'}
            </p>
          </div>

          <button
            type="button"
            disabled={ratesLoading}
            onClick={() => void fetchLeaguesAndRates(league || undefined, true)}
            className="btn-ghost text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-brass-400 ${ratesLoading ? 'animate-spin' : ''}`} />
            {ratesLoading ? 'Refreshing Rates...' : 'Refresh Live Rates'}
          </button>
        </div>

        {/* Live Exchange Rate Banner */}
        <div className="mt-4 rounded-lg border border-graphite-800 bg-graphite-950/70 p-3 text-xs">
          {rates ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 font-mono">
                <span className="rounded bg-brass-500/15 px-2 py-0.5 text-brass-300">
                  1 Divine = {rates.divineInExalts} Exalted
                </span>
                <span className="rounded bg-graphite-800 px-2 py-0.5 text-slate-200">
                  1 Divine = {rates.divineInChaos} Chaos
                </span>
                <span className="text-slate-400">Source: {rates.source}</span>
              </div>
              <div className="font-mono text-[11px] text-slate-500">
                Fetched {new Date(rates.fetchedAt).toLocaleTimeString()} •{' '}
                {ratesMeta?.cached ? `KV Cached (${ratesMeta.cacheTtlSeconds}s TTL)` : 'Live Fetch'}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {ratesError || 'Live currency rates have not loaded yet.'} We never fabricate prices — enter observed
                  league rates below if testing offline:
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-slate-300">
                  <span>Exalted / Divine:</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={manualDivEx}
                    onChange={(e) => setManualDivEx(e.target.value)}
                    placeholder="e.g. 120"
                    className="w-24 rounded border border-graphite-700 bg-graphite-900 px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-slate-300">
                  <span>Chaos / Divine:</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={manualDivChaos}
                    onChange={(e) => setManualDivChaos(e.target.value)}
                    placeholder="e.g. 60"
                    className="w-24 rounded border border-graphite-700 bg-graphite-900 px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Search Controls */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-xs">
            <span className="text-slate-400">Active PoE2 League</span>
            <select
              value={league}
              onChange={(e) => {
                setLeague(e.target.value);
                void fetchLeaguesAndRates(e.target.value);
              }}
              className="w-full rounded-lg border border-graphite-700 bg-graphite-900 px-3 py-2 text-xs text-slate-100"
            >
              {leagues.length === 0 && <option value="">(Live leagues unavailable)</option>}
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.text}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-slate-400">Target Equipment Slot</span>
            <select
              value={slot}
              onChange={(e) => setSlot(e.target.value)}
              className="w-full rounded-lg border border-graphite-700 bg-graphite-900 px-3 py-2 text-xs text-slate-100"
            >
              {SLOTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1 text-xs">
            <span className="text-slate-400">Max Budget</span>
            <div className="flex gap-1.5">
              <input
                type="number"
                min="1"
                step="1"
                value={budgetAmount}
                onChange={(e) => setBudgetAmount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-lg border border-graphite-700 bg-graphite-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
              <select
                value={budgetCurrency}
                onChange={(e) => setBudgetCurrency(e.target.value as 'divine' | 'exalted')}
                className="rounded-lg border border-graphite-700 bg-graphite-900 px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="divine">Divines</option>
                <option value="exalted">Exalts</option>
              </select>
            </div>
          </div>

          <div className="space-y-1 text-xs">
            <span className="text-slate-400">Optimization Goal</span>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'dps-per-divine', label: 'DPS / Div' },
                  { id: 'ehp-per-divine', label: 'EHP / Div' },
                  { id: 'fix-bottleneck', label: 'Fix Gaps' },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGoal(g.id)}
                  className={`rounded-md px-2 py-2 text-[11px] font-semibold transition ${
                    goal === g.id ? 'bg-brass-500 text-graphite-950' : 'bg-graphite-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Auto-Generated Bottleneck Search Plan */}
        {searchPlan && (
          <div className="mt-3 rounded-lg border border-graphite-800 bg-graphite-900/60 px-3 py-2 text-xs text-slate-300">
            <span className="font-semibold text-brass-300">Auto-Targeted Query: </span>
            {searchPlan.reason[mode]}
          </div>
        )}

        {/* Action Row + Optional POESESSID Pass-through */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !effectiveRates || !league}
              onClick={() => void handleLiveSearchAndEvaluate()}
              className="btn-brass"
            >
              <Search className="h-4 w-4" />
              {busy ? 'Evaluating in PoB2...' : 'Search Live Trade & Score ROI'}
            </button>

            <button
              type="button"
              onClick={() => setShowAuth((v) => !v)}
              className="btn-ghost text-xs"
              title="Optional POESESSID pass-through header (never stored server-side)"
            >
              <KeyRound className="h-3.5 w-3.5 text-brass-400" />
              {showAuth ? 'Hide POESESSID' : 'Optional POESESSID'}
            </button>
          </div>

          {searchUrl && (
            <a
              href={searchUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-brass-300 hover:underline"
            >
              Open Live Search on pathofexile.com
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        {showAuth && (
          <div className="mt-3 rounded-lg border border-graphite-800 bg-graphite-950/70 p-3 text-xs">
            <label className="block text-slate-300">
              Optional <code className="text-brass-300">POESESSID</code> (sent only via request header{' '}
              <code>X-PoE-Session-Id</code>, kept in memory only, never logged or cached):
            </label>
            <input
              type="password"
              value={poeSessId}
              onChange={(e) => setPoeSessId(e.target.value)}
              placeholder="32-char hex session ID (optional)"
              className="mt-1.5 w-full max-w-md rounded border border-graphite-700 bg-graphite-900 px-3 py-1.5 font-mono text-xs text-slate-100"
            />
          </div>
        )}

        {statusMsg && (
          <div className="mt-3 rounded-lg border border-brass-500/30 bg-brass-500/10 px-3 py-2 font-mono text-xs text-brass-200">
            {statusMsg}
          </div>
        )}
        {error && <div className="mt-3 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}
      </div>

      {/* Paste Trade Item Text — Offline Fallback Tester */}
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Sparkles className="h-4 w-4 text-brass-400" />
              Paste Trade Item Text (Offline / Fallback ROI Tester)
            </h4>
            <p className="mt-0.5 text-xs text-slate-400">
              {mode === 'beginner'
                ? 'Press Ctrl+C on any item in-game or click "Copy Item" on the trade site, paste it here with its price, and test its real PoB2 DPS & EHP per Divine even if the Trade API is rate-limited.'
                : 'Parses raw PoE2 clipboard or PoB2 XML item text into TradeCandidateInput and runs identical evaluateTradeCandidates() PoB2 WASM slot-swap scoring offline.'}
            </p>
          </div>
          <button type="button" onClick={handleLoadEquippedIntoPaste} className="btn-ghost text-xs">
            Load Equipped {slot} to Tweak
          </button>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
          <textarea
            rows={6}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={`Rarity: RARE\nVortex Coil\nAmethyst Ring\n--------\nItem Level: 82\n--------\n+12% to Chaos Resistance (implicit)\n--------\n+75 to maximum Life\n+38% to Fire Resistance\nAdds 15 to 28 Lightning Damage to Attacks`}
            className="lg:col-span-2 w-full rounded-lg border border-graphite-700 bg-graphite-950 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-600"
          />

          <div className="flex flex-col justify-between gap-3">
            <div className="space-y-2 text-xs">
              <span className="text-slate-400">Candidate Listing Price</span>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  value={pastePriceAmount}
                  onChange={(e) => setPastePriceAmount(e.target.value)}
                  className="w-full rounded-lg border border-graphite-700 bg-graphite-900 px-3 py-2 font-mono text-xs text-slate-100"
                />
                <select
                  value={pastePriceCurrency}
                  onChange={(e) => setPastePriceCurrency(e.target.value as 'divine' | 'exalted' | 'chaos')}
                  className="rounded-lg border border-graphite-700 bg-graphite-900 px-2.5 py-2 text-xs text-slate-100"
                >
                  <option value="divine">Divine</option>
                  <option value="exalted">Exalted</option>
                  <option value="chaos">Chaos</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleAddPastedCandidate}
                className="btn-ghost w-full justify-center text-xs"
              >
                <Plus className="h-3.5 w-3.5 text-brass-400" />
                Add to Comparison Queue ({pastedQueue.length})
              </button>
            </div>

            <button
              type="button"
              disabled={busy || !effectiveRates}
              onClick={() => void handleEvaluatePastedQueue()}
              className="btn-brass w-full justify-center"
            >
              Evaluate Pasted Item{pastedQueue.length > 1 ? 's' : ''} in PoB2 ({slot})
            </button>
          </div>
        </div>

        {pastedQueue.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {pastedQueue.map((item) => (
              <span
                key={item.id}
                className="inline-flex items-center gap-2 rounded-md border border-graphite-700 bg-graphite-900 px-2.5 py-1 text-xs text-slate-200"
              >
                <span>
                  {item.name} ({item.price.amount} {item.price.currency})
                </span>
                <button
                  type="button"
                  onClick={() => setPastedQueue((prev) => prev.filter((x) => x.id !== item.id))}
                  className="text-slate-400 hover:text-rose-400"
                  aria-label="Remove candidate"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Results Table */}
      {result && (
        <div className="panel p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-brass-300">
                PoB2 Verified Trade ROI Results — {result.slot} ({result.evaluatedCount} tested)
              </h4>
              <p className="mt-0.5 text-xs text-slate-300">{result.summary[mode]}</p>
            </div>
            <span className="font-mono text-[11px] text-slate-500">
              Rates: {result.rates.league} ({result.rates.divineInExalts} ex/div •{' '}
              {new Date(result.rates.fetchedAt).toLocaleTimeString()})
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-graphite-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3">#</th>
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3">Price</th>
                  <th className="py-2 pr-3">PoB2 DPS Delta</th>
                  <th className="py-2 pr-3">DPS / Div</th>
                  <th className="py-2 pr-3">PoB2 EHP / Max Hit</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-graphite-800/70">
                {result.candidates.map((c) => (
                  <tr key={c.id} className="align-top hover:bg-graphite-900/40">
                    <td className="py-3 pr-3 font-mono font-bold text-brass-400">#{c.rank}</td>
                    <td className="py-3 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-100">{c.name}</span>
                        <span className="text-[11px] text-slate-400">({c.baseType})</span>
                        {c.roundTripVerified && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                            PoB2 Verified
                          </span>
                        )}
                      </div>
                      <p className="mt-1 max-w-md text-[11px] text-slate-300">{c.explanation[mode]}</p>
                      {c.constraintWarnings.length > 0 && (
                        <div className="mt-1.5 space-y-1">
                          {c.constraintWarnings.map((w, i) => (
                            <div
                              key={i}
                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
                                w.severity === 'error'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              <ShieldAlert className="h-3 w-3 shrink-0" />
                              {w.message[mode]}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-3 font-mono">
                      <div className="font-semibold text-brass-200">{c.price.originalLabel}</div>
                      <div className="text-[11px] text-slate-400">{c.price.normalizedLabel}</div>
                      <div className="text-[10px] text-slate-500">
                        {new Date(c.priceTimestamp).toLocaleTimeString()}
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-mono">
                      <div className={c.dpsDelta >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {formatSignedPct(c.dpsDeltaPct)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {c.dpsDelta >= 0 ? '+' : ''}
                        {formatCompact(c.dpsDelta)} ({formatCompact(c.dpsTo)})
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-mono">
                      <span
                        className={`rounded px-2 py-0.5 font-semibold ${
                          c.dpsPerDivine > 0
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-graphite-800 text-slate-400'
                        }`}
                      >
                        {c.dpsPerDivine >= 0 ? '+' : ''}
                        {formatCompact(c.dpsPerDivine)} / div
                      </span>
                    </td>
                    <td className="py-3 pr-3 font-mono">
                      <div className={c.ehpDelta >= 0 ? 'text-sky-300' : 'text-rose-300'}>
                        EHP {formatSignedPct(c.ehpDeltaPct)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        MaxHit {c.lowestMaxHitDelta >= 0 ? '+' : ''}
                        {formatCompact(c.lowestMaxHitDelta)}
                      </div>
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex flex-col items-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void copyCode(c.id, c.upgradedCode)}
                          className="btn-brass py-1 text-[11px]"
                        >
                          {copiedId === c.id ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedId === c.id ? 'Copied Code!' : 'Copy PoB2 Code with Item'}
                        </button>
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onLoadCode(c.upgradedCode, `${result.slot}: ${c.name}`)}
                            className="btn-ghost py-1 text-[11px]"
                          >
                            Inspect
                          </button>
                          {c.whisper && (
                            <button
                              type="button"
                              onClick={() => void copyWhisper(c.id, c.whisper!)}
                              className="btn-ghost py-1 text-[11px]"
                            >
                              {copiedWhisperId === c.id ? 'Whisper Copied!' : 'Copy Whisper'}
                            </button>
                          )}
                          {c.listingUrl && (
                            <a
                              href={c.listingUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="btn-ghost py-1 text-[11px]"
                            >
                              Trade
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
