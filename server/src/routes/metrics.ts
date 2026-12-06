import { Router } from 'express';
import type { MachineMetrics, PollerStatus } from '../../../shared/types.js';
import { MetricsPoller } from '../metrics/poller.js';

export function createMetricsRouter(poller: MetricsPoller): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      metrics: poller.getAllMetrics(),
      poller: poller.getStatus(),
    });
  });

  router.get('/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let cleaned = false;

    const sendEvent = (event: string, data: unknown) => {
      if (cleaned || res.destroyed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('snapshot', {
      metrics: poller.getAllMetrics(),
      poller: poller.getStatus(),
    });

    const onMetric = (metric: MachineMetrics) => sendEvent('metric', metric);
    const onRemove = (machineId: string) => sendEvent('remove', { machineId });
    const onPollerStatus = (status: PollerStatus) => sendEvent('pollerStatus', status);

    poller.on('metric', onMetric);
    poller.on('remove', onRemove);
    poller.on('pollerStatus', onPollerStatus);

    const heartbeat = setInterval(() => {
      if (!cleaned && !res.destroyed && !res.writableEnded) {
        res.write(': heartbeat\n\n');
      }
    }, 20_000);

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      poller.off('metric', onMetric);
      poller.off('remove', onRemove);
      poller.off('pollerStatus', onPollerStatus);
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  router.post('/refresh', async (req, res, next) => {
    try {
      const machineId = typeof req.body?.machineId === 'string' ? req.body.machineId : undefined;
      if (machineId) {
        const updated = await poller.pollOne(machineId);
        if (!updated) {
          res.status(404).json({ error: 'Machine not found' });
          return;
        }
        res.json({ metric: updated });
        return;
      }
      await poller.pollAll(Boolean(req.body?.forceProbe));
      res.json({ metrics: poller.getAllMetrics() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/config', (req, res) => {
    const intervalMs = req.body?.intervalMs;
    const paused = req.body?.paused;
    if (intervalMs !== undefined && (typeof intervalMs !== 'number' || intervalMs < 2000 || intervalMs > 120_000)) {
      res.status(400).json({ error: 'intervalMs must be between 2000 and 120000 ms' });
      return;
    }
    if (paused !== undefined && typeof paused !== 'boolean') {
      res.status(400).json({ error: 'paused must be a boolean' });
      return;
    }
    const status = poller.setConfig({ intervalMs, paused });
    res.json({ poller: status });
  });

  return router;
}
