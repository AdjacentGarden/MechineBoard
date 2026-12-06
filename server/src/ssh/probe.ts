import net from 'node:net';
import type { EndpointProbeResult, Machine } from '../../../shared/types.js';

export interface TcpProbeOutcome {
  reachable: boolean;
  rttMs?: number;
  error?: string;
}

export function probeTcp(host: string, port: number, timeoutMs = 1500): Promise<TcpProbeOutcome> {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (outcome: TcpProbeOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      socket.removeAllListeners();
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(outcome);
    };

    // Hard timer protects against slow OS DNS lookup before socket timeout engages
    const hardTimer = setTimeout(() => {
      finish({ reachable: false, error: `Timeout after ${timeoutMs}ms` });
    }, timeoutMs + 250);

    socket.setTimeout(timeoutMs);

    socket.once('connect', () => {
      finish({ reachable: true, rttMs: Math.max(1, Date.now() - started) });
    });

    socket.once('timeout', () => {
      finish({ reachable: false, error: `Timeout after ${timeoutMs}ms` });
    });

    socket.once('error', (err: Error) => {
      finish({ reachable: false, error: err.message });
    });

    try {
      socket.connect(port, host);
    } catch (err) {
      finish({ reachable: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

export class ProbeCache {
  private cache = new Map<string, EndpointProbeResult>();
  private lastProbeAt = 0;
  private generation = 0;
  private inFlight: { gen: number; promise: Promise<Map<string, EndpointProbeResult>> } | null = null;

  constructor(private ttlMs = 60_000) {}

  invalidate(): void {
    this.generation += 1;
    this.lastProbeAt = 0;
    this.cache.clear();
  }

  getCachedResults(): EndpointProbeResult[] {
    return Array.from(this.cache.values());
  }

  async probeAll(machines: Machine[], force = false): Promise<Map<string, EndpointProbeResult>> {
    const now = Date.now();
    if (!force && this.cache.size > 0 && now - this.lastProbeAt < this.ttlMs) {
      return new Map(this.cache);
    }

    if (!force && this.inFlight && this.inFlight.gen === this.generation) {
      return this.inFlight.promise;
    }

    if (force) {
      this.generation += 1;
    }

    const runGen = this.generation;
    const promise = this.runProbes(machines, runGen).finally(() => {
      if (this.inFlight?.gen === runGen) {
        this.inFlight = null;
      }
    });

    this.inFlight = { gen: runGen, promise };
    return promise;
  }

  private async runProbes(machines: Machine[], runGen: number): Promise<Map<string, EndpointProbeResult>> {
    const tasks: Array<{ machine: Machine; epIndex: number }> = [];
    for (const machine of machines) {
      if (!machine.enabled) continue;
      for (let i = 0; i < machine.endpoints.length; i++) {
        tasks.push({ machine, epIndex: i });
      }
    }

    const nextMap = new Map<string, EndpointProbeResult>();
    const concurrency = 16;
    let cursor = 0;

    const worker = async () => {
      while (cursor < tasks.length) {
        const idx = cursor++;
        const { machine, epIndex } = tasks[idx];
        const ep = machine.endpoints[epIndex];
        const res = await probeTcp(ep.host, ep.port, 1500);
        const key = `${machine.id}::${ep.id}`;
        nextMap.set(key, {
          machineId: machine.id,
          endpointId: ep.id,
          host: ep.host,
          port: ep.port,
          network: ep.network,
          reachable: res.reachable,
          rttMs: res.rttMs,
          error: res.error,
          probedAt: new Date().toISOString(),
        });
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker()));

    if (runGen === this.generation) {
      this.cache = nextMap;
      this.lastProbeAt = Date.now();
    }
    return new Map(nextMap);
  }
}
