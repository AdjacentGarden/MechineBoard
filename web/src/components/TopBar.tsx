import React, { useMemo } from 'react';
import {
  Activity,
  Cpu,
  FolderOpen,
  HardDrive,
  MemoryStick,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Route,
  Server,
  Sparkles,
} from 'lucide-react';
import type { MachineMetrics, PollerStatus, PublicMachine } from '../../../shared/types.ts';
import { formatBytes } from '../utils/format.ts';

interface TopBarProps {
  machines: PublicMachine[];
  metricsMap: Record<string, MachineMetrics>;
  poller: PollerStatus;
  sseConnected: boolean;
  activeTab: 'dashboard' | 'files';
  probingAll: boolean;
  refreshingAll: boolean;
  onTabChange: (tab: 'dashboard' | 'files') => void;
  onProbeAll: () => void;
  onRefreshAll: () => void;
  onIntervalChange: (ms: number) => void;
  onTogglePause: () => void;
  onAddMachine: () => void;
}

export const TopBar: React.FC<TopBarProps> = React.memo(
  ({
    machines,
    metricsMap,
    poller,
    sseConnected,
    activeTab,
    probingAll,
    refreshingAll,
    onTabChange,
    onProbeAll,
    onRefreshAll,
    onIntervalChange,
    onTogglePause,
    onAddMachine,
  }) => {
    const kpis = useMemo(() => {
      const allMetrics = machines.map((m) => metricsMap[m.id]).filter(Boolean);
      const onlineMetrics = allMetrics.filter((m) => m.status === 'online');

      const totalGpus = onlineMetrics.reduce(
        (sum, m) => sum + m.gpus.filter((g) => g.vendor === 'nvidia' || g.memoryTotalMB !== null).length,
        0
      );
      const vramUsedMB = onlineMetrics.reduce(
        (sum, m) => sum + m.gpus.reduce((gs, g) => gs + (g.memoryUsedMB ?? 0), 0),
        0
      );
      const vramTotalMB = onlineMetrics.reduce(
        (sum, m) => sum + m.gpus.reduce((gs, g) => gs + (g.memoryTotalMB ?? 0), 0),
        0
      );
      const gpuUtils = onlineMetrics.flatMap((m) =>
        m.gpus.map((g) => g.utilizationPct).filter((v): v is number => v !== null)
      );
      const avgGpuUtil =
        gpuUtils.length > 0 ? Math.round(gpuUtils.reduce((a, b) => a + b, 0) / gpuUtils.length) : null;

      const totalCores = onlineMetrics.reduce((s, m) => s + (m.cpu?.cores ?? 0), 0);
      const ramUsed = onlineMetrics.reduce((s, m) => s + (m.memory?.usedBytes ?? 0), 0);
      const ramTotal = onlineMetrics.reduce((s, m) => s + (m.memory?.totalBytes ?? 0), 0);

      return {
        onlineCount: onlineMetrics.length,
        totalGpus,
        vramUsedMB,
        vramTotalMB,
        avgGpuUtil,
        totalCores,
        ramUsed,
        ramTotal,
      };
    }, [machines, metricsMap]);

    return (
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto max-w-[1600px] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Brand + Nav */}
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 shadow-lg shadow-cyan-500/20">
                  <Server className="h-5 w-5 text-white" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-base font-bold tracking-tight text-white">MechineBoard</h1>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        sseConnected
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      }`}
                      title={sseConnected ? 'SSE 实时推送已连接' : 'SSE 重连中'}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${sseConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`}
                      />
                      {sseConnected ? 'LIVE' : 'SYNC'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">多节点算力监控 · 智能路由 · Web SFTP</p>
                </div>
              </div>

              <nav className="flex items-center rounded-lg border border-slate-800 bg-slate-900/90 p-0.5">
                <button
                  type="button"
                  onClick={() => onTabChange('dashboard')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'dashboard'
                      ? 'bg-slate-800 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" />
                  算力监控
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('files')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'files'
                      ? 'bg-slate-800 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  文件管理
                </button>
              </nav>
            </div>

            {/* Global KPI Pills */}
            <div className="hidden xl:flex items-center gap-2.5 text-xs">
              <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
                <Server className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-slate-400">在线</span>
                <span className="font-semibold text-white">
                  {kpis.onlineCount}/{machines.length}
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
                <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                <span className="text-slate-400">GPU</span>
                <span className="font-semibold text-white">{kpis.totalGpus} 卡</span>
                {kpis.vramTotalMB > 0 && (
                  <span className="text-slate-400">
                    ({(kpis.vramUsedMB / 1024).toFixed(0)}/{(kpis.vramTotalMB / 1024).toFixed(0)} GB
                    {kpis.avgGpuUtil !== null ? ` · ${kpis.avgGpuUtil}%` : ''})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
                <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                <span className="text-slate-400">CPU</span>
                <span className="font-semibold text-white">{kpis.totalCores} vCPU</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
                <MemoryStick className="h-3.5 w-3.5 text-amber-400" />
                <span className="text-slate-400">内存</span>
                <span className="font-semibold text-white">
                  {kpis.ramTotal > 0 ? `${formatBytes(kpis.ramUsed, 0)} / ${formatBytes(kpis.ramTotal, 0)}` : '—'}
                </span>
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 text-xs">
                <select
                  aria-label="轮询间隔"
                  value={poller.intervalMs}
                  onChange={(e) => onIntervalChange(Number(e.target.value))}
                  className="bg-transparent px-2.5 py-1.5 text-slate-200 focus:outline-none"
                >
                  <option value={3000} className="bg-slate-900">3s 轮询</option>
                  <option value={5000} className="bg-slate-900">5s 轮询</option>
                  <option value={10000} className="bg-slate-900">10s 轮询</option>
                  <option value={30000} className="bg-slate-900">30s 轮询</option>
                </select>
                <button
                  type="button"
                  onClick={onTogglePause}
                  aria-label={poller.paused ? '恢复自动轮询' : '暂停自动轮询'}
                  title={poller.paused ? '恢复自动轮询' : '暂停自动轮询'}
                  className="border-l border-slate-800 px-2 py-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  {poller.paused ? <Play className="h-3.5 w-3.5 text-emerald-400" /> : <Pause className="h-3.5 w-3.5" />}
                </button>
              </div>

              <button
                type="button"
                onClick={onProbeAll}
                disabled={probingAll}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:bg-slate-800 disabled:opacity-50"
                title="重新探测本机与所有节点的网络可达性并刷新智能路由"
              >
                <Route className={`h-3.5 w-3.5 text-cyan-400 ${probingAll ? 'animate-spin' : ''}`} />
                <span>重探测路由</span>
              </button>

              <button
                type="button"
                onClick={onRefreshAll}
                disabled={refreshingAll}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
                title="立即刷新所有节点指标"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshingAll || poller.activePolls > 0 ? 'animate-spin text-cyan-400' : ''}`}
                />
                <span className="hidden sm:inline">刷新</span>
              </button>

              <button
                type="button"
                onClick={onAddMachine}
                className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-cyan-400"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加机器</span>
              </button>
            </div>
          </div>
        </div>
        {/* Mobile summary strip */}
        <div className="flex xl:hidden items-center gap-3 overflow-x-auto border-t border-slate-800/70 px-4 py-1.5 text-[11px] text-slate-400">
          <span>
            在线 <strong className="text-white">{kpis.onlineCount}/{machines.length}</strong>
          </span>
          <span>
            GPU <strong className="text-white">{kpis.totalGpus}</strong> 卡
          </span>
          {kpis.vramTotalMB > 0 && (
            <span>
              显存{' '}
              <strong className="text-white">
                {(kpis.vramUsedMB / 1024).toFixed(0)}/{(kpis.vramTotalMB / 1024).toFixed(0)} GB
              </strong>
            </span>
          )}
          <span>
            CPU <strong className="text-white">{kpis.totalCores}</strong> 核
          </span>
          <span className="flex items-center gap-1">
            <HardDrive className="h-3 w-3" />
            内存{' '}
            <strong className="text-white">
              {kpis.ramTotal > 0 ? `${formatBytes(kpis.ramUsed, 0)}/${formatBytes(kpis.ramTotal, 0)}` : '—'}
            </strong>
          </span>
        </div>
      </header>
    );
  }
);
TopBar.displayName = 'TopBar';
