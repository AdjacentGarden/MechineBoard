import React, { useState } from 'react';
import { Flame, Terminal, Zap } from 'lucide-react';
import type { GpuMetric } from '../../../shared/types.ts';
import { formatMB, pctColorClass, pctTextClass } from '../utils/format.ts';

interface GpuGridProps {
  gpus: GpuMetric[];
  compact?: boolean;
}

export const GpuGrid: React.FC<GpuGridProps> = React.memo(({ gpus, compact = false }) => {
  const [expandedProcGpu, setExpandedProcGpu] = useState<number | null>(null);

  if (!gpus || gpus.length === 0) return null;

  const gridCols =
    gpus.length === 1
      ? 'grid-cols-1'
      : gpus.length <= 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : gpus.length <= 4
          ? 'grid-cols-1 sm:grid-cols-2'
          : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-2';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <span className="font-medium text-slate-300">
          显卡状态 ({gpus.length}× {gpus[0]?.name.replace(/^NVIDIA\s+/i, '')})
        </span>
      </div>
      <div className={`grid gap-2 ${gridCols}`}>
        {gpus.map((gpu) => {
          const memPct = gpu.memoryUtilizationPct;
          const utilPct = gpu.utilizationPct;
          const procExpanded = expandedProcGpu === gpu.index;

          return (
            <div
              key={gpu.index}
              className="rounded-lg border border-slate-800/90 bg-slate-950/70 p-2.5 text-xs transition hover:border-slate-700"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="inline-flex h-4 min-w-[1.25rem] items-center justify-center rounded bg-violet-500/20 px-1 text-[10px] font-bold text-violet-300">
                    #{gpu.index}
                  </span>
                  <span className="truncate font-medium text-slate-200" title={gpu.name}>
                    {gpu.name.replace(/^NVIDIA\s+GeForce\s+/i, '').replace(/^NVIDIA\s+/i, '')}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-400">
                  {gpu.temperatureC !== null && (
                    <span className="flex items-center gap-0.5" title="核心温度">
                      <Flame
                        className={`h-3 w-3 ${
                          gpu.temperatureC >= 80
                            ? 'text-rose-400'
                            : gpu.temperatureC >= 65
                              ? 'text-amber-400'
                              : 'text-slate-400'
                        }`}
                      />
                      {gpu.temperatureC}°C
                    </span>
                  )}
                  {gpu.powerDrawW !== null && (
                    <span className="flex items-center gap-0.5" title="实时功耗">
                      <Zap className="h-3 w-3 text-amber-400/80" />
                      {Math.round(gpu.powerDrawW)}
                      {gpu.powerLimitW ? `/${Math.round(gpu.powerLimitW)}W` : 'W'}
                    </span>
                  )}
                </div>
              </div>

              {/* GPU Compute Util */}
              {utilPct !== null && (
                <div className="mb-1.5">
                  <div className="flex justify-between text-[11px] mb-0.5">
                    <span className="text-slate-400">算力占用</span>
                    <span className={`font-mono font-semibold ${pctTextClass(utilPct)}`}>{utilPct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${pctColorClass(utilPct)}`}
                      style={{ width: `${utilPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* GPU VRAM */}
              {(gpu.memoryTotalMB !== null || memPct !== null) && (
                <div>
                  <div className="flex justify-between text-[11px] mb-0.5">
                    <span className="text-slate-400">显存</span>
                    <span className="font-mono text-slate-200">
                      {gpu.memoryUsedMB !== null && gpu.memoryTotalMB !== null
                        ? `${formatMB(gpu.memoryUsedMB)} / ${formatMB(gpu.memoryTotalMB)}`
                        : gpu.memoryTotalMB !== null
                          ? `${formatMB(gpu.memoryTotalMB)}`
                          : '—'}
                      {memPct !== null && (
                        <span className={`ml-1 font-semibold ${pctTextClass(memPct)}`}>({memPct}%)</span>
                      )}
                    </span>
                  </div>
                  {memPct !== null && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${pctColorClass(memPct)}`}
                        style={{ width: `${memPct}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Processes */}
              {!compact && gpu.processes.length > 0 && (
                <div className="mt-1.5 pt-1.5 border-t border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => setExpandedProcGpu(procExpanded ? null : gpu.index)}
                    className="flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300"
                  >
                    <Terminal className="h-3 w-3" />
                    <span>{gpu.processes.length} 个计算进程</span>
                  </button>
                  {procExpanded && (
                    <div className="mt-1 space-y-0.5 text-[10px] text-slate-300 font-mono">
                      {gpu.processes.map((p) => (
                        <div key={`${p.pid}-${p.name}`} className="flex justify-between gap-2 truncate">
                          <span className="truncate" title={p.name}>
                            [{p.pid}] {p.name.split('/').pop()}
                          </span>
                          <span className="shrink-0 text-slate-400">{formatMB(p.usedMemoryMB)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});
GpuGrid.displayName = 'GpuGrid';
