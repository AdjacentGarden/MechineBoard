import type { Duplex } from 'node:stream';
import { Client, type SFTPWrapper } from 'ssh2';
import type { EndpointProbeResult, Machine, RouteHop, RoutePlan } from '../../../shared/types.js';
import { MachineStore } from '../store/machineStore.js';
import { ProbeCache } from './probe.js';
import { buildCandidateRoutes } from './router.js';

const MAX_EXEC_OUTPUT_BYTES = 10 * 1024 * 1024; // 10MB cap

interface PooledClient {
  chainKey: string;
  machineId: string;
  hopMachineIds: Set<string>;
  client: Client;
  parentChainKey?: string;
  children: Set<string>;
  sftp?: SFTPWrapper;
  sftpPromise?: Promise<SFTPWrapper>;
  lastUsedAt: number;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
  route: RoutePlan;
  latencyMs: number;
}

export interface ConnectionTestResult {
  success: boolean;
  route?: RoutePlan;
  latencyMs?: number;
  error?: string;
  candidateCount: number;
  candidates: RoutePlan[];
}

export class SshPool {
  private clients = new Map<string, PooledClient>();
  private inFlight = new Map<string, Promise<PooledClient>>();
  private stickyRoutes = new Map<string, RoutePlan>();
  private poolGeneration = 0;
  private machineEpoch = new Map<string, number>();

  constructor(
    private store: MachineStore,
    private probeCache: ProbeCache
  ) {}

  private getMachineEpoch(machineId: string): number {
    return this.machineEpoch.get(machineId) ?? 0;
  }

  getStickyRoute(machineId: string): RoutePlan | undefined {
    return this.stickyRoutes.get(machineId);
  }

  clearStickyRoute(machineId: string): void {
    this.stickyRoutes.delete(machineId);
  }

  invalidateMachine(machineId: string): void {
    this.machineEpoch.set(machineId, this.getMachineEpoch(machineId) + 1);
    this.stickyRoutes.delete(machineId);
    for (const [key, entry] of Array.from(this.clients.entries())) {
      if (entry.machineId === machineId || entry.hopMachineIds.has(machineId)) {
        this.destroyChain(key);
      }
    }
  }

  invalidateAll(): void {
    this.poolGeneration += 1;
    this.stickyRoutes.clear();
    for (const key of Array.from(this.clients.keys())) {
      this.destroyChain(key);
    }
  }

  private destroyChain(chainKey: string): void {
    const entry = this.clients.get(chainKey);
    if (!entry) return;
    this.clients.delete(chainKey);

    for (const childKey of Array.from(entry.children)) {
      this.destroyChain(childKey);
    }

    if (entry.parentChainKey) {
      this.clients.get(entry.parentChainKey)?.children.delete(chainKey);
    }

    try {
      entry.sftp?.end();
    } catch {
      // ignore
    }
    try {
      entry.client.end();
      entry.client.destroy();
    } catch {
      // ignore
    }
  }

  private connectHop(
    hop: RouteHop,
    machine: Machine,
    sock?: Duplex,
    timeoutMs = 8000
  ): Promise<Client> {
    return new Promise((resolve, reject) => {
      const client = new Client();
      let settled = false;

      const cleanupListeners = () => {
        client.removeListener('ready', onReady);
        client.removeListener('close', onClose);
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanupListeners();
        try {
          client.destroy();
        } catch {
          // ignore
        }
        reject(err);
      };

      const onReady = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanupListeners();
        resolve(client);
      };

      const onClose = () => {
        fail(new Error(`SSH connection closed before ready on ${machine.name} (${hop.host}:${hop.port})`));
      };

      const timer = setTimeout(() => {
        fail(new Error(`SSH connect timeout (${timeoutMs}ms) to ${machine.name} (${hop.host}:${hop.port})`));
      }, timeoutMs);

      client.once('ready', onReady);
      client.once('close', onClose);
      // Persistent error listener prevents unhandled EventEmitter crashes if error fires multiple times
      client.on('error', (err) => {
        fail(new Error(`SSH error on ${machine.name} (${hop.host}:${hop.port}): ${err.message}`));
      });

      // Only reply to keyboard-interactive with password when authType is 'password'
      // (never leak a privateKey passphrase to PAM keyboard-interactive prompts)
      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        if (machine.authType === 'password' && machine.password) {
          finish(prompts.map(() => machine.password!));
        } else {
          finish(prompts.map(() => ''));
        }
      });

