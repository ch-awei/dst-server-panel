# 饥荒联机版（DST）Linux 服务器管理面板 · 执行计划 v2.2

> 状态：**待最终确认** ｜ Vue3 + Express + JSON 文件存储
> v2.2 变更：运行互斥改为「提示先停旧档」、删档备份改为询问式、端口从存档读取且不自动分配、配置仅停用时可改

---

## 0. 变更轨迹

| 项 | v2.1 | v2.2（本轮确认） |
|----|------|-----------------|
| 多存档运行 | 切换时自动停旧档 | **不自动**。启动新存档若发现别的在跑 → 拒绝并提示「请先停止 awei-world」 |
| 删除存档 | 默认 `pre-delete` 备份 | **弹窗询问**是否需要备份，选「是」才备份，选「否」直接删 |
| 自动备份范围 | 按存档 | **仅当前正在运行的存档**（其余不产生、不触发） |
| 端口 | 冲突时自动分配 | **从上传存档的 ini 读取，不自动分配**；读取后可在面板修改（仅停用状态） |
| 配置修改 | 未限制 | **存档运行中禁止一切配置写操作**，接口 409 + 前端只读 |

---

## 1. 目标与范围

在游戏服同一台 Linux 主机上跑一个 Web 面板，管理 DST 专服的安装、多存档、MOD、备份与运行。

| # | 能力 | 说明 |
|---|------|------|
| 1 | 初始化 | 首访设账号密码 → 环境自检 → 进面板（存档导入/配置/启动由用户自行处理） |
| 2 | 多存档 | 列表、上传、启用/停用、删除（询问式备份）、每档独立管理员 |
| 3 | 存档上传/下载 | zip 整包校验后落盘；下载整包或仅配置 |
| 4 | MOD | 文件全局共享、启用状态按存档独立、配置项编辑、添加/更新 |
| 5 | 自动备份 | 仅运行中的存档：Master `Sim paused` + 全员退出触发；2h 窗口只留最后一次 |
| 6 | 运行 | 启停/重启、实时日志、Web 控制台、在线人数 |
| 7 | 管理员 | 每档独立 `adminlist.txt` |

不做：创世/重生成世界、玩家踢人封禁、白名单、同时运行多档、Docker、跨机。

---

## 2. 路径约定（对齐 `dst.sh`）

| 项 | 值 |
|---|---|
| `DST_HOME` | `~/.steam/steam/steamapps/common/Don't Starve Together Dedicated Server` |
| 二进制 | `<DST_HOME>/bin64/dontstarve_dedicated_server_nullrenderer_x64` |
| MOD | `<DST_HOME>/mods`，`dedicated_server_mods_setup.lua` 启动前按当前存档 overrides 重建 |
| 存档根 | `~/.klei/DoNotStarveTogether/<存档名>` |
| 日志 | `<存档>/Master/server_log.txt`、`<存档>/Caves/server_log.txt` |
| 备份 | `~/dst-backups/<存档名>/` |
| 面板 | `:3000` |

---

## 3. 技术选型

Vue 3 + Vite + Element Plus / Express 4 + Node 20 / SSE / tmux（`-L dstpanel`）/ archiver + unzipper + tar-stream / luaparse / bcryptjs + JWT / systemd（`KillMode=process`）。node-cron 仅保留作可选兜底（默认关）。

---

## 4. 目录结构

```
dst-server-web/
├── scripts/{bootstrap.sh, install-service.sh}
├── systemd/dst-panel.service
├── server/src/
│   ├── index.js  config.js
│   ├── db/jsonStore.js
│   ├── middleware/{auth,initGate,error,upload,audit,requireStopped}.js
│   ├── routes/{init,system,clusters,server,save,backups,mods,admins}.js
│   ├── services/{envCheck,installer,clusterStore,clusterConfig,process,logTailer,
│   │             playerState,backup,scheduler,save,mods}.js
│   ├── lib/{lua,paths,tasks}.js
│   └── mock/
└── web/src/{api,stores,layouts,views,components}
```

---

## 5. 数据模型

