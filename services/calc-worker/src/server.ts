import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EngineCalcOptions, EngineSetConfigOptions } from '@poe2-intel/engine';
import { EngineHost, EngineJobError, processMemory } from './engine-host.js';
import type { EngineJob, ReplayState } from './engine-thread.js';

export interface CalcWorkerConfig {
  runtimeDir?: string;
  /** Optional Bearer token. Leave unset for a public worker (a token embedded in a public web app is not secret). */
  apiToken?: string;
  allowedOrigins?: string[];
  maxBodyBytes?: number;
  /** Max jobs queued or running across all clients before answering 503. */
  queueMax?: number;
  /** Max concurrent (queued + running) jobs per client IP before answering 429. */
  perIpInFlight?: number;
  /** Token-bucket rate per client IP, jobs per minute. */
  ratePerMin?: number;
  calcTimeoutMs?: number;
  heapRecycleBytes?: number;
  /** Cap on WASM linear memory per engine thread (bytes; 0 = uncapped). Default 320 MB. */
  wasmMaxBytes?: number;
  /** Respawn the engine before a job when anonymous process memory exceeds this (bytes; 0 = off). Default 460 MB. */
  memRecycleBytes?: number;
  /** groups:true needs ~531 MB of WASM memory; keep false on 512 MB instances. */
  allowGroups?: boolean;
  /** Request header holding the real client IP behind the platform proxy. */
  clientIpHeader?: string;
  /** Override the engine thread entry (tests). */
  threadUrl?: URL;
}

const DEFAULT_ORIGINS = [
  'https://poe2-intelligence.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const MAX_OVERRIDE_KEYS = 200;
const MAX_MEASURE_SPECS = 50;
const MAX_FULLDPS_INDEXES = 64;
const MAX_SETCONFIG_TRIALS = 32;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string
  ) {
    super(message);
  }
}

function envNum(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === '' ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = (process.env[name] ?? '').trim().toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return fallback;
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  corsOrigin?: string,
  extra: Record<string, string> = {}
): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    ...extra,
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Max-Age'] = '600';
  }
  res.writeHead(status, headers);
  res.end(status === 204 ? undefined : JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<any> {
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(413, `Payload exceeds ${maxBytes} bytes limit.`, 'payload_too_large');
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, `Payload exceeds ${maxBytes} bytes limit.`, 'payload_too_large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON.', 'bad_json');
  }
}

// ---------------------------------------------------------------------------------------------
// Input validation: only known PoB2 options are forwarded to the engine.
// ---------------------------------------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function bad(message: string): never {
  throw new HttpError(400, message, 'bad_request');
}

function validateOverrides(v: unknown, field: string): Record<string, boolean | number | string> | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  if (!isPlainObject(v)) bad(`${field} must be an object.`);
  const keys = Object.keys(v);
  if (keys.length > MAX_OVERRIDE_KEYS) bad(`${field} has more than ${MAX_OVERRIDE_KEYS} keys.`);
  const out: Record<string, boolean | number | string> = {};
  for (const k of keys) {
    const val = v[k];
    if (k.length > 100) bad(`${field} key too long.`);
    if (typeof val === 'boolean' || (typeof val === 'number' && Number.isFinite(val))) out[k] = val;
    else if (typeof val === 'string' && val.length <= 200) out[k] = val;
    else bad(`${field}.${k} must be a boolean, finite number, or string <= 200 chars.`);
  }
  return out;
}

function validateAutoConfig(v: unknown, field: string): EngineCalcOptions['autoConfig'] {
  if (v === undefined) return undefined;
  if (typeof v === 'boolean' || v === 'apply' || v === 'suggest') return v;
  bad(`${field} must be boolean, "apply" or "suggest".`);
}

function validateBool(v: unknown, field: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') bad(`${field} must be boolean.`);
  return v;
}

function validateCalcOpts(v: unknown, allowGroups: boolean): EngineCalcOptions {
  if (v === undefined || v === null) return {};
  if (!isPlainObject(v)) bad('opts must be an object.');
  const out: EngineCalcOptions = {};
  const groups = validateBool(v.groups, 'opts.groups');
  if (groups && !allowGroups) {
    throw new HttpError(
      422,
      'groups:true needs ~531 MB of WASM memory and is disabled on this worker tier; run it in the browser.',
      'groups_disabled'
    );
  }
  if (groups !== undefined) out.groups = groups;
  const autoConfig = validateAutoConfig(v.autoConfig, 'opts.autoConfig');
  if (autoConfig !== undefined) out.autoConfig = autoConfig;
  const overrides = validateOverrides(v.overrides, 'opts.overrides');
  if (overrides !== undefined) out.overrides = overrides;
  if (v.fullDps !== undefined) {
    if (v.fullDps !== 'all' && v.fullDps !== 'export') bad('opts.fullDps must be "all" or "export".');
    out.fullDps = v.fullDps;
  }
  const exp = validateBool(v.export, 'opts.export');
  if (exp !== undefined) out.export = exp;
  return out;
}

