import type {
  DirectoryListing,
  EndpointProbeResult,
  FileReadResult,
  MachineInput,
  MachineMetrics,
  PollerStatus,
  PublicMachine,
  RoutePlan,
} from '../../../shared/types.ts';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let msg = data.error || `HTTP ${res.status}`;
    if (Array.isArray(data.details) && data.details.length > 0) {
      const detailText = data.details
        .map((d: { path?: Array<string | number>; message?: string }) =>
          `${d.path?.length ? `${d.path.join('.')}: ` : ''}${d.message ?? ''}`
        )
        .filter(Boolean)
        .join('; ');
      if (detailText) msg = `${msg} (${detailText})`;
    }
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  // Machines
  listMachines: () => apiJson<{ machines: PublicMachine[] }>('/api/machines'),
  createMachine: (input: MachineInput) =>
    apiJson<{ machine: PublicMachine }>('/api/machines', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateMachine: (id: string, input: Partial<MachineInput>) =>
    apiJson<{ machine: PublicMachine }>(`/api/machines/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  deleteMachine: (id: string) =>
    apiJson<{ deleted: boolean; id: string }>(`/api/machines/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  testMachine: (id: string) =>
    apiJson<{
      success: boolean;
      route?: RoutePlan;
      latencyMs?: number;
      error?: string;
      candidateCount: number;
      candidates: RoutePlan[];
    }>(`/api/machines/${encodeURIComponent(id)}/test`, { method: 'POST' }),
  getRoutes: (force = false) =>
    apiJson<{ probes: EndpointProbeResult[]; routesByMachine: Record<string, RoutePlan[]> }>(
      `/api/machines/routes${force ? '?force=1' : ''}`
    ),
  probeAllRoutes: () =>
    apiJson<{ probes: EndpointProbeResult[]; routesByMachine: Record<string, RoutePlan[]> }>(
      '/api/machines/probe',
      { method: 'POST' }
    ),

  // Metrics
  getMetrics: () => apiJson<{ metrics: MachineMetrics[]; poller: PollerStatus }>('/api/metrics'),
  refreshMetrics: (machineId?: string, forceProbe = false) =>
    apiJson<{ metric?: MachineMetrics; metrics?: MachineMetrics[] }>('/api/metrics/refresh', {
      method: 'POST',
      body: JSON.stringify({ machineId, forceProbe }),
    }),
  setPollerConfig: (config: { intervalMs?: number; paused?: boolean }) =>
    apiJson<{ poller: PollerStatus }>('/api/metrics/config', {
      method: 'POST',
      body: JSON.stringify(config),
    }),

  // Files (SFTP)
  listDir: (machineId: string, dirPath?: string, signal?: AbortSignal) => {
    const q = dirPath !== undefined ? `?path=${encodeURIComponent(dirPath)}` : '';
    return apiJson<DirectoryListing>(`/api/files/${encodeURIComponent(machineId)}/list${q}`, { signal });
  },
  readFile: (machineId: string, filePath: string, signal?: AbortSignal) =>
    apiJson<FileReadResult>(
      `/api/files/${encodeURIComponent(machineId)}/read?path=${encodeURIComponent(filePath)}`,
      { signal }
    ),
  writeFile: (machineId: string, filePath: string, content: string) =>
    apiJson<{ path: string; size: number }>(`/api/files/${encodeURIComponent(machineId)}/write`, {
      method: 'PUT',
      body: JSON.stringify({ path: filePath, content }),
    }),
  mkdir: (machineId: string, dirPath: string) =>
    apiJson<{ path: string }>(`/api/files/${encodeURIComponent(machineId)}/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ path: dirPath }),
    }),
  renameFile: (machineId: string, oldPath: string, newPath: string) =>
    apiJson<{ oldPath: string; newPath: string }>(
      `/api/files/${encodeURIComponent(machineId)}/rename`,
      {
        method: 'POST',
        body: JSON.stringify({ oldPath, newPath }),
      }
    ),
  deleteFile: (machineId: string, targetPath: string, recursive = false) =>
    apiJson<{ deleted: string }>(
      `/api/files/${encodeURIComponent(machineId)}/delete?path=${encodeURIComponent(targetPath)}${recursive ? '&recursive=1' : ''}`,
      { method: 'DELETE' }
    ),
  getDownloadUrl: (machineId: string, filePath: string, inline = false) =>
    `/api/files/${encodeURIComponent(machineId)}/download?path=${encodeURIComponent(filePath)}${inline ? '&inline=1' : ''}`,
  uploadFiles: (
    machineId: string,
    dirPath: string,
    files: FileList | File[],
    onProgress?: (pct: number) => void
  ) =>
    new Promise<{ uploaded: Array<{ name: string; path: string; size: number }> }>((resolve, reject) => {
      const form = new FormData();
      for (const f of Array.from(files)) {
        form.append('file', f, f.name);
      }
      const xhr = new XMLHttpRequest();
      xhr.open(
        'POST',
        `/api/files/${encodeURIComponent(machineId)}/upload?path=${encodeURIComponent(dirPath)}`
      );
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(data);
          } else {
            reject(new Error(data.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(form);
    }),
};

export function subscribeMetricsStream(handlers: {
  onSnapshot: (payload: { metrics: MachineMetrics[]; poller: PollerStatus }) => void;
  onMetric: (metric: MachineMetrics) => void;
  onRemove: (machineId: string) => void;
  onPollerStatus: (status: PollerStatus) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  const es = new EventSource('/api/metrics/stream');

  es.onopen = () => handlers.onConnectionChange?.(true);
  es.onerror = () => handlers.onConnectionChange?.(false);

  es.addEventListener('snapshot', (ev) => {
    try {
      handlers.onSnapshot(JSON.parse((ev as MessageEvent).data));
    } catch {
      // ignore malformed
    }
  });

  es.addEventListener('metric', (ev) => {
    try {
      handlers.onMetric(JSON.parse((ev as MessageEvent).data));
    } catch {
      // ignore
    }
  });

  es.addEventListener('remove', (ev) => {
    try {
      const data = JSON.parse((ev as MessageEvent).data);
      if (data?.machineId) handlers.onRemove(data.machineId);
    } catch {
      // ignore
    }
  });

  es.addEventListener('pollerStatus', (ev) => {
    try {
      handlers.onPollerStatus(JSON.parse((ev as MessageEvent).data));
    } catch {
      // ignore
    }
  });

  return () => {
    es.close();
  };
}
