import { Router } from 'express';
import { ZodError } from 'zod';
import { MachineStore, MachineInputSchema, MachineUpdateSchema, toPublicMachine } from '../store/machineStore.js';
import { ProbeCache } from '../ssh/probe.js';
import { SshPool } from '../ssh/pool.js';
import { MetricsPoller } from '../metrics/poller.js';

export function createMachinesRouter(
  store: MachineStore,
  probeCache: ProbeCache,
  sshPool: SshPool,
  poller: MetricsPoller
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ machines: store.listPublic() });
  });

  router.get('/routes', async (req, res, next) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const data = await sshPool.getAllRoutesAndProbes(force);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/export', (_req, res) => {
    res.json({ machines: store.exportSanitized() });
  });

  router.post('/', (req, res, next) => {
    try {
      const input = MachineInputSchema.parse(req.body);
      const created = store.create(input);
      probeCache.invalidate();
      poller.syncWithStore();
      void poller.pollOne(created.id).catch(() => {});
      res.status(201).json({ machine: toPublicMachine(created) });
    } catch (err) {
      if (err instanceof ZodError) {
        res.status(400).json({ error: 'Validation failed', details: err.issues });
        return;
      }
      next(err);
    }
  });

  router.put('/:id', (req, res, next) => {
    try {
      const existing = store.getById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Machine not found' });
        return;
      }
      const patch = MachineUpdateSchema.parse(req.body);
      const updated = store.update(req.params.id, patch);
      if (!updated) {
        res.status(404).json({ error: 'Machine not found' });
        return;
      }
      sshPool.invalidateMachine(req.params.id);
      probeCache.invalidate();
      poller.syncWithStore();
      if (updated.enabled) {
        void poller.pollOne(updated.id).catch(() => {});
      }
      res.json({ machine: toPublicMachine(updated) });
    } catch (err) {
      if (err instanceof ZodError) {
        res.status(400).json({ error: 'Validation failed', details: err.issues });
        return;
      }
      next(err);
    }
  });

  router.delete('/:id', (req, res) => {
    const ok = store.delete(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Machine not found' });
      return;
    }
    sshPool.invalidateMachine(req.params.id);
    probeCache.invalidate();
    poller.syncWithStore();
    res.json({ deleted: true, id: req.params.id });
  });

  router.post('/:id/test', async (req, res, next) => {
    try {
      const m = store.getById(req.params.id);
      if (!m) {
        res.status(404).json({ error: 'Machine not found' });
        return;
      }
      sshPool.clearStickyRoute(req.params.id);
      const result = await sshPool.testConnection(req.params.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/probe', async (_req, res, next) => {
    try {
      sshPool.invalidateAll();
      probeCache.invalidate();
      const data = await sshPool.getAllRoutesAndProbes(true);
      // Use forceProbe=false here since getAllRoutesAndProbes(true) just populated fresh probes
      void poller.pollAll(false).catch(() => {});
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
