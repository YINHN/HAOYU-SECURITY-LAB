# 浩宇攻防实验室 · 架构设计（V1.0）

> 范围：企业内部安全团队日常练兵的授权攻防靶场。本文覆盖技术选型、模块划分、数据模型与接口约定、单机部署与升级、工程规范，以及可运行骨架的落地情况。
>
> 基线口径：Go 1.27.1 / Node.js 24.13.0 / 单台独立服务器（16C·64G·NVMe 1T，建议同时 60 实例）/ 容器运行时 + 本地存储 / 不依赖 K8s 与外部镜像仓库 / 场景更新零停机 / 平台升级 ≤5 分钟停服。

---

## 1. 结论摘要：技术选型

| 关注点 | 选型 | 关键理由与约束 |
| --- | --- | --- |
| 后端语言与框架 | Go 1.27.1 + `net/http` + `chi v5` | 单二进制交付、并发模型适合长连接与容器编排；chi 提供轻量路由与中间件组合，避免重型框架 |
| 数据库 | PostgreSQL 17 | 关系模型契合授权/演练/评分；事务与行锁支撑审计哈希链串行化；`jsonb` 存场景快照；单机足够 60 实例规模 |
| 数据访问 | `pgx v5` + 手写 SQL + 内嵌迁移 | 无 ORM，SQL 可审计；迁移脚本随二进制内嵌，离线环境可 `hysl-server migrate` 升级 |
| 缓存与会话 | Redis 7 | 终端/实时通道一次性票据、登录限流；TTL + `GETDEL` 天然满足「票据单次消费」 |
| 容器运行时 | Docker Engine API（endpoint 可配置，默认 compose 内 `tcp://dind:2375`） | 单机无需 K8s；不引入 SDK；靶标容器、镜像构建/导入、exec 终端统一走 dind 内层；实例标签化、强制 `force remove` |
| 实时通道 | WebSocket（`gorilla/websocket`） | 终端双向字节流 + 事件推送；握手用一次性票据，规避 JWT 进 URL |
| 终端代理 | 浏览器 xterm.js ↔ Go ↔ 容器 TTY（`exec` + hijack，Tty 模式） | 双通道之一；另一通道为跳板机 SSH 凭证（按场景靶标声明开放） |
| 前端 | React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + React Router 7 | 视觉为并列核心：自定义设计令牌而非套用后台模板；路由级代码分割控制首屏体积 |
| 可视化 | ECharts（按需加载） | 大屏知识域分布、实例状态、排行榜 |
| 场景工具链 | `hysl`（Cobra，同模块独立二进制） | `validate / pack / inspect / publish`，离线导包与 CI 自测共用同一实现 |
| 反向代理与 TLS | Caddy 2（compose 服务） | 自动证书、WebSocket 透传、SPA 回退与安全响应头 |
| 部署 | 单机 Docker Compose 一套编排（hysl-server/PostgreSQL/Redis/Caddy/DinD） | 不依赖宿主机 systemd 与宿主机 Docker 承载靶标；多阶段镜像、命名卷、镜像标签回滚 |

**明确不选**：Kubernetes（基线禁止且单机无需）、Kafka/消息队列（单机事件量小，进程内广播 + Redis 票据足够）、对象存储（本地 NVMe 目录 + 内容哈希命名，避免额外组件）、ORM（审计与合规要求 SQL 可读）。

---

## 2. 整体架构

```
                       ┌──────────────────────────────────────────────┐
   浏览器（队员/负责人/审计员/管理员/观察者）                │
                       │  门户 / 控制台 / 大屏 / 工作室 / 审计        │
                       └───────────────┬──────────────────────────────┘
                                       │ HTTPS（Caddy 终止 TLS、安全头）
                       ┌───────────────▼──────────────────────────────┐
                       │ hysl-server（Go，单二进制）                   │
                       │  ├─ HTTP API（chi + 中间件：RequestID/鉴权/RBAC）│
                       │  ├─ WebSocket：/ws/v1/terminal/*、/ws/v1/events │
                       │  ├─ 场景注册表（atomic 快照，热加载）          │
                       │  ├─ 实例编排（状态机 + 配额 + 守卫）           │
                       │  ├─ 评分引擎（确定性公式 + 明细）              │
                       │  ├─ 审计写入器（哈希链 + 咨询锁）              │
                       │  └─ 后台清扫器（授权到期/演练结束/实例过期）   │
                       └───┬───────────────┬──────────────┬───────────┘
                           │               │              │
                 ┌─────────▼─────┐ ┌───────▼──────┐ ┌─────▼────────────┐
                 │ PostgreSQL 17 │ │  Redis 7     │ │ 本地存储 /var/lib │
                 │ 业务+审计+评分 │ │ 票据/限流    │ │ packages/reports │
                 └───────────────┘ └──────────────┘ └──────────────────┘
                           │
                 ┌─────────▼──────────────────────────────────────────┐
                 │ dind（compose 内，privileged）                      │
                 │  hysl-targets 桥接网络 · 每实例一容器 · 资源限额     │
                 └────────────────────────────────────────────────────┘
```

