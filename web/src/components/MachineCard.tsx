import React, { useState } from 'react';
import {
  ChevronDown,
  Cpu,
  Edit3,
  FolderOpen,
  HardDrive,
  Laptop,
  MemoryStick,
  Monitor,
  RefreshCw,
  Route,
  Server,
  Trash2,
} from 'lucide-react';
import type { MachineMetrics, PublicMachine, RoutePlan } from '../../../shared/types.ts';
import { formatBytes, formatDuration, formatTimeAgo, pctColorClass, pctTextClass } from '../utils/format.ts';
import { GpuGrid } from './GpuGrid.tsx';
import { RoutePopover, routeBadgeStyle } from './RoutePopover.tsx';
import { Sparkline } from './Sparkline.tsx';
import { api } from '../api/client.ts';
import { normalizeDiskJumpPath } from './FileManager.tsx';

interface MachineCardProps {
  machine: PublicMachine;
  metrics?: MachineMetrics;
  candidateRoutes: RoutePlan[];
  onOpenFiles: (machineId: string, initialPath?: string) => void;
  onEdit: (machine: PublicMachine) => void;
  onDelete: (machine: PublicMachine) => void;
  onRefreshOne: (machineId: string) => void;
  onRoutesUpdated?: (machineId: string, candidates: RoutePlan[]) => void;
}

function OsIcon({ os }: { os: PublicMachine['os'] }) {
  if (os === 'windows') return <Monitor className="h-4 w-4 text-sky-400" />;
  if (os === 'macos') return <Laptop className="h-4 w-4 text-slate-200" />;
  return <Server className="h-4 w-4 text-amber-400" />;
}

