import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronRight,
  Download,
  Edit2,
  File,
  FilePlus,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DirectoryListing, FileEntry, MachineMetrics, PublicMachine } from '../../../shared/types.ts';
import { api } from '../api/client.ts';
import { formatBytes } from '../utils/format.ts';
import { FileEditorModal } from './FileEditorModal.tsx';

interface FileManagerProps {
  machines: PublicMachine[];
  metricsMap: Record<string, MachineMetrics>;
  initialMachineId?: string;
  initialPath?: string;
}

export function normalizeDiskJumpPath(os: PublicMachine['os'], mount: string): string {
  if (os !== 'windows') return mount;
  const normalized = mount.replace(/\\/g, '/').replace(/\/+$/, '');
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

export const FileManager: React.FC<FileManagerProps> = ({
  machines,
  metricsMap,
  initialMachineId,
  initialPath,
}) => {
  const [selectedMachineId, setSelectedMachineId] = useState<string>(
    initialMachineId || machines[0]?.id || ''
  );
  const [currentPath, setCurrentPath] = useState<string>(initialPath ?? '');
  const [pathInput, setPathInput] = useState<string>(initialPath ?? '');
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [editingFile, setEditingFile] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const selectedMachineIdRef = useRef(selectedMachineId);
  selectedMachineIdRef.current = selectedMachineId;

  // Auto-select first machine if machines list loads after mount
  useEffect(() => {
    if (machines.length > 0 && !machines.some((m) => m.id === selectedMachineId)) {
      setSelectedMachineId(initialMachineId || machines[0].id);
    }
  }, [machines, selectedMachineId, initialMachineId]);

  useEffect(() => {
    if (initialMachineId) {
      setSelectedMachineId(initialMachineId);
    }
    if (initialPath !== undefined) {
      setCurrentPath(initialPath);
      setPathInput(initialPath);
    }
  }, [initialMachineId, initialPath]);

  useEffect(() => {
    if (!actionMsg) return;
    const t = setTimeout(() => setActionMsg(null), 4000);
    return () => clearTimeout(t);
  }, [actionMsg]);

  const selectedMachine = useMemo(
    () => machines.find((m) => m.id === selectedMachineId),
    [machines, selectedMachineId]
  );

  const selectedMetrics = metricsMap[selectedMachineId];

  const loadDirectory = useCallback(async (machineId: string, targetPath?: string) => {
    if (!machineId) return;
    const seq = ++requestSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await api.listDir(machineId, targetPath, controller.signal);
      if (seq !== requestSeqRef.current) return;
      setListing(res);
      setCurrentPath(res.path);
      setPathInput(res.path);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (selectedMachineId) {
      void loadDirectory(selectedMachineId, initialPath !== undefined ? initialPath || undefined : undefined);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [selectedMachineId, initialPath, loadDirectory]);

  const handleSelectMachine = (id: string) => {
    abortRef.current?.abort();
    requestSeqRef.current += 1;
    setSelectedMachineId(id);
    setCurrentPath('');
    setPathInput('');
    setListing(null);
    setFilterText('');
    setError(null);
    setActionMsg(null);
    setEditingFile(null);
  };

  const navigateTo = (p?: string) => {
    if (!selectedMachineId) return;
    setActionMsg(null);
    void loadDirectory(selectedMachineId, p);
  };

  const handlePathSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateTo(pathInput.trim() || undefined);
  };

  const isWindowsDriveRoot = Boolean(listing?.isWindows && listing?.path === '/');

  const handleUpload = async (files: FileList | File[]) => {
    if (!selectedMachineId || !listing || files.length === 0 || isWindowsDriveRoot) return;
    const uploadMachineId = selectedMachineId;
    const uploadDirPath = listing.path;
    setError(null);
    setUploadPct(0);
    try {
      const res = await api.uploadFiles(uploadMachineId, uploadDirPath, files, (pct) => setUploadPct(pct));
      if (selectedMachineIdRef.current !== uploadMachineId) return;
      setActionMsg(`成功上传 ${res.uploaded.length} 个文件`);
      await loadDirectory(uploadMachineId, uploadDirPath);
    } catch (err) {
      if (selectedMachineIdRef.current !== uploadMachineId) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (selectedMachineIdRef.current === uploadMachineId) {
        setUploadPct(null);
      }
    }
  };

  const validateSingleName = (raw: string | null): string | null => {
    if (!raw) return null;
    const clean = raw.trim().replace(/[\\/]/g, '');
    if (!clean || clean === '.' || clean === '..') {
      setError('名称不能为空，且不能为 "." 或 ".."');
      return null;
    }
    return clean;
  };

  const handleMkdir = async () => {
    if (!selectedMachineId || !listing || isWindowsDriveRoot) return;
    const clean = validateSingleName(window.prompt('请输入新建文件夹名称:'));
    if (!clean) return;
    const dest = listing.path === '/' ? `/${clean}` : `${listing.path}/${clean}`;
    try {
      await api.mkdir(selectedMachineId, dest);
      setActionMsg(`已创建目录 ${clean}`);
      await loadDirectory(selectedMachineId, listing.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateFile = async () => {
    if (!selectedMachineId || !listing || isWindowsDriveRoot) return;
    const clean = validateSingleName(window.prompt('请输入新建文件名 (例如 test.py):'));
    if (!clean) return;
    const dest = listing.path === '/' ? `/${clean}` : `${listing.path}/${clean}`;
    try {
      await api.writeFile(selectedMachineId, dest, '');
      await loadDirectory(selectedMachineId, listing.path);
      setEditingFile(dest);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRename = async (entry: FileEntry) => {
    if (!selectedMachineId || !listing || isWindowsDriveRoot) return;
    const raw = window.prompt(`重命名 "${entry.name}" 为:`, entry.name);
    if (!raw || raw.trim() === entry.name) return;
    const clean = validateSingleName(raw);
    if (!clean) return;
    const parent = listing.path === '/' ? '' : listing.path;
    const newPath = `${parent}/${clean}`;
    try {
      await api.renameFile(selectedMachineId, entry.path, newPath);
      setActionMsg(`已重命名为 ${clean}`);
      await loadDirectory(selectedMachineId, listing.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (entry: FileEntry) => {
    if (!selectedMachineId || !listing || isWindowsDriveRoot) return;
    const ok = window.confirm(
      entry.isDirectory
        ? `确定要递归删除文件夹 "${entry.path}" 及其所有内容吗？此操作不可恢复！`
        : `确定要删除文件 "${entry.path}" 吗？`
    );
    if (!ok) return;
    try {
      await api.deleteFile(selectedMachineId, entry.path, entry.isDirectory);
      setActionMsg(`已删除 ${entry.name}`);
      await loadDirectory(selectedMachineId, listing.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredEntries = useMemo(() => {
    const entries = listing?.entries ?? [];
    const q = filterText.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [listing, filterText]);

  const breadcrumbs = useMemo(() => {
    if (!listing) return [];
    if (listing.path === '/') return [{ label: '/', path: '/' }];
    const parts = listing.path.split('/').filter(Boolean);
    const items: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }];
    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      items.push({ label: part, path: acc });
    }
    return items;
  }, [listing]);

  return (
    <div className="mx-auto flex w-full flex-1 min-h-0 max-w-[1600px] flex-col lg:flex-row gap-4 p-4">
      {/* Machine Switcher Sidebar */}
      <aside className="flex lg:w-72 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75">
        <div className="border-b border-slate-800 px-3.5 py-2.5 text-xs font-semibold text-slate-300">
          选择目标节点 ({machines.length})
        </div>
        <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-y-auto p-2">
          {machines.map((m) => {
            const st = !m.enabled ? 'disabled' : metricsMap[m.id]?.status;
            const active = m.id === selectedMachineId;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSelectMachine(m.id)}
                className={`flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/40'
                    : 'text-slate-300 border border-transparent hover:bg-slate-800/70'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{m.name}</div>
                  <div className="truncate font-mono text-[10px] text-slate-400">
                    {m.username}@{m.hostname}
                  </div>
                </div>
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    st === 'online'
                      ? 'bg-emerald-400'
                      : st === 'offline'
                        ? 'bg-rose-400'
                        : st === 'disabled'
                          ? 'bg-slate-500'
                          : 'bg-amber-400'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Disk Mount Shortcuts */}
        {selectedMetrics && selectedMetrics.disks.length > 0 && selectedMachine && (
          <div className="hidden lg:block border-t border-slate-800 p-3">
            <div className="mb-1.5 text-[11px] font-medium text-slate-400">存储挂载快捷跳转</div>
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {selectedMetrics.disks.map((d) => {
                const target = normalizeDiskJumpPath(selectedMachine.os, d.mount);
                return (
                  <button
                    key={d.mount}
                    type="button"
                    onClick={() => navigateTo(target)}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11px] text-slate-300 hover:bg-slate-800"
                  >
                    <span className="flex items-center gap-1.5 truncate font-mono text-cyan-300">
                      <HardDrive className="h-3 w-3 shrink-0" />
                      {d.mount}
                    </span>
                    <span className="shrink-0 text-[10px] text-slate-400">{d.usedPct}%</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </aside>

      {/* Main SFTP Workspace */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          if (!isWindowsDriveRoot) setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (!isWindowsDriveRoot && e.dataTransfer.files?.length) {
            void handleUpload(e.dataTransfer.files);
          }
        }}
        className={`relative flex flex-1 min-h-0 flex-col overflow-hidden rounded-2xl border bg-slate-900/75 transition ${
          dragActive ? 'border-cyan-400 ring-2 ring-cyan-500/30' : 'border-slate-800'
        }`}
      >
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 p-3">
          <button
            type="button"
            onClick={() => navigateTo(undefined)}
            aria-label="回到用户主目录"
            title="回到用户主目录 (Home)"
            className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
          >
            <Home className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!listing?.parentPath}
            onClick={() => listing?.parentPath && navigateTo(listing.parentPath)}
            aria-label="上一级目录"
            title="上一级目录"
            className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <ArrowUp className="h-4 w-4" />
          </button>

          <form onSubmit={handlePathSubmit} className="flex flex-1 min-w-[220px] items-center">
            <input
              type="text"
              aria-label="远程目录路径"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="输入远程路径后回车..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </form>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              aria-label="过滤当前目录"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="过滤当前目录..."
              className="w-36 sm:w-44 rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleUpload(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <button
            type="button"
            disabled={isWindowsDriveRoot || !listing}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>上传</span>
          </button>
          <button
            type="button"
            disabled={isWindowsDriveRoot || !listing}
            onClick={handleMkdir}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">新建文件夹</span>
          </button>
          <button
            type="button"
            disabled={isWindowsDriveRoot || !listing}
            onClick={handleCreateFile}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <FilePlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">新建文件</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo(currentPath || undefined)}
            aria-label="刷新目录"
            title="刷新目录"
            className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
          </button>
        </div>

        {/* Breadcrumbs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 bg-slate-950/50 px-3.5 py-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-1 font-mono text-slate-300">
            {breadcrumbs.map((b, i) => (
              <React.Fragment key={b.path}>
                {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-600" />}
                <button
                  type="button"
                  onClick={() => navigateTo(b.path)}
                  className="rounded px-1.5 py-0.5 hover:bg-slate-800 hover:text-cyan-300"
                >
                  {b.label}
                </button>
              </React.Fragment>
            ))}
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            {uploadPct !== null && <span className="text-cyan-300 font-medium">正在上传: {uploadPct}%</span>}
            {actionMsg && <span className="text-emerald-300">{actionMsg}</span>}
            {listing && <span className="text-slate-500">{filteredEntries.length} 项</span>}
          </div>
        </div>

        {error && (
          <div className="mx-3 mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* File Table */}
        <div className="flex-1 overflow-auto">
          {loading && !listing ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
              <span>正在连接 SFTP 并加载目录...</span>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-900/95 text-[11px] text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2.5 font-medium">名称</th>
                  <th className="px-3 py-2.5 font-medium w-28">大小</th>
                  <th className="px-3 py-2.5 font-medium hidden md:table-cell w-44">修改时间</th>
                  <th className="px-3 py-2.5 font-medium hidden sm:table-cell w-28">权限</th>
                  <th className="px-4 py-2.5 font-medium text-right w-36">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredEntries.map((entry) => (
                  <tr key={entry.path} className="group hover:bg-slate-800/40">
                    <td className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.isDirectory) {
                            navigateTo(entry.path);
                          } else {
                            setEditingFile(entry.path);
                          }
                        }}
                        className="flex items-center gap-2 text-left font-medium text-slate-200 hover:text-cyan-300"
                      >
                        {entry.isDirectory ? (
                          <Folder className="h-4 w-4 shrink-0 text-amber-400" />
                        ) : (
                          <File className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <span className="truncate max-w-[320px] sm:max-w-[520px]" title={entry.name}>
                          {entry.name}
                        </span>
                      </button>
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-400">
                      {entry.isDirectory ? '—' : formatBytes(entry.size)}
                    </td>
                    <td className="px-3 py-2 hidden md:table-cell font-mono text-slate-400">
                      {entry.mtime ? new Date(entry.mtime).toLocaleString() : '—'}
                    </td>
                    <td className="px-3 py-2 hidden sm:table-cell font-mono text-slate-500">
                      {entry.permissions}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        {!entry.isDirectory && (
                          <a
                            href={api.getDownloadUrl(selectedMachineId, entry.path)}
                            aria-label={`下载 ${entry.name}`}
                            title="下载"
                            className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        )}
                        {!isWindowsDriveRoot && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleRename(entry)}
                              aria-label={`重命名 ${entry.name}`}
                              title="重命名"
                              className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(entry)}
                              aria-label={`删除 ${entry.name}`}
                              title="删除"
                              className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && filteredEntries.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-slate-500">
                      当前目录为空（可将本地文件直接拖拽至此窗口上传）
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {dragActive && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/80 text-sm font-semibold text-cyan-300">
            松开鼠标即可上传至 {listing?.path}
          </div>
        )}
      </section>

      {editingFile && selectedMachine && (
        <FileEditorModal
          machineId={selectedMachine.id}
          machineName={selectedMachine.name}
          filePath={editingFile}
          onClose={() => setEditingFile(null)}
          onSaved={() => navigateTo(currentPath || undefined)}
        />
      )}
    </div>
  );
};