### 2.1 关键数据流

1. **开局前校验**：队员 → `GET /exercises/{id}/preflight?sceneKey=` → 逐项返回演练时间窗、授权书状态、授权时间窗、参与人、全部靶标网段、禁止行为声明六项结果；存在阻断项时不创建实例。
2. **开局**：队员 → `POST /instances` → 复用同一套预检规则再校验一次（防绕过前端）→ 写 `pending` 记录 → 异步编排（创建容器 → 启动 → 解析宿主端口 → `running`）→ WebSocket 广播 `instance.running`。
3. **作业**：`POST /instances/{id}/terminal-ticket` 换取 45 秒一次性票据 → `WS /ws/v1/terminal/{id}?ticket=` → 服务端 `docker exec`（TTY）双向桥接；跳板机通道走 `GET /instances/{id}/jumpbox` 下发凭证；两条通道均写入过程记录。
4. **评分**：`POST /instances/{id}/flags` → flag 哈希比对 → 记录提交（唯一约束去重）→ 重算评分明细并落库；负责人记录禁止行为违规、复核报告后再次重算，封存后拒绝任何成绩变更。
5. **复盘归档**：提交报告即分配归档编号 `HYSL-RPT-<YYYYMMDD>-<五位序号>`；导出时由服务端渲染同一份数据快照为 HTML 与 PDF，写入 `storage.report_dir`，并记录内容指纹。
6. **审计**：所有敏感动作写 `audit_logs`，写入前在事务内取 `pg_advisory_xact_lock`，读取链尾哈希计算本条哈希，保证单机严格串行、可验证。
7. **场景上架**：`hysl pack` → `POST /scenes/packages` → 试跑 → 灰度 → 上架/回滚；每次状态变更后重建内存快照并原子替换，**不重启进程**。

### 2.2 容量与性能假设

- 60 实例 × 2 vCPU / 2 GiB 上限为运行时默认值，实际按靶标声明调整；编排并发以信号量限制为 8，避免瞬时打爆磁盘与网络。
- 单实例终端为单条 WebSocket，读写各一个 goroutine，`8 KiB` 缓冲；慢消费者直接断开防止内存膨胀。
- 数据库连接池 40（开发）/ 80（生产）；大屏聚合查询走索引与 `count(*)` 缓存于 10 秒轮询，不引入额外物化视图。
- 审计表为仅追加，长期运行建议按月分区或归档（见「风险与后续」）。

---

## 3. 模块划分与目录结构

```
HAOYU-SECURITY-LAB/
├── backend/                       # Go 后端（单模块，两个二进制）
│   ├── cmd/hysl-server/           # 平台服务：serve / migrate / seed-demo / version
│   ├── cmd/hysl/                  # 场景工具链：validate / pack / inspect / publish
│   └── internal/
│       ├── api/                   # 路由、处理器、WebSocket 桥接、审计埋点
│       ├── auth/                  # 角色权限矩阵、Argon2id、JWT、中间件
│       ├── config/                # YAML + 环境变量配置与校验
│       ├── httpx/                 # 响应信封、错误码、通用中间件
│       ├── instance/              # 实例生命周期、合规守卫、评分联动、清扫器
│       ├── observability/         # 结构化日志
│       ├── platform/              # 装配、启动/优雅退出、演示数据
│       ├── realtime/              # 一次性票据、WebSocket 事件中心
│       ├── runtime/               # 容器运行时抽象 + Docker 实现 + 禁用实现
│       ├── scene/                 # 场景清单、打包、注册表、发布器
│       ├── scoring/               # 评分公式与单元测试
│       ├── targetimage/           # 靶标镜像目录、串行构建队列与导入
│       └── store/                 # pgx 连接池、内嵌迁移、各领域仓储
├── frontend/                      # React + TS + Vite + Tailwind
│   └── src/{components,lib,pages}
├── scenes/demo-web-rce/           # 示例场景包（scene.yaml + 靶标镜像参考）
├── deploy/                        # compose / 多阶段 Dockerfile / 部署与离线脚本 / 配置模板
├── docs/architecture.md           # 本文
└── Makefile
```

**分层约定**

- `api` 只做协议转换、权限点校验与审计埋点，业务规则放在 `instance` / `scene`。
- `store` 不依赖上层，只暴露实体与仓储方法；跨表事务用 `InTx`。
- `runtime` 仅定义能力接口，`Docker` 与 `Disabled` 为两个实现；新增运行时（如 containerd）不改业务层。
- 场景规范（manifest/包格式/semver）与平台解耦，`hysl` 与 `hysl-server` 共用 `internal/scene`。

---

## 4. 核心数据模型

