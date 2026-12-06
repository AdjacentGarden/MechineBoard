import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Trash2, Wifi, X } from 'lucide-react';
import type {
  AuthType,
  Endpoint,
  MachineInput,
  NetworkType,
  OSType,
  PublicMachine,
  RoutingMode,
} from '../../../shared/types.ts';
import { api } from '../api/client.ts';

interface MachineFormModalProps {
  initial?: PublicMachine | null;
  allMachines: PublicMachine[];
  onClose: () => void;
  onSaved: (machine: PublicMachine) => void;
}

function makeEndpoint(priority: number): Endpoint {
  return {
    id: `ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: 'LAN',
    host: '',
    port: 22,
    network: 'lan',
    priority,
  };
}

export const MachineFormModal: React.FC<MachineFormModalProps> = ({
  initial,
  allMachines,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(initial);

  const [name, setName] = useState(initial?.name ?? '');
  const [hostname, setHostname] = useState(initial?.hostname ?? '');
  const [os, setOs] = useState<OSType>(initial?.os ?? 'linux');
  const [group, setGroup] = useState(initial?.group ?? 'GPU 服务器');
  const [tagsText, setTagsText] = useState((initial?.tags ?? []).join(', '));
  const [description, setDescription] = useState(initial?.description ?? '');
  const [username, setUsername] = useState(initial?.username ?? 'root');
  const [authType, setAuthType] = useState<AuthType>(initial?.authType ?? 'password');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [clearPrivateKey, setClearPrivateKey] = useState(false);
  const [endpoints, setEndpoints] = useState<Endpoint[]>(
    initial?.endpoints?.length ? initial.endpoints : [makeEndpoint(1)]
  );
  const [isRelay, setIsRelay] = useState(Boolean(initial?.isRelay));
  const [isJumpHost, setIsJumpHost] = useState(Boolean(initial?.isJumpHost));
  const [routingMode, setRoutingMode] = useState<RoutingMode>(initial?.routing.mode ?? 'auto');
  const [preferredJumpIds, setPreferredJumpIds] = useState<string[]>(
    initial?.routing.preferredJumpIds ?? []
  );
  const [relayIds, setRelayIds] = useState<string[]>(initial?.routing.relayIds ?? []);
  const [customChain, setCustomChain] = useState<string[]>(initial?.routing.customChain ?? []);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const otherMachines = allMachines.filter((m) => m.id !== initial?.id);
  const jumpCandidates = otherMachines.filter((m) => m.isJumpHost || preferredJumpIds.includes(m.id));
  const relayCandidates = otherMachines.filter((m) => m.isRelay || relayIds.includes(m.id));

  const updateEndpoint = (idx: number, patch: Partial<Endpoint>) => {
    setEndpoints((prev) => prev.map((ep, i) => (i === idx ? { ...ep, ...patch } : ep)));
  };

  const toggleId = (list: string[], setList: (v: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const buildPayload = (): MachineInput => ({
    name: name.trim(),
    hostname: hostname.trim(),
    os,
    group: group.trim() || 'Default',
    tags: tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    description: description.trim() || undefined,
    endpoints: endpoints
      .filter((ep) => ep.host.trim())
      .map((ep, idx) => ({
        ...ep,
        host: ep.host.trim(),
        port: Math.trunc(Number(ep.port)) || 22,
        priority: Math.trunc(Number(ep.priority)) || idx + 1,
        label: ep.label.trim() || ep.network.toUpperCase(),
      })),
    username: username.trim(),
    authType,
    password: clearPassword ? undefined : password || undefined,
    privateKey: clearPrivateKey ? undefined : privateKey || undefined,
    clearPassword: clearPassword || undefined,
    clearPrivateKey: clearPrivateKey || undefined,
    isRelay,
    isJumpHost,
    routing: {
      mode: routingMode,
      preferredJumpIds,
      relayIds,
      customChain,
    },
    enabled,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const payload = buildPayload();

    if (!payload.name || !payload.hostname || !payload.username || payload.endpoints.length === 0) {
      setError('请完整填写显示名称、主机名、SSH 用户名和至少一个网络端点');
      return;
    }

    for (const ep of payload.endpoints) {
      if (!/^[a-zA-Z0-9._:-]+$/.test(ep.host)) {
        setError(`端点 "${ep.host}" 包含非法字符`);
        return;
      }
      if (!Number.isInteger(ep.port) || ep.port < 1 || ep.port > 65535) {
        setError(`端点 "${ep.host}" 端口必须在 1–65535 之间`);
        return;
      }
      if (!Number.isInteger(ep.priority) || ep.priority < 1 || ep.priority > 100) {
        setError(`端点 "${ep.host}" 优先级必须在 1–100 之间`);
        return;
      }
    }

    if (!isEdit) {
      if (authType === 'password' && !password) {
        setError('请输入新机器的 SSH 密码');
        return;
      }
      if (authType === 'privateKey' && !privateKey) {
        setError('请粘贴新机器的 SSH 私钥');
        return;
      }
    }

    if (routingMode === 'custom' && customChain.length === 0) {
      setError('自定义链路模式下请至少选择一个跳板/中继节点');
      return;
    }

    setSaving(true);
    try {
      const res = isEdit
        ? await api.updateMachine(initial!.id, payload)
        : await api.createMachine(payload);
      onSaved(res.machine);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTestExisting = async () => {
    if (!initial) return;
    setTesting(true);
    setTestMsg(null);
    try {
      const res = await api.testMachine(initial.id);
      if (res.success) {
        setTestMsg({
          ok: true,
          text: `连通成功 (${res.latencyMs}ms): ${res.route?.label}`,
        });
      } else {
        setTestMsg({ ok: false, text: res.error || '连接失败' });
      }
    } catch (err) {
      setTestMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  const inputClass =
    'w-full rounded-[10px] border border-black/[0.1] bg-white px-3 py-2 text-[#1D1D1F] transition focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/15';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="machine-form-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[22px] border border-black/[0.08] bg-[#F5F5F7] shadow-[0_24px_64px_rgba(0,0,0,0.16)]">
        <div className="flex items-center justify-between border-b border-black/[0.07] bg-white/90 px-5 py-3.5 backdrop-blur-md">
          <h2 id="machine-form-title" className="text-[15px] font-semibold text-[#1D1D1F]">
            {isEdit ? `编辑机器 · ${initial?.name}` : '添加新机器'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭窗口"
            className="rounded-lg p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {error && (
            <div className="rounded-xl border border-[#FF3B30]/25 bg-[#FF3B30]/[0.08] px-3 py-2 text-[#D70015]">
              {error}
            </div>
          )}

          {testMsg && (
            <div
              className={`rounded-xl border px-3 py-2 font-medium ${
                testMsg.ok
                  ? 'border-[#34C759]/30 bg-[#34C759]/12 text-[#1B7E32]'
                  : 'border-[#FF3B30]/25 bg-[#FF3B30]/[0.08] text-[#D70015]'
              }`}
            >
              {testMsg.text}
            </div>
          )}

          {/* Basic Info Card */}
          <div className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mf-name" className="mb-1 block font-medium text-[#3A3A3C]">显示名称 *</label>
                <input
                  id="mf-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如: 4× A100-SXM4 80GB"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="mf-hostname" className="mb-1 block font-medium text-[#3A3A3C]">主机名 (Hostname) *</label>
                <input
                  id="mf-hostname"
                  type="text"
                  required
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  placeholder="例如: gpu-node-01"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="mf-os" className="mb-1 block font-medium text-[#3A3A3C]">操作系统</label>
                <select
                  id="mf-os"
                  value={os}
                  onChange={(e) => setOs(e.target.value as OSType)}
                  className={inputClass}
                >
                  <option value="linux">Linux (Ubuntu / Debian)</option>
                  <option value="windows">Windows (OpenSSH)</option>
                  <option value="macos">macOS</option>
                </select>
              </div>
              <div>
                <label htmlFor="mf-group" className="mb-1 block font-medium text-[#3A3A3C]">分组</label>
                <input
                  id="mf-group"
                  type="text"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  placeholder="GPU 服务器 / Relay VPS / 实验室桌面"
                  className={inputClass}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mf-user" className="mb-1 block font-medium text-[#3A3A3C]">SSH 用户名 *</label>
                <input
                  id="mf-user"
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="mf-auth" className="mb-1 block font-medium text-[#3A3A3C]">认证方式</label>
                <select
                  id="mf-auth"
                  value={authType}
                  onChange={(e) => setAuthType(e.target.value as AuthType)}
                  className={inputClass}
                >
                  <option value="password">密码认证</option>
                  <option value="privateKey">SSH 私钥</option>
                </select>
              </div>
            </div>

            {authType === 'password' ? (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="mf-pass" className="font-medium text-[#3A3A3C]">
                    SSH 密码 {isEdit && initial?.hasPassword && !clearPassword ? '(留空则保留原密码)' : ''}
                  </label>
                  {isEdit && initial?.hasPassword && (
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-[#B25000] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearPassword}
                        onChange={(e) => {
                          setClearPassword(e.target.checked);
                          if (e.target.checked) setPassword('');
                        }}
                      />
                      <span>清除已保存密码</span>
                    </label>
                  )}
                </div>
                <input
                  id="mf-pass"
                  type="password"
                  disabled={clearPassword}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    clearPassword
                      ? '保存后将清空密码'
                      : isEdit && initial?.hasPassword
                        ? '•••••••• (已加密保存)'
                        : '输入 SSH 密码'
                  }
                  className={`${inputClass} disabled:bg-[#F5F5F7] disabled:text-[#86868B]`}
                />
              </div>
            ) : (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="mf-key" className="font-medium text-[#3A3A3C]">
                    SSH 私钥 PEM {isEdit && initial?.hasPrivateKey && !clearPrivateKey ? '(留空保留原私钥)' : ''}
                  </label>
                  {isEdit && initial?.hasPrivateKey && (
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-[#B25000] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearPrivateKey}
                        onChange={(e) => {
                          setClearPrivateKey(e.target.checked);
                          if (e.target.checked) setPrivateKey('');
                        }}
                      />
                      <span>清除已保存私钥</span>
                    </label>
                  )}
                </div>
                <textarea
                  id="mf-key"
                  rows={3}
                  disabled={clearPrivateKey}
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  className={`${inputClass} font-mono text-[11px] disabled:bg-[#F5F5F7] disabled:text-[#86868B]`}
                />
              </div>
            )}
          </div>

          {/* Endpoints Card */}
          <div className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#1D1D1F]">网络接入端点（按优先级从低数字到高尝试）</span>
              <button
                type="button"
                onClick={() => setEndpoints((prev) => [...prev, makeEndpoint(prev.length + 1)])}
                className="flex items-center gap-1 rounded-lg bg-[#0071E3]/10 px-2.5 py-1 text-[11px] font-semibold text-[#0071E3] hover:bg-[#0071E3]/15"
              >
                <Plus className="h-3 w-3" /> 添加端点
              </button>
            </div>
            {endpoints.map((ep, idx) => (
              <div key={ep.id} className="grid grid-cols-2 sm:grid-cols-12 gap-1.5 items-center">
                <input
                  type="text"
                  aria-label={`端点 ${idx + 1} 标签`}
                  value={ep.label}
                  onChange={(e) => updateEndpoint(idx, { label: e.target.value })}
                  placeholder="标签"
                  className="sm:col-span-2 rounded-lg border border-black/[0.1] bg-[#FAFAFC] px-2 py-1.5 text-[#1D1D1F]"
                />
                <select
                  aria-label={`端点 ${idx + 1} 网络类型`}
                  value={ep.network}
                  onChange={(e) => updateEndpoint(idx, { network: e.target.value as NetworkType })}
                  className="sm:col-span-3 rounded-lg border border-black/[0.1] bg-[#FAFAFC] px-2 py-1.5 text-[#1D1D1F]"
                >
                  <option value="lan">LAN 内网</option>
                  <option value="tailscale">Tailscale</option>
                  <option value="public">公网 Public</option>
                  <option value="forward">端口转发 Forward</option>
                </select>
                <input
                  type="text"
                  aria-label={`端点 ${idx + 1} 主机或IP`}
                  value={ep.host}
                  onChange={(e) => updateEndpoint(idx, { host: e.target.value })}
                  placeholder="IP 或域名"
                  className="col-span-2 sm:col-span-4 rounded-lg border border-black/[0.1] bg-[#FAFAFC] px-2 py-1.5 font-mono text-[#1D1D1F]"
                />
                <input
                  type="number"
                  min={1}
                  max={65535}
                  aria-label={`端点 ${idx + 1} 端口`}
                  value={ep.port}
                  onChange={(e) => updateEndpoint(idx, { port: Number(e.target.value) })}
                  placeholder="端口"
                  className="sm:col-span-1 rounded-lg border border-black/[0.1] bg-[#FAFAFC] px-1.5 py-1.5 font-mono text-[#1D1D1F]"
                />
                <input
                  type="number"
                  min={1}
                  max={100}
                  aria-label={`端点 ${idx + 1} 优先级`}
                  value={ep.priority}
                  onChange={(e) => updateEndpoint(idx, { priority: Number(e.target.value) })}
                  title="优先级 (1-100, 越小越优先)"
                  className="sm:col-span-1 rounded-lg border border-black/[0.1] bg-[#FAFAFC] px-1.5 py-1.5 font-mono text-[#1D1D1F]"
                />
                <button
                  type="button"
                  aria-label={`删除端点 ${idx + 1}`}
                  disabled={endpoints.length <= 1}
                  onClick={() => setEndpoints((prev) => prev.filter((_, i) => i !== idx))}
                  className="sm:col-span-1 flex justify-center rounded-lg p-1.5 text-[#86868B] hover:text-[#D70015] disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Roles & Routing Card */}
          <div className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-[#1D1D1F] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRelay}
                  onChange={(e) => setIsRelay(e.target.checked)}
                  className="accent-[#0071E3]"
                />
                <span>作为公网中继 VPS (Relay)</span>
              </label>
              <label className="flex items-center gap-2 text-[#1D1D1F] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isJumpHost}
                  onChange={(e) => setIsJumpHost(e.target.checked)}
                  className="accent-[#0071E3]"
                />
                <span>作为内网跳板机 (Jump Host)</span>
              </label>
              <label className="flex items-center gap-2 text-[#1D1D1F] cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="accent-[#0071E3]"
                />
                <span>启用监控</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="mf-routing-mode" className="mb-1 block font-medium text-[#6E6E73]">路由策略</label>
                <select
                  id="mf-routing-mode"
                  value={routingMode}
                  onChange={(e) => setRoutingMode(e.target.value as RoutingMode)}
                  className="w-full rounded-lg border border-black/[0.1] bg-[#FAFAFC] px-2.5 py-1.5 text-[#1D1D1F]"
                >
                  <option value="auto">智能自动 (直连 / 1跳 / 2跳)</option>
                  <option value="direct-only">仅直连</option>
                  <option value="custom">自定义链路</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#6E6E73]">偏好跳板机</label>
                <div className="max-h-20 overflow-y-auto space-y-1 rounded-lg border border-black/[0.08] bg-[#FAFAFC] p-2">
                  {jumpCandidates.length === 0 ? (
                    <span className="text-[11px] text-[#86868B]">暂无可选跳板机</span>
                  ) : (
                    jumpCandidates.map((j) => (
                      <label key={j.id} className="flex items-center gap-1.5 text-[11px] text-[#1D1D1F] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={preferredJumpIds.includes(j.id)}
                          onChange={() => toggleId(preferredJumpIds, setPreferredJumpIds, j.id)}
                          className="accent-[#0071E3]"
                        />
                        <span className="truncate">{j.name}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#6E6E73]">可用中继 VPS</label>
                <div className="max-h-20 overflow-y-auto space-y-1 rounded-lg border border-black/[0.08] bg-[#FAFAFC] p-2">
                  {relayCandidates.length === 0 ? (
                    <span className="text-[11px] text-[#86868B]">暂无可选中继</span>
                  ) : (
                    relayCandidates.map((r) => (
                      <label key={r.id} className="flex items-center gap-1.5 text-[11px] text-[#1D1D1F] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={relayIds.includes(r.id)}
                          onChange={() => toggleId(relayIds, setRelayIds, r.id)}
                          className="accent-[#0071E3]"
                        />
                        <span className="truncate">{r.name}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            </div>

            {routingMode === 'custom' && (
              <div className="rounded-xl border border-[#5856D6]/25 bg-[#5856D6]/[0.06] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#4947B8]">
                    自定义跳板链顺序（Local → 依次经过下列节点 → 本机）
                  </span>
                  <select
                    aria-label="添加链路节点"
                    value=""
                    onChange={(e) => {
                      const id = e.target.value;
                      if (id && !customChain.includes(id)) {
                        setCustomChain((prev) => [...prev, id]);
                      }
                    }}
                    className="rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[11px] text-[#1D1D1F]"
                  >
                    <option value="">+ 添加节点到链路...</option>
                    {otherMachines
                      .filter((m) => !customChain.includes(m.id))
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </select>
                </div>
                {customChain.length === 0 ? (
                  <p className="text-[11px] text-[#6E6E73]">尚未选择中继或跳板节点。</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {customChain.map((cid, i) => {
                      const node = otherMachines.find((m) => m.id === cid);
                      return (
                        <span
                          key={cid}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#5856D6]/25 bg-white px-2 py-1 text-[11px] font-medium text-[#4947B8]"
                        >
                          <span>{i + 1}. {node?.name ?? cid}</span>
                          <button
                            type="button"
                            onClick={() => setCustomChain((prev) => prev.filter((x) => x !== cid))}
                            className="text-[#86868B] hover:text-[#D70015]"
                            aria-label={`移除节点 ${node?.name ?? cid}`}
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-black/[0.06] bg-white p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div>
              <label htmlFor="mf-tags" className="mb-1 block font-medium text-[#3A3A3C]">标签 (逗号分隔)</label>
              <input
                id="mf-tags"
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="A100, 4xGPU"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="mf-desc" className="mb-1 block font-medium text-[#3A3A3C]">备注</label>
              <input
                id="mf-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="系统版本、显卡数量等说明"
                className={inputClass}
              />
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between pt-1">
            <div>
              {isEdit && (
                <button
                  type="button"
                  onClick={handleTestExisting}
                  disabled={testing}
                  className="flex items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3.5 py-2 text-xs font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#FAFAFC] disabled:opacity-50"
                >
                  {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0071E3]" /> : <Wifi className="h-3.5 w-3.5 text-[#0071E3]" />}
                  <span>测试连通性</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-black/[0.1] bg-white px-4 py-2 text-xs font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#FAFAFC]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-1.5 rounded-xl bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(0,113,227,0.3)] hover:bg-[#0077ED] disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isEdit ? '保存修改' : '添加机器'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
