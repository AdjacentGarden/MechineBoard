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

  const gridCols = gpus.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium text-[#6E6E73]">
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
              className="rounded-xl border border-black/[0.045] bg-[#F5F5F7]/85 p-2.5 text-xs transition hover:bg-[#EFEFF4]"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="inline-flex h-4 min-w-[1.3rem] items-center justify-center rounded-md bg-[#5856D6]/12 px-1 text-[10px] font-bold text-[#4947B8] tabular-nums">
                    #{gpu.index}
                  </span>
                  <span className="truncate font-semibold text-[#1D1D1F]" title={gpu.name}>
                    {gpu.name.replace(/^NVIDIA\s+GeForce\s+/i, '').replace(/^NVIDIA\s+/i, '')}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px] text-[#6E6E73] tabular-nums">
                  {gpu.temperatureC !== null && (
                    <span className="flex items-center gap-0.5" title="核心温度">
                      <Flame
                        className={`h-3 w-3 ${
                          gpu.temperatureC >= 80
                            ? 'text-[#FF3B30]'
                            : gpu.temperatureC >= 65
                              ? 'text-[#FF9500]'
                              : 'text-[#86868B]'
                        }`}
                      />
                      {gpu.temperatureC}°C
                    </span>
                  )}
                  {gpu.powerDrawW !== null && (
                    <span className="flex items-center gap-0.5" title="实时功耗">
                      <Zap className="h-3 w-3 text-[#FF9500]" />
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
                    <span className="text-[#6E6E73]">算力占用</span>
                    <span className={`font-mono font-semibold tabular-nums ${pctTextClass(utilPct)}`}>
                      {utilPct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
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
                    <span className="text-[#6E6E73]">显存</span>
                    <span className="font-mono text-[#1D1D1F] tabular-nums">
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
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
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
                <div className="mt-1.5 pt-1.5 border-t border-black/[0.06]">
                  <button
                    type="button"
                    aria-expanded={procExpanded}
                    onClick={() => setExpandedProcGpu(procExpanded ? null : gpu.index)}
                    className="flex items-center gap-1 text-[10px] font-medium text-[#0071E3] hover:underline"
                  >
                    <Terminal className="h-3 w-3" />
                    <span>{gpu.processes.length} 个计算进程</span>
                  </button>
                  {procExpanded && (
                    <div className="mt-1 space-y-0.5 rounded-lg bg-white/80 p-1.5 text-[10px] text-[#3A3A3C] font-mono border border-black/[0.05]">
                      {gpu.processes.map((p) => (
                        <div key={`${p.pid}-${p.name}`} className="flex justify-between gap-2 truncate">
                          <span className="truncate" title={p.name}>
                            [{p.pid}] {p.name.split('/').pop()}
                          </span>
                          <span className="shrink-0 text-[#6E6E73] tabular-nums">{formatMB(p.usedMemoryMB)}</span>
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