| 表 | 作用 | 关键约束 |
| --- | --- | --- |
| `users` | 账号与角色 | `role ∈ {trainee,commander,auditor,admin,observer}`；口令仅存 Argon2id PHC 串 |
| `refresh_tokens` | 刷新令牌 | 仅存 SHA-256；轮换时旧令牌立即 `revoked_at` |
| `authorizations` | 授权书 | 绑定 `target_cidrs[]`、时间窗、`participants[]`、`prohibited_actions jsonb`；`status` 五态；签署后哈希固化 |
| `exercises` | 演练 | 必须绑定授权书；`status ∈ {draft,ready,active,closed,destroyed}` |
| `scenes` | 场景元数据 | K1–K10、L1–L4、REPRO/CHAIN/IR；`key` 唯一 |
| `scene_versions` | 场景版本 | semver 唯一；`package_sha256`、`manifest jsonb`、`state`、`gray_percent` |
| `targets` | 靶标 | 镜像、内部端口、`network`（CIDR，授权核对依据）、作业通道 |
| `objectives` | 关卡 | 分值、技能点、`flag_hash`（不存明文） |
| `instances` | 实例 | `status` 七态；`expires_at ≤ min(实例 TTL, 演练结束, 授权结束)` |
| `process_events` | 过程记录 | 双通道 `browser_terminal / jumpbox`；过程分与回放数据源 |
| `submissions` | 关卡提交 | `(instance_id, objective_id, actor_id)` 唯一，防刷分 |
| `reports` | 演练报告 | 正文按 FR-503 四段；复核分 0–100，重新提交会清空复核；`archive_no` 全局唯一，`html_path/pdf_path` 指向归档文件 |
| `compliance_violations` | 禁止行为违规 | 负责人复核裁定；按实例累计，直接进入扣分 |
| `score_sheets` | 评分明细 | 公式各分项 + `detail jsonb`；`sealed_at` 后不可改写 |
| `audit_logs` | 审计 | 触发器禁止 `UPDATE/DELETE/TRUNCATE`；`prev_hash → hash` 链式 |

**授权合规的强约束（代码已实现）**

- 未签署（`draft`）或已撤销/过期 → 拒绝开局（`HYSL-AUTHZ-3001/3002/3004`）。
- 当前时间必须同时落在演练窗口与授权窗口内。
- 操作者必须在 `participants` 中。
- 靶标声明的 `network` 必须被授权书某个 CIDR 覆盖（`target.network ⊆ authz.target_cidrs`），否则拒绝（`HYSL-AUTHZ-3003`）。
- 授权书与场景都必须声明禁止行为；授权书是执行边界的唯一依据，场景模板措辞不同时不阻断，但在预检明细中提示「执行以授权书为准」。
- 预检接口返回逐项结果，`POST /instances` 复用同一套规则二次校验，前端无法绕过；编排超时（默认 3×provision_timeout，最少 10 分钟）由清扫器置为 `failed`，避免占满配额。
- 后台清扫器每 20 秒：过期授权 → `expired` → 销毁其全部实例 → 标记授权 `destroyed`；演练 `end_at` 到点自动 `closed` 并回收实例；实例 `expires_at` 到点强制销毁。**授权不存在续期接口。**

**评分口径（`internal/scoring`，含单测）**

```
总分 = 关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分
深度系数：L1=1.0  L2=1.2  L3=1.5  L4=2.0（可配置）
技能点覆盖 = 已达成关卡覆盖的声明技能点比例 × 20
扣分 = 禁止行为命中数 × 5 + 额外扣分
过程分（上限 10）= 操作密度 50% + 双通道覆盖 30% + 时效（90 分钟内满分）20%
报告分（上限 20）= 复核分 / 100 × 20
总分下限 0，保留两位小数，明细随评分单返回
```

**报告归档（`reports` + `internal/report`）**

- 首次提交报告时分配归档编号：`HYSL-RPT-<YYYYMMDD>-<五位全局序号>`；重提交保留原编号，但清空复核分。
- 报告正文按 FR-503 固定四段：**目标与授权范围 / 过程与攻击路径 / 证据与影响 / 加固与复测建议**；导出时按此顺序渲染，不依赖 JSON 键序。
- 导出接口把演练、场景、授权、关卡、过程、违规、评分与报告正文组装为同一份快照，生成 HTML 与 PDF 两份文件；文件名即归档编号。
- PDF 内嵌 Droid Sans Fallback（Apache-2.0）子集，离线环境无需系统字体；HTML 带打印样式。
- 报告内容参与 SHA-256 指纹计算（不含生成时间），重复导出同一份归档得到相同指纹；`score_sheets.sealed_at` 后禁止再改分、提交关卡或报告。

---

## 5. API 约定

### 5.1 统一信封与错误码

```json
{ "code": "HYSL-OK", "message": "ok", "data": { }, "requestId": "…" }
{ "code": "HYSL-AUTHZ-3003", "message": "靶标网段 10.60.10.0/24 不在授权目标网段内", "details": { }, "requestId": "…" }
```

错误码分段：`HYSL-VAL-1xxx` 参数、`HYSL-AUTH-2xxx` 鉴权、`HYSL-AUTHZ-3xxx` 授权合规、`HYSL-SCENE-4xxx` 场景、`HYSL-INST-5xxx` 实例、`HYSL-EXER-6xxx` 演练、`HYSL-SCORE-7xxx` 评分、`HYSL-SYS-9xxx` 系统。新增只追加，不复用。

