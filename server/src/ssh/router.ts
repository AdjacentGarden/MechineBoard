import type {
  Endpoint,
  EndpointProbeResult,
  Machine,
  NetworkType,
  RouteHop,
  RoutePlan,
} from '../../../shared/types.js';

function probeLookupKey(machineId: string, endpointId: string): string {
  return `${machineId}::${endpointId}`;
}

function sortEndpointsByPriority(
  endpoints: Endpoint[],
  probes: Map<string, EndpointProbeResult>,
  machineId: string
): Endpoint[] {
  return [...endpoints].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const rttA = probes.get(probeLookupKey(machineId, a.id))?.rttMs ?? 99999;
    const rttB = probes.get(probeLookupKey(machineId, b.id))?.rttMs ?? 99999;
    return rttA - rttB;
  });
}

function pickDirectReachableEndpoints(
  machine: Machine,
  probes: Map<string, EndpointProbeResult>,
  allowedNetworks?: NetworkType[]
): Array<{ endpoint: Endpoint; rttMs?: number }> {
  const candidates = sortEndpointsByPriority(
    machine.endpoints.filter((ep) => !allowedNetworks || allowedNetworks.includes(ep.network)),
    probes,
    machine.id
  );
  const reachable: Array<{ endpoint: Endpoint; rttMs?: number }> = [];
  for (const ep of candidates) {
    const p = probes.get(probeLookupKey(machine.id, ep.id));
    if (p?.reachable) {
      reachable.push({ endpoint: ep, rttMs: p.rttMs });
    }
  }
  return reachable;
}

function bestDirectScore(machine: Machine, probes: Map<string, EndpointProbeResult>): number {
  const direct = pickDirectReachableEndpoints(machine, probes);
  if (direct.length === 0) return Number.MAX_SAFE_INTEGER;
  const best = direct[0];
  return best.endpoint.priority * 10000 + (best.rttMs ?? 5000);
}

function directCategory(network: NetworkType): RoutePlan['category'] {
  switch (network) {
    case 'lan':
      return 'direct-lan';
    case 'tailscale':
      return 'direct-tailscale';
    case 'public':
      return 'direct-public';
    case 'forward':
      return 'direct-forward';
  }
}

function makeRoutePlan(
  chain: RouteHop[],
  targetEndpoint: Endpoint,
  category: RoutePlan['category']
): RoutePlan {
  const routeKey = chain.map((h) => `${h.machineId}@${h.host}:${h.port}`).join('>');
  const label = `Local → ${chain.map((h) => `${h.machineName} (${h.host}:${h.port})`).join(' → ')}`;
  const rtts = chain.map((h) => h.rttMs).filter((v): v is number => typeof v === 'number');
  return {
    routeKey,
    label,
    hops: Math.max(0, chain.length - 1),
    chain,
    targetEndpoint,
    category,
    estimatedRttMs: rtts.length > 0 ? rtts.reduce((acc, v) => acc + v, 0) : undefined,
  };
}

function toHop(machine: Machine, ep: Endpoint, rttMs?: number): RouteHop {
  return {
    machineId: machine.id,
    machineName: machine.name,
    host: ep.host,
    port: ep.port,
    network: ep.network,
    rttMs,
  };
}

/**
 * Generates deduplicated, cycle-free candidate RoutePlans for a target machine,
 * ordered from best (0-hop direct) to 1-hop (jump or relay) to 2-hop (relay -> jump -> target).
 */