      const connectConfig: Parameters<Client['connect']>[0] = {
        username: machine.username,
        readyTimeout: timeoutMs,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 3,
        tryKeyboard: machine.authType === 'password',
        ...(sock ? { sock } : { host: hop.host, port: hop.port }),
      };

      if (machine.authType === 'privateKey' && machine.privateKey) {
        connectConfig.privateKey = machine.privateKey;
        if (machine.password) {
          connectConfig.passphrase = machine.password;
        }
      } else if (machine.password) {
        connectConfig.password = machine.password;
      }

      try {
        client.connect(connectConfig);
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private forwardThrough(parent: Client, targetHost: string, targetPort: number, timeoutMs = 8000): Promise<Duplex> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`SSH forwardOut timeout (${timeoutMs}ms) to ${targetHost}:${targetPort}`));
      }, timeoutMs);

      parent.forwardOut('127.0.0.1', 0, targetHost, targetPort, (err, stream) => {
        if (settled) {
          // Timeout already fired: ensure late channel is closed so we don't leak tunnels
          try {
            stream?.close?.();
            stream?.destroy?.();
          } catch {
            // ignore
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (err) {
          reject(new Error(`Tunnel forwardOut to ${targetHost}:${targetPort} failed: ${err.message}`));
        } else {
          resolve(stream);
        }
      });
    });
  }

  private async ensureHopPrefix(hops: RouteHop[]): Promise<PooledClient> {
    if (hops.length === 0) {
      throw new Error('Cannot establish SSH connection with empty hop chain');
    }

    const chainKey = hops.map((h) => `${h.machineId}@${h.host}:${h.port}`).join('>');
    const existing = this.clients.get(chainKey);
    if (existing) {
      existing.lastUsedAt = Date.now();
      return existing;
    }

    const pending = this.inFlight.get(chainKey);
    if (pending) {
      return pending;
    }

    const capturedPoolGen = this.poolGeneration;
    const capturedEpochs = hops.map((h) => [h.machineId, this.getMachineEpoch(h.machineId)] as const);
    const isStale = () =>
      this.poolGeneration !== capturedPoolGen ||
      capturedEpochs.some(([id, ep]) => this.getMachineEpoch(id) !== ep);

    const promise = (async (): Promise<PooledClient> => {
      const lastHop = hops[hops.length - 1];
      const machine = this.store.getById(lastHop.machineId);
      if (!machine || !machine.enabled) {
        throw new Error(`Machine ${lastHop.machineId} not found or disabled`);
      }

      let parentEntry: PooledClient | undefined;
      let sock: Duplex | undefined;

      if (hops.length > 1) {
        parentEntry = await this.ensureHopPrefix(hops.slice(0, -1));
        if (isStale() || this.clients.get(parentEntry.chainKey) !== parentEntry) {
          throw new Error(`Parent tunnel ${parentEntry.chainKey} invalidated while connecting`);
        }
        sock = await this.forwardThrough(parentEntry.client, lastHop.host, lastHop.port);
      }

      let client: Client;
      try {
        client = await this.connectHop(lastHop, machine, sock);
      } catch (err) {
        try {
          sock?.destroy();
        } catch {
          // ignore
        }
        throw err;
      }

      if (isStale() || (parentEntry && this.clients.get(parentEntry.chainKey) !== parentEntry)) {
        try {
          client.end();
          client.destroy();
          sock?.destroy();
        } catch {
          // ignore
        }
        throw new Error(`Connection ${chainKey} invalidated before registration`);
      }

      const pooled: PooledClient = {
        chainKey,
        machineId: lastHop.machineId,
        hopMachineIds: new Set(hops.map((h) => h.machineId)),
        client,
        parentChainKey: parentEntry?.chainKey,
        children: new Set(),
        lastUsedAt: Date.now(),
      };

      if (parentEntry) {
        parentEntry.children.add(chainKey);
      }

      client.on('close', () => {
        if (this.clients.get(chainKey) === pooled) {
          this.destroyChain(chainKey);
        }
      });

      client.on('error', () => {
        if (this.clients.get(chainKey) === pooled) {
          this.destroyChain(chainKey);
        }
      });

      this.clients.set(chainKey, pooled);
      return pooled;
    })().finally(() => {
      if (this.inFlight.get(chainKey) === promise) {
        this.inFlight.delete(chainKey);
      }
    });

    this.inFlight.set(chainKey, promise);
    return promise;
  }

  async getCandidateRoutes(machineId: string, forceProbe = false): Promise<RoutePlan[]> {
    const machines = this.store.list();
    const probes = await this.probeCache.probeAll(machines, forceProbe);
    return buildCandidateRoutes(machineId, machines, probes);
  }

  async getAllRoutesAndProbes(forceProbe = false): Promise<{
    probes: EndpointProbeResult[];
    routesByMachine: Record<string, RoutePlan[]>;
  }> {
    const machines = this.store.list();
    const probeMap = await this.probeCache.probeAll(machines, forceProbe);
    const routesByMachine: Record<string, RoutePlan[]> = {};
    for (const m of machines) {
      routesByMachine[m.id] = buildCandidateRoutes(m.id, machines, probeMap);
    }
    return {
      probes: Array.from(probeMap.values()),
      routesByMachine,
    };
  }

  private async tryConnectCandidates(
    machineId: string,
    candidates: RoutePlan[]
  ): Promise<{ pooled: PooledClient; route: RoutePlan; latencyMs: number; errors: string[] }> {
    const sticky = this.stickyRoutes.get(machineId);
    const ordered: RoutePlan[] = [];

    // Only keep sticky route first if no strictly fewer-hop direct route became available
    if (sticky) {
      const freshSticky = candidates.find((c) => c.routeKey === sticky.routeKey);
      const bestHops = candidates[0]?.hops ?? Infinity;
      if (freshSticky && freshSticky.hops <= bestHops) {
        ordered.push(freshSticky);
      } else {
        this.stickyRoutes.delete(machineId);
      }
    }

    for (const c of candidates) {
      if (!ordered.some((o) => o.routeKey === c.routeKey)) {
        ordered.push(c);
      }
    }

    const errors: string[] = [];
    const budgetStart = Date.now();
    const maxConnectBudgetMs = 14_000;
    const maxAttempts = Math.min(ordered.length, 4);

    for (let i = 0; i < maxAttempts; i++) {
      if (i > 0 && Date.now() - budgetStart >= maxConnectBudgetMs) {
        errors.push(`Skipped remaining routes after ${maxConnectBudgetMs}ms failover budget`);
        break;
      }
      const plan = ordered[i];
      const started = Date.now();
      try {
        const pooled = await this.ensureHopPrefix(plan.chain);
        this.stickyRoutes.set(machineId, plan);
        return {
          pooled,
          route: plan,
          latencyMs: Math.max(1, Date.now() - started),
          errors,
        };
      } catch (err) {
        if (this.stickyRoutes.get(machineId)?.routeKey === plan.routeKey) {
          this.stickyRoutes.delete(machineId);
        }
        errors.push(`${plan.label}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    throw new Error(`Candidate route(s) failed: ${errors.join(' | ')}`);
  }

  private async connectWithFailover(
    machineId: string,
    forceProbe = false
  ): Promise<{ pooled: PooledClient; route: RoutePlan; latencyMs: number }> {
    let candidates = await this.getCandidateRoutes(machineId, forceProbe);
    if (candidates.length > 0) {
      return await this.tryConnectCandidates(machineId, candidates);
    }

    if (!forceProbe) {
      candidates = await this.getCandidateRoutes(machineId, true);
      if (candidates.length > 0) {
        return await this.tryConnectCandidates(machineId, candidates);
      }
    }

    throw new Error('No reachable route available from current host (neither direct nor via relay/jump host)');
  }

  private execOnPooled(
    machineId: string,
    pooled: PooledClient,
    route: RoutePlan,
    connectLatencyMs: number,
    command: string,
    timeoutMs: number
  ): Promise<ExecResult> {
    const execStart = Date.now();
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;

      const finishErr = (err: Error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(err);
      };

      pooled.client.exec(command, (err, stream) => {
        if (err) {
          this.destroyChain(pooled.chainKey);
          this.stickyRoutes.delete(machineId);
          finishErr(err);
          return;
        }

        let stdout = '';
        let stderr = '';
        let stdoutBytes = 0;
        let stderrBytes = 0;
        let exitCode: number | null = null;

        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            stream.close();
            stream.destroy?.();
          } catch {
            // ignore
          }
          // Evict hung/blackholed session so next call establishes a healthy route
          this.destroyChain(pooled.chainKey);
          this.stickyRoutes.delete(machineId);
          reject(new Error(`Command timed out after ${timeoutMs}ms on ${machineId}`));
        }, timeoutMs);

        stream.on('data', (chunk: Buffer) => {
          if (stdoutBytes < MAX_EXEC_OUTPUT_BYTES) {
            stdoutBytes += chunk.length;
            stdout += chunk.toString('utf8');
          }
        });

        stream.stderr.on('data', (chunk: Buffer) => {
          if (stderrBytes < MAX_EXEC_OUTPUT_BYTES) {
            stderrBytes += chunk.length;
            stderr += chunk.toString('utf8');
          }
        });

        stream.on('exit', (code: number | null) => {
          exitCode = code;
        });

        stream.on('close', () => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          pooled.lastUsedAt = Date.now();
          resolve({
            stdout,
            stderr,
            code: exitCode,
            route,
            latencyMs: Math.max(connectLatencyMs, Date.now() - execStart),
          });
        });

        stream.on('error', (streamErr: Error) => {
          finishErr(streamErr);
        });
      });
    });
  }

  async exec(machineId: string, command: string, timeoutMs = 15_000): Promise<ExecResult> {
    const first = await this.connectWithFailover(machineId);
    try {
      return await this.execOnPooled(machineId, first.pooled, first.route, first.latencyMs, command, timeoutMs);
    } catch (err) {
      // If an existing pooled connection just broke on exec, reconnect once
      if (!this.clients.has(first.pooled.chainKey)) {
        const retry = await this.connectWithFailover(machineId, false);
        return await this.execOnPooled(machineId, retry.pooled, retry.route, retry.latencyMs, command, timeoutMs);
      }
      throw err;
    }
  }

  private openSftpOnPooled(machineId: string, pooled: PooledClient): Promise<SFTPWrapper> {
    if (pooled.sftp) {
      return Promise.resolve(pooled.sftp);
    }
    if (pooled.sftpPromise) {
      return pooled.sftpPromise;
    }

    pooled.sftpPromise = new Promise<SFTPWrapper>((resolve, reject) => {
      pooled.client.sftp((err, sftp) => {
        if (err) {
          pooled.sftpPromise = undefined;
          this.destroyChain(pooled.chainKey);
          this.stickyRoutes.delete(machineId);
          reject(err);
          return;
        }
        pooled.sftp = sftp;
        pooled.sftpPromise = undefined;
        const clearSftp = () => {
          if (pooled.sftp === sftp) pooled.sftp = undefined;
        };
        sftp.once('close', clearSftp);
        sftp.once('end', clearSftp);
        sftp.on('error', clearSftp);
        resolve(sftp);
      });
    });

    return pooled.sftpPromise;
  }

  async getSftp(machineId: string): Promise<{ sftp: SFTPWrapper; route: RoutePlan }> {
    const first = await this.connectWithFailover(machineId);
    try {
      const sftp = await this.openSftpOnPooled(machineId, first.pooled);
      return { sftp, route: first.route };
    } catch (err) {
      if (!this.clients.has(first.pooled.chainKey)) {
        const retry = await this.connectWithFailover(machineId, false);
        const sftp = await this.openSftpOnPooled(machineId, retry.pooled);
        return { sftp, route: retry.route };
      }
      throw err;
    }
  }

  async testConnection(machineId: string): Promise<ConnectionTestResult> {
    const candidates = await this.getCandidateRoutes(machineId, true);
    try {
      const res = await this.exec(machineId, 'echo MECHINEBOARD_OK', 10_000);
      return {
        success: res.stdout.includes('MECHINEBOARD_OK') || res.code === 0,
        route: res.route,
        latencyMs: res.latencyMs,
        candidateCount: candidates.length,
        candidates,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        candidateCount: candidates.length,
        candidates,
      };
    }
  }
}
