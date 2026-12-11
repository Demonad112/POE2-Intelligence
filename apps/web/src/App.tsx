import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Coins,
  Cpu,
  Download,
  FlaskConical,
  FolderArchive,
  GitBranch,
  GraduationCap,
  LayoutDashboard,
  Search,
  Settings2,
  ShieldCheck,
  Terminal,
  Upload,
  Wand2,
} from 'lucide-react';
import { decodePobBuild, type CalcResult, type DecodedBuild, type ViewMode } from '@poe2-intel/core';
import {
  BrowserWasmEngine,
  EngineRouter,
  PINNED_POB2,
  RemoteNativeEngine,
  type AutoPolicy,
  type EngineProgress,
  type RouterStatus,
} from '@poe2-intel/engine';
import { analyzeBuild, exportReportMarkdown } from '@poe2-intel/analyzer';
import { ImportHub } from './components/ImportHub.tsx';
import { OverviewTab } from './components/OverviewTab.tsx';
import { AuditorTab } from './components/AuditorTab.tsx';
import { InspectorTab } from './components/InspectorTab.tsx';
import { ScenarioLabTab } from './components/ScenarioLabTab.tsx';
import { RecommenderTab } from './components/RecommenderTab.tsx';
import { PassiveOptimizerTab } from './components/PassiveOptimizerTab.tsx';
import { TradeRoiTab } from './components/TradeRoiTab.tsx';
import { LibraryDiffTab } from './components/LibraryDiffTab.tsx';
import { EngineSettingsModal } from './components/EngineSettingsModal.tsx';
import {
  loadEngineSettings,
  loadPobDataTables,
  saveEngineSettings,
  type EngineSettings,
} from './lib/storage.ts';

type TabId = 'import' | 'overview' | 'auditor' | 'inspector' | 'passives' | 'trade' | 'scenarios' | 'recommender' | 'library';

/**
 * Routing this device can actually use. No WebAssembly: everything goes to the server. Otherwise Hybrid is
 * browser-first (server only after a local out-of-memory or crash), except on devices reporting under 4 GB,
 * where the latency gate may send heavy batches to the server.
 */
function effectiveRouting(settings: EngineSettings): { settings: EngineSettings; autoPolicy: AutoPolicy } {
  if (typeof WebAssembly === 'undefined') return { settings: { ...settings, mode: 'remote' }, autoPolicy: 'latency' };
  const deviceMemory = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  return { settings, autoPolicy: deviceMemory !== undefined && deviceMemory < 4 ? 'latency' : 'browser-first' };
}

function makeRemote(settings: EngineSettings): RemoteNativeEngine | null {
  return settings.endpoint && settings.mode !== 'browser-wasm'
    ? new RemoteNativeEngine({ endpoint: settings.endpoint, token: settings.token, timeoutMs: 60_000 })
    : null;
}

/** Header pill: chosen mode, live server state, and which backend actually ran the last calc. */
function describeEngine(settings: EngineSettings, status: RouterStatus): { label: string; title: string; tone: string } {
  const ran = status.lastBackend === 'remote-wasm' ? 'server' : 'browser';
  if (settings.mode === 'browser-wasm') {
    return { label: `PoB2 v${PINNED_POB2.version} WASM · browser`, title: 'All calculations run locally in your browser.', tone: 'text-slate-300' };
  }
  const server: Record<RouterStatus['remote'], [string, string]> = {
    none: ['no server', 'text-slate-400'],
    waking: ['server waking…', 'text-amber-300'],
    ready: ['server ready', 'text-emerald-300'],
    offline: ['server offline → browser', 'text-rose-300'],
    'pin-mismatch': ['server pin mismatch → browser', 'text-rose-300'],
  };
  // Browser-first Hybrid never probes the server until the browser engine fails, so "no server" would mislead.
  const standby = settings.mode === 'auto' && status.autoPolicy === 'browser-first' && !status.localStruggling && status.remote === 'none';
  const [state, tone] = standby ? ['server on standby', 'text-slate-400'] : server[status.remote];
  const modeLabel = settings.mode === 'auto' ? 'Hybrid' : 'Server first';
  return {
    label: `${modeLabel} · ${state} · last calc: ${ran}`,
    title:
      status.lastFallbackReason ??
      (standby
        ? 'Calculations run in your browser. The server is used only if your browser runs out of memory.'
        : `Calc worker: ${settings.endpoint}`),
    tone,
  };
}

