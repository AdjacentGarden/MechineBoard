export type OSType = 'linux' | 'windows' | 'macos';
export type NetworkType = 'lan' | 'tailscale' | 'public' | 'forward';
export type RoutingMode = 'auto' | 'direct-only' | 'custom';
export type AuthType = 'password' | 'privateKey';

export interface Endpoint {
  id: string;
  label: string;
  host: string;
  port: number;
  network: NetworkType;
  priority: number;
}

export interface Machine {
  id: string;
  name: string;
  hostname: string;
  os: OSType;
  group: string;
  tags: string[];
  description?: string;
  endpoints: Endpoint[];
  username: string;
  authType: AuthType;
  password?: string;
  privateKey?: string;
  isRelay?: boolean;
  isJumpHost?: boolean;
  routing: {
    mode: RoutingMode;
    preferredJumpIds?: string[];
    relayIds?: string[];
    customChain?: string[];
  };
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicMachine extends Omit<Machine, 'password' | 'privateKey'> {
  hasPassword: boolean;
  hasPrivateKey: boolean;
}

export interface MachineInput {
  id?: string;
  name: string;
  hostname: string;
  os: OSType;
  group: string;
  tags?: string[];
  description?: string;
  endpoints: Endpoint[];
  username: string;
  authType: AuthType;
  password?: string;
  privateKey?: string;
  clearPassword?: boolean;
  clearPrivateKey?: boolean;
  isRelay?: boolean;
  isJumpHost?: boolean;
  routing: {
    mode: RoutingMode;
    preferredJumpIds?: string[];
    relayIds?: string[];
    customChain?: string[];
  };
  enabled?: boolean;
}

export interface RouteHop {
  machineId: string;
  machineName: string;
  host: string;
  port: number;
  network: NetworkType;
  rttMs?: number;
}

export interface RoutePlan {
  routeKey: string;
  label: string;
  hops: number; // 0 = direct, 1 = 1-hop, 2 = 2-hop
  chain: RouteHop[];
  targetEndpoint: Endpoint;
  category: 'direct-lan' | 'direct-tailscale' | 'direct-public' | 'direct-forward' | 'relay-1hop' | 'jump-1hop' | 'relay-jump-2hop' | 'custom';
  estimatedRttMs?: number;
}

export interface EndpointProbeResult {
  machineId: string;
  endpointId: string;
  host: string;
  port: number;
  network: NetworkType;
  reachable: boolean;
  rttMs?: number;
  error?: string;
  probedAt: string;
}

export interface GpuProcess {
  pid: number;
  name: string;
  usedMemoryMB: number;
}

export interface GpuMetric {
  index: number;
  uuid?: string;
  name: string;
  vendor: 'nvidia' | 'apple' | 'amd' | 'intel' | 'other';
  utilizationPct: number | null;
  memoryUtilizationPct: number | null;
  memoryUsedMB: number | null;
  memoryTotalMB: number | null;
  temperatureC: number | null;
  powerDrawW: number | null;
  powerLimitW: number | null;
  processes: GpuProcess[];
}

export interface DiskMetric {
  filesystem: string;
  mount: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPct: number;
}

export interface MachineMetrics {
  machineId: string;
  status: 'online' | 'connecting' | 'offline' | 'disabled';
  collectedAt: string;
  osName?: string;
  uptimeSeconds?: number;
  activeRoute?: RoutePlan;
  sshLatencyMs?: number;
  error?: string;
  consecutiveFailures: number;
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
  history: {
    timestamps: number[];
    cpuPct: number[];
    memPct: number[];
    gpuPct: number[];
  };
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  isSymlink: boolean;
  size: number;
  mtime: number;
  permissions: string;
}

export interface DirectoryListing {
  path: string;
  parentPath: string | null;
  isWindows: boolean;
  entries: FileEntry[];
}

export interface FileReadResult {
  path: string;
  name: string;
  size: number;
  isBinary: boolean;
  mimeType: string;
  content?: string;
}

export interface PollerStatus {
  intervalMs: number;
  paused: boolean;
  activePolls: number;
  lastTickAt?: string;
}