function validateSetConfigOpts(v: unknown): EngineSetConfigOptions {
  if (v === undefined || v === null) return {};
  if (!isPlainObject(v)) bad('opts must be an object.');
  const out: EngineSetConfigOptions = {};
  const autoConfig = validateAutoConfig(v.autoConfig, 'opts.autoConfig');
  if (autoConfig !== undefined) out.autoConfig = autoConfig;
  const overrides = validateOverrides(v.overrides, 'opts.overrides');
  if (overrides !== undefined) out.overrides = overrides;
  if (v.trials !== undefined) {
    if (!Number.isInteger(v.trials) || (v.trials as number) < 0 || (v.trials as number) > MAX_SETCONFIG_TRIALS) {
      bad(`opts.trials must be an integer 0-${MAX_SETCONFIG_TRIALS}.`);
    }
    out.trials = v.trials as number;
  }
  for (const k of ['catalog', 'deltas', 'export'] as const) {
    const b = validateBool(v[k], `opts.${k}`);
    if (b !== undefined) out[k] = b;
  }
  return out;
}

function validateCode(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) bad(`Missing required string field: ${field}`);
  return v;
}

function validateIndexes(v: unknown, field: string): number[] {
  if (!Array.isArray(v)) bad(`Missing required array field: ${field}`);
  if (v.length > MAX_FULLDPS_INDEXES) bad(`${field} has more than ${MAX_FULLDPS_INDEXES} entries.`);
  if (!v.every((n) => Number.isInteger(n) && n >= 0 && n < 10_000)) bad(`${field} must be non-negative integers.`);
  return v as number[];
}

function validateExportOpt(v: unknown): { export?: boolean } {
  if (v === undefined || v === null) return {};
  if (!isPlainObject(v)) bad('opts must be an object.');
  const exp = validateBool(v.export, 'opts.export');
  return exp === undefined ? {} : { export: exp };
}

function validateState(v: unknown, allowGroups: boolean): ReplayState {
  if (!isPlainObject(v)) bad('Missing required object field: state (the build this op applies to).');
  const state: ReplayState = {
    codeOrXml: validateCode(v.codeOrXml, 'state.codeOrXml'),
    calcOpts: validateCalcOpts(v.calcOpts, allowGroups),
  };
  if (v.setConfig !== undefined) state.setConfig = validateSetConfigOpts(v.setConfig);
  if (v.setFullDps !== undefined) {
    if (!isPlainObject(v.setFullDps)) bad('state.setFullDps must be an object.');
    state.setFullDps = {
      indexes: validateIndexes(v.setFullDps.indexes, 'state.setFullDps.indexes'),
      opts: validateExportOpt(v.setFullDps.opts),
    };
  }
  return state;
}

function validateSpecs(v: unknown): Array<{ key: string; values?: number[] }> {
  if (!Array.isArray(v)) bad('Missing required array field: specs');
  if (v.length > MAX_MEASURE_SPECS) bad(`specs has more than ${MAX_MEASURE_SPECS} entries.`);
  return v.map((s, i) => {
    if (!isPlainObject(s) || typeof s.key !== 'string' || s.key.length > 100) bad(`specs[${i}].key must be a string.`);
    if (s.values === undefined) return { key: s.key };
    if (!Array.isArray(s.values) || s.values.length > 50 || !s.values.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      bad(`specs[${i}].values must be up to 50 finite numbers.`);
    }
    return { key: s.key, values: s.values as number[] };
  });
}

