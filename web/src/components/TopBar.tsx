import React, { useMemo } from 'react';
import {
  Activity,
  FolderOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Route,
  Server,
} from 'lucide-react';
import type { MachineMetrics, PollerStatus, PublicMachine } from '../../../shared/types.ts';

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
    const onlineCount = useMemo(
      () => machines.filter((m) => metricsMap[m.id]?.status === 'online').length,
      [machines, metricsMap]
    );

    return (
      <header className="sticky top-0 z-30 border-b border-black/[0.08] bg-white/75 backdrop-blur-2xl backdrop-saturate-150">
        <div className="mx-auto max-w-[1600px] px-4 sm:px-6 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Brand + macOS Segmented Navigation */}
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-gradient-to-b from-[#2997FF] to-[#0071E3] shadow-[0_2px_8px_rgba(0,113,227,0.28)]">
                  <Server className="h-[18px] w-[18px] text-white" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-[15px] font-semibold tracking-tight text-[#1D1D1F]">
                      MechineBoard
                    </h1>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide ${
                        sseConnected
                          ? 'bg-[#34C759]/12 text-[#1B7E32]'
                          : 'bg-[#FF9500]/15 text-[#B25000]'
                      }`}
                      title={sseConnected ? 'SSE 实时推送已连接' : 'SSE 重连中'}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          sseConnected ? 'bg-[#34C759] animate-pulse' : 'bg-[#FF9500]'
                        }`}
                      />
                      {sseConnected ? 'LIVE' : 'SYNC'}
                    </span>
                    <span className="hidden sm:inline-flex items-center rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#6E6E73] tabular-nums">
                      {onlineCount}/{machines.length} 在线
                    </span>
                  </div>
                  <p className="text-[11px] text-[#86868B]">异构算力监控 · 智能路由 · Web SFTP</p>
                </div>
              </div>

              {/* macOS Segmented Control */}
              <nav
                aria-label="主视图切换"
                className="flex items-center rounded-[11px] bg-black/[0.05] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => onTabChange('dashboard')}
                  className={`flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'dashboard'
                      ? 'bg-white text-[#1D1D1F] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5 text-[#0071E3]" />
                  <span>算力监控</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('files')}
                  className={`flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'files'
                      ? 'bg-white text-[#1D1D1F] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[#0071E3]" />
                  <span>文件管理</span>
                </button>
              </nav>
            </div>

            {/* Right Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-[10px] border border-black/[0.08] bg-white/90 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <select
                  aria-label="轮询间隔"
                  value={poller.intervalMs}
                  onChange={(e) => onIntervalChange(Number(e.target.value))}
                  className="bg-transparent px-2.5 py-1.5 font-medium text-[#1D1D1F] focus:outline-none"
                >
                  <option value={3000}>3s 轮询</option>
                  <option value={5000}>5s 轮询</option>
                  <option value={10000}>10s 轮询</option>
                  <option value={30000}>30s 轮询</option>
                </select>
                <button
                  type="button"
                  onClick={onTogglePause}
                  aria-label={poller.paused ? '恢复自动轮询' : '暂停自动轮询'}
                  title={poller.paused ? '恢复自动轮询' : '暂停自动轮询'}
                  className="border-l border-black/[0.08] px-2 py-1.5 text-[#6E6E73] transition hover:bg-black/[0.04] hover:text-[#1D1D1F]"
                >
                  {poller.paused ? (
                    <Play className="h-3.5 w-3.5 text-[#1B7E32]" />
                  ) : (
                    <Pause className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={onProbeAll}
                disabled={probingAll}
                className="flex items-center gap-1.5 rounded-[10px] border border-black/[0.08] bg-white/90 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:bg-white hover:border-black/[0.14] disabled:opacity-50"
                title="重新探测本机与所有节点的网络可达性并刷新智能路由"
              >
                <Route className={`h-3.5 w-3.5 text-[#0071E3] ${probingAll ? 'animate-spin' : ''}`} />
                <span>重探测路由</span>
              </button>

              <button
                type="button"
                onClick={onRefreshAll}
                disabled={refreshingAll}
                className="flex items-center gap-1.5 rounded-[10px] border border-black/[0.08] bg-white/90 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:bg-white hover:border-black/[0.14] disabled:opacity-50"
                title="立即刷新所有节点指标"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#6E6E73] ${
                    refreshingAll || poller.activePolls > 0 ? 'animate-spin text-[#0071E3]' : ''
                  }`}
                />
                <span className="hidden sm:inline">刷新</span>
              </button>

              <button
                type="button"
                onClick={onAddMachine}
                className="flex items-center gap-1.5 rounded-[10px] bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(0,113,227,0.3)] transition hover:bg-[#0077ED] active:scale-[0.99]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加机器</span>
              </button>
            </div>
          </div>
        </div>
      </header>
    );
  }
);
TopBar.displayName = 'TopBar';
