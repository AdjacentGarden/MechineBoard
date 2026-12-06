import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { MachineStore } from './store/machineStore.js';
import { ProbeCache } from './ssh/probe.js';
import { SshPool } from './ssh/pool.js';
import { MetricsPoller } from './metrics/poller.js';
import { SftpService } from './files/sftpService.js';
import { createMachinesRouter } from './routes/machines.js';
import { createMetricsRouter } from './routes/metrics.js';
import { createFilesRouter } from './routes/files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveRepoRoot(): string {
  const candidates = [
    path.resolve(__dirname, '../..'),
    path.resolve(__dirname, '../../../..'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'shared'))) {
      return dir;
    }
  }
  return process.cwd();
}

const repoRoot = resolveRepoRoot();
const dataDir = process.env.MECHINEBOARD_DATA_DIR || path.join(repoRoot, 'data');
const port = Number(process.env.PORT || 3847);
const host = process.env.HOST || '127.0.0.1';

const store = new MachineStore({ dataDir });
const probeCache = new ProbeCache(60_000);
const sshPool = new SshPool(store, probeCache);
const poller = new MetricsPoller(store, probeCache, sshPool);
const sftpService = new SftpService(store, sshPool, poller);

const app = express();

// Restrict cross-origin requests to local UI origins by default (same-origin requests have no Origin header)
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
        return cb(null, true);
      }
      cb(new Error(`Origin ${origin} not allowed by CORS`));
    },
  })
);

app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    machineCount: store.listPublic().length,
    poller: poller.getStatus(),
    now: new Date().toISOString(),
  });
});

app.use('/api/machines', createMachinesRouter(store, probeCache, sshPool, poller));
app.use('/api/metrics', createMetricsRouter(poller));
app.use('/api/files', createFilesRouter(sftpService));

const webDist = path.join(repoRoot, 'web', 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const anyErr = err as { statusCode?: number; status?: number; code?: number | string; message?: string };
  const message = anyErr?.message || (err instanceof Error ? err.message : 'Internal server error');
  let status = anyErr?.statusCode ?? anyErr?.status ?? 500;

  if (status === 500) {
    if (anyErr?.code === 2 || /not found|no such file/i.test(message)) {
      status = 404;
    } else if (anyErr?.code === 3 || /permission denied/i.test(message)) {
      status = 403;
    } else if (/already exists/i.test(message)) {
      status = 409;
    } else if (/required|invalid|refusing|exceeds|cannot|must be/i.test(message)) {
      status = 400;
    }
  }

  res.status(status).json({ error: message });
});

const server = app.listen(port, host, () => {
  console.log(`[MechineBoard] Server listening on http://${host}:${port}`);
  console.log(`[MechineBoard] Data directory: ${dataDir} (${store.listPublic().length} machines loaded)`);
  poller.start();
});

const shutdown = () => {
  console.log('[MechineBoard] Shutting down...');
  poller.stop();
  sshPool.invalidateAll();
  server.close(() => {
    process.exit(0);
  });
  // Force-close lingering SSE connections so shutdown doesn't hang
  server.closeAllConnections?.();
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