function parseJob(urlPath: string, body: any, allowGroups: boolean): EngineJob {
  if (!isPlainObject(body)) bad('Request body must be a JSON object.');
  switch (urlPath) {
    case '/v1/calc':
      return { op: 'calc', codeOrXml: validateCode(body.codeOrXml, 'codeOrXml'), opts: validateCalcOpts(body.opts, allowGroups) };
    case '/v1/set-config':
      return { op: 'setConfig', state: validateState(body.state, allowGroups), opts: validateSetConfigOpts(body.opts) };
    case '/v1/set-full-dps':
      return {
        op: 'setFullDps',
        state: validateState(body.state, allowGroups),
        indexes: validateIndexes(body.indexes, 'indexes'),
        opts: validateExportOpt(body.opts),
      };
    case '/v1/measure':
      return { op: 'measure', state: validateState(body.state, allowGroups), specs: validateSpecs(body.specs) };
    default:
      throw new HttpError(404, `Unknown route: POST ${urlPath}`, 'not_found');
  }
}

// ---------------------------------------------------------------------------------------------
// Admission control
// ---------------------------------------------------------------------------------------------

class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  private readonly capacity: number;
  private readonly refillPerMs: number;

  constructor(perMin: number) {
    this.capacity = Math.max(1, perMin);
    this.refillPerMs = this.capacity / 60_000;
  }

  /** Returns 0 if allowed, else ms until a token is available. */
  take(key: string, now = Date.now()): number {
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: now };
    b.tokens = Math.min(this.capacity, b.tokens + (now - b.at) * this.refillPerMs);
    b.at = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      this.buckets.set(key, b);
      return 0;
    }
    this.buckets.set(key, b);
    return Math.ceil((1 - b.tokens) / this.refillPerMs);
  }

  prune(now = Date.now()): void {
    for (const [k, b] of this.buckets) {
      if (now - b.at > 120_000) this.buckets.delete(k);
    }
  }
}

function clientIp(req: IncomingMessage, header: string): string {
  const direct = req.headers[header.toLowerCase()];
  const fromHeader = Array.isArray(direct) ? direct[0] : direct;
  if (fromHeader && fromHeader.trim()) return fromHeader.trim();
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || 'unknown';
}

