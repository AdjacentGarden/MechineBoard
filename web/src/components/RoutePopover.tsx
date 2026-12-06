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
      bg: 'bg-slate-800/80 border-slate-700',
      text: 'text-slate-400',
      shortLabel: '未探测路由',
    };
  }
  switch (route.category) {
    case 'direct-lan':
      return {
        bg: 'bg-emerald-500/10 border-emerald-500/30',
        text: 'text-emerald-300',
        shortLabel: `直连 LAN · ${route.targetEndpoint.host}`,
      };
    case 'direct-tailscale':
      return {
        bg: 'bg-cyan-500/10 border-cyan-500/30',
        text: 'text-cyan-300',
        shortLabel: `直连 Tailscale · ${route.targetEndpoint.host}`,
      };
    case 'direct-public':
      return {
        bg: 'bg-sky-500/10 border-sky-500/30',
        text: 'text-sky-300',
        shortLabel: `直连公网 · ${route.targetEndpoint.host}:${route.targetEndpoint.port}`,
      };
    case 'direct-forward':
      return {
        bg: 'bg-teal-500/10 border-teal-500/30',
        text: 'text-teal-300',
        shortLabel: `端口转发 · ${route.targetEndpoint.host}:${route.targetEndpoint.port}`,
      };
    case 'relay-1hop':
    case 'jump-1hop':
      return {
        bg: 'bg-amber-500/10 border-amber-500/30',
        text: 'text-amber-300',
        shortLabel: `1跳 (${route.chain[0]?.machineName}) → ${route.targetEndpoint.host}`,
      };
    case 'relay-jump-2hop':
      return {
        bg: 'bg-violet-500/10 border-violet-500/30',
        text: 'text-violet-300',
        shortLabel: `2跳 (${route.chain[0]?.machineName} → ${route.chain[1]?.machineName})`,
      };
    default:
      return {
        bg: 'bg-indigo-500/10 border-indigo-500/30',
        text: 'text-indigo-300',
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
    <div className="mt-2 rounded-xl border border-slate-700 bg-slate-900/95 p-3 text-xs shadow-xl">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 font-semibold text-slate-200">
          <Network className="h-3.5 w-3.5 text-cyan-400" />
          <span>智能路由详情 · {machineName}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTestRoute}
            disabled={testing}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:border-cyan-500/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${testing ? 'animate-spin' : ''}`} />
            <span>重测路径</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {testResult && (
        <div
          className={`mb-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
            testResult.success
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {testResult.success
            ? `连接测试通过 (${testResult.latencyMs ?? 0}ms)`
            : `连接测试失败: ${testResult.error}`}
        </div>
      )}

      {candidates.length === 0 ? (
        <p className="text-slate-400">当前本机未探测到可达路径（直连与跳板均不可达）。</p>
      ) : (
        <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
          {candidates.map((plan, idx) => {
            const isActive = activeRoute?.routeKey === plan.routeKey;
            return (
              <div
                key={plan.routeKey}
                className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                  isActive
                    ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-100'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {isActive ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                    ) : plan.hops === 0 ? (
                      <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    ) : (
                      <Shield className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    )}
                    <span className="font-medium truncate" title={plan.label}>
                      #{idx + 1} {plan.label}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-slate-400">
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
