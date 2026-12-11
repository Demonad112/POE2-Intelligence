import React, { useState } from 'react';
import { CheckCircle2, Cloud, Cpu, X, AlertCircle } from 'lucide-react';
import { PINNED_POB2, RemoteNativeEngine } from '@poe2-intel/engine';
import type { EngineSettings } from '../lib/storage.ts';

interface EngineSettingsModalProps {
  settings: EngineSettings;
  fallbackReason: string | null;
  onSave: (next: EngineSettings) => void;
  onClose: () => void;
}

export const EngineSettingsModal: React.FC<EngineSettingsModalProps> = ({
  settings,
  fallbackReason,
  onSave,
  onClose,
}) => {
  const [mode, setMode] = useState<EngineSettings['mode']>(settings.mode);
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [token, setToken] = useState(settings.token);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleTest = async () => {
    if (!endpoint.trim()) {
      setTestResult({ ok: false, msg: 'Enter a Render calc-worker URL first.' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const remote = new RemoteNativeEngine({ endpoint: endpoint.trim(), token: token.trim() });
      const t0 = performance.now();
      // A sleeping Free-tier worker takes 30-60 s to wake.
      const h = await remote.health(90_000);
      const ms = Math.round(performance.now() - t0);
      const pinOk = h.pinCommit === PINNED_POB2.commit;
      setTestResult({
        ok: pinOk,
        msg: pinOk
          ? `Connected in ${ms} ms: PoB2 v${h.pobVersion} (${h.pinCommit.slice(0, 8)}, matches browser), backend ${h.backend ?? 'unknown'}, ` +
            `groups ${h.allowGroups ? 'enabled' : 'disabled on this tier'}, queue ${h.queueDepth ?? 0}${h.authRequired ? ', token required' : ''}.`
          : `Worker runs PoB2 pin ${h.pinCommit.slice(0, 8)} but this app is pinned to ${PINNED_POB2.commit.slice(0, 8)}; it will not be used.`,
      });
    } catch (e: any) {
      setTestResult({ ok: false, msg: e?.message ?? 'Connection failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    onSave({ mode, endpoint: endpoint.trim(), token: token.trim() });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="panel w-full max-w-lg p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <Cloud className="h-4 w-4 text-brass-400" />
            Calculation Engine Settings (Local WASM ↔ Render Hybrid)
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:text-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1.5 text-xs text-slate-400">
          Browser WASM runs 100% locally with zero server required. In Hybrid mode, calculations run in your browser and the Render calc-worker (the same pinned PoB2 WASM) stays on standby: it is woken only if your browser runs out of memory or the engine crashes. On devices with under 4 GB of memory, heavy batch jobs (passive optimizer, recommender, trade ROI sweeps) may go to the worker while it is faster. If the worker is asleep, busy or unreachable, calculations stay in your browser.
        </p>

        {fallbackReason && (
          <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            Last notice: {fallbackReason}
          </div>
        )}

        <div className="mt-4 space-y-3">
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
            Routing Mode
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['browser-wasm', 'Local WASM', 'Default, offline'],
                ['auto', 'Hybrid', 'Server as backup'],
                ['remote', 'Server First', 'Fallback to WASM'],
              ] as const
            ).map(([id, title, sub]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className={`rounded-lg border p-2.5 text-left transition ${
                  mode === id
                    ? 'border-brass-400 bg-brass-500/15 text-brass-200'
                    : 'border-graphite-700 bg-graphite-850 text-slate-300'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  {id === 'browser-wasm' ? <Cpu className="h-3.5 w-3.5" /> : <Cloud className="h-3.5 w-3.5" />}
                  {title}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">{sub}</div>
              </button>
            ))}
          </div>

          {mode !== 'browser-wasm' && (
            <div className="space-y-3 pt-2">
              <div>
                <label className="text-xs text-slate-300">Render Worker URL</label>
                <input
                  type="url"
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="https://poe2-intelligence-calc-worker-5y7p.onrender.com"
                  className="mt-1 w-full rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 font-mono text-xs text-slate-200"
                />
              </div>
              <div>
                <label className="text-xs text-slate-300">Bearer token (private workers only; leave blank for the public worker)</label>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Not needed for the public worker"
                  className="mt-1 w-full rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 font-mono text-xs text-slate-200"
                />
              </div>
              <button type="button" disabled={testing} onClick={() => void handleTest()} className="btn-ghost text-xs">
                {testing ? 'Testing /health...' : 'Test Render Connection'}
              </button>
            </div>
          )}

          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-lg p-2.5 text-xs ${
                testResult.ok
                  ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border border-rose-500/40 bg-rose-500/10 text-rose-200'
              }`}
            >
              {testResult.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{testResult.msg}</span>
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-graphite-800 pt-4">
          <button type="button" onClick={onClose} className="btn-ghost text-xs">
            Cancel
          </button>
          <button type="button" onClick={handleSave} className="btn-brass text-xs">
            Save Engine Settings
          </button>
        </div>
      </div>
    </div>
  );
};