`data/clusters.json`
```json
{
  "activeId": null,
  "items": [{
    "id": "awei-world",
    "dir": "awei-world",
    "name": "awei's world",
    "enabled": false,
    "shards": ["Master", "Caves"],
    "ports": { "master": 10999, "caves": 11000, "shard": 10888 },
    "portsFrom": "server.ini",
    "sizeBytes": 83886080,
    "createdAt": "2026-04-17T15:03:00.000Z",
    "note": ""
  }]
}
```

端口来源（上传时解析，之后以 ini 为准，面板只做展示与改写）：

| 字段 | 读取位置 |
|------|---------|
| `ports.master`（地面） | `<存档>/Master/server.ini` → `[NETWORK] server_port` |
| `ports.caves`（洞穴） | `<存档>/Caves/server.ini` → `[NETWORK] server_port` |
| `ports.shard`（分片互联） | `<存档>/cluster.ini` → `[SHARD] master_port` |

`data/admins.json`：`{ "awei-world": [{ "kuid": "KU_xxx", "alias": "阿伟" }] }`，落盘只写各档 `adminlist.txt`。

`data/backups.json`
```json
{
  "pauseGroups": { "awei-world": { "anchorAt": "...", "backupId": "bk_..." } },
  "items": [{ "id": "bk_...", "clusterId": "awei-world", "file": "~/dst-backups/awei-world/pause_20261021_0708.tar.gz",
              "trigger": "sim-paused|manual|pre-restore|pre-delete|cron", "windowStart": "...", "size": 0, "day": 128 }]
}
```

`data/settings.json`：账号、路径、面板端口、备份保留策略、`autoStart`、`runtime.mode`。

---

## 6. 初始化流程

> 2026-10-21 调整：初始化精简为两步，导入存档 / 配置 / 启动都交给用户进面板后自行处理。

```
/init（未初始化时其余接口 428）
 1 设置账号        用户名（≥3）+ 密码（≥8），bcrypt
 2 环境自检        node / tmux / steamcmd / DST / swap / 磁盘 / 写权限 / 端口占用
                   缺 sudo 依赖 → 展示 scripts/bootstrap.sh，执行后「重新检测」
                   缺 DST 可点「安装 / 更新 DST」；环境不通过也允许「进入面板」
 → 进入面板，后续自行处理
```

之后由用户自行完成：存档管理 → 上传/导入存档 → 配置群组与端口 → 启动服务器。
原先向导里的 3–5 步（导入、配置、启动）已移除，对应能力仍在存档管理 / 服务器页；环境检查保留在「设置 → 环境检查」可随时复查与补装依赖。

---

## 7. 后端 API

| 分组 | 端点 | 关键约束 |
|------|------|---------|
| 初始化 | `GET /api/init/status` `POST /api/init/account` | 未初始化时仅 `/init/*`、`/health`、`/auth/me` 可用（428） |
| 环境 | `GET /api/system/check` `POST /api/system/install-dst` | 需登录；初始化向导与「设置 → 环境检查」共用 |
| 认证 | `POST /api/auth/{login,logout,password}` `GET /api/auth/me` | 登录限流 |
| 存档 | `GET /api/clusters` `POST /api/clusters` `PATCH /api/clusters/:id` `POST /api/clusters/:id/activate` `POST /api/clusters/:id/deactivate` `DELETE /api/clusters/:id?backup=true\|false` | 写操作要求该档未运行；`activate` 若有其他档在跑 → 409 `CLUSTER_RUNNING` |
| 管理员 | `GET/POST /api/clusters/:id/admins` `DELETE /api/clusters/:id/admins/:kuid` | 运行中允许（DST 加入时读取，无需重启）——唯一例外，见 §9.7 |
| 进程 | `GET /api/server/status` `POST /api/server/{start,stop,restart,command}` | 仅当前启用档；未启用 409 `NO_ACTIVE_CLUSTER` |
| 日志 | `GET /api/server/logs` `GET /api/server/logs/stream` | SSE |
| 存档内容 | `GET /api/clusters/:id/save/info` `GET .../save/download` `POST .../save/upload` | 上传需停用 + 未运行 |
| 备份 | `GET /api/backups?clusterId=` `POST /api/backups` `POST /api/backups/:id/restore` `GET .../download` `DELETE` | 还原前停服 + pre-restore |
| MOD | `GET /api/mods?clusterId=` `POST /api/mods` `PATCH /api/mods/:id` `DELETE /api/mods/:id` `POST /api/mods/update` `GET /api/mods/:id/schema` | 写操作要求该档未运行 |
| 任务 | `GET /api/tasks` `GET /api/tasks/stream` | — |

