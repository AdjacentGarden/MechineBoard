import type { DiskMetric, GpuMetric, GpuProcess } from '../../../shared/types.js';

export interface ParsedTelemetry {
  osName?: string;
  uptimeSeconds?: number;
  cpu: {
    model?: string;
    cores: number;
    usagePct: number;
    loadAvg?: [number, number, number];
  } | null;
  memory: {
    totalBytes: number;
    usedBytes: number;
    usedPct: number;
    swapTotalBytes?: number;
    swapUsedBytes?: number;
  } | null;
  disks: DiskMetric[];
  gpus: GpuMetric[];
}

function clampPct(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val * 10) / 10));
}

function parseNum(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'N/A' || trimmed === '[N/A]' || trimmed.includes('Not Supported')) {
    return null;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function extractSections(stdout: string): Record<string, string> {
  const sections: Record<string, string> = {};
  const lines = stdout.split(/\r?\n/);
  let current: string | null = null;
  let buf: string[] = [];

  for (const line of lines) {
    const match = line.match(/^===([A-Z0-9_]+)===$/);
    if (match) {
      if (current) {
        sections[current] = buf.join('\n').trim();
      }
      current = match[1];
      buf = [];
    } else if (current) {
      buf.push(line);
    }
  }
  if (current) {
    sections[current] = buf.join('\n').trim();
  }
  return sections;
}

export function parseNvidiaSmi(gpuCsv: string, procCsv: string): GpuMetric[] {
  if (!gpuCsv || !gpuCsv.trim()) return [];

  const procsByUuid = new Map<string, GpuProcess[]>();
  if (procCsv && procCsv.trim()) {
    for (const line of procCsv.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(',').map((s) => s.trim());
      if (parts.length < 4) continue;
      const uuid = parts[0];
      const pid = Number(parts[1]);
      // Slice from end so process names containing commas don't break memory parsing
      const usedMemoryMB = parseNum(parts[parts.length - 1]) ?? 0;
      const name = parts.slice(2, -1).join(',') || 'process';
      if (!uuid || !Number.isFinite(pid)) continue;
      const list = procsByUuid.get(uuid) ?? [];
      list.push({ pid, name, usedMemoryMB });
      procsByUuid.set(uuid, list);
    }
  }

  const gpus: GpuMetric[] = [];
  for (const line of gpuCsv.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(',').map((s) => s.trim());
    if (parts.length < 7) continue;

    const index = parseNum(parts[0]) ?? gpus.length;
    const uuid = parts[1] && parts[1] !== 'N/A' ? parts[1] : undefined;
    const name = parts[2] || `NVIDIA GPU ${index}`;
    const utilizationPct = parseNum(parts[3]);
    const memoryUtilizationPctRaw = parseNum(parts[4]);
    const memoryUsedMB = parseNum(parts[5]);
    const memoryTotalMB = parseNum(parts[6]);
    const temperatureC = parseNum(parts[7]);
    const powerDrawW = parseNum(parts[8]);
    const powerLimitW = parseNum(parts[9]);

    const memoryUtilizationPct =
      memoryUsedMB !== null && memoryTotalMB !== null && memoryTotalMB > 0
        ? clampPct((memoryUsedMB / memoryTotalMB) * 100)
        : memoryUtilizationPctRaw !== null
          ? clampPct(memoryUtilizationPctRaw)
          : null;

    gpus.push({
      index,
      uuid,
      name,
      vendor: 'nvidia',
      utilizationPct: utilizationPct !== null ? clampPct(utilizationPct) : null,
      memoryUtilizationPct,
      memoryUsedMB,
      memoryTotalMB,
      temperatureC,
      powerDrawW,
      powerLimitW,
      processes: uuid ? procsByUuid.get(uuid) ?? [] : [],
    });
  }

  return gpus.sort((a, b) => a.index - b.index);
}

function parseCpuStatLine(line: string): { total: number; idle: number } | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 5 || parts[0] !== 'cpu') return null;
  const nums = parts.slice(1).map((s) => Number(s) || 0);
  const idle = (nums[3] ?? 0) + (nums[4] ?? 0);
  const total = nums.reduce((acc, v) => acc + v, 0);
  return { total, idle };
}

function parseDfLine(line: string): {
  filesystem: string;
  totalRaw: number;
  usedRaw: number;
  availRaw: number;
  mount: string;
} | null {
  // Match standard `df -P` columns from the right/numbers so mount paths with spaces stay intact
  const m = line.match(/^(\S.*?)\s+(\d+)\s+(\d+|-)\s+(\d+)\s+(\d+%|-)\s+(.+)$/);
  if (!m) return null;
  const totalRaw = Number(m[2]);
  const availRaw = Number(m[4]);
  const usedRaw = m[3] === '-' ? Math.max(0, totalRaw - availRaw) : Number(m[3]);
  return {
    filesystem: m[1].trim(),
    totalRaw,
    usedRaw: Number.isFinite(usedRaw) ? usedRaw : Math.max(0, totalRaw - availRaw),
    availRaw: Number.isFinite(availRaw) ? availRaw : Math.max(0, totalRaw - usedRaw),
    mount: m[6].trim(),
  };
}