export const MachineCard: React.FC<MachineCardProps> = React.memo(
  ({
    machine,
    metrics,
    candidateRoutes,
    onOpenFiles,
    onEdit,
    onDelete,
    onRefreshOne,
    onRoutesUpdated,
  }) => {
    const [showRoutePopover, setShowRoutePopover] = useState(false);
    const [testingRoute, setTestingRoute] = useState(false);
    const [routeTestResult, setRouteTestResult] = useState<{
      success: boolean;
      error?: string;
      latencyMs?: number;
    }>();

    const status = !machine.enabled ? 'disabled' : metrics?.status ?? 'connecting';
    const routeStyle = routeBadgeStyle(metrics?.activeRoute ?? candidateRoutes[0]);

    const handleTestRoute = async () => {
      setTestingRoute(true);
      setRouteTestResult(undefined);
      try {
        const res = await api.testMachine(machine.id);
        onRoutesUpdated?.(machine.id, res.candidates);
        setRouteTestResult({
          success: res.success,
          error: res.error,
          latencyMs: res.latencyMs,
        });
        if (res.success) {
          onRefreshOne(machine.id);
        }
      } catch (err) {
        setRouteTestResult({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setTestingRoute(false);
      }
    };

    const statusBadge =
      status === 'online'
        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
        : status === 'connecting'
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          : status === 'disabled'
            ? 'bg-slate-800 text-slate-400 border-slate-700'
            : 'bg-rose-500/15 text-rose-300 border-rose-500/30';

    const statusDot =
      status === 'online'
        ? 'bg-emerald-400'
        : status === 'connecting'
          ? 'bg-amber-400 animate-pulse'
          : status === 'disabled'
            ? 'bg-slate-500'
            : 'bg-rose-400';

    const statusLabel =
      status === 'online'
        ? '在线'
        : status === 'connecting'
          ? '连接中'
          : status === 'disabled'
            ? '已禁用'
            : '离线';

    return (
      <article className="flex flex-col rounded-2xl border border-slate-800/90 bg-slate-900/75 p-4 shadow-lg transition hover:border-slate-700">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <OsIcon os={machine.os} />
              <h2 className="truncate text-sm font-semibold text-white" title={machine.name}>
                {machine.name}
              </h2>
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadge}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
                {statusLabel}
              </span>
              {machine.isRelay && (
                <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300">
                  中继 VPS
                </span>
              )}
              {machine.isJumpHost && (
                <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                  跳板机
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
              <span className="font-mono">{machine.username}@{machine.hostname}</span>
              <span>·</span>
              <span>{metrics?.osName || machine.os.toUpperCase()}</span>
              {metrics?.uptimeSeconds !== undefined && (
                <>
                  <span>·</span>
                  <span>运行 {formatDuration(metrics.uptimeSeconds)}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onOpenFiles(machine.id)}
              className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2 py-1 text-[11px] font-medium text-cyan-300 transition hover:border-cyan-500/50 hover:bg-slate-800"
              title="打开文件管理器 (SFTP)"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>文件</span>
            </button>
            <button
              type="button"
              onClick={() => onRefreshOne(machine.id)}
              aria-label={`刷新 ${machine.name}`}
              title="立即刷新该节点"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onEdit(machine)}
              aria-label={`编辑 ${machine.name}`}
              title="编辑机器配置"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(machine)}
              aria-label={`删除 ${machine.name}`}
              title="删除机器"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Route Badge */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            aria-expanded={showRoutePopover}
            onClick={() => setShowRoutePopover((v) => !v)}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition hover:brightness-110 ${routeStyle.bg} ${routeStyle.text}`}
            title="点击查看所有候选路径并测试路由"
          >
            <Route className="h-3 w-3 shrink-0" />
            <span className="truncate font-mono">{routeStyle.shortLabel}</span>
            {metrics?.sshLatencyMs && <span className="shrink-0 opacity-75">· {metrics.sshLatencyMs}ms</span>}
            <ChevronDown className={`h-3 w-3 shrink-0 transition ${showRoutePopover ? 'rotate-180' : ''}`} />
          </button>
          <span className="text-[10px] text-slate-500">{formatTimeAgo(metrics?.collectedAt)}</span>
        </div>

        {showRoutePopover && (
          <RoutePopover
            machineName={machine.name}
            activeRoute={metrics?.activeRoute}
            candidates={candidateRoutes}
            testing={testingRoute}
            testResult={routeTestResult}
            onTestRoute={handleTestRoute}
            onClose={() => setShowRoutePopover(false)}
          />
        )}

        {/* Offline / Error Banner */}
        {status === 'offline' && metrics?.error && (
          <div className="mt-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300 break-all">
            {metrics.error}
          </div>
        )}

        {/* CPU & Memory */}
        {metrics?.cpu || metrics?.memory ? (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {metrics.cpu && (
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-2.5">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5 text-xs text-slate-300">
                    <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                    <span className="font-medium">CPU</span>
                    <span className="text-[11px] text-slate-400">{metrics.cpu.cores}核</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Sparkline values={metrics.history.cpuPct} color="#22d3ee" width={48} height={16} />
                    <span className={`font-mono text-xs font-semibold ${pctTextClass(metrics.cpu.usagePct)}`}>
                      {metrics.cpu.usagePct}%
                    </span>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${pctColorClass(metrics.cpu.usagePct)}`}
                    style={{ width: `${metrics.cpu.usagePct}%` }}
                  />
                </div>
                {metrics.cpu.loadAvg && (
                  <div className="mt-1 text-[10px] font-mono text-slate-500">
                    Load: {metrics.cpu.loadAvg.map((v) => v.toFixed(2)).join(' ')}
                  </div>
                )}
              </div>
            )}

            {metrics.memory && (
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-2.5">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5 text-xs text-slate-300">
                    <MemoryStick className="h-3.5 w-3.5 text-amber-400" />
                    <span className="font-medium">内存</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Sparkline values={metrics.history.memPct} color="#fbbf24" width={48} height={16} />
                    <span className={`font-mono text-xs font-semibold ${pctTextClass(metrics.memory.usedPct)}`}>
                      {metrics.memory.usedPct}%
                    </span>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${pctColorClass(metrics.memory.usedPct)}`}
                    style={{ width: `${metrics.memory.usedPct}%` }}
                  />
                </div>
                <div className="mt-1 flex justify-between text-[10px] font-mono text-slate-400">
                  <span>
                    {formatBytes(metrics.memory.usedBytes)} / {formatBytes(metrics.memory.totalBytes)}
                  </span>
                  {metrics.memory.swapTotalBytes ? (
                    <span className="text-slate-500">
                      Swap {formatBytes(metrics.memory.swapUsedBytes ?? 0, 0)}/{formatBytes(metrics.memory.swapTotalBytes, 0)}
                    </span>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        ) : (
          status === 'connecting' && (
            <div className="mt-3 rounded-xl border border-slate-800/70 bg-slate-950/40 p-3 text-center text-xs text-slate-400">
              正在通过智能路由采集主机状态...
            </div>
          )
        )}

        {/* Disks (clickable to open File Manager at mount) */}
        {metrics && metrics.disks.length > 0 && (
          <div className="mt-2.5 rounded-xl border border-slate-800/80 bg-slate-950/60 p-2.5">
            <div className="flex items-center justify-between mb-1.5 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5 font-medium text-slate-300">
                <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                存储挂载 ({metrics.disks.length})
              </span>
              <span className="text-[10px] text-slate-500">点击挂载点浏览文件</span>
            </div>
            <div className="space-y-1.5">
              {metrics.disks.slice(0, 5).map((d) => {
                const targetPath = normalizeDiskJumpPath(machine.os, d.mount);
                return (
                  <button
                    key={d.mount}
                    type="button"
                    onClick={() => onOpenFiles(machine.id, targetPath)}
                    className="group block w-full text-left rounded-md px-1.5 py-1 transition hover:bg-slate-800/70"
                    title={`在文件管理器中打开 ${d.mount}`}
                  >
                    <div className="flex items-center justify-between text-[11px] mb-0.5">
                      <span className="font-mono text-cyan-300 group-hover:underline truncate max-w-[45%]">
                        {d.mount}
                      </span>
                      <span className="font-mono text-slate-300">
                        {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)}{' '}
                        <span className={pctTextClass(d.usedPct)}>({d.usedPct}%)</span>
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full ${pctColorClass(d.usedPct)}`}
                        style={{ width: `${d.usedPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Per-GPU Grid */}
        {metrics && metrics.gpus.length > 0 && (
          <div className="mt-2.5">
            <GpuGrid gpus={metrics.gpus} />
          </div>
        )}
      </article>
    );
  }
);
MachineCard.displayName = 'MachineCard';
