import { EventEmitter } from 'node:events';
import type { Machine, MachineMetrics, PollerStatus } from '../../../shared/types.js';
import { MachineStore } from '../store/machineStore.js';
import { ProbeCache } from '../ssh/probe.js';
import { SshPool } from '../ssh/pool.js';
import { getCollectCommand, parseTelemetryByOs } from './collectors.js';

const MAX_HISTORY = 30;
const MAX_CONCURRENCY = 6;

export class MetricsPoller extends EventEmitter {
  private metrics = new Map<string, MachineMetrics>();
  private inFlight = new Set<string>();
  private repollRequested = new Set<string>();
  private nextAllowedAt = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private intervalMs = 5000;
  private paused = false;
  private lastTickAt?: string;

  constructor(
    private store: MachineStore,
    private probeCache: ProbeCache,
    private sshPool: SshPool
  ) {
    super();
    this.setMaxListeners(100);
    this.syncWithStore();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    // Schedule next tick only after initial poll finishes so initial probe doesn't overlap
    void this.pollAll(true)
      .catch((err) => {
        console.error('[MetricsPoller] initial poll error:', err);
      })
      .finally(() => {
        if (this.running && !this.paused) {
          this.scheduleNext();
        }
      });
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    if (this.timer) clearTimeout(this.timer);
    if (!this.running || this.paused) return;
    this.timer = setTimeout(async () => {
      if (!this.running || this.paused) return;
      try {
        await this.pollAll(false);
      } catch (err) {
        console.error('[MetricsPoller] poll tick error:', err);
      } finally {
        if (this.running && !this.paused) {
          this.scheduleNext();
        }
      }
    }, this.intervalMs);
  }