export function buildCandidateRoutes(
  targetId: string,
  machines: Machine[],
  probes: Map<string, EndpointProbeResult>
): RoutePlan[] {
  const byId = new Map(machines.map((m) => [m.id, m]));
  const target = byId.get(targetId);
  if (!target || !target.enabled) return [];

  const seenKeys = new Set<string>();
  const plans: RoutePlan[] = [];

  const pushPlan = (plan: RoutePlan) => {
    const ids = plan.chain.map((h) => h.machineId);
    if (new Set(ids).size !== ids.length) return;
    if (seenKeys.has(plan.routeKey)) return;
    seenKeys.add(plan.routeKey);
    plans.push(plan);
  };

  // 0. Custom explicit chain mode
  if (target.routing.mode === 'custom') {
    const rawIds = target.routing.customChain ?? [];
    const seenChainIds = new Set<string>();
    const chainIds: string[] = [];
    for (const cid of rawIds) {
      if (cid !== target.id && !seenChainIds.has(cid)) {
        seenChainIds.add(cid);
        chainIds.push(cid);
      }
    }
    chainIds.push(target.id);

    const chainNodes = chainIds.map((id) => byId.get(id)).filter((m): m is Machine => Boolean(m && m.enabled));
    if (chainNodes.length === chainIds.length && chainNodes.length > 0) {
      const first = chainNodes[0];
      const firstDirect = pickDirectReachableEndpoints(first, probes);
      if (firstDirect.length > 0) {
        // Build combinations (capped to avoid combinatorial explosion)
        let chains: Array<{ hops: RouteHop[]; targetEp: Endpoint }> = firstDirect.map((d) => ({
          hops: [toHop(first, d.endpoint, d.rttMs)],
          targetEp: d.endpoint,
        }));

        for (let i = 1; i < chainNodes.length; i++) {
          const prev = chainNodes[i - 1];
          const curr = chainNodes[i];
          const preferredNets: NetworkType[] = prev.isRelay
            ? ['tailscale', 'forward', 'public', 'lan']
            : ['lan', 'tailscale', 'forward', 'public'];
          const orderedEps: Endpoint[] = [];
          for (const net of preferredNets) {
            orderedEps.push(
              ...sortEndpointsByPriority(
                curr.endpoints.filter((e) => e.network === net),
                probes,
                curr.id
              )
            );
          }
          const nextChains: Array<{ hops: RouteHop[]; targetEp: Endpoint }> = [];
          for (const c of chains) {
            for (const ep of orderedEps.slice(0, 3)) {
              nextChains.push({
                hops: [...c.hops, toHop(curr, ep)],
                targetEp: ep,
              });
              if (nextChains.length >= 16) break;
            }
            if (nextChains.length >= 16) break;
          }
          chains = nextChains;
        }

        for (const c of chains) {
          pushPlan(makeRoutePlan(c.hops, c.targetEp, c.hops.length === 1 ? directCategory(c.targetEp.network) : 'custom'));
        }
      }
    }
    // Custom mode only uses explicit chain when configured
    if ((target.routing.customChain?.length ?? 0) > 0) {
      return plans;
    }
  }

  // 1. 0-Hop Direct endpoints (where local TCP probe succeeded)
  const directTargetEps = pickDirectReachableEndpoints(target, probes);
  for (const { endpoint, rttMs } of directTargetEps) {
    pushPlan(makeRoutePlan([toHop(target, endpoint, rttMs)], endpoint, directCategory(endpoint.network)));
  }

  if (target.routing.mode === 'direct-only') {
    return plans;
  }

  // Gather candidate relays: explicit relayIds first, then remaining enabled isRelay sorted by direct RTT
  const relayOrder: Machine[] = [];
  const addedRelays = new Set<string>();
  for (const rid of target.routing.relayIds ?? []) {
    const r = byId.get(rid);
    if (r && r.enabled && r.id !== target.id && !addedRelays.has(r.id)) {
      relayOrder.push(r);
      addedRelays.add(r.id);
    }
  }
  const otherRelays = machines
    .filter((m) => m.enabled && m.isRelay && m.id !== target.id && !addedRelays.has(m.id))
    .sort((a, b) => bestDirectScore(a, probes) - bestDirectScore(b, probes));
  for (const r of otherRelays) {
    relayOrder.push(r);
    addedRelays.add(r.id);
  }

  // Gather candidate jump hosts: preferredJumpIds first, then remaining enabled isJumpHost sorted by direct RTT
  const jumpOrder: Machine[] = [];
  const addedJumps = new Set<string>();
  for (const jid of target.routing.preferredJumpIds ?? []) {
    const j = byId.get(jid);
    if (j && j.enabled && j.id !== target.id && !addedJumps.has(j.id)) {
      jumpOrder.push(j);
      addedJumps.add(j.id);
    }
  }
  const otherJumps = machines
    .filter((m) => m.enabled && m.isJumpHost && m.id !== target.id && !addedJumps.has(m.id))
    .sort((a, b) => bestDirectScore(a, probes) - bestDirectScore(b, probes));
  for (const j of otherJumps) {
    jumpOrder.push(j);
    addedJumps.add(j.id);
  }

  // 2. 1-Hop via Direct-Reachable JumpHost -> Target (lan endpoints on target)
  // Ordered before Relay 1-hop because direct local/Tailscale jump host avoids external VPS detour
  const targetLanEps = sortEndpointsByPriority(
    target.endpoints.filter((e) => e.network === 'lan'),
    probes,
    target.id
  );
  if (targetLanEps.length > 0) {
    for (const jump of jumpOrder) {
      const jumpDirectEps = pickDirectReachableEndpoints(jump, probes);
      for (const { endpoint: jumpEp, rttMs } of jumpDirectEps) {
        for (const tEp of targetLanEps) {
          pushPlan(makeRoutePlan([toHop(jump, jumpEp, rttMs), toHop(target, tEp)], tEp, 'jump-1hop'));
        }
      }
    }
  }

  // 3. 1-Hop via Relay -> Target (tailscale, forward, or public endpoints on target)
  const targetOverlayEps = sortEndpointsByPriority(
    target.endpoints.filter((e) => e.network === 'tailscale' || e.network === 'forward' || e.network === 'public'),
    probes,
    target.id
  );
  if (targetOverlayEps.length > 0) {
    for (const relay of relayOrder) {
      const relayDirectEps = pickDirectReachableEndpoints(relay, probes);
      for (const { endpoint: relayEp, rttMs } of relayDirectEps) {
        for (const tEp of targetOverlayEps) {
          pushPlan(makeRoutePlan([toHop(relay, relayEp, rttMs), toHop(target, tEp)], tEp, 'relay-1hop'));
        }
      }
    }
  }

  // 4. 2-Hop via Relay -> JumpHost (tailscale/forward) -> Target (lan)
  if (targetLanEps.length > 0) {
    for (const jump of jumpOrder) {
      const jumpOverlayEps = sortEndpointsByPriority(
        jump.endpoints.filter((e) => e.network === 'tailscale' || e.network === 'forward'),
        probes,
        jump.id
      );
      if (jumpOverlayEps.length === 0) continue;

      for (const relay of relayOrder) {
        if (relay.id === jump.id) continue;
        const relayDirectEps = pickDirectReachableEndpoints(relay, probes);
        for (const { endpoint: relayEp, rttMs } of relayDirectEps) {
          for (const jumpEp of jumpOverlayEps) {
            for (const tEp of targetLanEps) {
              pushPlan(
                makeRoutePlan(
                  [toHop(relay, relayEp, rttMs), toHop(jump, jumpEp), toHop(target, tEp)],
                  tEp,
                  'relay-jump-2hop'
                )
              );
            }
          }
        }
      }
    }
  }

  return plans;
}