### 5.2 主要端点

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/auth/login` | 公开（限流） | 返回令牌对 + 用户 + 权限点 |
| POST | `/api/v1/auth/refresh` | 公开 | 轮换刷新令牌 |
| GET | `/api/v1/auth/me` | 登录 | 当前主体与权限点 |
| GET | `/api/v1/public/portal` | 公开 | 品牌/口号/能力/合规声明/四入口 |
| GET | `/api/v1/public/scenes` | 公开 | **脱敏**场景目录（不暴露 key、靶标、攻击路径） |
| GET | `/api/v1/scenes` | `scene:read` | 场景与线上版本（含灰度比例） |
| POST | `/api/v1/scenes/packages` | `scene:publish` | multipart 上传 `.hyslpkg`，校验 manifest/semver/sha256 |
| POST | `/api/v1/scenes/versions/{id}/trial` | `scene:publish` | 沙箱试跑 |
| POST | `/api/v1/scenes/versions/{id}/gray` | `scene:publish` | 灰度 `{percent}`，按用户稳定分桶 |
| POST | `/api/v1/scenes/versions/{id}/publish` | `scene:publish` | 上架，旧版本自动降级 |
| POST | `/api/v1/scenes/versions/{id}/deprecate` | `scene:publish` | 版本下线 |
| POST | `/api/v1/scenes/versions/{id}/rollback` | `scene:publish` | 回滚到曾上架的历史版本，流量原子切换 |
| POST | `/api/v1/scenes/{key}/offline` | `scene:publish` | 场景整体下线 |
| GET/POST | `/api/v1/authorizations` | `authz:read` / `authz:create` | 授权书列表 / 创建草稿 |
| POST | `/api/v1/authorizations/{id}/sign` | `authz:sign` | 签署（写内容哈希） |
| POST | `/api/v1/authorizations/{id}/revoke` | `authz:sign` | 撤销 |
| GET/POST | `/api/v1/exercises` | `exercise:read` / `exercise:manage` | 演练列表 / 创建 |
| POST | `/api/v1/exercises/{id}/activate` | `exercise:manage` | 开局（须已签署且在窗口内） |
| GET | `/api/v1/exercises/{id}/preflight?sceneKey=` | `exercise:read` | 开局前六项合规检查（返回逐项结果） |
| POST | `/api/v1/exercises/{id}/scores/seal` | `exercise:manage` | 封存评分 |
| GET/POST | `/api/v1/instances` | `exercise:read` / `instance:create` | 实例列表 / 创建 |
| POST | `/api/v1/instances/{id}/terminal-ticket` | `terminal:attach` | 换取终端票据 |
| GET | `/api/v1/instances/{id}/jumpbox` | `terminal:attach` | 跳板机凭证（第二通道） |
| POST | `/api/v1/instances/{id}/flags` | `instance:create` | 提交关卡 `{objective,value}` |
| POST | `/api/v1/instances/{id}/start` | 本人或 `instance:manage:all` | 启动已停止实例（保留容器便于复盘） |
| POST | `/api/v1/instances/{id}/report` | `report:submit` | 提交报告并分配归档编号 |
| GET | `/api/v1/instances/{id}/report` | `report:export` | 查看报告与归档状态 |
| POST | `/api/v1/instances/{id}/report/export` | `report:export` | 生成 HTML/PDF 双份归档文件 |
| GET | `/api/v1/instances/{id}/report/export/{html\|pdf}` | `report:export` | 下载归档文件（附件） |
| GET | `/api/v1/reports/archives` | `report:archive:read` | 归档检索（时间范围/场景/参与人/归档编号，分页） |
| POST | `/api/v1/reports/archives/export` | `report:archive:read` | 批量导出 zip（HTML/PDF + `manifest.json`） |
| GET | `/api/v1/instances/{id}/recordings` | `recording:read` | 录制索引（按实例与时间窗） |
| GET | `/api/v1/instances/{id}/recordings/{recordingId}/events` | `recording:read` | 单会话事件流回放 |
| GET | `/api/v1/instances/{id}/replay` | `recording:read` | 实例级合并回放（时间窗 + 通道） |
| POST | `/api/v1/scenes/packages/validate` | `scene:publish` | 只校验场景包，不落盘不入库 |
| GET | `/api/v1/scenes/versions/{id}/images` | `scene:read` | 靶标镜像构建产物就绪状态 |
| GET | `/api/v1/target-images` | `image:manage` | 按场景列出镜像、固定标签、就绪状态、大小与镜像 ID |
| POST | `/api/v1/target-images/build` | `image:manage` | 构建缺失镜像（串行队列，重复请求 409） |
| POST | `/api/v1/target-images/import` | `image:manage` | 流式导入镜像 tar/tar.gz（大小受限） |
| GET | `/api/v1/target-images/jobs/{id}` | `image:manage` | 构建任务进度与尾部日志 |
| POST | `/api/v1/instances/{id}/report/review` | `report:review` | 复核报告给分 |
| POST | `/api/v1/instances/{id}/violations` | `exercise:manage` | 记录禁止行为违规并重算扣分 |
| GET | `/api/v1/instances/{id}/violations` | 本人 / `instance:manage:all` | 违规记录列表 |
| GET | `/api/v1/instances/{id}/score` | `score:read:self` | 评分明细 |
| GET | `/api/v1/instances/{id}/process` | `score:read:self` | 过程记录（回放） |
| POST | `/api/v1/realtime/ticket` | `metrics:read` | 事件通道票据 |
| GET | `/api/v1/audit` | `audit:read` | 审计查询（分页/过滤） |
| GET | `/api/v1/audit/verify` | `audit:read` | 哈希链完整性校验 |
| GET | `/api/v1/metrics/overview` | `metrics:read` | 大屏聚合 |
| GET | `/healthz` `/readyz` | 公开 | 存活 / 依赖就绪 |

### 5.3 WebSocket 协议

- **握手**：先 `POST` 换取票据（45s、单次 `GETDEL`），再连接 `/ws/v1/terminal/{instanceId}?ticket=…` 或 `/ws/v1/events?ticket=…`。
- **终端通道**：二进制帧为原始输入/输出；文本帧为控制消息 `{"type":"resize","cols":120,"rows":32}`；服务端异常下发 `{"type":"error","code":"HYSL-INST-5003","message":"…"}` 后关闭。
- **事件通道**：服务端推送 `{"type":"instance.running","topic":"instances","at":"…","data":{…}}`；客户端可 `{"action":"subscribe","topics":["instances","audit"]}` 追加订阅；服务端 25 秒 ping，90 秒无 pong 断开。

### 5.4 权限矩阵（摘要）

| 权限 | 队员 | 负责人 | 审计员 | 管理员 | 观察者 |
| --- | :-: | :-: | :-: | :-: | :-: |
| `scene:read` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `scene:publish` | | | | ✓ | |
| `authz:create` / `authz:sign` | | ✓ | | | |
| `exercise:manage` | | ✓ | | | |
| `instance:create` | ✓ | ✓ | | ✓ | |
| `instance:manage:all` | | ✓ | | ✓ | |
| `instance:read:all` | | ✓ | ✓ | ✓ | ✓ |
| `report:submit` / `report:export` | ✓ | ✓ | 仅 `report:export` | 仅 `report:export` | |
| `report:archive:read` / `recording:read` | | ✓ | ✓ | ✓ | |
| `audit:read` | | | ✓ | ✓ | |
| `metrics:read` | | ✓ | ✓ | ✓ | ✓ |
| `user:manage` / `studio:use` / `image:manage` | | | | ✓ | |

> 审计日志**没有任何写权限**：写入只发生在服务端内部，管理员同样只读。管理员不具备授权签署与演练指挥权限，保证「办赛/执裁/平台运维」职责分离。

---

## 6. 单机部署与升级

### 6.1 部署拓扑

- 一套 compose：`caddy`（80/443）→ `hysl-server` → `postgres` / `redis` / `dind`；`hysl-server` 通过 `HYSL_DOCKER_HOST`（默认 `tcp://dind:2375`）访问 dind 内层 daemon。
- 靶标容器只加入 dind 内层 `hysl-targets` 桥接网络；平台在 `runtime.port_range_start/end` 内分配宿主端口，dind 统一发布到宿主机，`public_host` 由配置决定。
- 持久化全部使用命名卷：`hysl-etc`（/etc/hysl）、`hysl-data`（/var/lib/hysl）、`hysl-pgdata`、`hysl-redis`、`hysl-dind`、`hysl-caddy-data/config`；容器内路径保持绝对路径。
- 存储路径统一在启动时解析为绝对路径：`storage.recording_dir` 默认 `/var/lib/hysl/recordings`；相对路径基于 `storage.root` 拼接，历史配置中的相对全路径不会被二次拼接。启动前自动创建目录（含父目录），失败信息会带出实际绝对路径、父目录与权限提示。
- 宿主机只保留源码 `/opt/hysl/src` 与 compose 变量 `/opt/hysl/state/compose.env`；不注册 systemd 单元，不在宿主机安装 Go/Node/Caddy。