统一错误码：`CLUSTER_RUNNING`（409，附运行中的存档名）、`CLUSTER_NOT_STOPPED`（409）、`NO_ACTIVE_CLUSTER`（409）、`PORT_IN_USE`（409，附端口与占用来源）。

---

## 8. 前端页面

| 路由 | 页面 | 要点 |
|------|------|------|
| `/init` | 向导 | 2 步（账号 + 环境），环境项可重试，未通过也可进面板 |
| `/login` | 登录 | 单账号 |
| `/` | 仪表盘 | 当前运行存档、人数、天数、上次备份、日志摘要 |
| `/saves` | 存档管理 | 卡片/表格：名称、分片、端口（地面/洞穴）、大小、状态、上次备份；操作：启用、启动、停用、管理员、改配置、下载、删除。**别的档在跑时「启动」置灰**，tooltip「请先停止 awei-world」 |
| `/server` | 服务器 | 启停、控制台、双分片日志 |
| `/mods` | MOD | 顶部注明「文件全局共享，启用状态属于 awei-world」；运行中开关置灰并提示 |
| `/backups` | 备份 | 按存档筛选；2h 窗口合并说明；还原/下载/删除 |
| `/settings` | 设置 | 备份策略、路径、账号密码、审计 |

交互细节：

- 运行中进入配置页 → 整表单 `disabled` + 顶部黄条「存档运行中，停止后可修改」。
- 删除对话框两个单选项：`先备份再删除（推荐）/ 直接删除`，只有选前者才调 `?backup=true`，并显示备份路径。
- 端口输入框旁标注来源文件（如 `Master/server.ini`），保存后重新读取 ini 回显，避免「改了没生效」的错觉。

---

## 9. 关键实现

### 9.1 存档生命周期与互斥

```
inactive --启用--> idle --启动--> running --停止--> idle
   ^                  |                              |
   +------停用---------+------------------------------+
删除：仅 inactive 且未运行
```

- `activate(id)`：若 `process.isAnyRunning()` → **直接 409**，返回 `{ runningCluster: 'awei-world' }`，前端弹「请先停止 awei-world」并提供跳转按钮。**绝不自动停别人的档**。
- `start`：要求 `enabled=true` 且无其他档运行；启动前检测端口占用，冲突则 409 `PORT_IN_USE`，指向「停止后修改端口」。
- `deactivate(id)`：要求已停止；置 `enabled=false`、`activeId=null`；目录/备份/管理员保留。
- `delete(id)`：要求未运行；`backup=true` 时先打 `pre-delete` 包再删目录与索引；`false` 时二次确认（输入存档名）后直接删。

### 9.2 配置写入锁

`requireStopped` 中间件挂在所有写接口上（改端口、改 ini、上传覆盖、删除、MOD 增改删）。判定不看 `enabled`，只看真实进程/会话是否存在——避免「已停用但进程还在」的漏洞。

运行中的写请求统一返回：

```json
{ "code": "CLUSTER_NOT_STOPPED", "message": "存档 awei-world 正在运行，请先停止后再修改" }
```

例外：管理员名单（§9.7）。

### 9.3 启动 / 停止

```bash
tmux -L dstpanel new-session -d -s dst-Master \
  "cd '$DST_HOME/bin64' && exec ./dontstarve_dedicated_server_nullrenderer_x64 \
   -console -cluster awei-world -shard Master"
# Caves 同理；先 Master，日志出现 Sim paused 或 20s 后再起 Caves
```

- 启动前：按该档两分片 overrides 取并集重建 `dedicated_server_mods_setup.lua`。
- 状态：`has-session` + 日志 mtime（>3 分钟视为假死）+ 进程存活，三者取交集。
- 停止：`c_shutdown()` → 30s → `c_shutdown(true)` → SIGINT → 最后 `kill-session`（审计标记「强制」）。

### 9.4 日志与玩家状态机

