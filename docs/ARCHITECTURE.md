# MechineBoard 需求梳理与系统架构设计

## 1. 需求梳理与表达优化

原始需求可以提炼为以下五大核心能力模块，构建一个**零被控端 Agent（Agentless）、基于 SSH/SFTP 的多节点异构算力与文件统一监控管理平台**：

### 1.1 全局多节点实时资源监控
- **异构系统全覆盖**：统一监控 Linux（Ubuntu / Debian VPS 与 GPU 服务器）、Windows（Win10 / Win11 OpenSSH 节点）与 macOS（Mac mini）设备。
- **核心硬件指标**：
  - **CPU**：逻辑核数、型号、实时整体利用率（%）、Load Average（1m / 5m / 15m）及近期趋势曲线。
  - **内存与交换空间**：已用 / 总量 / 使用率（含 Swap），精确区分 Linux Buffers/Cache 可回收内存与 macOS `vm_stat` 活跃/联动/压缩内存。
  - **存储磁盘**：列出各挂载分区（Linux 挂载点、macOS 卷、Windows 盘符 `C:`/`D:` 等）的已用 / 总量 / 使用率，并支持点击挂载点直接跳转至该路径的文件管理视图。
- **多 GPU 细粒度展示**：
  - 自动探测 NVIDIA GPU（基于 `nvidia-smi`），对多卡节点（如 2×、3×、4×、8× GPU）**逐卡独立卡片化展示**。
  - 每张卡展示：GPU 索引、型号、核心利用率（%）、显存已用 / 总量及显存占用率（%）、核心温度（℃）、实时功耗 / 功耗上限（W），以及当前正在占用该卡的计算进程（PID、进程名、显存占用）。
  - 对无独立 NVIDIA GPU 或非 CUDA 显卡（如 Apple Silicon / 核显）展示基础显卡信息与优雅降级提示。

### 1.2 浏览器端全功能文件管理（Web SFTP）
- 直接在浏览器内管理任意在线节点的远程文件系统，无需额外部署 WebDAV 或文件服务：
  - **目录浏览与快速跳转**：面包屑导航、可编辑路径栏、Home 目录与各磁盘挂载点快捷入口；Windows 节点自动在根目录 `/` 虚拟枚举全部盘符（`/C:`、`/D:` 等）。
  - **文件与目录操作**：在线文本/代码查看与编辑（支持 `Ctrl/Cmd+S` 保存）、图片在线预览、流式上传（支持拖拽与进度反馈）、流式下载、新建文件夹、新建空文件、重命名、递归删除（带安全确认与根目录保护）。

### 1.3 智能动态路由与多跳中继（Smart Multi-Hop Routing）
- 针对跨公网、Tailscale 虚拟内网、实验室校园/局域网多网络拓扑，系统在**每次打开或手动重探测时自动感知本机当前网络位置**，计算最优可用链路：
  - **0 跳直连（Direct）**：若本机与目标节点的 LAN IP、Tailscale IP 或端口转发地址 TCP 可达，优先直连（按优先级 + 探测 RTT 排序）。
  - **1 跳中继（Relay / Jump）**：
    - 当本机无法直连 Tailscale 时，自动通过公网 VPS 中继直达目标 Tailscale 或端口转发入口。
    - 当目标仅有内网 LAN IP 时，自动通过当前直连可达的内网跳板机（Jump Host）转发接入。
  - **2 跳链路（Relay → JumpHost → Target）**：当本机既不在内网也不在 Tailscale，自动串联「公网 VPS → 内网跳板机（Tailscale）→ 纯内网目标机」。
- **连接复用与自动故障切换**：
  - 经由同一跳板机访问的多台内网机器复用同一条底层 SSH 连接（`forwardOut` 隧道复用），避免重复握手开销。
  - 记住每台机器当前有效的粘性路由（Sticky Route）；一旦链路失效，自动失效缓存并切换至下一条候选路径。
  - 前端直观展示每台机器当前使用的完整跳数路径与延迟（如 `Local → JumpHost → 192.0.2.x (18ms)`），并支持查看所有候选链路与手动重新探测。

### 1.4 机器资产管理（CRUD）与安全机制
- 支持在网页端方便的新增、编辑、删除机器与网络端点（LAN / Tailscale / Public / Forward），配置节点角色（中继 VPS / 内网跳板机）、路由策略（自动 / 仅直连 / 自定义链路）、偏好跳板机顺序及连通性测试。
- **凭据安全**：密码/私钥仅在本地服务端使用 AES-256-GCM 加密持久化于 `.gitignore` 忽略的数据文件中（由本地主密钥保护），接口响应严格脱敏（仅返回 `hasPassword` / `hasPrivateKey` 布尔值），示例仓库仅保留脱敏模板。

---

## 2. 系统总体架构