### 6.2 离线导入

1. 联网机器：`deploy/scripts/offline-bundle.sh` → `dist/offline/{images.tar.gz, target-base-images.tar.gz, *.hyslpkg, SHA256SUMS, manifest.txt}`。
2. 目标机：`deploy/scripts/load-images.sh` 导入平台/构建基础镜像；`load-images.sh --dind` 或 `build-targets.sh --load` 导入 dind 内层靶标镜像。
3. 平台镜像由目标机 `docker compose build` 多阶段构建；`hysl-targets` 网络由平台首次启动自动创建。全程可完全不访问外部镜像仓库与包仓库。

### 6.3 场景更新零停机

- 注册表在内存中持有**不可变快照**（`atomic.Pointer`），请求按需读取，不锁业务路径。
- 上架/灰度/下线：先提交数据库事务，再重建快照并原子替换；失败保留旧快照（可用性优先），日志告警。
- 灰度：`bucket = hash(userID) % 100 < gray_percent`，同一用户稳定命中，便于对照观察；新建实例即时生效，存量实例不受影响。
- 另外每 30 秒兜底重建，覆盖人工改库等旁路操作。

### 6.4 平台升级（容器滚动重建）

1. `deploy/update.sh` 拉取 `main`，以提交短 SHA 构建 `hysl/hysl-server:<sha>` 与 `hysl/hysl-caddy:<sha>`。
2. `docker compose up -d` 重建 server 与 Caddy；新版本启动时执行内嵌迁移（只向前、幂等）。
3. 轮询 `/healthz`（最多 180 秒）；失败自动把镜像标签指回上一版本并再次 `up -d`。
4. 回滚只回退镜像，不回滚已应用迁移；破坏性变更前需备份。停服窗口覆盖「重建容器 + 健康检查」，HTTP 优雅退出 30 秒。