每分片一个 tailer：1s 轮询 size，增量读取，`size < offset` 视为截断归零；2000 行环形缓冲；驱动 SSE + 状态机 + 备份触发。切换存档时销毁重建。

`Sim paused` 是分片级的（全下洞穴时 Master 也 paused），必须配合在线集合：

```
join/leave 维护 online；hadPlayers 标记
Master Sim paused 且 启动>90s 且 hadPlayers 且 online.size==0 → 全员退出事件
```

解析失败可用宽松模式（paused 且距上次 ≥10 分钟）。

### 9.5 自动备份（仅运行中的当前存档）

```
onAllPlayersLeft(clusterId):            # 只有运行中的档会走到这里
   if now - lastEventBackupAt(clusterId) < 30s: return
   sendConsole("Master", "c_save()"); sleep(2000)

   g = pauseGroups[clusterId]
   if g && now - g.anchorAt < 120min:  deleteBackup(g.backupId)   # 窗口内删旧留新
   else:                               g = { anchorAt: now }

   id = createBackup(clusterId, { trigger: "sim-paused", windowStart: g.anchorAt })
   pauseGroups[clusterId] = { anchorAt: g.anchorAt, backupId: id }
```

- 目录 `~/dst-backups/<存档名>/`，文件名 `pause_/manual_/pre-restore_/pre-delete_` 前缀。
- 内容：`cluster.ini`、`cluster_token.txt`、`adminlist.txt`、两分片 `server.ini`/`modoverrides.lua`/`leveldataoverride.lua`/`save/`；排除日志与 `backup/`。
- 保留：`keepCount` + `keepDays`，永不删最新一份；磁盘 <2G 暂停自动备份并告警。

### 9.6 端口处理（读取优先，不自动分配）

1. 上传时解析三个端口写进 `clusters.json`，**保持 ini 原值**，不做任何自动改写。
2. 展示时标注来源文件；若 ini 缺该键 → 显示「未设置」，首次启动前必须补填。
3. 修改端口：仅停用状态可改，写回对应 ini（保留其他键与顺序，先备份 `.bak`），成功后重新解析回显。
4. 启动前检测：与系统监听端口 + 其他存档配置比对，冲突则拒绝启动并指出「10999 被 awei-world2 占用 / 被系统进程占用」。

### 9.7 管理员（每档独立）

- `<存档目录>/adminlist.txt`，一行一个 `KU_` ID；别名存 `data/admins.json[clusterId]`。
- 校验 `/^KU_[A-Za-z0-9]+$/`、去重；改动「下次进服生效」。
- **唯一允许在运行中修改的项**（DST 在玩家加入时读取，无需重启）。若不希望有例外，把它一并锁死即可。

### 9.8 MOD

- 文件全局共享，`enabled`/配置写当前存档的 `Master/Caves/modoverrides.lua`。
- 添加/更新/删除均要求该档未运行；删除前列出引用该文件的其它存档。
- 下载用 `-only_update_server_mods`，任务化带进度；停用提示「存档内已有该 MOD 物品，移除可能丢失」。

### 9.9 systemd

```ini
[Service]
Type=simple
User=dst
WorkingDirectory=/opt/dst-panel
ExecStart=/usr/bin/node server/src/index.js
Environment=NODE_ENV=production
Environment=PORT=3000
Restart=always
RestartSec=3
KillMode=process        # 只杀 node，tmux 里的游戏服不受影响
NoNewPrivileges=true
```

tmux 用 `-L dstpanel` 独立 socket，不依赖 `XDG_RUNTIME_DIR`。

### 9.10 安全

未初始化闸门 / 路径白名单 / zip slip 防护 / 参数受控（MOD ID 纯数字、控制台过滤换行）/ token 脱敏 + 0600 / 审计 / 登录限流。

### 9.11 Mock

`RUNTIME_MODE=mock`：fixtures 含 `awei-world` + `awei-world2`（不同端口），可演示「另一档在跑 → 启动被拒」「运行中配置只读」「2h 窗口合并」。macOS 上可完整点完。

---

## 10. 分阶段实施