export async function createCalcWorkerServer(config: CalcWorkerConfig = {}): Promise<{
  server: Server;
  host: EngineHost;
  close: () => Promise<void>;
}> {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const runtimeDir = config.runtimeDir ?? process.env.POB2_RUNTIME_DIR ?? resolve(here, '../../../apps/web/public/pob-calc');
  const apiToken = (config.apiToken ?? process.env.WORKER_API_TOKEN ?? '').trim();
  const allowedOrigins =
    config.allowedOrigins ??
    (process.env.ALLOWED_ORIGINS
      ? process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
      : DEFAULT_ORIGINS);
  const maxBodyBytes = config.maxBodyBytes ?? 2 * 1024 * 1024;
  const queueMax = config.queueMax ?? envNum('QUEUE_MAX', 6);
  const perIpInFlight = config.perIpInFlight ?? envNum('PER_IP_IN_FLIGHT', 2);
  const ratePerMin = config.ratePerMin ?? envNum('RATE_PER_MIN', 60);
  const allowGroups = config.allowGroups ?? envBool('ALLOW_GROUPS', false);
  const clientIpHeader = config.clientIpHeader ?? process.env.CLIENT_IP_HEADER ?? 'true-client-ip';

  const host = new EngineHost({
    runtimeDir,
    timeoutMs: config.calcTimeoutMs ?? envNum('CALC_TIMEOUT_MS', 20_000),
    heapRecycleBytes: config.heapRecycleBytes ?? envNum('HEAP_RECYCLE_BYTES', 400 * 1024 * 1024),
    wasmMaxBytes: config.wasmMaxBytes ?? envNum('WASM_MAX_BYTES', 320 * 1024 * 1024),
    memRecycleBytes: config.memRecycleBytes ?? envNum('MEM_RECYCLE_BYTES', 460 * 1024 * 1024),
    threadUrl: config.threadUrl,
    memLog: envBool('MEM_LOG', false),
  });
  const info = await host.start();
  const startedAt = Date.now();

  // One engine, one job at a time: serialize, and count depth for admission.
  let queue: Promise<unknown> = Promise.resolve();
  let depth = 0;
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    depth += 1;
    const run = queue.then(fn, fn).finally(() => {
      depth -= 1;
    });
    queue = run.catch(() => undefined);
    return run;
  };

  const limiter = new RateLimiter(ratePerMin);
  const inFlight = new Map<string, number>();
  const pruneTimer = setInterval(() => limiter.prune(), 60_000);
  pruneTimer.unref();

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin ?? '';
    const corsOrigin =
      allowedOrigins.includes('*') ? origin || '*' : allowedOrigins.includes(origin) ? origin : undefined;

    if (req.method === 'OPTIONS') {
      sendJson(res, 204, null, corsOrigin);
      return;
    }

    const urlPath = (req.url ?? '/').split('?')[0];

    if (req.method === 'GET' && urlPath === '/health') {
      sendJson(
        res,
        200,
        {
          ok: true,
          backend: 'node-wasm',
          served: 'remote',
          pobVersion: info.pobVersion,
          pinCommit: info.pinCommit,
          bootMs: info.bootMs,
          engineReady: host.isReady,
          queueDepth: depth,
          queueMax,
          allowGroups,
          authRequired: Boolean(apiToken),
          restarts: host.restarts,
          lastRestartReason: host.lastRestartReason,
          memory: { ...processMemory(), wasm: Math.round(host.lastHeapBytes / 1048576), growRefusals: host.growRefusals },
          uptimeS: Math.round((Date.now() - startedAt) / 1000),
        },
        corsOrigin
      );
      return;
    }

    if (apiToken && req.headers.authorization !== `Bearer ${apiToken}`) {
      sendJson(res, 401, { error: 'Unauthorized: invalid or missing Bearer token.', code: 'unauthorized' }, corsOrigin);
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 404, { error: `Unknown route: ${req.method} ${urlPath}`, code: 'not_found' }, corsOrigin);
      return;
    }

    const ip = clientIp(req, clientIpHeader);
    let admitted = false;
    try {
      const job = parseJob(urlPath, await readJsonBody(req, maxBodyBytes), allowGroups);

      if ((inFlight.get(ip) ?? 0) >= perIpInFlight) {
        throw new HttpError(429, `Too many concurrent calcs from this client (max ${perIpInFlight}).`, 'too_many_in_flight');
      }
      const waitMs = limiter.take(ip);
      if (waitMs > 0) {
        const err = new HttpError(429, `Rate limit exceeded (${ratePerMin}/min).`, 'rate_limited');
        (err as any).retryAfterS = Math.ceil(waitMs / 1000);
        throw err;
      }
      if (depth >= queueMax) {
        const err = new HttpError(503, 'Calc worker is busy; try again shortly or calculate locally.', 'busy');
        (err as any).retryAfterS = 5;
        throw err;
      }

      admitted = true;
      inFlight.set(ip, (inFlight.get(ip) ?? 0) + 1);
      const result = await enqueue(() => host.run(job));
      sendJson(res, 200, result, corsOrigin);
    } catch (e: any) {
      if (e instanceof HttpError) {
        const extra: Record<string, string> = {};
        if (e.status === 429 || e.status === 503) extra['Retry-After'] = String((e as any).retryAfterS ?? 5);
        sendJson(res, e.status, { error: e.message, code: e.code }, corsOrigin, extra);
      } else if (e instanceof EngineJobError) {
        const status =
          e.code === 'decode_error' ? 400 : e.code === 'calc_timeout' ? 504 : e.code === 'engine_unavailable' ? 503 : 500;
        sendJson(res, status, { error: e.message, code: e.code }, corsOrigin);
      } else {
        console.error('[calc-worker] unexpected error:', e);
        sendJson(res, 500, { error: 'Internal worker error', code: 'internal' }, corsOrigin);
      }
    } finally {
      if (admitted) {
        const n = (inFlight.get(ip) ?? 1) - 1;
        if (n <= 0) inFlight.delete(ip);
        else inFlight.set(ip, n);
      }
    }
  });
  server.requestTimeout = 120_000;
  server.headersTimeout = 30_000;

  return {
    server,
    host,
    close: async () => {
      clearInterval(pruneTimer);
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      await host.close();
    },
  };
}

// Run standalone if invoked directly
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  createCalcWorkerServer()
    .then(({ server, host, close }) => {
      server.listen(port, '0.0.0.0', () => {
        console.log(
          `POE2 Intelligence calc-worker listening on :${port} (PoB2 ${host.info?.pobVersion}, pin ${host.info?.pinCommit?.slice(0, 8)}, boot ${host.info?.bootMs} ms)`
        );
      });
      const shutdown = (sig: string) => {
        console.log(`[calc-worker] ${sig} received, draining`);
        close().finally(() => process.exit(0));
        setTimeout(() => process.exit(0), 10_000).unref();
      };
      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error('Failed to boot calc-worker:', err);
      process.exit(1);
    });
}