```mermaid
flowchart LR
    Browser["Browser UI (React 19 + Tailwind)"]
    API["Express HTTP + SSE API"]
    Store["Encrypted MachineStore (JSON + AES-256-GCM)"]
    Prober["Parallel TCP Prober (TTL Cache)"]
    Router["Multi-Hop Route Solver (0/1/2-hop DAG)"]
    Pool["Multiplexed SSH2 Pool (forwardOut + SFTP)"]
    Poller["Bounded-Concurrency Telemetry Poller"]
    SFTP["Cross-OS SFTP Service"]

    Browser <-->|"REST + SSE /api/metrics/stream"| API
    API --> Store
    API --> SFTP
    API --> Poller
    Poller --> Pool
    SFTP --> Pool
    Pool --> Router
    Router --> Prober
    Router --> Store
    Pool -->|"SSH / SFTP (Direct / 1-Hop / 2-Hop)"| Targets["Linux / Windows / macOS Nodes"]
```

## 3. 核心模块设计

### 3.1 智能路由图求解 (`server/src/ssh/router.ts`)
1. **并发探测**：`probe.ts` 对所有机器的所有端点并发发起非阻塞 TCP 探测（超时 1500ms），汇总本机视角可达性矩阵（`host:port -> { reachable, rttMs }`），TTL 缓存 60s（可手动刷新）。
2. **候选路径生成**（针对目标 `T`，严格无环 `visited` 校验）：
   - **Direct (0-hop)**：筛选 `T` 上本地 TCP 可达的端点，按 `priority` 升序、同优先级按 `rttMs` 升序。若策略为 `direct-only`，仅返回直连候选。
   - **1-hop Relay**：若 `T` 具备 `tailscale` 或 `forward` 端点，且存在本地可达的 `isRelay`（或指定 `relayIds`）节点 `R`，生成 `Local → R(public/direct) → T(tailscale/forward)`。
   - **1-hop JumpHost**：若 `T` 具备 `lan` 端点，对 `preferredJumpIds` 及其他 `isJumpHost` 中本地直接可达的节点 `J`，生成 `Local → J(lan/tailscale/forward) → T(lan)`。
   - **2-hop (Relay → JumpHost → Target)**：若 `T` 具备 `lan` 端点，枚举本地可达 `Relay R` × 具备 `tailscale` 端点的 `JumpHost J`，生成 `Local → R(public) → J(tailscale) → T(lan)`。
   - **Custom**：若策略为 `custom` 且配置了 `customChain`，优先按用户指定机器链拼接。

### 3.2 SSH 多路复用连接池 (`server/src/ssh/pool.ts`)
- 每个逻辑链路用规范化 `chainKey` 唯一标识（如 `hopA@host:port>hopB@host:port`）。
- 维护 `clients: Map<chainKey, PooledClient>` 与 `inFlight: Map<chainKey, Promise<PooledClient>>`：并发采集多台同跳板机后的节点时，只会建立**一条**跳板机 SSH 会话，各目标通过 `parentClient.forwardOut(...)` 获取独立隧道流并传入 `ssh2.Client({ sock })`。
- **生命周期管理**：
  - 启用 SSH Keepalive（15s 间隔，最多 3 次失败断连）。
  - 任意父节点断连或错误时，级联销毁并清理所有依赖该父节点的子连接与 SFTP 会话。
  - 支持 `invalidateMachine(machineId)`，在机器编辑/删除或路由重探测时干净清理旧会话。

### 3.3 跨平台无 Agent 指标采集 (`server/src/metrics/`)
- **Linux**：单次 `sh -c` 复合脚本输出分隔段（`===META===` / `===CPU===` / `===MEM===` / `===DISK===` / `===GPU===` / `===GPU_PROCS===`），通过两次间隔 250ms 的 `/proc/stat` 计算精确 CPU 占用，解析 `/proc/meminfo`、`df -B1 -P` 与 `nvidia-smi` CSV。
- **macOS**：单次 `sh -c` 脚本采集 `sw_vers`、`sysctl`、`top -l 2 -n 0 -s 0.3`、`vm_stat`、`df -k -P` 与显卡信息。
- **Windows**：将 PowerShell 脚本 UTF-16LE Base64 编码后通过 `powershell -NoProfile -NonInteractive -EncodedCommand ...` 执行，直接输出结构化 JSON（规避 `cmd.exe` / PowerShell 转义差异），兼容有/无 `nvidia-smi` 的机器。
- **调度策略**：最大并发 6，单机不重入，失败指数退避（5s → 15s → 30s → 60s），保留最近 30 个历史采样用于前端迷你趋势图，并通过 SSE 实时推送。

### 3.4 跨平台 Web SFTP (`server/src/files/sftpService.ts`)
- **路径标准化**：统一使用 POSIX 分隔符 `/`；Windows OpenSSH SFTP 路径规范化为 `/C:/path/to/file`，请求 `/` 时返回本地所有磁盘盘符作为虚拟目录项。
- **安全护栏**：拒绝包含 `\0` 的路径，上传文件名使用 `path.posix.basename` 防目录穿越，禁止删除根目录 `/` 或盘符根 `/C:` / `/C:/`，文本在线读写限制最大 5MB 并做二进制检测，大文件使用 Node Stream 边读边写避免内存峰值。
