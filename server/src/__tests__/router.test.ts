import { describe, expect, it } from 'vitest';
import type { EndpointProbeResult, Machine } from '../../../shared/types.js';
import { buildCandidateRoutes } from '../ssh/router.js';

function makeMachine(partial: Partial<Machine> & Pick<Machine, 'id' | 'name' | 'endpoints'>): Machine {
  return {
    hostname: partial.id,
    os: 'linux',
    group: 'Test',
    tags: [],
    username: 'demo',
    authType: 'password',
    password: 'CHANGE_ME',
    routing: { mode: 'auto' },
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

function makeProbes(
  machines: Machine[],
  reachableSet: Set<string>
): Map<string, EndpointProbeResult> {
  const map = new Map<string, EndpointProbeResult>();
  for (const m of machines) {
    for (const ep of m.endpoints) {
      const key = `${m.id}::${ep.id}`;
      map.set(key, {
        machineId: m.id,
        endpointId: ep.id,
        host: ep.host,
        port: ep.port,
        network: ep.network,
        reachable: reachableSet.has(key),
        rttMs: reachableSet.has(key) ? 12 : undefined,
        probedAt: '2026-01-01T00:00:00.000Z',
      });
    }
  }
  return map;
}

describe('buildCandidateRoutes', () => {
  const vps = makeMachine({
    id: 'vps-1',
    name: 'Relay VPS',
    isRelay: true,
    endpoints: [
      { id: 'pub', label: 'Public', host: '192.0.2.10', port: 22, network: 'public', priority: 1 },
      { id: 'ts', label: 'TS', host: '100.64.0.10', port: 22, network: 'tailscale', priority: 2 },
    ],
  });

  const jump = makeMachine({
    id: 'jump-1',
    name: 'Jump GPU',
    isJumpHost: true,
    endpoints: [
      { id: 'lan', label: 'LAN', host: '10.0.0.10', port: 22, network: 'lan', priority: 1 },
      { id: 'ts', label: 'TS', host: '100.64.0.20', port: 22, network: 'tailscale', priority: 2 },
    ],
  });

  const lanTarget = makeMachine({
    id: 'gpu-lan',
    name: 'LAN GPU',
    endpoints: [
      { id: 'lan', label: 'LAN', host: '10.0.0.30', port: 22, network: 'lan', priority: 1 },
    ],
    routing: { mode: 'auto', preferredJumpIds: ['jump-1'] },
  });

  const fwdTarget = makeMachine({
    id: 'gpu-fwd',
    name: 'Forwarded GPU',
    endpoints: [
      { id: 'lan', label: 'LAN', host: '10.0.0.31', port: 22, network: 'lan', priority: 1 },
      { id: 'fwd', label: 'Fwd', host: '100.64.0.20', port: 22222, network: 'forward', priority: 2 },
    ],
    routing: { mode: 'auto', preferredJumpIds: ['jump-1'], relayIds: ['vps-1'] },
  });

  const machines = [vps, jump, lanTarget, fwdTarget];

  it('prefers 0-hop direct LAN when on the same LAN', () => {
    const probes = makeProbes(machines, new Set(['gpu-lan::lan', 'jump-1::lan', 'vps-1::pub']));
    const routes = buildCandidateRoutes('gpu-lan', machines, probes);
    expect(routes[0].hops).toBe(0);
    expect(routes[0].category).toBe('direct-lan');
  });

  it('uses 1-hop via Tailscale jump host when local Tailscale is up', () => {
    const probes = makeProbes(machines, new Set(['jump-1::ts', 'vps-1::pub']));
    const routes = buildCandidateRoutes('gpu-lan', machines, probes);
    expect(routes[0].hops).toBe(1);
    expect(routes[0].category).toBe('jump-1hop');
    expect(routes[0].chain.map((h) => h.machineId)).toEqual(['jump-1', 'gpu-lan']);
  });

  it('falls back to 2-hop (Relay -> JumpHost -> Target) when neither LAN nor Tailscale is local', () => {
    const probes = makeProbes(machines, new Set(['vps-1::pub']));
    const routes = buildCandidateRoutes('gpu-lan', machines, probes);
    expect(routes.length).toBeGreaterThan(0);
    expect(routes[0].hops).toBe(2);
    expect(routes[0].category).toBe('relay-jump-2hop');
    expect(routes[0].chain.map((h) => h.machineId)).toEqual(['vps-1', 'jump-1', 'gpu-lan']);
  });

  it('supports 1-hop relay to forwarded Tailscale endpoint', () => {
    const probes = makeProbes(machines, new Set(['vps-1::pub']));
    const routes = buildCandidateRoutes('gpu-fwd', machines, probes);
    const relayFwd = routes.find((r) => r.category === 'relay-1hop');
    expect(relayFwd).toBeDefined();
    expect(relayFwd?.targetEndpoint.port).toBe(22222);
    expect(relayFwd?.chain.map((h) => h.machineId)).toEqual(['vps-1', 'gpu-fwd']);
  });

  it('respects direct-only mode and never introduces cycles', () => {
    const directOnly = makeMachine({
      ...lanTarget,
      id: 'direct-only-node',
      routing: { mode: 'direct-only' },
    });
    const probes = makeProbes([vps, jump, directOnly], new Set(['vps-1::pub', 'jump-1::ts']));
    const routes = buildCandidateRoutes('direct-only-node', [vps, jump, directOnly], probes);
    expect(routes).toHaveLength(0);
  });

  it('honors customChain exclusively in custom routing mode', () => {
    const customTarget = makeMachine({
      ...lanTarget,
      id: 'custom-node',
      routing: { mode: 'custom', customChain: ['vps-1', 'jump-1'] },
    });
    const probes = makeProbes([vps, jump, customTarget], new Set(['vps-1::pub', 'jump-1::ts']));
    const routes = buildCandidateRoutes('custom-node', [vps, jump, customTarget], probes);
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.every((r) => r.category === 'custom')).toBe(true);
    expect(routes[0].chain.map((h) => h.machineId)).toEqual(['vps-1', 'jump-1', 'custom-node']);
  });
});