| 阶段 | 内容 | 验收 | 状态 |
|------|------|------|------|
| **P0** 脚手架 | workspaces、Vite+Express、Element Plus | 双端起、健康检查通 | ✅ |
| **P1** 存储与闸门 | jsonStore、`initialized` 闸门、账号、JWT、审计 | 未初始化只能进向导 | ✅ |
| **P2** 多存档 | envCheck、installer、上传/导入、ini 端口解析、clusters CRUD、互斥规则 | 能导入两档、端口正确读出、互斥提示准确 | ✅ |
| **P3** 进程与日志 | tmux 启停、tailer、玩家状态机、SSE、控制台 | 启停正常、切换后日志正确 | ✅ |
| **P4** 备份 | Sim paused 触发、2h 窗口、`~/dst-backups`、询问式删档备份、还原 | 连续触发 3 次只留 1 份；删档选否不留包 | ✅ |
| **P5** MOD | 全局文件 + 按档 overrides、Steam 元数据、配置 schema | 切档启用状态正确；运行中写操作被拒 | ✅ |
| **P6** UI | 存档卡片、置灰与 tooltip、只读态、危险确认 | 全流程无阻塞 | ✅ |
| **P7** 交付 | bootstrap.sh、systemd、README | 干净 Ubuntu 22.04 跑通 | ✅ |

粗估 7–9 人日。M1 = P0–P3，M2 = P4–P5，M3 = P6–P7。

### 实现记录（与计划的偏差）

| 项 | 说明 |
|---|---|
| `setupCompleted` | 计划里是独立字段，实际由 `initialized || 存档数 > 0` 派生；初始化只剩两步后，建好账号即视为完成 |
| 初始化向导扫描 | ~~「从已有目录导入」的扫描需登录态~~ 该步骤已移出向导，改到「存档管理 → 导入已有目录」 |
| 图标 | Element Plus 图标集里没有 `Terminal`，控制台改用 `Cpu` |
| multer | 由 1.4.5 升到 2.4.0（1.x 有已知漏洞），上传链路回归通过 |
| 玩家判定 | `Sim paused` 是分片级信号（全下洞穴时 Master 也 paused），实际用 `[Join/Leave]` 维护的在线集合 + `hadPlayers` + 启动后 10s 抑制窗口判定「全员退出」 |
| 日志初值 | tailer 首次附着跳到文件末尾（`offset = -1`），避免重放历史日志把备份误触发 |


---

## 11. 风险与对策

| 风险 | 对策 |
|------|------|
| 用户忘了哪档在跑就点启动 | 按钮置灰 + tooltip + 409 返回值带运行档名 + 顶部常驻「当前运行」标识 |
| 端口被别的档或系统占用 | 启动前检测并拒绝，明确指出占用者；改端口需停用 |
| ini 缺端口键 | 上传时标黄「未设置」，未填不允许首次启动 |
| 运行中改配置导致起服异常 | `requireStopped` 统一拦截，不看 enabled 只看真实进程 |
| 2h 窗口内反复进出导致备份被替换 | 符合需求；窗口首份元数据保留便于追溯 |
| 玩家计数解析失效 | 宽松模式兜底，不影响服务器 |
| `systemctl restart` 杀游戏 | `KillMode=process` + 独立 tmux socket |
| 备份占满磁盘 | 按档保留策略 + 水位告警 + 自动暂停 |

---

## 12. 已定 / 需你点头

已定：单一运行互斥且提示先停；删档询问是否备份；仅运行中的档自动备份；端口从存档读取不自动分配、可停用时改；所有配置仅停用时可改；备份 `~/dst-backups`；管理员按档独立；不做白名单；端口 3000。

| # | 待确认 | 我的建议 |
|---|--------|---------|
| A | 管理员名单是否也锁死（运行中不可改）？ | 允许改（DST 热生效），若你要绝对一致就锁 |
| B | 删除对话框默认选中「先备份再删除」？ | 是，推荐项默认选中 |
| C | 上传的存档若端口字段为空，是否允许保存但禁止启动？ | 是 |

---

**状态**：P0–P7 已全部实现，Mock 全链路回归通过（导入 → 启用 → 启动 → 玩家进出 → 自动备份 → 停服 → 切档 → MOD 配置 → 存档覆盖 → 删档）。部署步骤见 `README.md`。
