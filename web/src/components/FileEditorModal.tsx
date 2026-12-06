import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileCode, Image as ImageIcon, Loader2, Save, X } from 'lucide-react';
import type { FileReadResult } from '../../../shared/types.ts';
import { api } from '../api/client.ts';
import { formatBytes } from '../utils/format.ts';

interface FileEditorModalProps {
  machineId: string;
  machineName: string;
  filePath: string;
  onClose: () => void;
  onSaved: () => void;
}

export const FileEditorModal: React.FC<FileEditorModalProps> = ({
  machineId,
  machineName,
  filePath,
  onClose,
  onSaved,
}) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fileData, setFileData] = useState<FileReadResult | null>(null);
  const [draft, setDraft] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    api
      .readFile(machineId, filePath, controller.signal)
      .then((res) => {
        setFileData(res);
        setDraft(res.content ?? '');
        setDirty(false);
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        setLoadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [machineId, filePath]);

  const handleSave = useCallback(async () => {
    if (!fileData || fileData.isBinary || saving) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      await api.writeFile(machineId, filePath, draft);
      setDirty(false);
      setSaveMessage('已保存');
      onSaved();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [fileData, saving, machineId, filePath, draft, onSaved]);

  const requestClose = useCallback(() => {
    if (dirty && !window.confirm('当前文件有未保存的更改，确定放弃并关闭吗？')) {
      return;
    }
    onClose();
  }, [dirty, onClose]);

  const saveRef = useRef(handleSave);
  const closeRef = useRef(requestClose);
  saveRef.current = handleSave;
  closeRef.current = requestClose;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveRef.current();
      } else if (e.key === 'Escape') {
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isImage = fileData?.mimeType.startsWith('image/') && fileData.mimeType !== 'image/svg+xml';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-editor-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-sm"
    >
      <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-[22px] border border-black/[0.08] bg-white shadow-[0_24px_64px_rgba(0,0,0,0.16)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.07] bg-[#FAFAFC] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            {isImage ? (
              <ImageIcon className="h-4 w-4 shrink-0 text-[#5856D6]" />
            ) : (
              <FileCode className="h-4 w-4 shrink-0 text-[#0071E3]" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span id="file-editor-title" className="truncate font-mono text-sm font-semibold text-[#1D1D1F]">
                  {filePath}
                </span>
                {dirty && (
                  <span className="rounded-md bg-[#FF9500]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#B25000]">
                    未保存
                  </span>
                )}
                {saveMessage && !dirty && (
                  <span className="rounded-md bg-[#34C759]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#1B7E32]">
                    {saveMessage}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#6E6E73]">
                {machineName} {fileData ? `· ${formatBytes(fileData.size)} · ${fileData.mimeType}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={api.getDownloadUrl(machineId, filePath)}
              className="flex items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-[#F5F5F7]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>下载</span>
            </a>
            {fileData && !fileData.isBinary && (
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !dirty}
                className="flex items-center gap-1.5 rounded-lg bg-[#0071E3] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0077ED] disabled:opacity-40"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>保存 (Ctrl/⌘+S)</span>
              </button>
            )}
            <button
              type="button"
              onClick={requestClose}
              aria-label="关闭编辑器"
              className="rounded-lg p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Dismissible save error banner */}
        {saveError && (
          <div className="flex items-center justify-between gap-2 border-b border-[#FF3B30]/25 bg-[#FF3B30]/[0.07] px-5 py-2 text-xs text-[#D70015]">
            <span>保存失败: {saveError}</span>
            <button
              type="button"
              onClick={() => setSaveError(null)}
              className="rounded px-1.5 py-0.5 hover:bg-[#FF3B30]/15"
            >
              关闭
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-auto bg-[#F5F5F7] p-4">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-[#6E6E73]">
              <Loader2 className="h-5 w-5 animate-spin text-[#0071E3]" />
              <span>正在通过 SFTP 读取文件...</span>
            </div>
          ) : loadError ? (
            <div className="rounded-xl border border-[#FF3B30]/25 bg-[#FF3B30]/[0.07] p-4 text-sm text-[#D70015]">
              {loadError}
            </div>
          ) : isImage ? (
            <div className="flex h-full items-center justify-center">
              <img
                src={api.getDownloadUrl(machineId, filePath, true)}
                alt={fileData?.name || 'preview'}
                className="max-h-full max-w-full rounded-xl border border-black/[0.08] bg-white object-contain shadow-sm"
              />
            </div>
          ) : fileData?.isBinary ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-[#6E6E73]">
              <p className="text-sm">该文件为二进制文件（{fileData.mimeType}），不支持文本预览。</p>
              <a
                href={api.getDownloadUrl(machineId, filePath)}
                className="flex items-center gap-1.5 rounded-xl bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
              >
                <Download className="h-4 w-4" />
                <span>下载文件 ({formatBytes(fileData.size)})</span>
              </a>
            </div>
          ) : (
            <textarea
              aria-label="文件内容编辑器"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setDirty(true);
                setSaveMessage(null);
              }}
              spellCheck={false}
              className="h-full w-full resize-none rounded-xl border border-black/[0.08] bg-white p-4 font-mono text-xs leading-6 text-[#1D1D1F] shadow-inner focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/15"
            />
          )}
        </div>
      </div>
    </div>
  );
};