export function parseLinuxMetrics(stdout: string): ParsedTelemetry {
  const sec = extractSections(stdout);

  let osName = 'Linux';
  let uptimeSeconds: number | undefined;
  let cores = 1;
  let cpuModel: string | undefined;
  let loadAvg: [number, number, number] | undefined;

  for (const line of (sec.META ?? '').split(/\r?\n/)) {
    if (line.startsWith('OS=')) osName = line.slice(3).trim() || osName;
    else if (line.startsWith('UPTIME=')) {
      const v = Number(line.slice(7).trim().split(/\s+/)[0]);
      if (Number.isFinite(v)) uptimeSeconds = Math.floor(v);
    } else if (line.startsWith('CORES=')) {
      const v = Number(line.slice(6).trim());
      if (Number.isFinite(v) && v > 0) cores = v;
    } else if (line.startsWith('MODEL=')) {
      cpuModel = line.slice(6).trim() || undefined;
    } else if (line.startsWith('LOAD=')) {
      const parts = line.slice(5).trim().split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        loadAvg = [parts[0], parts[1], parts[2]];
      }
    }
  }

  const cpuLines = (sec.CPU ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('cpu '));
  let usagePct = 0;
  let computedCpu = false;
  if (cpuLines.length >= 2) {
    const s1 = parseCpuStatLine(cpuLines[0]);
    const s2 = parseCpuStatLine(cpuLines[1]);
    if (s1 && s2 && s2.total > s1.total) {
      const totalDiff = s2.total - s1.total;
      const idleDiff = Math.max(0, s2.idle - s1.idle);
      usagePct = clampPct(((totalDiff - idleDiff) / totalDiff) * 100);
      computedCpu = true;
    }
  }
  if (!computedCpu && loadAvg) {
    usagePct = clampPct((loadAvg[0] / cores) * 100);
  }

  const memMap = new Map<string, number>();
  for (const line of (sec.MEM ?? '').split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)/);
    if (match) {
      memMap.set(match[1], Number(match[2]) * 1024);
    }
  }
  const memTotal = memMap.get('MemTotal') ?? 0;
  const memAvail =
    memMap.get('MemAvailable') ??
    (memMap.get('MemFree') ?? 0) + (memMap.get('Buffers') ?? 0) + (memMap.get('Cached') ?? 0);
  const memUsed = Math.max(0, memTotal - memAvail);
  const swapTotal = memMap.get('SwapTotal') ?? 0;
  const swapFree = memMap.get('SwapFree') ?? 0;
  const swapUsed = Math.max(0, swapTotal - swapFree);

  const disks: DiskMetric[] = [];
  const seenMounts = new Set<string>();
  let diskUnit = 1;
  for (const line of (sec.DISK ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Filesystem')) continue;
    if (trimmed.startsWith('UNIT=')) {
      const u = Number(trimmed.slice(5));
      if (Number.isFinite(u) && u > 0) diskUnit = u;
      continue;
    }
    const parsed = parseDfLine(trimmed);
    if (!parsed || !Number.isFinite(parsed.totalRaw) || parsed.totalRaw <= 0) continue;
    if (parsed.mount.startsWith('/snap') || parsed.mount.startsWith('/boot/efi') || seenMounts.has(parsed.mount)) {
      continue;
    }
    seenMounts.add(parsed.mount);
    const totalBytes = parsed.totalRaw * diskUnit;
    const usedBytes = parsed.usedRaw * diskUnit;
    const availableBytes = parsed.availRaw * diskUnit;
    disks.push({
      filesystem: parsed.filesystem,
      mount: parsed.mount,
      totalBytes,
      usedBytes,
      availableBytes,
      usedPct: clampPct((usedBytes / totalBytes) * 100),
    });
  }

  const gpus = parseNvidiaSmi(sec.GPU ?? '', sec.GPU_PROCS ?? '');

  return {
    osName,
    uptimeSeconds,
    cpu: { model: cpuModel, cores, usagePct, loadAvg },
    memory:
      memTotal > 0
        ? {
            totalBytes: memTotal,
            usedBytes: memUsed,
            usedPct: clampPct((memUsed / memTotal) * 100),
            swapTotalBytes: swapTotal > 0 ? swapTotal : undefined,
            swapUsedBytes: swapTotal > 0 ? swapUsed : undefined,
          }
        : null,
    disks,
    gpus,
  };
}

