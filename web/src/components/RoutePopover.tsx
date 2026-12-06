import React from 'react';
import { CheckCircle2, Globe, Network, RefreshCw, Shield, X } from 'lucide-react';
import type { RoutePlan } from '../../../shared/types.ts';

interface RoutePopoverProps {
  machineName: string;
  activeRoute?: RoutePlan;
  candidates: RoutePlan[];
  testing: boolean;
  testResult?: { success: boolean; error?: string; latencyMs?: number };
  onTestRoute: () => void;
  onClose: () => void;
}

export function routeBadgeStyle(route?: RoutePlan): { bg: string; text: string; shortLabel: string } {
  if (!route) {
    return {
      bg: 'bg-black/[0.04] border-black/[0.07]',
      text: 'text-[#6E6E73]',
      shortLabel: '未探测路由',
    };
  }
  switch (route.category) {
    case 'direct-lan':
      return {
        bg: 'bg-[#34C759]/12 border-[#34C759]/25',
        text: 'text-[#1B7E32]',
        shortLabel: `直连 LAN · ${route.targetEndpoint.host}`,
      };
    case 'direct-tailscale':
      return {
        bg: 'bg-[#0071E3]/10 border-[#0071E3]/22',
        text: 'text-[#0066CC]',
        shortLabel: `直连 Tailscale · ${route.targetEndpoint.host}`,
      };
    case 'direct-public':
      return {
        bg: 'bg-[#32ADE6]/14 border-[#32ADE6]/28',
        text: 'text-[#006299]',
        shortLabel: `直连公网 · ${route.targetEndpoint.host}:${route.targetEndpoint.port}`,
      };
    case 'direct-forward':
      return {
        bg: 'bg-[#00C7BE]/14 border-[#00C7BE]/30',
        text: 'text-[#006E69]',
        shortLabel: `端口转发 · ${route.targetEndpoint.host}:${route.targetEndpoint.port}`,
      };
    case 'relay-1hop':
    case 'jump-1hop':
      return {
        bg: 'bg-[#FF9500]/12 border-[#FF9500]/28',
        text: 'text-[#B25000]',
        shortLabel: `1跳 (${route.chain[0]?.machineName}) → ${route.targetEndpoint.host}`,
      };
    case 'relay-jump-2hop':
      return {
        bg: 'bg-[#5856D6]/12 border-[#5856D6]/25',
        text: 'text-[#4947B8]',
        shortLabel: `2跳 (${route.chain[0]?.machineName} → ${route.chain[1]?.machineName})`,
      };
    default:
      return {
        bg: 'bg-[#5856D6]/10 border-[#5856D6]/22',
        text: 'text-[#4947B8]',
        shortLabel: `${route.hops}跳 · ${route.targetEndpoint.host}`,
      };
  }
}

export const RoutePopover: React.FC<RoutePopoverProps> = ({
  machineName,
  activeRoute,
  candidates,
  testing,
  testResult,
  onTestRoute,
  onClose,
}) => {
  return (
    <div className="mt-2 rounded-2xl border border-black/[0.08] bg-white/95 p-3 text-xs shadow-[0_10px_30px_rgba(0,0,0,0.08)] backdrop-blur-xl">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 font-semibold text-[#1D1D1F]">
          <Network className="h-3.5 w-3.5 text-[#0071E3]" />
          <span>智能路由详情 · {machineName}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTestRoute}
            disabled={testing}
            className="flex items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2 py-0.5 text-[11px] font-medium text-[#1D1D1F] transition hover:bg-black/[0.06] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 text-[#0071E3] ${testing ? 'animate-spin' : ''}`} />
            <span>重测路径</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭路由详情"
            className="rounded-lg p-0.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {testResult && (
        <div
          className={`mb-2 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium ${
            testResult.success
              ? 'border-[#34C759]/30 bg-[#34C759]/10 text-[#1B7E32]'
              : 'border-[#FF3B30]/30 bg-[#FF3B30]/10 text-[#D70015]'
          }`}
        >
          {testResult.success
            ? `连接测试通过 (${testResult.latencyMs ?? 0}ms)`
            : `连接测试失败: ${testResult.error}`}
        </div>
      )}

      {candidates.length === 0 ? (
        <p className="text-[#6E6E73]">当前本机未探测到可达路径（直连与跳板均不可达）。</p>
      ) : (
        <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
          {candidates.map((plan, idx) => {
            const isActive = activeRoute?.routeKey === plan.routeKey;
            return (
              <div
                key={plan.routeKey}
                className={`flex items-start justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                  isActive
                    ? 'border-[#0071E3]/30 bg-[#0071E3]/[0.07] text-[#0051A8]'
                    : 'border-black/[0.05] bg-[#F5F5F7]/80 text-[#3A3A3C]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {isActive ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0071E3]" />
                    ) : plan.hops === 0 ? (
                      <Globe className="h-3.5 w-3.5 shrink-0 text-[#6E6E73]" />
                    ) : (
                      <Shield className="h-3.5 w-3.5 shrink-0 text-[#B25000]" />
                    )}
                    <span className="font-medium truncate" title={plan.label}>
                      #{idx + 1} {plan.label}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-[#6E6E73] tabular-nums">
                  {plan.hops === 0 ? '直连' : `${plan.hops}跳`}
                  {plan.estimatedRttMs ? ` · ${plan.estimatedRttMs}ms` : ''}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