---

## 7. 工程规范

| 主题 | 规范 |
| --- | --- |
| 配置 | YAML + `HYSL_*` 环境变量覆盖；启动即校验（JWT 密钥 ≥32 字节、生产禁用默认密钥、运行时驱动白名单）；密钥只走 `/etc/hysl/hysl.env`（0600） |
| 日志 | `log/slog` JSON；字段固定 `time/level/msg/request_id`；访问日志含 method/path/status/bytes/duration_ms；审计与业务日志分离 |
| 错误码 | `HYSL-<域>-<序号>`，HTTP 状态与错误码映射集中维护；内部错误对外只返回 `HYSL-SYS-9001`，细节进日志 |
| 鉴权 | Argon2id（64 MiB/3 轮/2 线程）；JWT HS256，访问 30 分钟、刷新 12 小时且轮换；角色→权限点矩阵为唯一事实来源；登录按 `用户名+IP` 每分钟 10 次限流 |
| 授权 | 服务端强校验（时间窗、网段、参与人、签署状态），不信任前端；签署写入内容哈希；无续期接口；后台清扫器强制回收 |
| 审计 | 仅追加；`pg_advisory_xact_lock` + 链尾哈希保证串行；`prev_hash/hash` 可全链重算；数据库触发器阻断 UPDATE/DELETE/TRUNCATE；提供 `/audit/verify` |
| 场景包 | `scene.yaml` + `apiVersion: hysl/v1`；`KnownFields(true)` 拒绝未知字段；key/domain/depth/type/semver 严格校验；打包内容哈希去重；解包防路径穿越 |
| 前端 | TypeScript strict；令牌存 localStorage（内网单机 + 短 TTL + 刷新轮换），WS 用一次性票据；路由级懒加载；权限点驱动导航 |
| 测试 | 评分公式、授权矩阵、口令/令牌、场景清单与打包、semver 比较均有单测；`make lint` 执行 `go vet` + `tsc --noEmit` |

---

## 8. V1.0 验证结果

| 验证项 | 结果 |
| --- | --- |
| `go build ./...` / `go vet ./...` | 通过（Go 1.27.1） |
| `go test ./...` | 通过：auth（口令/JWT/权限矩阵）、scene（清单/打包/semver）、scoring（公式四组用例）、instance（开局预检六项与措辞差异用例）、report（HTML/PDF 渲染与指纹） |
| 数据库迁移 | 0001 + 0002 幂等执行成功，15 张表 + 审计不可变触发器 |
| 端到端冒烟 | 嵌入式 PostgreSQL + miniredis 下 33 项全部通过：登录/RBAC、开局预检、运行时关闭拒绝开局、终端票据、跳板机凭证、报告提交与归档、HTML/PDF 下载、违规扣分、报告复核、场景上传/上架/回滚、授权到期强制销毁、审计链校验 |
| 报告归档 | 归档编号 `HYSL-RPT-YYYYMMDD-NNNNN`；PDF 内嵌中文字体子集（约 30 KB/份）；同一快照重复导出指纹一致 |
| 前端构建 | `npm run build` 通过（Node 22 验证，要求 Node ≥ 20），按路由拆包 |

**尚未在本地环境联调的部分**：真实 Docker 容器编排与 `docker exec` 终端（验证环境无 Docker 守护进程，`runtime.driver=disabled`）、跳板机 SSH 镜像、多机扩展。Docker 运行时已按 Engine API 实现（create/start/stop/inspect/remove/exec+hijack），需在具备 Docker 的目标机按 README 冒烟步骤复核。

### 8.1 本次新增的迁移与接口

- `0002_v1_reports.sql`：报告归档字段与序列、`compliance_violations` 表；纯增量，不影响旧版本二进制。
- 新增接口：场景回滚、开局预检、实例启动、报告查看/导出/下载、违规记录；新增权限点 `report:export`。
- 终端通道增加 1 MiB 读上限、90 秒读超时、25 秒 ping/pong 与写锁；跳板机凭证下发写入过程记录。

---

