import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeWasmEngine } from '@poe2-intel/engine/node';

export interface CalcWorkerConfig {
  port?: number;
  runtimeDir?: string;
  apiToken?: string;
  allowedOrigins?: string[];
  maxBodyBytes?: number;
}

const DEFAULT_ORIGINS = [
  'https://poe2-intelligence.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function sendJson(res: ServerResponse, status: number, payload: unknown, corsOrigin?: string): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Vary'] = 'Origin';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<any> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`Payload exceeds ${maxBytes} bytes limit.`);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export async function createCalcWorkerServer(config: CalcWorkerConfig = {}): Promise<{
  server: Server;
  engine: NodeWasmEngine;
  close: () => Promise<void>;
}> {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const runtimeDir = config.runtimeDir ?? resolve(here, '../../../apps/web/public/pob-calc');
  const apiToken = (config.apiToken ?? process.env.WORKER_API_TOKEN ?? '').trim();
  const allowedOrigins =
    config.allowedOrigins ??
    (process.env.ALLOWED_ORIGINS
      ? process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
      : DEFAULT_ORIGINS);
  const maxBodyBytes = config.maxBodyBytes ?? 2 * 1024 * 1024;

  const engine = new NodeWasmEngine({ runtimeDir });
  const info = await engine.init();

  // Single-concurrency serialized queue to stay comfortably within Render's 512MB RAM tier
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin ?? '';
    const corsOrigin =
      allowedOrigins.includes('*') || allowedOrigins.includes(origin) ? origin || '*' : undefined;

    if (req.method === 'OPTIONS') {
      sendJson(res, 204, {}, corsOrigin);
      return;
    }

    const urlPath = (req.url ?? '/').split('?')[0];

    if (req.method === 'GET' && urlPath === '/health') {
      sendJson(
        res,
        200,
        {
          ok: true,
          backend: 'remote-native',
          pobVersion: info.pobVersion,
          pinCommit: info.pinCommit,
          bootMs: info.bootMs,
          authRequired: Boolean(apiToken),
        },
        corsOrigin
      );
      return;
    }

    if (apiToken) {
      const auth = req.headers.authorization ?? '';
      if (auth !== `Bearer ${apiToken}`) {
        sendJson(res, 401, { error: 'Unauthorized: invalid or missing Bearer token.' }, corsOrigin);
        return;
      }
    }

    if (req.method !== 'POST') {
      sendJson(res, 404, { error: `Unknown route: ${req.method} ${urlPath}` }, corsOrigin);
      return;
    }

    try {
      const body = await readJsonBody(req, maxBodyBytes);
      if (urlPath === '/v1/calc') {
        if (!body?.codeOrXml || typeof body.codeOrXml !== 'string') {
          sendJson(res, 400, { error: 'Missing required string field: codeOrXml' }, corsOrigin);
          return;
        }
        const result = await enqueue(() => engine.calc(body.codeOrXml, body.opts ?? {}));
        sendJson(res, 200, result, corsOrigin);
        return;
      }
      if (urlPath === '/v1/set-config') {
        const result = await enqueue(() => engine.setConfig(body?.opts ?? {}));
        sendJson(res, 200, result, corsOrigin);
        return;
      }
      if (urlPath === '/v1/set-full-dps') {
        if (!Array.isArray(body?.indexes)) {
          sendJson(res, 400, { error: 'Missing required array field: indexes' }, corsOrigin);
          return;
        }
        const result = await enqueue(() => engine.setFullDps(body.indexes, body.opts ?? {}));
        sendJson(res, 200, result, corsOrigin);
        return;
      }
      if (urlPath === '/v1/measure') {
        if (!Array.isArray(body?.specs)) {
          sendJson(res, 400, { error: 'Missing required array field: specs' }, corsOrigin);
          return;
        }
        const result = await enqueue(() => engine.measure(body.specs));
        sendJson(res, 200, result, corsOrigin);
        return;
      }
      sendJson(res, 404, { error: `Unknown route: POST ${urlPath}` }, corsOrigin);
    } catch (e: any) {
      sendJson(res, 500, { error: e?.message ?? 'Internal worker error' }, corsOrigin);
    }
  });

  return {
    server,
    engine,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

// Run standalone if invoked directly
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  createCalcWorkerServer({ port })
    .then(({ server }) => {
      server.listen(port, '0.0.0.0', () => {
        console.log(`POE2 Intelligence calc-worker listening on :${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to boot calc-worker:', err);
      process.exit(1);
    });
}
