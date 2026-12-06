# MechineBoard

一个轻量、零被控端 Agent 的浏览器端多机算力与文件管理面板（基于 SSH / SFTP），支持 **Linux / Windows / macOS** 异构集群监控、**多 GPU 逐卡显存/利用率/功耗/进程监控**、**Web 在线文件管理与编辑**，以及 **直连 / 1 跳 / 2 跳智能动态路由切换**。

## 核心特性

- **全节点实时监控**：CPU（核心数、利用率、Load、历史曲线）、内存与 Swap、磁盘分区（点击挂载点直接进入文件管理）。
- **多 GPU 逐卡视图**：完整展示单机多卡（如 4×/8× GPU）每张卡的型号、GPU 利用率、显存占用、温度、功耗及计算进程。
- **Web SFTP 文件管理器**：支持目录浏览、Windows 盘符根视图、在线文本编辑与图片预览、拖拽流式上传、流式下载、新建目录/文件、重命名与安全删除。
- **智能动态路由**：自动探测本机与各节点网络连通性，在「直连（LAN / Tailscale / 端口转发）」「1 跳（VPS 中继 / 内网跳板）」「2 跳（VPS → 跳板机 → 纯内网机器）」之间自动选择并复用连接、故障自动切换。
- **资产增删改查 & 本地加密**：Web UI 直接增删改机器、测试连接与重探测路由；凭据使用本地主密钥 `AES-256-GCM` 加密存储。

## 安全说明

> **重要**：请勿将 `data/machines.json`、`data/.master.key` 或 `.env` 提交至公共 Git 仓库。仓库已通过 `.gitignore` 默认忽略上述文件，仅提供脱敏示例 `data/machines.example.json`。

## 快速开始

### 环境要求
- Node.js >= 20（已在 Node v26 验证）
- npm >= 10

### 安装依赖与初始化配置

```bash
npm install
# 复制示例配置并按需在 Web UI 中添加或修改机器
cp data/machines.example.json data/machines.json
```

### 开发模式

```bash
npm run dev
```
- 前端 Vite 开发服务器：`http://localhost:5173`（自动代理 `/api` 至后端）
- 后端 Express 服务：`http://localhost:3847`

### 生产构建与启动

```bash
npm run build
npm start
```
默认监听 `http://localhost:3847`（可通过 `PORT=xxxx npm start` 指定端口）。

### 测试与类型检查

```bash
npm test
npm run typecheck
```

## 架构文档

详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