## 9. 风险与后续

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 60 实例的镜像预拉取与磁盘占用 | 开局慢、NVMe 写满 | 镜像离线预置 + 实例 `force remove` 带匿名卷；增加磁盘水位告警与镜像 GC 任务（待产品确认保留策略） |
| 审计表仅追加带来长期增长 | 查询变慢、备份变大 | 按月分区 + 冷归档；`/audit/verify` 支持分段校验（当前支持 limit） |
| 单机无 HA | 宿主机故障即中断 | 明确为演练环境可接受；备份脚本 + 15 分钟恢复演练；后续可扩展主备 |
| 终端/跳板机全过程录屏级留痕 | 存储与时序压力 | 当前记录会话开闭与命令摘要；完整回放需产品确认留存周期 |
| 禁止行为自动判定 | 扣分主观 | 当前由负责人通过违规记录接口裁定并写审计（直接进入扣分）；后续接入网络流量与命令白名单规则（需场景侧声明） |
| 报告归档文件长期留存 | 磁盘增长 | 按归档编号命名、内容指纹可校验；建议接入对象存储与生命周期策略（待产品确认保留年限） |
| 前端令牌存 localStorage | XSS 风险 | CSP 限制脚本源、无第三方脚本、短 TTL；后续可评估 BFF + HttpOnly Cookie |
| 场景镜像供应链 | 恶意镜像风险 | 场景包 sha256 + 评审闸门；镜像需离线签名导入（待产品确认签名方案） |

**待产品确认**：场景包镜像签名与 SBOM 要求、过程记录与报告归档留存周期、报告复核评分细则（正文结构已按 FR-503 固定为四段）、禁止行为文案与场景模板的对齐策略（当前不阻断、以授权书为准）、观察者可见数据范围（当前可看聚合指标与排行榜）、跨演练的队员能力画像。

---

## 10. 本地启动（摘要）

```bash
make compose-up                 # PostgreSQL 17 + Redis 7
make build                      # hysl-server / hysl / 前端静态资源
make demo                       # 导入示例场景 + 授权书 + 演练
make run                        # http://127.0.0.1:8080
make web-dev                    # http://127.0.0.1:5173（代理 /api、/ws）
```

演示账号（`bootstrap.dev_seed=true` 时创建）：`admin/Hysl@Admin2026`、`commander1|trainee1|auditor1|observer1/Hysl@Dev2026`。

详细部署步骤见仓库根目录 `README.md`。

---

## 11. V1.1 会话录制、归档检索与小缺口补齐

> 本节对应迁移 `0006_session_recordings.sql`。接口沿用统一信封与角色权限矩阵，新增权限点 `recording:read`、`report:archive:read`、`image:manage`；前两者授予演练负责人、审计员与管理员，`image:manage` 仅授予管理员。

### 11.1 会话录制与回放

**落盘格式**：每个会话一个 NDJSON 文件，按实例分目录 `storage.recording_dir/<instanceId>/<时间戳>-<通道>-<短ID>.ndjson`，文件权限 `0600`、目录 `0750`。每行一条事件：

```json
{"seq":1,"at":"2026-12-19T09:30:00.123456789Z","dir":"in","data":"d2hvYW1pCg=="}
```

- `dir ∈ {in,out,control}`：浏览器/跳板机输入、容器输出、会话控制事件；原始字节超过 16 KiB 自动分片，`data` 为 base64。
- 浏览器终端在 `docker exec` 成功后、任何业务字节转发前建立录制；录制不可用时**拒绝建立终端会话**，避免无留痕作业。
- 跳板机为直连 SSH，平台无法解密会话内容，当前记录凭证下发控制事件（不含口令）；完整字节级回放需接入 SSH 代理，列入后续演进。

**索引表** `session_recordings`：记录实例、通道、操作人、文件路径、起止时间、原始字节数、事件数、文件 SHA-256、封存标记与留存截止时间。路径与内容不随任何 API 返回，回放接口按索引读取文件并流式返回事件。

**权限**：`GET /api/v1/instances/{id}/recordings`、`.../recordings/{recordingId}/events`、`.../replay` 仅负责人、审计员、管理员可读；回放写入 `recording.replay` 审计，只包含录制 ID、通道、时间窗与事件数。

**留存策略（与实例归档绑定）**：`retain_until = max(实例 expires_at, 实例 destroyed_at) + recording.retention`（默认 30 天）。实例销毁即视为归档起点；后台清扫器每轮：

1. 将超过 24 小时仍未正常关闭的录制封存（进程异常退出兜底）；
2. 删除 `retain_until` 已到期的录制文件与索引。

**审计脱敏**：录制内容（原始输入/输出字节）永不进入 `audit_logs`。审计只记录 `terminal.recorded` 的元数据：录制 ID、通道、字节数、事件数、文件哈希、留存截止时间；`session_recordings.storage_path` 标记 `json:"-"`，不对外暴露。

### 11.2 报告归档检索与批量导出

