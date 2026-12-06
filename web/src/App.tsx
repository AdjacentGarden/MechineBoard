import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Filter,
  LayoutGrid,
  List,
  MemoryStick,
  Search,
  Server,
  Sparkles,
  X,
} from 'lucide-react';
import type { MachineMetrics, PollerStatus, PublicMachine, RoutePlan } from '../../shared/types.ts';
import { api, subscribeMetricsStream } from './api/client.ts';
import { TopBar } from './components/TopBar.tsx';
import { MachineCard } from './components/MachineCard.tsx';
import { FileManager } from './components/FileManager.tsx';
import { MachineFormModal } from './components/MachineFormModal.tsx';
import { formatBytes } from './utils/format.ts';

const EMPTY_ROUTES: RoutePlan[] = [];

export const App: React.FC = () => {
  const [machines, setMachines] = useState<PublicMachine[]>([]);
  const [metricsMap, setMetricsMap] = useState<Record<string, MachineMetrics>>({});
  const [routesMap, setRoutesMap] = useState<Record<string, RoutePlan[]>>({});
  const [poller, setPoller] = useState<PollerStatus>({ intervalMs: 5000, paused: false, activePolls: 0 });
  const [sseConnected, setSseConnected] = useState(false);

  const [activeTab, setActiveTab] = useState<'dashboard' | 'files'>('dashboard');
  const [fileTarget, setFileTarget] = useState<{ machineId?: string; path?: string }>({});
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [onlyGpu, setOnlyGpu] = useState(false);
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [probingAll, setProbingAll] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingMachine, setEditingMachine] = useState<PublicMachine | null>(null);

  const pendingMetricsRef = useRef<Record<string, MachineMetrics>>({});
  const flushTimerRef = useRef<number | null>(null);

  const fetchInitialData = useCallback(async () => {
    try {
      const [mRes, rRes] = await Promise.all([api.listMachines(), api.getRoutes(false)]);
      setMachines(mRes.machines);
      setRoutesMap(rRes.routesByMachine);
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void fetchInitialData();

    const flushPending = () => {
      flushTimerRef.current = null;
      const batch = pendingMetricsRef.current;
      pendingMetricsRef.current = {};
      if (Object.keys(batch).length === 0) return;
      setMetricsMap((prev) => ({ ...prev, ...batch }));
    };

    const unsubscribe = subscribeMetricsStream({
      onSnapshot: ({ metrics, poller: p }) => {
        pendingMetricsRef.current = {};
        if (flushTimerRef.current !== null) {
          window.clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        const next: Record<string, MachineMetrics> = {};
        for (const item of metrics) next[item.machineId] = item;
        setMetricsMap(next);
        setPoller(p);
      },
      onMetric: (metric) => {
        pendingMetricsRef.current[metric.machineId] = metric;
        if (flushTimerRef.current === null) {
          flushTimerRef.current = window.setTimeout(flushPending, 120);
        }
      },
      onRemove: (machineId) => {
        delete pendingMetricsRef.current[machineId];
        setMetricsMap((prev) => {
          const copy = { ...prev };
          delete copy[machineId];
          return copy;
        });
      },
      onPollerStatus: setPoller,
      onConnectionChange: setSseConnected,
    });

    return () => {
      unsubscribe();
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
      }
    };
  }, [fetchInitialData]);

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
    const cpuUsages = onlineMetrics.map((m) => m.cpu?.usagePct).filter((v): v is number => typeof v === 'number');
    const avgCpuPct =
      cpuUsages.length > 0 ? Math.round(cpuUsages.reduce((a, b) => a + b, 0) / cpuUsages.length) : null;

    const ramUsed = onlineMetrics.reduce((s, m) => s + (m.memory?.usedBytes ?? 0), 0);
    const ramTotal = onlineMetrics.reduce((s, m) => s + (m.memory?.totalBytes ?? 0), 0);

    return {
      onlineCount: onlineMetrics.length,
      totalGpus,
      vramUsedMB,
      vramTotalMB,
      avgGpuUtil,
      totalCores,
      avgCpuPct,
      ramUsed,
      ramTotal,
    };
  }, [machines, metricsMap]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const m of machines) set.add(m.group);
    return ['ALL', ...Array.from(set)];
  }, [machines]);

  const filteredMachines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return machines.filter((m) => {
      if (groupFilter !== 'ALL' && m.group !== groupFilter) return false;
      const metric = metricsMap[m.id];
      if (onlyOnline && metric?.status !== 'online') return false;
      if (onlyGpu) {
        const hasNvidia =
          (metric?.gpus.some((g) => g.vendor === 'nvidia') ?? false) ||
          m.tags.some((t) => /gpu|a100|a800|4090|3090|1650/i.test(t)) ||
          /gpu|a100|a800|4090|3090|1650/i.test(m.name);
        if (!hasNvidia) return false;
      }
      if (q) {
        const hay = [
          m.name,
          m.hostname,
          m.group,
          m.description ?? '',
          ...m.tags,
          ...m.endpoints.map((e) => e.host),
          ...(metric?.gpus.map((g) => g.name) ?? []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [machines, metricsMap, groupFilter, onlyOnline, onlyGpu, search]);

  const handleProbeAll = useCallback(async () => {
    setProbingAll(true);
    try {
      const res = await api.probeAllRoutes();
      setRoutesMap(res.routesByMachine);
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbingAll(false);
    }
  }, []);

  const handleRefreshAll = useCallback(async () => {
    setRefreshingAll(true);
    try {
      await api.refreshMetrics(undefined, false);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingAll(false);
    }
  }, []);

  const handleRefreshOne = useCallback((machineId: string) => {
    void api.refreshMetrics(machineId, false).catch((err) => {
      setGlobalError(err instanceof Error ? err.message : String(err));
    });
  }, []);

  const handleIntervalChange = useCallback((ms: number) => {
    void api.setPollerConfig({ intervalMs: ms }).catch((err) => {
      setGlobalError(err instanceof Error ? err.message : String(err));
    });
  }, []);

  const handleTogglePause = useCallback(() => {
    setPoller((prev) => {
      void api.setPollerConfig({ paused: !prev.paused }).catch((err) => {
        setGlobalError(err instanceof Error ? err.message : String(err));
      });
      return prev;
    });
  }, []);

  const handleOpenFiles = useCallback((machineId: string, path?: string) => {
    setFileTarget({ machineId, path });
    setActiveTab('files');
  }, []);

  const handleEditMachine = useCallback((target: PublicMachine) => {
    setEditingMachine(target);
    setFormModalOpen(true);
  }, []);

  const handleAddMachine = useCallback(() => {
    setEditingMachine(null);
    setFormModalOpen(true);
  }, []);

  const handleCloseForm = useCallback(() => {
    setFormModalOpen(false);
    setEditingMachine(null);
  }, []);

  const handleRoutesUpdated = useCallback((machineId: string, candidates: RoutePlan[]) => {
    setRoutesMap((prev) => ({ ...prev, [machineId]: candidates }));
  }, []);

  const handleDeleteMachine = useCallback(
    async (m: PublicMachine) => {
      const extraWarn =
        m.isJumpHost || m.isRelay
          ? '\n注意：该节点是跳板机或中继节点，删除后将自动从其他机器的路由偏好中移除。'
          : '';
      const ok = window.confirm(`确定要从 MechineBoard 移除机器 "${m.name}" 吗？${extraWarn}`);
      if (!ok) return;
      try {
        await api.deleteMachine(m.id);
        await fetchInitialData();
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [fetchInitialData]
  );

  const handleSavedMachine = useCallback(async () => {
    setFormModalOpen(false);
    setEditingMachine(null);
    await fetchInitialData();
  }, [fetchInitialData]);

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F5F7] text-[#1D1D1F]">
      <TopBar
        machines={machines}
        metricsMap={metricsMap}
        poller={poller}
        sseConnected={sseConnected}
        activeTab={activeTab}
        probingAll={probingAll}
        refreshingAll={refreshingAll}
        onTabChange={setActiveTab}
        onProbeAll={handleProbeAll}
        onRefreshAll={handleRefreshAll}
        onIntervalChange={handleIntervalChange}
        onTogglePause={handleTogglePause}
        onAddMachine={handleAddMachine}
      />

      {globalError && (
        <div className="mx-auto mt-3 w-full max-w-[1600px] px-4 sm:px-6">
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#FF3B30]/25 bg-[#FF3B30]/[0.08] px-4 py-2.5 text-xs font-medium text-[#D70015]">
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              aria-label="关闭错误提示"
              className="rounded-lg p-0.5 hover:bg-[#FF3B30]/15"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'dashboard' ? (
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 sm:px-6 py-5 space-y-4">
          {/* Apple Overview KPI Strip */}
          <section aria-label="集群概览" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="flex items-center gap-3 rounded-[18px] border border-black/[0.06] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_6px_16px_rgba(0,0,0,0.02)]">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#34C759]/12 text-[#1B7E32]">
                <Server className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#6E6E73]">在线节点</div>
                <div className="text-lg font-semibold tracking-tight text-[#1D1D1F] tabular-nums">
                  {kpis.onlineCount} <span className="text-xs font-normal text-[#86868B]">/ {machines.length} 台</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-[18px] border border-black/[0.06] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_6px_16px_rgba(0,0,0,0.02)]">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#5856D6]/12 text-[#4947B8]">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#6E6E73]">GPU 算力与显存</div>
                <div className="truncate text-lg font-semibold tracking-tight text-[#1D1D1F] tabular-nums">
                  {kpis.totalGpus} 卡
                  {kpis.vramTotalMB > 0 && (
                    <span className="ml-1.5 text-xs font-normal text-[#6E6E73]">
                      {(kpis.vramUsedMB / 1024).toFixed(0)}/{(kpis.vramTotalMB / 1024).toFixed(0)} GB
                      {kpis.avgGpuUtil !== null ? ` · ${kpis.avgGpuUtil}%` : ''}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-[18px] border border-black/[0.06] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_6px_16px_rgba(0,0,0,0.02)]">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0071E3]/10 text-[#0071E3]">
                <Cpu className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#6E6E73]">CPU 总核数</div>
                <div className="text-lg font-semibold tracking-tight text-[#1D1D1F] tabular-nums">
                  {kpis.totalCores} <span className="text-xs font-normal text-[#86868B]">vCPU{kpis.avgCpuPct !== null ? ` · 均载 ${kpis.avgCpuPct}%` : ''}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-[18px] border border-black/[0.06] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_6px_16px_rgba(0,0,0,0.02)]">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FF9500]/12 text-[#B25000]">
                <MemoryStick className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#6E6E73]">集群内存</div>
                <div className="truncate text-lg font-semibold tracking-tight text-[#1D1D1F] tabular-nums">
                  {kpis.ramTotal > 0 ? (
                    <>
                      {formatBytes(kpis.ramUsed, 0)}{' '}
                      <span className="text-xs font-normal text-[#86868B]">/ {formatBytes(kpis.ramTotal, 0)}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Filter & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-black/[0.06] bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-wrap items-center gap-1 rounded-[11px] bg-black/[0.04] p-0.5">
              {groups.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGroupFilter(g)}
                  className={`rounded-[9px] px-3 py-1 text-xs font-medium transition ${
                    groupFilter === g
                      ? 'bg-white text-[#1D1D1F] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  {g === 'ALL' ? `全部 (${machines.length})` : g}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86868B]" />
                <input
                  type="text"
                  aria-label="搜索机器"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索主机名 / IP / GPU..."
                  className="w-48 sm:w-60 rounded-[10px] border border-black/[0.08] bg-[#F5F5F7] pl-8 pr-2.5 py-1.5 text-xs text-[#1D1D1F] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0071E3]/15"
                />
              </div>

              <button
                type="button"
                aria-pressed={onlyGpu}
                onClick={() => setOnlyGpu((v) => !v)}
                className={`flex items-center gap-1 rounded-[10px] border px-2.5 py-1.5 text-xs font-medium transition ${
                  onlyGpu
                    ? 'border-[#5856D6]/30 bg-[#5856D6]/10 text-[#4947B8]'
                    : 'border-black/[0.08] bg-[#F5F5F7] text-[#6E6E73] hover:text-[#1D1D1F]'
                }`}
              >
                <Filter className="h-3 w-3" />
                <span>仅 GPU</span>
              </button>

              <button
                type="button"
                aria-pressed={onlyOnline}
                onClick={() => setOnlyOnline((v) => !v)}
                className={`rounded-[10px] border px-2.5 py-1.5 text-xs font-medium transition ${
                  onlyOnline
                    ? 'border-[#34C759]/30 bg-[#34C759]/12 text-[#1B7E32]'
                    : 'border-black/[0.08] bg-[#F5F5F7] text-[#6E6E73] hover:text-[#1D1D1F]'
                }`}
              >
                仅在线
              </button>

              <div className="flex items-center rounded-[10px] bg-black/[0.05] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="卡片视图"
                  title="卡片视图"
                  className={`rounded-[8px] p-1.5 transition ${
                    viewMode === 'grid'
                      ? 'bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  aria-label="紧凑列表视图"
                  title="紧凑列表视图"
                  className={`rounded-[8px] p-1.5 transition ${
                    viewMode === 'table'
                      ? 'bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Machine Grid or Compact Table */}
          {viewMode === 'grid' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
              {filteredMachines.map((m) => (
                <MachineCard
                  key={m.id}
                  machine={m}
                  metrics={metricsMap[m.id]}
                  candidateRoutes={routesMap[m.id] ?? EMPTY_ROUTES}
                  onOpenFiles={handleOpenFiles}
                  onEdit={handleEditMachine}
                  onDelete={handleDeleteMachine}
                  onRefreshOne={handleRefreshOne}
                  onRoutesUpdated={handleRoutesUpdated}
                />
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-[20px] border border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.03)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-black/[0.06] bg-[#FAFAFC] text-[11px] text-[#86868B]">
                  <tr>
                    <th className="px-4 py-3 font-medium">节点</th>
                    <th className="px-3 py-3 font-medium">状态</th>
                    <th className="px-3 py-3 font-medium">当前路由</th>
                    <th className="px-3 py-3 font-medium">CPU</th>
                    <th className="px-3 py-3 font-medium">内存</th>
                    <th className="px-3 py-3 font-medium">GPU 概览</th>
                    <th className="px-4 py-3 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {filteredMachines.map((m) => {
                    const mt = metricsMap[m.id];
                    const rowStatus = !m.enabled ? 'disabled' : mt?.status ?? 'connecting';
                    const gpuSummary = mt?.gpus.length
                      ? mt.gpus
                          .map((g) => `#${g.index}:${g.utilizationPct ?? '—'}%/${g.memoryUsedMB ?? '—'}MB`)
                          .join(' · ')
                      : '—';
                    return (
                      <tr key={m.id} className="hover:bg-[#0071E3]/[0.03]">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[#1D1D1F]">{m.name}</div>
                          <div className="font-mono text-[11px] text-[#6E6E73]">
                            {m.username}@{m.hostname}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              rowStatus === 'online'
                                ? 'bg-[#34C759]/12 text-[#1B7E32]'
                                : rowStatus === 'offline'
                                  ? 'bg-[#FF3B30]/10 text-[#D70015]'
                                  : rowStatus === 'disabled'
                                    ? 'bg-black/[0.06] text-[#6E6E73]'
                                    : 'bg-[#FF9500]/14 text-[#B25000]'
                            }`}
                          >
                            {rowStatus}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#3A3A3C] max-w-xs truncate">
                          {mt?.activeRoute?.label ?? routesMap[m.id]?.[0]?.label ?? '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#1D1D1F]">
                          {mt?.cpu ? `${mt.cpu.usagePct}% (${mt.cpu.cores}c)` : '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#1D1D1F]">
                          {mt?.memory
                            ? `${formatBytes(mt.memory.usedBytes, 0)}/${formatBytes(mt.memory.totalBytes, 0)} (${mt.memory.usedPct}%)`
                            : '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#3A3A3C] max-w-xs truncate" title={gpuSummary}>
                          {gpuSummary}
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-2.5 whitespace-nowrap font-medium">
                          <button
                            type="button"
                            onClick={() => handleOpenFiles(m.id)}
                            className="text-[#0071E3] hover:underline"
                          >
                            文件
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditMachine(m)}
                            className="text-[#1D1D1F] hover:underline"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMachine(m)}
                            className="text-[#D70015] hover:underline"
                          >
                            删除
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {filteredMachines.length === 0 && (
            <div className="rounded-[20px] border border-black/[0.06] bg-white py-14 text-center text-sm text-[#86868B]">
              没有匹配当前筛选条件的机器。
            </div>
          )}
        </main>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col h-[calc(100vh-58px)]">
          <FileManager
            machines={machines}
            metricsMap={metricsMap}
            initialMachineId={fileTarget.machineId}
            initialPath={fileTarget.path}
          />
        </div>
      )}

      {formModalOpen && (
        <MachineFormModal
          initial={editingMachine}
          allMachines={machines}
          onClose={handleCloseForm}
          onSaved={handleSavedMachine}
        />
      )}
    </div>
  );
};
