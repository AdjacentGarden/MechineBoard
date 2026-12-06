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
    <div className="mx-auto flex w-full flex-1 min-h-0 max-w-[1600px] p-4 sm:p-6">
      {/* Unified macOS Finder Window Container */}
      <div className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-hidden rounded-[22px] border border-black/[0.08] bg-white shadow-[0_8px_32px_rgba(0,0,0,0.06)]">
        {/* Finder Translucent Sidebar */}
        <aside className="flex lg:w-72 shrink-0 flex-col border-b lg:border-b-0 lg:border-r border-black/[0.07] bg-[#F5F5F7]/85">
          <div className="px-4 py-3 text-[11px] font-semibold tracking-wide text-[#86868B] uppercase">
            设备位置 ({machines.length})
          </div>
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-y-auto px-2.5 pb-2.5">
            {machines.map((m) => {
              const st = !m.enabled ? 'disabled' : metricsMap[m.id]?.status;
              const active = m.id === selectedMachineId;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectMachine(m.id)}
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-xs transition ${
                    active
                      ? 'bg-[#0071E3] text-white shadow-[0_1px_4px_rgba(0,113,227,0.3)]'
                      : 'text-[#1D1D1F] hover:bg-black/[0.05]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{m.name}</div>
                    <div
                      className={`truncate font-mono text-[10px] ${
                        active ? 'text-white/80' : 'text-[#86868B]'
                      }`}
                    >
                      {m.username}@{m.hostname}
                    </div>
                  </div>
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      st === 'online'
                        ? active
                          ? 'bg-white'
                          : 'bg-[#34C759]'
                        : st === 'offline'
                          ? 'bg-[#FF3B30]'
                          : st === 'disabled'
                            ? 'bg-[#86868B]'
                            : 'bg-[#FF9500]'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {/* Disk Mount Shortcuts */}
          {selectedMetrics && selectedMetrics.disks.length > 0 && selectedMachine && (
            <div className="hidden lg:block border-t border-black/[0.07] p-3">
              <div className="mb-1.5 px-1 text-[11px] font-semibold text-[#86868B]">挂载卷</div>
              <div className="space-y-0.5 max-h-40 overflow-y-auto">
                {selectedMetrics.disks.map((d) => {
                  const target = normalizeDiskJumpPath(selectedMachine.os, d.mount);
                  return (
                    <button
                      key={d.mount}
                      type="button"
                      onClick={() => navigateTo(target)}
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[11px] text-[#1D1D1F] transition hover:bg-black/[0.05]"
                    >
                      <span className="flex items-center gap-1.5 truncate font-mono text-[#0071E3]">
                        <HardDrive className="h-3.5 w-3.5 shrink-0" />
                        {d.mount}
                      </span>
                      <span className="shrink-0 text-[10px] text-[#6E6E73] tabular-nums">{d.usedPct}%</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </aside>

        {/* Main Finder Pane */}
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
          className={`relative flex flex-1 min-h-0 flex-col bg-white transition ${
            dragActive ? 'ring-2 ring-inset ring-[#0071E3]' : ''
          }`}
        >
          {/* Finder Toolbar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.07] bg-white/80 px-4 py-2.5">
            <button
              type="button"
              onClick={() => navigateTo(undefined)}
              aria-label="回到用户主目录"
              title="回到用户主目录 (Home)"
              className="rounded-lg border border-black/[0.08] bg-[#F5F5F7] p-1.5 text-[#1D1D1F] transition hover:bg-black/[0.08]"
            >
              <Home className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!listing?.parentPath}
              onClick={() => listing?.parentPath && navigateTo(listing.parentPath)}
              aria-label="上一级目录"
              title="上一级目录"
              className="rounded-lg border border-black/[0.08] bg-[#F5F5F7] p-1.5 text-[#1D1D1F] transition hover:bg-black/[0.08] disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" />
            </button>

            <form onSubmit={handlePathSubmit} className="flex flex-1 min-w-[200px] items-center">
              <input
                type="text"
                aria-label="远程目录路径"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder="输入远程路径后回车..."
                className="w-full rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-3 py-1.5 font-mono text-xs text-[#1D1D1F] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0071E3]/15"
              />
            </form>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86868B]" />
              <input
                type="text"
                aria-label="过滤当前目录"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="搜索文件名..."
                className="w-36 sm:w-44 rounded-lg border border-black/[0.08] bg-[#F5F5F7] pl-8 pr-2.5 py-1.5 text-xs text-[#1D1D1F] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0071E3]/15"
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
              className="flex items-center gap-1.5 rounded-lg bg-[#0071E3] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0077ED] disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>上传</span>
            </button>
            <button
              type="button"
              disabled={isWindowsDriveRoot || !listing}
              onClick={handleMkdir}
              className="flex items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-black/[0.08] disabled:opacity-40"
            >
              <FolderPlus className="h-3.5 w-3.5 text-[#0071E3]" />
              <span className="hidden sm:inline">新建文件夹</span>
            </button>
            <button
              type="button"
              disabled={isWindowsDriveRoot || !listing}
              onClick={handleCreateFile}
              className="flex items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-black/[0.08] disabled:opacity-40"
            >
              <FilePlus className="h-3.5 w-3.5 text-[#0071E3]" />
              <span className="hidden sm:inline">新建文件</span>
            </button>
            <button
              type="button"
              onClick={() => navigateTo(currentPath || undefined)}
              aria-label="刷新目录"
              title="刷新目录"
              className="rounded-lg border border-black/[0.08] bg-[#F5F5F7] p-1.5 text-[#1D1D1F] transition hover:bg-black/[0.08]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-[#0071E3]' : 'text-[#6E6E73]'}`} />
            </button>
          </div>

          {/* Breadcrumbs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-4 py-1.5 text-xs">
            <div className="flex flex-wrap items-center gap-0.5 font-mono text-[#6E6E73]">
              {breadcrumbs.map((b, i) => (
                <React.Fragment key={b.path}>
                  {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#AEAEB2]" />}
                  <button
                    type="button"
                    onClick={() => navigateTo(b.path)}
                    className="rounded-md px-1.5 py-0.5 transition hover:bg-black/[0.05] hover:text-[#0071E3]"
                  >
                    {b.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <div className="flex items-center gap-3 text-[11px] tabular-nums">
              {uploadPct !== null && <span className="text-[#0071E3] font-semibold">正在上传: {uploadPct}%</span>}
              {actionMsg && <span className="text-[#1B7E32] font-medium">{actionMsg}</span>}
              {listing && <span className="text-[#86868B]">{filteredEntries.length} 个项目</span>}
            </div>
          </div>

          {error && (
            <div className="mx-4 mt-3 rounded-xl border border-[#FF3B30]/25 bg-[#FF3B30]/[0.07] px-3 py-2 text-xs text-[#D70015]">
              {error}
            </div>
          )}

          {/* File Table */}
          <div className="flex-1 overflow-auto">
            {loading && !listing ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-[#6E6E73]">
                <Loader2 className="h-5 w-5 animate-spin text-[#0071E3]" />
                <span>正在连接 SFTP 并加载目录...</span>
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-black/[0.07] bg-white/95 text-[11px] text-[#86868B] backdrop-blur-sm">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">名称</th>
                    <th className="px-3 py-2.5 font-medium w-28">大小</th>
                    <th className="px-3 py-2.5 font-medium hidden md:table-cell w-44">修改日期</th>
                    <th className="px-3 py-2.5 font-medium hidden sm:table-cell w-28">权限</th>
                    <th className="px-4 py-2.5 font-medium text-right w-36">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {filteredEntries.map((entry) => (
                    <tr key={entry.path} className="group transition hover:bg-[#0071E3]/[0.04]">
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
                          className="flex items-center gap-2.5 text-left font-medium text-[#1D1D1F] hover:text-[#0071E3]"
                        >
                          {entry.isDirectory ? (
                            <Folder className="h-4 w-4 shrink-0 fill-[#38A1FF]/25 text-[#007AFF]" />
                          ) : (
                            <File className="h-4 w-4 shrink-0 text-[#86868B]" />
                          )}
                          <span className="truncate max-w-[320px] sm:max-w-[520px]" title={entry.name}>
                            {entry.name}
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-2 font-mono text-[#6E6E73] tabular-nums">
                        {entry.isDirectory ? '—' : formatBytes(entry.size)}
                      </td>
                      <td className="px-3 py-2 hidden md:table-cell font-mono text-[#6E6E73] tabular-nums">
                        {entry.mtime ? new Date(entry.mtime).toLocaleString() : '—'}
                      </td>
                      <td className="px-3 py-2 hidden sm:table-cell font-mono text-[#86868B]">
                        {entry.permissions}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          {!entry.isDirectory && (
                            <a
                              href={api.getDownloadUrl(selectedMachineId, entry.path)}
                              aria-label={`下载 ${entry.name}`}
                              title="下载"
                              className="rounded-md p-1 text-[#86868B] transition hover:bg-black/[0.06] hover:text-[#1D1D1F]"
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
                                className="rounded-md p-1 text-[#86868B] transition hover:bg-black/[0.06] hover:text-[#1D1D1F]"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(entry)}
                                aria-label={`删除 ${entry.name}`}
                                title="删除"
                                className="rounded-md p-1 text-[#86868B] transition hover:bg-[#FF3B30]/12 hover:text-[#D70015]"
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
                      <td colSpan={5} className="px-4 py-14 text-center text-[#86868B]">
                        当前文件夹为空（可将本地文件直接拖拽至此窗口上传）
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>

          {dragActive && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white/85 backdrop-blur-sm text-sm font-semibold text-[#0071E3]">
              松开鼠标即可上传至 {listing?.path}
            </div>
          )}
        </section>
      </div>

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
