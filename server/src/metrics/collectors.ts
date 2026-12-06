import type { OSType } from '../../../shared/types.js';
import { parseLinuxMetrics, parseMacMetrics, parseWindowsMetrics, type ParsedTelemetry } from './parsers.js';

export const LINUX_COLLECT_CMD = `sh -c '
echo "===META==="
if [ -f /etc/os-release ]; then
  OS_NAME=$(grep -m1 "^PRETTY_NAME=" /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d "\\"")
fi
if [ -z "$OS_NAME" ]; then
  OS_NAME=$(uname -sr)
fi
echo "OS=$OS_NAME"
echo "UPTIME=$(cat /proc/uptime 2>/dev/null)"
echo "CORES=$(nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || echo 1)"
MODEL=$(grep -m1 "^model name" /proc/cpuinfo 2>/dev/null | cut -d: -f2- | sed "s/^ *//")
echo "MODEL=$MODEL"
echo "LOAD=$(cat /proc/loadavg 2>/dev/null)"
echo "===CPU==="
head -n1 /proc/stat
sleep 0.25 2>/dev/null || sleep 1
head -n1 /proc/stat
echo "===MEM==="
cat /proc/meminfo
echo "===DISK==="
if df -B1 -P -l -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs >/dev/null 2>&1; then
  echo "UNIT=1"
  df -B1 -P -l -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs 2>/dev/null
elif df -B1 -P >/dev/null 2>&1; then
  echo "UNIT=1"
  df -B1 -P 2>/dev/null
else
  echo "UNIT=1024"
  df -k -P 2>/dev/null
fi
echo "===GPU==="
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi --query-gpu=index,uuid,name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw,power.limit --format=csv,noheader,nounits 2>/dev/null || true
fi
echo "===GPU_PROCS==="
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi --query-compute-apps=gpu_uuid,pid,process_name,used_memory --format=csv,noheader,nounits 2>/dev/null || true
fi
'`;

export const MAC_COLLECT_CMD = `sh -c '
echo "===META==="
PNAME=$(sw_vers -productName 2>/dev/null || echo macOS)
PVER=$(sw_vers -productVersion 2>/dev/null || "")
echo "OS=$PNAME $PVER"
echo "CORES=$(sysctl -n hw.ncpu 2>/dev/null || echo 1)"
MODEL=$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo "Apple Silicon")
echo "MODEL=$MODEL"
echo "MEM_BYTES=$(sysctl -n hw.memsize 2>/dev/null || echo 0)"
echo "PAGESIZE=$(pagesize 2>/dev/null || echo 16384)"
BOOT_TIME=$(sysctl -n kern.boottime 2>/dev/null | sed -E "s/.* sec = ([0-9]+).*/\\1/")
echo "BOOT_SEC=$BOOT_TIME"
echo "NOW_SEC=$(date +%s)"
echo "LOAD=$(sysctl -n vm.loadavg 2>/dev/null)"
echo "===CPU==="
top -l 2 -n 0 -s 1 2>/dev/null | grep -i "CPU usage" || true
echo "===MEM==="
vm_stat 2>/dev/null || true
echo "===DISK==="
df -k -P 2>/dev/null || true
echo "===GPU==="
system_profiler SPDisplaysDataType 2>/dev/null | grep -E "Chipset Model:|Total Number of Cores:" | sed -E "s/^ *Chipset Model: */GPU_NAME=/; s/^ *Total Number of Cores: */GPU_CORES=/" || true
'`;

const WINDOWS_PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cpus = @(Get-CimInstance Win32_Processor)
$cpu = $cpus | Select-Object -First 1
$cpuLoads = @($cpus | Where-Object { $null -ne $_.LoadPercentage } | ForEach-Object { [double]$_.LoadPercentage })
if ($cpuLoads.Count -gt 0) {
  $cpuPct = ($cpuLoads | Measure-Object -Average).Average
} else {
  $cpuPct = [double]((Get-Counter '\\Processor(_Total)\\% Processor Time').CounterSamples[0].CookedValue)
}
$uptime = 0
if ($os.LastBootUpTime) {
  $uptime = [int]((Get-Date) - $os.LastBootUpTime).TotalSeconds
}
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
  @{
    mount = $_.DeviceID
    filesystem = $_.VolumeName
    totalBytes = [double]$_.Size
    freeBytes = [double]$_.FreeSpace
  }
})
$nvidiaCsv = ''
$nvidiaProcsCsv = ''
$nv = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($nv) {
  $nvidiaCsv = (& nvidia-smi --query-gpu=index,uuid,name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw,power.limit --format=csv,noheader,nounits 2>$null) -join "\`n"
  $nvidiaProcsCsv = (& nvidia-smi --query-compute-apps=gpu_uuid,pid,process_name,used_memory --format=csv,noheader,nounits 2>$null) -join "\`n"
}
$vcs = @(Get-CimInstance Win32_VideoController | ForEach-Object {
  @{
    name = $_.Name
    adapterRamBytes = [double]$_.AdapterRAM
  }
})
$payload = @{
  osName = "$($os.Caption) ($($os.Version))"
  uptimeSeconds = $uptime
  cpuModel = $cpu.Name
  cores = [int]$cs.NumberOfLogicalProcessors
  cpuUsagePct = [math]::Round([double]$cpuPct, 1)
  memTotalBytes = [double]$os.TotalVisibleMemorySize * 1024
  memFreeBytes = [double]$os.FreePhysicalMemory * 1024
  disks = $disks
  nvidiaCsv = $nvidiaCsv
  nvidiaProcsCsv = $nvidiaProcsCsv
  videoControllers = $vcs
}
Write-Output '===JSON==='
$payload | ConvertTo-Json -Depth 4 -Compress
`;

export function buildWindowsCollectCmd(): string {
  const encoded = Buffer.from(WINDOWS_PS_SCRIPT, 'utf16le').toString('base64');
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`;
}

export function getCollectCommand(os: OSType): string {
  switch (os) {
    case 'linux':
      return LINUX_COLLECT_CMD;
    case 'macos':
      return MAC_COLLECT_CMD;
    case 'windows':
      return buildWindowsCollectCmd();
  }
}

export function parseTelemetryByOs(os: OSType, stdout: string): ParsedTelemetry {
  switch (os) {
    case 'linux':
      return parseLinuxMetrics(stdout);
    case 'macos':
      return parseMacMetrics(stdout);
    case 'windows':
      return parseWindowsMetrics(stdout);
  }
}
