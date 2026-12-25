# DST Panel · 饥荒联机版服务器管理面板

一个跑在 DST 专服同一台 Linux 主机上的 Web 面板。用浏览器完成初始化、多存档管理、MOD 配置、自动备份与日常启停。

- 前端：Vue 3 + Vite + Element Plus
- 后端：Node 20 + Express（ESM）
- 存储：`server/data/*.json`（原子写，无数据库）
- 实时：SSE
- 进程：tmux（独立 socket `-L dstpanel`）
- 部署：systemd（`KillMode=process`）

---

## 功能

| 模块 | 能力 |
|------|------|
| 初始化 | 只有两步：设置单账号 → 环境自检。存档导入、群组配置、启动都在进面板后自行处理 |
| 存档 | 多存档列表、启用/停用、上传 zip、上传覆盖、下载、删除（可选先备份）、每档独立管理员 |
| 服务器 | 启停/重启、状态（地面/洞穴）、Web 控制台、实时日志（SSE） |
| MOD | 列表与封面、按分片启停、配置项可视化编辑、按 ID/链接添加、更新、移除 |
| 备份 | Sim paused 全员退出触发、2 小时窗口合并、手动备份、还原、下载、保留策略 |

### 关键规则

- **同一时间只允许一个存档运行**：启动另一个存档会被拒绝并提示先停止当前存档，不会自动替你停。
- **所有配置写操作只在存档停止时允许**：改端口、改 cluster.ini、MOD 启停、上传覆盖、删除都会被 `requireStopped` 拦截。
- **端口从存档读取**：`Master/server.ini`、`Caves/server.ini`、`cluster.ini` 的 `master_port`，面板不自动分配。
- **自动备份只看当前运行的存档**：Master 日志 `Sim paused` + 在线 0 + 曾经有玩家 → 备份；同一 2 小时窗口内只保留最后一次（先 `c_save()` 再打包）。
- **管理员按存档独立**：写入 `<存档目录>/adminlist.txt`。

---

## 目录

```
dst-server-web/
├── server/                 # Express API
│   ├── src/routes/         # init auth system clusters server backups mods
│   ├── src/services/       # 进程、日志、备份、MOD、存档
│   ├── src/mock/           # MOCK 模式样例数据
│   └── data/               # 运行时 JSON（gitignore）
├── web/                    # Vue 3 前端
├── scripts/
│   ├── bootstrap.sh        # sudo：steamcmd/tmux/swap
│   └── install-service.sh  # sudo：安装 systemd 服务
├── systemd/dst-panel.service
└── PLAN.md                 # 设计与决策记录
```

---

## 本地开发（macOS / Windows）

本机没有 DST 服务端，面板会自动进入 **MOCK 模式**：所有命令、备份、日志都在 `server/.mock/` 里模拟，UI 可完整走通。

```bash
npm install
npm run dev
# 前端 http://localhost:5173
# API   http://localhost:3001
```

Mock 模式默认提供 `awei-world`（Master+Caves，3 个 MOD）与 `awei-world2`（仅 Master）两个样例存档。首次进入走两步初始化（设账号 + 环境检查），进面板后到「存档管理 → 导入已有目录」即可看到它们。

清空演示数据：

```bash
rm -rf server/data/*.json server/.mock
```

---

## 云服务器一键安装（新手推荐）

不需要懂 Linux。只要满足：一台全新的 Ubuntu 22.04+ / Debian 12+ 云服务器（建议 2 核 4G 以上）、能 SSH 登录（云厂商控制台里点「登录」即可）、项目已推送到 GitHub 公开仓库。

**第 1 步：把项目推到 GitHub**（在你自己电脑上，仓库需为公开仓库，地址：`https://github.com/ch-awei/dst-server-panel`）

```bash
git add -A
git commit -m "first commit"
git branch -M main
git remote add origin https://github.com/ch-awei/dst-server-panel.git
git push -u origin main
```

**第 2 步：在云服务器上执行一条命令**

```bash
curl -fsSL https://raw.githubusercontent.com/ch-awei/dst-server-panel/main/scripts/install.sh \
  | sudo bash
```

（如果推到了自己的其他仓库，在末尾加 `-s -- --repo 你的用户名/仓库名` 即可。）

脚本会自动完成：安装 git / tmux / steamcmd / 2G swap → 安装 Node.js 20 → 克隆代码到 `/opt/dst-panel` → 安装依赖并构建前端 → 注册 systemd 服务并启动 → 放行本机防火墙端口。结束后终端会打印面板地址 `http://<服务器IP>:3000`。

**第 3 步：打开面板**

1. 浏览器访问 `http://<服务器公网IP>:3000`（如果打不开，去云厂商控制台的「安全组 / 防火墙」放行 `3000/TCP`、`10999/UDP`、`11000/UDP`）。
2. 按页面提示设置管理员账号密码 → 环境检查（缺 DST 直接点「安装 / 更新 DST」）→ 进入面板。
3. 在「存档管理」上传存档 zip 或导入已有目录，配置端口后启动服务器。

**后续更新**：重新执行第 2 步那条命令即可拉取最新代码并重启，不会清空已有存档配置。

常用管理命令：

```bash
systemctl status dst-panel    # 查看状态
systemctl restart dst-panel   # 重启面板
systemctl stop dst-panel      # 停止面板
journalctl -u dst-panel -f    # 查看日志
```

---

## 生产部署（Ubuntu 22.04 为例）

### 1. 准备

```bash
# Node.js 20 与 git
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs git
```