- `GET /api/v1/reports/archives`：按 `from`/`to`（RFC3339，匹配 `COALESCE(archived_at, submitted_at)`）、`sceneKey`、`participantId`（报告归属人）、`archiveNo`（前缀匹配，通配符转义）过滤；`page`/`pageSize`（上限 100）分页，返回总数。
- `POST /api/v1/reports/archives/export`：同一组过滤条件，单次最多 500 份；zip 结构为 `reports/<归档编号>/<归档编号>.html|.pdf` + 根目录 `manifest.json`（归档编号、演练、场景、参与人、提交/复核时间、报告分、内容指纹、文件清单）。导出前逐份重新渲染，保证归档文件与数据库快照一致。
- 检索与导出均写审计，仅记录过滤条件、数量与文件名，不记录报告正文。

### 11.3 其他后端缺口

- **靶标镜像构建状态**：`GET /api/v1/scenes/versions/{id}/images` 逐个靶标查询本机运行时镜像（`GET /images/{name}/json`），返回 `ready / missing / unavailable / error` 与镜像 ID、大小；`GET /api/v1/target-images` 进一步按场景汇总全部镜像，供管理端直接部署。
- **实例详情参与人**：`GET /api/v1/instances/{id}` 增加 `participants[]`，合并 owner、过程记录、关卡提交、提示使用与报告归属人，返回角色、首次/最近活动时间、过程事件数、提交/正确数、提示次数与报告归档编号。
- **场景包只校验**：`POST /api/v1/scenes/packages/validate` 流式接收 multipart `package`，在系统临时目录完成校验后立即删除，响应 `stored:false` 与 manifest 摘要，不写包目录、不建场景版本。
- **生命周期审计快照**：演练创建/激活/关闭/销毁、实例创建/停止/启动/销毁、编排失败与清扫器强制回收，均写完整 `before/after` 快照（演练含授权书关键字段；实例排除跳板机口令），系统动作以 `system` 主体写入。

### 11.4 靶标镜像管理（管理端部署）

**权限**：四个接口均要求 `image:manage`，仅管理员；列表与任务查询为只读，构建入队、构建完成、导入与拒绝请求均写审计。

**镜像目录**：`target_image.source_dir`（默认 `/opt/hysl/src`，部署脚本写入 `HYSL_TARGET_IMAGE_SOURCE_DIR`）下的 `scenes/images/images.txt` 是镜像名、固定标签与构建上下文的唯一来源。读取时校验每行格式、上下文相对路径不得越界；`scenes/images` 或清单不存在时返回 `HYSL-IMG-8001` 并带出实际路径。构建前再校验对应上下文目录与 `Dockerfile`，缺失时明确报错。

**列表 `GET /api/v1/target-images`**：返回扁平 `images[]`（`id` 即镜像引用）、`total` 与 `summary`（`ready/missing/building/failed`），支持 `sceneKey`、`status` 查询过滤。每项含 `sceneKey/sceneName/sceneVersion/targetKey/targetName`、`image/name/tag/reference`、`status`、`sizeBytes`、`imageId`、`updatedAt`、`buildable` 与 `message`。目录合并 `images.txt` 与各场景 `scene.yaml`：仅场景声明、没有构建上下文的镜像也会展示，但 `buildable=false`。

**构建 `POST /api/v1/target-images/build`**：请求体 `{ "sceneKeys": ["web-sqli"], "imageIds": ["hysl/target-shop-sqli:1.0.0"] }`（同时兼容 `sceneKey`/`image`/`images`），两者均可省略（省略即全部缺失镜像）。只入队当前未就绪的镜像；全部就绪返回 `200` 与一个 `succeeded` 空任务（`skipped:true`，`imageIds:[]`）；相同镜像已有排队/执行中的任务返回 `409 HYSL-IMG-8002` 并带出任务。单 worker 串行执行，镜像上下文打包为 tar 经 Docker Engine `/build` 构建，不依赖宿主机 `docker` CLI；单镜像超时 `target_image.build_timeout`（默认 30 分钟），任一失败继续构建其余镜像，最终任务退出码为 1。

**导入 `POST /api/v1/target-images/import`**：支持 multipart 字段 `package`（兼容 `file`/`image`），也支持 `Content-Type: application/x-tar` 直接上传；请求体先经 `target_image.max_import_bytes`（默认 4 GiB）限制，再流式转发至 Docker `/images/load`（tar/gzip 均可），不落临时文件。响应 `{import:{filename,sha256,sizeBytes,imported,skipped,images,message}}`；超限返回 `HYSL-VAL-1004`。

**任务 `GET /api/v1/target-images/jobs/{id}`**：返回 `status(queued/running/succeeded/failed)`、`progress(0–100)`、`sceneKeys`、`imageIds`、`submittedAt`、`startedAt/finishedAt`、`elapsedMs`、`logs` 与 `message`，另带 `total/completed/current/exitCode/error`；日志保留尾部 `target_image.log_tail_lines`（默认 200）行，内存最多 2000 行。任务队列为进程内单机队列，服务重启后未完成任务不恢复，需重新发起；构建入队、开始、完成/失败、导入与拒绝请求均写审计。