export const App: React.FC = () => {
  const [engineSettings, setEngineSettings] = useState<EngineSettings>(() => loadEngineSettings());
  const [showEngineModal, setShowEngineModal] = useState(false);

  const routerRef = useRef<EngineRouter | null>(null);
  if (!routerRef.current) {
    const local = new BrowserWasmEngine({ baseUrl: '/pob-calc/' });
    const routing = effectiveRouting(engineSettings);
    routerRef.current = new EngineRouter({
      local,
      remote: makeRemote(routing.settings),
      mode: routing.settings.mode,
      autoPolicy: routing.autoPolicy,
      expectedPinCommit: PINNED_POB2.commit,
    });
  }
  const [routerStatus, setRouterStatus] = useState<RouterStatus>(() => routerRef.current!.getStatus());

  useEffect(() => {
    const router = routerRef.current!;
    const unsubscribe = router.subscribe(setRouterStatus);
    // Wake a sleeping Free-tier worker in the background so heavy batches can use it.
    void router.warmRemote();
    return unsubscribe;
  }, []);

  const [mode, setMode] = useState<ViewMode>('beginner');
  const [tab, setTab] = useState<TabId>('import');
  const [autoConfig, setAutoConfig] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<EngineProgress | null>(null);
  const [engineReady, setEngineReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [buildLabel, setBuildLabel] = useState<string>('');
  const [decoded, setDecoded] = useState<DecodedBuild | null>(null);
  const [calc, setCalc] = useState<CalcResult | null>(null);
  const [gemTable, setGemTable] = useState<any>(null);

  const report = useMemo(() => {
    if (!decoded || !calc) return null;
    return analyzeBuild(decoded.model, calc);
  }, [decoded, calc]);

  const handleSaveEngineSettings = (next: EngineSettings) => {
    setEngineSettings(next);
    saveEngineSettings(next);
    const routing = effectiveRouting(next);
    routerRef.current?.configure({ remote: makeRemote(routing.settings), mode: routing.settings.mode, autoPolicy: routing.autoPolicy });
    void routerRef.current?.warmRemote(undefined, { force: true });
  };

  const handleImport = async (rawInput: string, label?: string) => {
    setBusy(true);
    setError(null);
    try {
      const tables = await loadPobDataTables();
      setGemTable(tables.gemTable);

      const dec = await decodePobBuild(rawInput, tables);
      const engine = routerRef.current!;

      if (!engineReady) {
        await engine.init({ onProgress: (p) => setProgress(p) });
        setEngineReady(true);
      }

      setProgress({ phase: 'calculating', message: 'Running live PoB2 calculation...' });
      const res = await engine.calc(dec.xml, {
        autoConfig: autoConfig ? 'suggest' : false,
        export: false,
      });

      setDecoded(dec);
      setCalc(res);
      setBuildLabel(
        label ||
          `L${dec.model.character.level} ${dec.model.character.ascendName !== 'None' ? dec.model.character.ascendName : dec.model.character.className}`
      );
      setTab('overview');
    } catch (e: any) {
      setError(e?.message ?? 'Failed to decode or calculate build.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleExportMarkdown = () => {
    if (!report) return;
    const md = exportReportMarkdown(report, mode);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `poe2-intelligence-${mode}-report.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const navItems: Array<{ id: TabId; label: string; icon: React.ReactNode; needsBuild?: boolean }> = [
    { id: 'import', label: 'Import', icon: <Upload className="h-3.5 w-3.5" /> },
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-3.5 w-3.5" />, needsBuild: true },
    { id: 'auditor', label: 'Auditor & Bosses', icon: <ShieldCheck className="h-3.5 w-3.5" />, needsBuild: true },
    { id: 'inspector', label: 'Inspector', icon: <Search className="h-3.5 w-3.5" />, needsBuild: true },
    { id: 'passives', label: 'Passive Optimizer', icon: <GitBranch className="h-3.5 w-3.5" />, needsBuild: true },
    { id: 'trade', label: 'Trade & Upgrade ROI', icon: <Coins className="h-3.5 w-3.5" />, needsBuild: true },
    { id: 'scenarios', label: 'Scenario Lab', icon: <FlaskConical className="h-3.5 w-3.5" />, needsBuild: true },
    { id: 'recommender', label: 'Recommended Code', icon: <Wand2 className="h-3.5 w-3.5" />, needsBuild: true },
    { id: 'library', label: 'Library & Diff', icon: <FolderArchive className="h-3.5 w-3.5" /> },
  ];

  const engineBadge = describeEngine(effectiveRouting(engineSettings).settings, routerStatus);

  return (
    <div className="min-h-screen bg-graphite-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-graphite-800 bg-graphite-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-brass-500/40 bg-brass-500/15 text-brass-300">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-wide text-slate-100 sm:text-base">POE2 INTELLIGENCE</h1>
                <button
                  type="button"
                  onClick={() => setShowEngineModal(true)}
                  className={`inline-flex items-center gap-1 rounded border border-graphite-700 bg-graphite-900 px-2 py-0.5 font-mono text-[10px] transition hover:border-brass-500/60 ${engineBadge.tone}`}
                  title={engineBadge.title}
                  data-testid="engine-badge"
                >
                  <Settings2 className="h-3 w-3" />
                  {engineBadge.label}
                </button>
              </div>
              <div className="text-[11px] text-slate-400">
                {buildLabel ? `Active: ${buildLabel}` : 'Local-First Build Analyzer & Scenario Studio'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              role="group"
              aria-label="Report detail mode"
              className="inline-flex rounded-lg border border-graphite-700 bg-graphite-900 p-0.5"
            >
              <button
                type="button"
                onClick={() => setMode('beginner')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  mode === 'beginner'
                    ? 'bg-brass-500 text-graphite-950 shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <GraduationCap className="h-3.5 w-3.5" />
                Beginner
              </button>
              <button
                type="button"
                onClick={() => setMode('pro')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  mode === 'pro'
                    ? 'bg-brass-500 text-graphite-950 shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                Pro
              </button>
            </div>

            {report && (
              <button type="button" onClick={handleExportMarkdown} className="btn-ghost hidden text-xs sm:inline-flex">
                <Download className="h-3.5 w-3.5 text-brass-400" />
                Export MD
              </button>
            )}
          </div>
        </div>

        <div className="mx-auto max-w-7xl overflow-x-auto px-4 pb-2">
          <nav className="flex items-center gap-1.5">
            {navItems.map((item) => {
              const disabled = Boolean(item.needsBuild && (!decoded || !calc));
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setTab(item.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    tab === item.id
                      ? 'bg-graphite-800 text-brass-300 ring-1 ring-brass-500/40'
                      : 'text-slate-400 hover:bg-graphite-900 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        {busy && (
          <div className="border-t border-brass-500/30 bg-brass-500/10 px-4 py-2 text-center font-mono text-xs text-brass-200">
            {progress?.message || `PoB2 Engine: ${progress?.phase ?? 'working'}...`}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {tab === 'import' && (
          <ImportHub
            mode={mode}
            busy={busy}
            error={error}
            autoConfig={autoConfig}
            onAutoConfigChange={setAutoConfig}
            onImport={(raw, lbl) => void handleImport(raw, lbl)}
          />
        )}

        {tab === 'overview' && report && calc && (
          <OverviewTab report={report} calc={calc} mode={mode} onJumpTab={(t) => setTab(t)} />
        )}

        {tab === 'auditor' && report && <AuditorTab report={report} mode={mode} />}

        {tab === 'inspector' && decoded && calc && <InspectorTab decoded={decoded} calc={calc} mode={mode} />}

        {tab === 'passives' && decoded && calc && (
          <PassiveOptimizerTab
            engine={routerRef.current!}
            decoded={decoded}
            baseCalc={calc}
            mode={mode}
            onLoadCode={(code, lbl) => void handleImport(code, lbl)}
          />
        )}

        {tab === 'trade' && decoded && calc && (
          <TradeRoiTab
            engine={routerRef.current!}
            decoded={decoded}
            baseCalc={calc}
            mode={mode}
            onLoadCode={(code, lbl) => void handleImport(code, lbl)}
          />
        )}

        {tab === 'scenarios' && decoded && calc && (
          <ScenarioLabTab
            engine={routerRef.current!}
            decoded={decoded}
            baseCalc={calc}
            gemTable={gemTable}
            mode={mode}
          />
        )}

        {tab === 'recommender' && decoded && calc && (
          <RecommenderTab
            engine={routerRef.current!}
            decoded={decoded}
            baseCalc={calc}
            gemTable={gemTable}
            mode={mode}
            onLoadRecommended={(code, lbl) => void handleImport(code, lbl)}
          />
        )}

        {tab === 'library' && (
          <LibraryDiffTab
            decoded={decoded}
            calc={calc}
            mode={mode}
            onLoadCode={(code, lbl) => void handleImport(code, lbl)}
          />
        )}
      </main>

      {showEngineModal && (
        <EngineSettingsModal
          settings={engineSettings}
          fallbackReason={routerStatus.lastFallbackReason}
          onSave={handleSaveEngineSettings}
          onClose={() => setShowEngineModal(false)}
        />
      )}

      <footer className="mt-10 border-t border-graphite-800/80 py-5 text-center text-xs text-slate-500">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-3 px-4">
          <span className="inline-flex items-center gap-1">
            <BookOpen className="h-3.5 w-3.5 text-brass-500" />
            POE2 Intelligence v0.3.0
          </span>
          <span>•</span>
          <span>Pinned PoB2 v0.23.1 WASM + Optional Render Hybrid</span>
          <span>•</span>
          <span>Cloudflare Pages + MCP Server</span>
        </div>
      </footer>
    </div>
  );
};