### 2. 放置代码并安装依赖

```bash
sudo mkdir -p /opt/dst-panel && sudo chown $USER /opt/dst-panel
git clone <repo> /opt/dst-panel   # 或直接上传本目录
cd /opt/dst-panel
npm ci
npm run build
```

### 3. 安装系统依赖（需要 root）

```bash
sudo bash scripts/bootstrap.sh
```

会安装 `tmux`、`steamcmd`（源里没有则装到 `/opt/steamcmd`），没有 swap 时创建 2G。

### 4. 安装 systemd 服务

```bash
sudo bash scripts/install-service.sh /opt/dst-panel
systemctl status dst-panel
```

### 5. 打开面板

访问 `http://<服务器IP>:3000`，初始化只有两步：

1. **设置账号密码**（用户名 ≥3 位、密码 ≥8 位）
2. **环境检查**：自动检测 node / tmux / steamcmd / DST / swap / 磁盘 / 写权限 / 端口；缺 DST 可点「安装 / 更新 DST」

点「进入面板」即完成初始化。**之后的操作都在面板里自行处理**：存档管理里上传 zip 或导入已有目录 → 配置群组与端口 → 启动服务器。环境检查结果在「设置 → 环境检查」可随时复查或补装依赖。

> **面板不内置任何默认账号**。首次访问时所有页面都会跳转到初始化向导，必须先自己设置用户名和密码才能进入；服务端在未初始化时对除 `/api/init/*`、`/api/health`、`/api/auth/me` 之外的请求一律返回 428，因此不存在「先用默认账号登进去再改密码」这一步。

> 忘记密码：面板不提供找回，直接把 `server/data/settings.json` 里的 `auth` 置为 `null`、`initialized` 改为 `false` 后重启服务，即可重新走一次初始化（路径与备份策略配置也会回到默认，建议先备份该文件）。

> 防火墙需放行游戏端口（默认 10999/UDP、11000/UDP）与面板端口 3000/TCP。

---

## 路径约定（与 `dst.sh` 一致）

| 项 | 默认值 |
|---|---|
| DST 服务端 | `~/.steam/steam/steamapps/common/Don't Starve Together Dedicated Server` |
| 二进制 | `<DST_HOME>/bin64/dontstarve_dedicated_server_nullrenderer_x64` |
| MOD | `<DST_HOME>/mods` |
| 存档根 | `~/.klei/DoNotStarveTogether/<存档名>` |
| 备份 | `~/dst-backups/<存档名>/` |
| 面板 | `:3000` |

路径可在「设置」里修改；修改前需要停止正在运行的存档。

---

## 备份机制

```
Master 日志出现 "Sim paused"
  ├─ 启动 10s 内 / 从没有玩家进来 / 在线人数 > 0  → 忽略（可能只是都下洞穴了）
  └─ 否则 → c_save() → 等 2s → 打包
         ├─ 当前 2h 窗口已有备份 → 删除旧的，保留新的
         └─ 否则开启新窗口
```

- 打包内容：`cluster.ini`、`cluster_token.txt`、`adminlist.txt`、两分片 `server.ini` / `modoverrides.lua` / `leveldataoverride.lua` / `save/`
- 排除：`server_log.txt`、`server_chat_log.txt`、`backup/`
- 保留：`keepCount`（默认 30）+ `keepDays`（默认 14），永不删除最新一份
- 还原：必须停服 → 先自动 `pre-restore` 备份 → 解压覆盖

---

## 数据与安全

- `server/data/settings.json`：账号、路径、备份策略（0600）
- `server/data/clusters.json`：存档列表与端口
- `server/data/backups.json`：备份索引与 2h 窗口状态
- `server/data/admins.json`：管理员备注（实际权限仍写各档 `adminlist.txt`）
- 未初始化时只有 `/api/init/*` 可用，其余返回 428，避免被抢注
- 路径穿越、zip slip、命令换行注入均有拦截；危险操作写 `audit.jsonl`

---

## 常用运维

```bash
systemctl restart dst-panel     # 面板重启不会杀掉游戏服（KillMode=process）
journalctl -u dst-panel -f      # 面板日志
tmux -L dstpanel ls             # 查看游戏会话
tmux -L dstpanel attach -t dst-awei-world-Master
```

---

## 常见问题

**Q：启动提示端口被占用？**
停掉存档后到「存档管理 → 配置」改端口，面板不会自动改端口。确认 `ss -lun | grep 10999` 的占用者。

**Q：`Sim paused` 出现了但没备份？**
检查是否满足：开服超过 10 秒、之前有玩家加入、当前在线为 0。全员在洞穴时 Master 也会 paused，这种情况不会备份。

**Q：面板重启后游戏服还在跑吗？**
在。tmux 会话独立于面板进程，`KillMode=process` 保证 `systemctl restart` 只杀 node。面板启动时会自动找回运行中的存档。

**Q：存档版本比服务端新，启动失败？**
先在环境检查页更新 DST 服务端；仍有问题查看服务器页日志里的 `version` 提示。

**Q：MOD 添加后进服看不到？**
MOD 下载完成后需要重启服务器；确认 `modoverrides.lua` 的 `enabled=true`，并检查 `dedicated_server_mods_setup.lua` 是否已重建。

---

## 开发约定

- 路径操作先 `path.resolve` 再校验白名单根目录
- 危险操作二次确认 + 审计
- 停服优先 `c_shutdown()`，不直接 kill
- 前端字号使用 Element Plus 变量，不写 px/rem 字面量