  setConfig(opts: { intervalMs?: number; paused?: boolean }): PollerStatus {
    if (typeof opts.intervalMs === 'number' && opts.intervalMs >= 2000 && opts.intervalMs <= 120_000) {
      this.intervalMs = opts.intervalMs;
    }
    if (typeof opts.paused === 'boolean') {
      this.paused = opts.paused;
    }
    if (this.paused) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
    } else if (this.running) {
      this.scheduleNext();
    }
    const status = this.getStatus();
    this.emit('pollerStatus', status);
    return status;
  }

  getStatus(): PollerStatus {
    return {
      intervalMs: this.intervalMs,
      paused: this.paused,
      activePolls: this.inFlight.size,
      lastTickAt: this.lastTickAt,
    };
  }

  syncWithStore(): void {
    const machines = this.store.list();
    const validIds = new Set(machines.map((m) => m.id));

    for (const key of Array.from(this.metrics.keys())) {
      if (!validIds.has(key)) {
        this.metrics.delete(key);
        this.nextAllowedAt.delete(key);
        this.repollRequested.delete(key);
        this.emit('remove', key);
      }
    }

    for (const m of machines) {
      if (!this.metrics.has(m.id)) {
        this.metrics.set(m.id, this.createInitialMetrics(m));
      } else if (!m.enabled) {
        const cur = this.metrics.get(m.id)!;
        this.metrics.set(m.id, { ...cur, status: 'disabled' });
      }
    }
  }

  private createInitialMetrics(m: Machine): MachineMetrics {
    return {
      machineId: m.id,
      status: m.enabled ? 'connecting' : 'disabled',
      collectedAt: new Date().toISOString(),
      consecutiveFailures: 0,
      cpu: null,
      memory: null,
      disks: [],
      gpus: [],
      history: {
        timestamps: [],
        cpuPct: [],
        memPct: [],
        gpuPct: [],
      },
    };
  }

  getAllMetrics(): MachineMetrics[] {
    this.syncWithStore();
    return Array.from(this.metrics.values());
  }

  getMachineMetrics(machineId: string): MachineMetrics | undefined {
    return this.metrics.get(machineId);
  }

  async pollAll(forceProbe = false): Promise<void> {
    this.syncWithStore();
    const machines = this.store.list();
    this.lastTickAt = new Date().toISOString();

    if (forceProbe) {
      this.nextAllowedAt.clear();
      await this.probeCache.probeAll(machines, true);
    }

    const now = Date.now();
    const targets = machines.filter((m) => {
      if (!m.enabled) return false;
      if (this.inFlight.has(m.id)) return false;
      const allowed = this.nextAllowedAt.get(m.id) ?? 0;
      return forceProbe || now >= allowed;
    });

    let cursor = 0;
    const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, Math.max(1, targets.length)) }, async () => {
      while (cursor < targets.length) {
        const m = targets[cursor++];
        await this.pollMachine(m);
      }
    });

    await Promise.all(workers);
  }

  async pollOne(machineId: string): Promise<MachineMetrics | undefined> {
    const machine = this.store.getById(machineId);
    if (!machine) return undefined;
    this.nextAllowedAt.delete(machineId);
    if (this.inFlight.has(machineId)) {
      this.repollRequested.add(machineId);
      return this.metrics.get(machineId);
    }
    await this.pollMachine(machine);
    return this.metrics.get(machineId);
  }

  private async pollMachine(machine: Machine): Promise<void> {
    if (!machine.enabled) {
      if (!this.store.getById(machine.id)) return;
      const disabledMetric: MachineMetrics = {
        ...(this.metrics.get(machine.id) ?? this.createInitialMetrics(machine)),
        status: 'disabled',
      };
      this.metrics.set(machine.id, disabledMetric);
      this.emit('metric', disabledMetric);
      return;
    }

    if (this.inFlight.has(machine.id)) return;
    this.inFlight.add(machine.id);

    const prev = this.metrics.get(machine.id) ?? this.createInitialMetrics(machine);

    try {
      const cmd = getCollectCommand(machine.os);
      const timeoutMs = machine.os === 'windows' ? 20_000 : 15_000;
      const res = await this.sshPool.exec(machine.id, cmd, timeoutMs);

      // Guard against machine deletion while SSH command was in flight
      if (!this.store.getById(machine.id)) return;

      const parsed = parseTelemetryByOs(machine.os, res.stdout);
      const avgGpuPct =
        parsed.gpus.length > 0
          ? (() => {
              const vals = parsed.gpus.map((g) => g.utilizationPct).filter((v): v is number => v !== null);
              if (vals.length === 0) return 0;
              return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
            })()
          : 0;

      const ts = Date.now();
      const history = {
        timestamps: [...prev.history.timestamps, ts].slice(-MAX_HISTORY),
        cpuPct: [...prev.history.cpuPct, parsed.cpu?.usagePct ?? 0].slice(-MAX_HISTORY),
        memPct: [...prev.history.memPct, parsed.memory?.usedPct ?? 0].slice(-MAX_HISTORY),
        gpuPct: [...prev.history.gpuPct, avgGpuPct].slice(-MAX_HISTORY),
      };

      const updated: MachineMetrics = {
        machineId: machine.id,
        status: 'online',
        collectedAt: new Date().toISOString(),
        osName: parsed.osName,
        uptimeSeconds: parsed.uptimeSeconds,
        activeRoute: res.route,
        sshLatencyMs: res.latencyMs,
        consecutiveFailures: 0,
        cpu: parsed.cpu,
        memory: parsed.memory,
        disks: parsed.disks,
        gpus: parsed.gpus,
        history,
      };

      this.metrics.set(machine.id, updated);
      this.nextAllowedAt.delete(machine.id);
      this.emit('metric', updated);
    } catch (err) {
      if (!this.store.getById(machine.id)) return;

      const failures = prev.consecutiveFailures + 1;
      const backoffMs = Math.min(60_000, 5000 * Math.pow(2, Math.min(3, failures - 1)));
      this.nextAllowedAt.set(machine.id, Date.now() + backoffMs);

      const updated: MachineMetrics = {
        ...prev,
        status: 'offline',
        collectedAt: new Date().toISOString(),
        consecutiveFailures: failures,
        error: err instanceof Error ? err.message : String(err),
      };

      this.metrics.set(machine.id, updated);
      this.emit('metric', updated);
    } finally {
      this.inFlight.delete(machine.id);
      if (this.repollRequested.has(machine.id)) {
        this.repollRequested.delete(machine.id);
        const fresh = this.store.getById(machine.id);
        if (fresh && fresh.enabled) {
          void this.pollMachine(fresh);
        }
      }
    }
  }
}
