import { describe, expect, it } from 'vitest';
import { parseLinuxMetrics, parseMacMetrics, parseNvidiaSmi, parseWindowsMetrics } from '../metrics/parsers.js';

describe('Telemetry Parsers', () => {
  it('parses multi-GPU nvidia-smi output including N/A fields and process names with commas', () => {
    const gpuCsv = [
      '0, GPU-AAA, NVIDIA A100-SXM4-80GB, 85, 60, 42000, 81920, 62, 280.5, 400.0',
      '1, GPU-BBB, NVIDIA A100-SXM4-80GB, 0, 0, 512, 81920, 39, [N/A], 400.0',
    ].join('\n');
    const procCsv = [
      'GPU-AAA, 12345, python3 --flag a,b, 41500',
    ].join('\n');

    const gpus = parseNvidiaSmi(gpuCsv, procCsv);
    expect(gpus).toHaveLength(2);
    expect(gpus[0].utilizationPct).toBe(85);
    expect(gpus[0].memoryUsedMB).toBe(42000);
    expect(gpus[0].memoryTotalMB).toBe(81920);
    expect(gpus[0].processes).toEqual([{ pid: 12345, name: 'python3 --flag a,b', usedMemoryMB: 41500 }]);
    expect(gpus[1].powerDrawW).toBeNull();
    expect(gpus[1].processes).toEqual([]);
  });

  it('parses Linux CPU, memory, disks and 8x GPUs', () => {
    const sample = `
===META===
OS=Ubuntu 22.04.5 LTS
UPTIME=86400.50 120000.00
CORES=64
MODEL=AMD EPYC 7542 32-Core Processor
LOAD=4.50 3.20 2.10 2/400 12345
===CPU===
cpu  1000 100 500 8000 200 0 0 0 0 0
cpu  1200 100 600 8200 200 0 0 0 0 0
===MEM===
MemTotal:       263782400 kB
MemFree:         10000000 kB
MemAvailable:   163782400 kB
SwapTotal:        8388608 kB
SwapFree:         8388608 kB
===DISK===
Filesystem     1B-blocks      Used Available Capacity Mounted on
/dev/nvme0n1p2 1000000000000 400000000000 600000000000 40% /
/dev/sda1 4000000000000 1000000000000 3000000000000 25% /data
===GPU===
${Array.from({ length: 8 }, (_, i) => `${i}, GPU-${i}, NVIDIA GeForce RTX 3090, ${10 * (i + 1)}, 20, ${1024 * (i + 1)}, 24576, 55, 180, 350`).join('\n')}
===GPU_PROCS===
`;
    const parsed = parseLinuxMetrics(sample);
    expect(parsed.osName).toBe('Ubuntu 22.04.5 LTS');
    expect(parsed.cpu?.cores).toBe(64);
    expect(parsed.cpu?.usagePct).toBe(60); // (500-200)/500 = 60%
    expect(parsed.memory?.usedPct).toBeCloseTo(37.9, 1);
    expect(parsed.disks).toHaveLength(2);
    expect(parsed.gpus).toHaveLength(8);
    expect(parsed.gpus[7].index).toBe(7);
  });

  it('parses macOS metrics cleanly with NOW_SEC uptime', () => {
    const sample = `
===META===
OS=macOS 15.2
CORES=10
MODEL=Apple M4
MEM_BYTES=17179869184
PAGESIZE=16384
BOOT_SEC=1700000000
NOW_SEC=1700003600
LOAD={ 1.25 1.10 0.95 }
===CPU===
CPU usage: 12.50% user, 7.50% sys, 80.00% idle
===MEM===
Pages active:                           300000.
Pages wired down:                       100000.
Pages occupied by compressor:            50000.
===DISK===
Filesystem   1024-blocks      Used Available Capacity  Mounted on
/dev/disk3s1   482797652 200000000 282797652    42%    /
===GPU===
Apple M4 | 10
`;
    const parsed = parseMacMetrics(sample);
    expect(parsed.uptimeSeconds).toBe(3600);
    expect(parsed.cpu?.usagePct).toBe(20);
    expect(parsed.cpu?.cores).toBe(10);
    expect(parsed.memory?.totalBytes).toBe(17179869184);
    expect(parsed.disks).toHaveLength(1);
    expect(parsed.gpus[0].vendor).toBe('apple');
  });

  it('parses Windows JSON telemetry after ===JSON=== marker even with CLIXML prefix', () => {
    const payload =
      '#< CLIXML {warning}\n===JSON===\n' +
      JSON.stringify({
        osName: 'Microsoft Windows 11 Pro (10.0.22631)',
        uptimeSeconds: 7200,
        cpuModel: 'Intel Core i7-12700',
        cores: 20,
        cpuUsagePct: 14.5,
        memTotalBytes: 34359738368,
        memFreeBytes: 17179869184,
        disks: [{ mount: 'C:', filesystem: 'OS', totalBytes: 512000000000, freeBytes: 256000000000 }],
        nvidiaCsv: '0, GPU-WIN, NVIDIA GeForce GTX 1650, 12, 5, 1024, 4096, 45, 25, 75',
        nvidiaProcsCsv: '',
      });
    const parsed = parseWindowsMetrics(payload);
    expect(parsed.cpu?.usagePct).toBe(14.5);
    expect(parsed.memory?.usedPct).toBe(50);
    expect(parsed.disks[0].mount).toBe('C:');
    expect(parsed.gpus[0].name).toContain('GTX 1650');
  });
});