export function parseMacMetrics(stdout: string): ParsedTelemetry {
  const sec = extractSections(stdout);
  let osName = 'macOS';
  let cores = 1;
  let cpuModel: string | undefined;
  let totalBytes = 0;
  let pageSize = 16384;
  let bootSec: number | undefined;
  let nowSec: number | undefined;
  let loadAvg: [number, number, number] | undefined;

  for (const line of (sec.META ?? '').split(/\r?\n/)) {
    if (line.startsWith('OS=')) osName = line.slice(3).trim() || osName;
    else if (line.startsWith('CORES=')) {
      const v = Number(line.slice(6).trim());
      if (Number.isFinite(v) && v > 0) cores = v;
    } else if (line.startsWith('MODEL=')) {
      cpuModel = line.slice(6).trim() || undefined;
    } else if (line.startsWith('MEM_BYTES=')) {
      const v = Number(line.slice(10).trim());
      if (Number.isFinite(v) && v > 0) totalBytes = v;
    } else if (line.startsWith('PAGESIZE=')) {
      const v = Number(line.slice(9).trim());
      if (Number.isFinite(v) && v > 0) pageSize = v;
    } else if (line.startsWith('BOOT_SEC=')) {
      const boot = Number(line.slice(9).trim());
      if (Number.isFinite(boot) && boot > 0) bootSec = boot;
    } else if (line.startsWith('NOW_SEC=')) {
      const now = Number(line.slice(8).trim());
      if (Number.isFinite(now) && now > 0) nowSec = now;
    } else if (line.startsWith('LOAD=')) {
      const nums = line
        .slice(5)
        .replace(/[{}]/g, '')
        .trim()
        .split(/\s+/)
        .map(Number);
      if (nums.length >= 3 && nums.slice(0, 3).every(Number.isFinite)) {
        loadAvg = [nums[0], nums[1], nums[2]];
      }
    }
  }

  const uptimeSeconds =
    bootSec !== undefined
      ? Math.max(0, Math.floor((nowSec ?? Math.floor(Date.now() / 1000)) - bootSec))
      : undefined;

  let usagePct = 0;
  const cpuUsageMatches = Array.from(
    (sec.CPU ?? '').matchAll(/CPU usage:\s*([\d.]+)%\s*user,\s*([\d.]+)%\s*sys,\s*([\d.]+)%\s*idle/gi)
  );
  if (cpuUsageMatches.length > 0) {
    const last = cpuUsageMatches[cpuUsageMatches.length - 1];
    const idle = Number(last[3]);
    if (Number.isFinite(idle)) {
      usagePct = clampPct(100 - idle);
    }
  } else if (loadAvg) {
    usagePct = clampPct((loadAvg[0] / cores) * 100);
  }

  const vmStats = new Map<string, number>();
  for (const line of (sec.MEM ?? '').split(/\r?\n/)) {
    const m = line.match(/^([^:]+):\s+(\d+)\./);
    if (m) {
      vmStats.set(m[1].trim(), Number(m[2]));
    }
  }
  const activePages = vmStats.get('Pages active') ?? 0;
  const wiredPages = vmStats.get('Pages wired down') ?? 0;
  const compressedPages = vmStats.get('Pages occupied by compressor') ?? 0;
  const usedBytes = Math.min(totalBytes, (activePages + wiredPages + compressedPages) * pageSize);

  const disks: DiskMetric[] = [];
  const seenMounts = new Set<string>();
  for (const line of (sec.DISK ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Filesystem')) continue;
    const parsed = parseDfLine(trimmed);
    if (!parsed || !parsed.filesystem.startsWith('/dev/') || !Number.isFinite(parsed.totalRaw) || parsed.totalRaw <= 0) {
      continue;
    }
    if (parsed.mount.startsWith('/System/Volumes/') && parsed.mount !== '/System/Volumes/Data') continue;
    if (seenMounts.has(parsed.mount)) continue;
    seenMounts.add(parsed.mount);
    const total = parsed.totalRaw * 1024;
    const used = parsed.usedRaw * 1024;
    const avail = parsed.availRaw * 1024;
    disks.push({
      filesystem: parsed.filesystem,
      mount: parsed.mount,
      totalBytes: total,
      usedBytes: used,
      availableBytes: avail,
      usedPct: clampPct((used / total) * 100),
    });
  }

  const gpus: GpuMetric[] = [];
  if (sec.GPU && sec.GPU.trim()) {
    const lines = sec.GPU
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const pushGpu = (name: string, coresStr?: string) => {
      if (!name) return;
      const isApple = /apple/i.test(name);
      gpus.push({
        index: gpus.length,
        name: coresStr ? `${name} (${coresStr} cores)` : name,
        vendor: isApple ? 'apple' : /amd/i.test(name) ? 'amd' : /intel/i.test(name) ? 'intel' : 'other',
        utilizationPct: null,
        memoryUtilizationPct: null,
        memoryUsedMB: null,
        memoryTotalMB: null,
        temperatureC: null,
        powerDrawW: null,
        powerLimitW: null,
        processes: [],
      });
    };

    let pendingName: string | undefined;
    let pendingCores: string | undefined;
    for (const line of lines) {
      if (line.startsWith('GPU_NAME=')) {
        if (pendingName) pushGpu(pendingName, pendingCores);
        pendingName = line.slice(9).trim();
        pendingCores = undefined;
      } else if (line.startsWith('GPU_CORES=')) {
        pendingCores = line.slice(10).trim();
      } else if (line.includes('|')) {
        const [name, coresStr] = line.split('|').map((s) => s.trim());
        pushGpu(name, coresStr);
      }
    }
    if (pendingName) pushGpu(pendingName, pendingCores);
  }

  return {
    osName,
    uptimeSeconds,
    cpu: { model: cpuModel, cores, usagePct, loadAvg },
    memory:
      totalBytes > 0
        ? {
            totalBytes,
            usedBytes,
            usedPct: clampPct((usedBytes / totalBytes) * 100),
          }
        : null,
    disks,
    gpus,
  };
}

interface WindowsCollectorPayload {
  osName?: string;
  uptimeSeconds?: number;
  cpuModel?: string;
  cores?: number;
  cpuUsagePct?: number;
  memTotalBytes?: number;
  memFreeBytes?: number;
  disks?: Array<{
    mount: string;
    filesystem?: string;
    totalBytes: number;
    freeBytes: number;
  }>;
  nvidiaCsv?: string;
  nvidiaProcsCsv?: string;
  videoControllers?: Array<{
    name: string;
    adapterRamBytes?: number;
  }>;
}

export function parseWindowsMetrics(stdout: string): ParsedTelemetry {
  const marker = '===JSON===';
  const markerIdx = stdout.indexOf(marker);
  const searchRegion = markerIdx !== -1 ? stdout.slice(markerIdx + marker.length) : stdout;
  const startIdx = searchRegion.indexOf('{');
  const endIdx = searchRegion.lastIndexOf('}');
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error('Windows collector did not output valid JSON');
  }
  const rawJson = searchRegion.slice(startIdx, endIdx + 1);
  const data = JSON.parse(rawJson) as WindowsCollectorPayload;

  const cores = typeof data.cores === 'number' && data.cores > 0 ? data.cores : 1;
  const cpuUsagePct = clampPct(Number(data.cpuUsagePct ?? 0));

  const memTotal = Number(data.memTotalBytes ?? 0);
  const memFree = Number(data.memFreeBytes ?? 0);
  const memUsed = Math.max(0, memTotal - memFree);

  const disks: DiskMetric[] = (data.disks ?? [])
    .filter((d) => d && Number(d.totalBytes) > 0)
    .map((d) => {
      const total = Number(d.totalBytes);
      const avail = Math.max(0, Number(d.freeBytes ?? 0));
      const used = Math.max(0, total - avail);
      return {
        filesystem: d.filesystem || d.mount,
        mount: d.mount,
        totalBytes: total,
        usedBytes: used,
        availableBytes: avail,
        usedPct: clampPct((used / total) * 100),
      };
    });

  let gpus = parseNvidiaSmi(data.nvidiaCsv ?? '', data.nvidiaProcsCsv ?? '');
  if (gpus.length === 0 && Array.isArray(data.videoControllers)) {
    gpus = data.videoControllers
      .filter((v) => v && v.name)
      .map((v, idx) => ({
        index: idx,
        name: v.name,
        vendor: /nvidia/i.test(v.name)
          ? 'nvidia'
          : /amd|radeon/i.test(v.name)
            ? 'amd'
            : /intel/i.test(v.name)
              ? 'intel'
              : 'other',
        utilizationPct: null,
        memoryUtilizationPct: null,
        memoryUsedMB: null,
        memoryTotalMB:
          typeof v.adapterRamBytes === 'number' && v.adapterRamBytes > 0
            ? Math.round(v.adapterRamBytes / (1024 * 1024))
            : null,
        temperatureC: null,
        powerDrawW: null,
        powerLimitW: null,
        processes: [],
      }));
  }

  return {
    osName: data.osName || 'Windows',
    uptimeSeconds: typeof data.uptimeSeconds === 'number' ? Math.max(0, Math.floor(data.uptimeSeconds)) : undefined,
    cpu: {
      model: data.cpuModel,
      cores,
      usagePct: cpuUsagePct,
    },
    memory:
      memTotal > 0
        ? {
            totalBytes: memTotal,
            usedBytes: memUsed,
            usedPct: clampPct((memUsed / memTotal) * 100),
          }
        : null,
    disks,
    gpus,
  };
}
