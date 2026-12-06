import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Filter, LayoutGrid, List, Search, X } from 'lucide-react';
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

  // Batch SSE metric events over 120ms to avoid N separate full-App re-renders per polling tick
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
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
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
        <div className="mx-auto mt-3 w-full max-w-[1600px] px-4">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              aria-label="关闭错误提示"
              className="rounded p-0.5 hover:bg-rose-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'dashboard' ? (
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4 space-y-4">
          {/* Filter & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {groups.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGroupFilter(g)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    groupFilter === g
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'text-slate-400 border border-transparent hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {g === 'ALL' ? `全部 (${machines.length})` : g}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  aria-label="搜索机器"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索主机名 / IP / GPU..."
                  className="w-48 sm:w-60 rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <button
                type="button"
                aria-pressed={onlyGpu}
                onClick={() => setOnlyGpu((v) => !v)}
                className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                  onlyGpu
                    ? 'border-violet-500/40 bg-violet-500/15 text-violet-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Filter className="h-3 w-3" />
                <span>仅 GPU</span>
              </button>

              <button
                type="button"
                aria-pressed={onlyOnline}
                onClick={() => setOnlyOnline((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs transition ${
                  onlyOnline
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                仅在线
              </button>

              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="卡片视图"
                  title="卡片视图"
                  className={`rounded p-1 ${viewMode === 'grid' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  aria-label="紧凑列表视图"
                  title="紧凑列表视图"
                  className={`rounded p-1 ${viewMode === 'table' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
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
            <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/75">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                  <tr>
                    <th className="px-4 py-3">节点</th>
                    <th className="px-3 py-3">状态</th>
                    <th className="px-3 py-3">当前路由</th>
                    <th className="px-3 py-3">CPU</th>
                    <th className="px-3 py-3">内存</th>
                    <th className="px-3 py-3">GPU 概览</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredMachines.map((m) => {
                    const mt = metricsMap[m.id];
                    const rowStatus = !m.enabled ? 'disabled' : mt?.status ?? 'connecting';
                    const gpuSummary = mt?.gpus.length
                      ? mt.gpus
                          .map((g) => `#${g.index}:${g.utilizationPct ?? '—'}%/${g.memoryUsedMB ?? '—'}MB`)
                          .join(' · ')
                      : '—';
                    return (
                      <tr key={m.id} className="hover:bg-slate-800/40">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-white">{m.name}</div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {m.username}@{m.hostname}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] ${
                              rowStatus === 'online'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : rowStatus === 'offline'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : rowStatus === 'disabled'
                                    ? 'bg-slate-800 text-slate-400'
                                    : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {rowStatus}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300 max-w-xs truncate">
                          {mt?.activeRoute?.label ?? routesMap[m.id]?.[0]?.label ?? '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          {mt?.cpu ? `${mt.cpu.usagePct}% (${mt.cpu.cores}c)` : '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          {mt?.memory
                            ? `${formatBytes(mt.memory.usedBytes, 0)}/${formatBytes(mt.memory.totalBytes, 0)} (${mt.memory.usedPct}%)`
                            : '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono max-w-xs truncate" title={gpuSummary}>
                          {gpuSummary}
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleOpenFiles(m.id)}
                            className="text-cyan-300 hover:underline"
                          >
                            文件
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditMachine(m)}
                            className="text-slate-300 hover:underline"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMachine(m)}
                            className="text-rose-400 hover:underline"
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
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 py-12 text-center text-sm text-slate-400">
              没有匹配当前筛选条件的机器。
            </div>
          )}
        </main>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col h-[calc(100vh-64px)]">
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
