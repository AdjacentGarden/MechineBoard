import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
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

function OsIconBadge({ os }: { os: PublicMachine['os'] }) {
  if (os === 'windows') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0071E3]/10 text-[#0071E3]">
        <Monitor className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (os === 'macos') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-black/[0.06] text-[#1D1D1F]">
        <Laptop className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#FF9500]/12 text-[#B25000]">
      <Server className="h-3.5 w-3.5" />
    </span>
  );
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
        ? 'bg-[#34C759]/12 text-[#1B7E32]'
        : status === 'connecting'
          ? 'bg-[#FF9500]/14 text-[#B25000]'
          : status === 'disabled'
            ? 'bg-black/[0.06] text-[#6E6E73]'
            : 'bg-[#FF3B30]/10 text-[#D70015]';

    const statusDot =
      status === 'online'
        ? 'bg-[#34C759]'
        : status === 'connecting'
          ? 'bg-[#FF9500] animate-pulse'
          : status === 'disabled'
            ? 'bg-[#86868B]'
            : 'bg-[#FF3B30]';

    const statusLabel =
      status === 'online'
        ? '在线'
        : status === 'connecting'
          ? '连接中'
          : status === 'disabled'
            ? '已禁用'
            : '离线';

    return (
      <article className="flex flex-col rounded-[20px] border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.03)] transition duration-200 hover:shadow-[0_4px_12px_rgba(0,0,0,0.06),0_14px_30px_rgba(0,0,0,0.05)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <OsIconBadge os={machine.os} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate text-[14px] font-semibold tracking-tight text-[#1D1D1F]" title={machine.name}>
                  {machine.name}
                </h2>
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadge}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
                  {statusLabel}
                </span>
                {machine.isRelay && (
                  <span className="rounded-md bg-[#32ADE6]/14 px-1.5 py-0.5 text-[10px] font-medium text-[#006299]">
                    中继 VPS
                  </span>
                )}
                {machine.isJumpHost && (
                  <span className="rounded-md bg-[#FF9500]/14 px-1.5 py-0.5 text-[10px] font-medium text-[#B25000]">
                    跳板机
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#6E6E73]">
                <span className="font-mono text-[#3A3A3C]">{machine.username}@{machine.hostname}</span>
                <span>·</span>
                <span>{metrics?.osName || machine.os.toUpperCase()}</span>
                {metrics?.uptimeSeconds !== undefined && (
                  <>
                    <span>·</span>
                    <span className="tabular-nums">运行 {formatDuration(metrics.uptimeSeconds)}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenFiles(machine.id)}
              className="flex items-center gap-1 rounded-lg bg-[#0071E3]/10 px-2.5 py-1 text-[11px] font-semibold text-[#0071E3] transition hover:bg-[#0071E3]/15"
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
              className="rounded-lg p-1.5 text-[#86868B] transition hover:bg-black/[0.05] hover:text-[#1D1D1F]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onEdit(machine)}
              aria-label={`编辑 ${machine.name}`}
              title="编辑机器配置"
              className="rounded-lg p-1.5 text-[#86868B] transition hover:bg-black/[0.05] hover:text-[#1D1D1F]"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(machine)}
              aria-label={`删除 ${machine.name}`}
              title="删除机器"
              className="rounded-lg p-1.5 text-[#86868B] transition hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Route Pill */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            aria-expanded={showRoutePopover}
            onClick={() => setShowRoutePopover((v) => !v)}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:brightness-95 ${routeStyle.bg} ${routeStyle.text}`}
            title="点击查看所有候选路径并测试路由"
          >
            <Route className="h-3 w-3 shrink-0" />
            <span className="truncate font-mono">{routeStyle.shortLabel}</span>
            {metrics?.sshLatencyMs && <span className="shrink-0 opacity-80 tabular-nums">· {metrics.sshLatencyMs}ms</span>}
            <ChevronDown className={`h-3 w-3 shrink-0 transition ${showRoutePopover ? 'rotate-180' : ''}`} />
          </button>
          <span className="text-[10px] text-[#86868B] tabular-nums">{formatTimeAgo(metrics?.collectedAt)}</span>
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
          <div className="mt-2.5 rounded-xl border border-[#FF3B30]/20 bg-[#FF3B30]/[0.07] px-3 py-2 text-[11px] text-[#D70015] break-all">
            {metrics.error}
          </div>
        )}

        {/* CPU & Memory */}
        {metrics?.cpu || metrics?.memory ? (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {metrics.cpu && (
              <div className="rounded-2xl border border-black/[0.045] bg-[#F5F5F7]/85 p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-[#1D1D1F]">
                    <Cpu className="h-3.5 w-3.5 text-[#0071E3]" />
                    <span className="font-semibold">CPU</span>
                    <span className="text-[11px] text-[#6E6E73] tabular-nums">{metrics.cpu.cores}核</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Sparkline values={metrics.history.cpuPct} color="#0071E3" width={46} height={16} />
                    <span className={`font-mono text-xs font-semibold tabular-nums ${pctTextClass(metrics.cpu.usagePct)}`}>
                      {metrics.cpu.usagePct}%
                    </span>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${pctColorClass(metrics.cpu.usagePct)}`}
                    style={{ width: `${metrics.cpu.usagePct}%` }}
                  />
                </div>
                {metrics.cpu.loadAvg && (
                  <div className="mt-1.5 text-[10px] font-mono text-[#6E6E73] tabular-nums">
                    Load: {metrics.cpu.loadAvg.map((v) => v.toFixed(2)).join(' ')}
                  </div>
                )}
              </div>
            )}

            {metrics.memory && (
              <div className="rounded-2xl border border-black/[0.045] bg-[#F5F5F7]/85 p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-[#1D1D1F]">
                    <MemoryStick className="h-3.5 w-3.5 text-[#FF9500]" />
                    <span className="font-semibold">内存</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Sparkline values={metrics.history.memPct} color="#FF9500" width={46} height={16} />
                    <span className={`font-mono text-xs font-semibold tabular-nums ${pctTextClass(metrics.memory.usedPct)}`}>
                      {metrics.memory.usedPct}%
                    </span>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${pctColorClass(metrics.memory.usedPct)}`}
                    style={{ width: `${metrics.memory.usedPct}%` }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between text-[10px] font-mono text-[#6E6E73] tabular-nums">
                  <span>
                    {formatBytes(metrics.memory.usedBytes)} / {formatBytes(metrics.memory.totalBytes)}
                  </span>
                  {metrics.memory.swapTotalBytes ? (
                    <span className="text-[#86868B]">
                      Swap {formatBytes(metrics.memory.swapUsedBytes ?? 0, 0)}/{formatBytes(metrics.memory.swapTotalBytes, 0)}
                    </span>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        ) : (
          status === 'connecting' && (
            <div className="mt-3 rounded-2xl border border-black/[0.045] bg-[#F5F5F7]/75 p-3 text-center text-xs text-[#6E6E73]">
              正在通过智能路由采集主机状态...
            </div>
          )
        )}

        {/* Disks (clickable to open File Manager at mount) */}
        {metrics && metrics.disks.length > 0 && (
          <div className="mt-2.5 rounded-2xl border border-black/[0.045] bg-[#F5F5F7]/85 p-3">
            <div className="flex items-center justify-between mb-1.5 text-[11px]">
              <span className="flex items-center gap-1.5 font-semibold text-[#1D1D1F]">
                <HardDrive className="h-3.5 w-3.5 text-[#34C759]" />
                存储挂载 ({metrics.disks.length})
              </span>
              <span className="text-[10px] text-[#86868B]">点击挂载点浏览文件</span>
            </div>
            <div className="space-y-1">
              {metrics.disks.slice(0, 5).map((d) => {
                const targetPath = normalizeDiskJumpPath(machine.os, d.mount);
                return (
                  <button
                    key={d.mount}
                    type="button"
                    onClick={() => onOpenFiles(machine.id, targetPath)}
                    className="group block w-full text-left rounded-xl px-2 py-1.5 transition hover:bg-white hover:shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
                    title={`在文件管理器中打开 ${d.mount}`}
                  >
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="flex items-center gap-1 font-mono font-medium text-[#0071E3] truncate max-w-[45%]">
                        <span className="truncate">{d.mount}</span>
                        <ChevronRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100 shrink-0" />
                      </span>
                      <span className="font-mono text-[#3A3A3C] tabular-nums">
                        {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)}{' '}
                        <span className={`font-semibold ${pctTextClass(d.usedPct)}`}>({d.usedPct}%)</span>
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-black/[0.07]">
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
