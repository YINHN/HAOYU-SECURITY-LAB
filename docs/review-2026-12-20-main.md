# HAOYU-SECURITY-LAB 代码审查（2026-12-20，main @ d1aa0ab）

## 范围与说明

- 审查基线：`main` 最新提交 `d1aa0ab`（含 V1.1、终端回退、DinD 改造、一键启动脚本）。
- 审查重点：鉴权与权限矩阵、终端 WebSocket、Docker/DinD 运行时、场景包与镜像导入、报告与归档、一键启动脚本。
- **前置文档缺失**：本次工作区与提交历史中均不存在 `docs/review-2026-12-19-main.md`（`git log --oneline` 仅 `d1aa0ab`，`docs/` 下只有 `architecture.md`），因此无法逐条比对 F-01~F-20。
  本文按“当前代码中仍然存在、可复现或代码可证”的标准筛选，编号从 **F-21** 起，避免与历史编号冲突；凡已被 F-01~F-20 修掉的问题不会出现在当前代码里，也就不会重复报告。
- 约束遵循：不做大重构、不改变现有接口契约与业务行为；涉及产品决策或架构级改动的问题单独列在“未修复项”，不擅自变更。
- 环境限制：本机无 Docker daemon，未执行 `docker compose`；涉及容器运行时的结论均基于代码路径推导，已标注“推测”的除外均为代码可证。

## 验证结果

| 命令 | 结果 |
| --- | --- |
| `go build ./...`（backend） | 通过 |
| `go test ./...`（backend） | 通过（含新增 `internal/httpx` 回归测试） |
| `go vet ./...`（backend） | 通过 |
| `npm run build`（frontend） | 通过（`tsc --noEmit` + `vite build`） |
| `bash -n deploy/*.sh deploy/*/*.sh start.sh` | 全部通过 |
| `shellcheck` | 本机未安装，未执行 |

未执行 `docker compose config/up`：环境无 Docker daemon。

---

## 已修复缺陷

### F-21 报告读接口越权：任意队员可读取他人报告并下载归档文件

- **级别**：高
- **位置**：[report.go](../backend/internal/instance/report.go#L176) `loadReportInstance`
- **根因**：读权限判定写成了“本人 ∪ `report:review` ∪ `report:export`”。而角色矩阵中 `trainee` 也持有 `report:export`（用于导出自己的报告），于是任何队员只要知道实例 UUID，就能通过
  `GET /api/v1/instances/{id}/report`、`POST .../report/export`、`GET .../report/export/html|pdf`
  读取他人报告正文、评分明细、证据与违规记录。`handleGetReport` 的路由级 `PermReportExport` 也无法兜住，因为队员本来就有该权限。
- **修复**：判定改为“本人 ∪ `instance:manage:all`（负责人/管理员）∪ `report:review` ∪ `report:archive:read`（审计员/负责人/管理员）”，与注释中声明的策略一致；观察者与其它队员仍返回 403。接口与响应结构不变。
- **备注**：`report:export` 保留为路由级粗粒度门禁，不再作为数据级判权依据。

### F-22 登录限流与审计 ClientIP 可被客户端伪造

- **级别**：高
- **位置**：[respond.go](../backend/internal/httpx/respond.go#L79) `ClientIP`；默认配置 [config.go](../backend/internal/config/config.go#L191) `trusted_proxy_header: X-Forwarded-For`
- **根因**：只要配置了转发头（默认即开启），任何直连客户端都能自带 `X-Forwarded-For` 并被采信。后果有两个：
  1. `auth.checkLoginRate` 的限流键是 `username + clientIP`，攻击者每次请求换一个伪造 IP 即可完全绕过口令爆破限流；
  2. 审计日志 `client_ip`、登录审计与 `refresh_tokens.client_ip` 全部被污染，事后追溯失效。
- **修复**：仅当直连对端本身是回环或私网地址（同机反代、docker bridge 172.16/12 内的 Caddy）时才采信转发头；公网直连一律使用 `RemoteAddr`。Caddy → hysl-server 的既有链路行为不变（对端为容器私网地址），直连公网攻击者无法再伪造。
- **回归测试**：新增 [respond_test.go](../backend/internal/httpx/respond_test.go)，覆盖“公网直连忽略转发头 / 容器反代采信转发头 / 未配置时忽略”。

### F-23 刷新令牌轮换存在 TOCTOU，可并发重放同一令牌

- **级别**：高
- **位置**：[users.go](../backend/internal/store/users.go#L263) `RotateRefreshToken`
- **根因**：实现为 `SELECT user_id, revoked_at ...` → 判断 `revoked_at` → `UPDATE ... SET revoked_at = now()`。两个并发请求可以同时读到 `revoked_at IS NULL` 并都成功更新，各自签发一套新的访问/刷新令牌。等价于“刷新令牌可被重放一次”，与“旧令牌立即失效”的设计相悖；令牌一旦泄漏，攻击者可在受害者刷新时并行取得长期会话。
- **修复**：改为单条原子语句 `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING user_id`，只有一个请求能命中；未命中时再区分“已撤销/已过期”和“不存在”，分别返回 `ErrTokenRevoked` / `ErrNotFound`（两者对外仍映射为 `HYSL-AUTH-2003`，错误契约不变）。

### F-24 实时事件通道允许客户端自行订阅任意主题

- **级别**：中
- **位置**：[hub.go](../backend/internal/realtime/hub.go#L34-L40、#L99-L107、#L141-L151) `client` / `Serve` / `readLoop`
- **根因**：握手时按角色下发 `topics`，但客户端随后发送 `{"action":"subscribe","topics":[...]}` 时，服务端直接把主题写入订阅集合，没有任何白名单校验。当前只有 `instances` 主题在广播，所以暂未造成数据泄露；但 `audit` 主题已出现在负责人/审计员/管理员的默认主题里，一旦后续新增审计广播，任何登录用户都能自行订阅，等于绕过 `audit:read`。
- **修复**：为连接保存握手时下发的 `allowed` 集合，`subscribe` 只接受 `allowed` 内的主题，其余静默忽略。前端当前只被动接收事件、从不发送 `subscribe`，行为不受影响。

### F-25 演练队员拿不到实时票据，工作台实时刷新失效

- **级别**：中
- **位置**：[api.go](../backend/internal/api/api.go#L163-L166) 路由 `POST /api/v1/realtime/ticket`
- **根因**：票据接口用 `Require(PermMetricsRead)` 拦截，而角色矩阵中 `trainee` 只有 `scene:read / authz:read / exercise:read / instance:create / terminal:attach / score:read:self / report:submit / report:export`，没有 `metrics:read`。队员打开工作台（`Workbench.tsx` 调用 `useRealtime(true)`）会持续收到 403，并按前端逻辑每 8 秒重试一次；实例 `running/stopped/destroyed` 事件永远到不了队员页面，只能手动刷新。
- **修复**：路由门禁改为 `RequireAny(metrics:read, instance:create, exercise:read)`，覆盖全部五类角色；真正的数据边界仍由 `realtimeTopicsFor(role)` 在服务端收窄（队员只拿到 `instances`、`metrics`）。这不等于放宽数据权限，只是让原本就该收到 `instances` 主题的角色拿到票据。

### F-26 实例回放按会话数放大内存与 IO

- **级别**：中
- **位置**：[recordings.go](../backend/internal/api/recordings.go#L196-L218) `handleInstanceReplay`
- **根因**：对每个录制都调用 `recording.ReadEvents(..., limit)`，读取全部会话后再合并、排序、截断到 `limit`。一个实例可产生的会话数没有上限（每次终端连接一条），构造 N 条会话后内存与磁盘读取量是 `N × limit`（默认 1000，上限 5000），属于可被普通队员（自己的实例）触发的资源放大。
- **修复**：改为递减的全局配额 `remaining`，累计读满 `limit` 条即停止读取后续会话；返回值结构、排序与截断行为不变。

### F-27 编排进程崩溃窗口导致容器泄漏且无法回收

- **级别**：中
- **位置**：[service.go](../backend/internal/instance/service.go#L236-L243) `provision`；[service.go](../backend/internal/instance/service.go#L748-L753) `sweep`；[instances.go](../backend/internal/store/instances.go#L184-L225)
- **根因**：容器 ID 只在 `MarkRunning` 时才落库。若进程在 `rt.Create` 成功之后、`MarkRunning` 之前退出（发布重启、OOM、panic），容器已经在 dind 里跑起来，但数据库没有 `container_id`；`sweep` 的 `FailStaleProvisioning` 只把实例改成 `failed`，后续没有任何路径能定位这个容器。结果：靶标容器永久残留，持续占用内存与固定端口段（20000-20199）中的宿主端口，端口段耗尽后新实例全部创建失败。同时 `CountActiveInstances` 不计 `failed`，配额也不会拦住。
- **修复**（保持现有状态机）：
  1. 容器创建成功后立即 `AttachContainer` 落库 `container_id`（状态仍为 `provisioning`）；落库失败则立刻 `Remove` 容器并置失败，避免“无索引容器”；
  2. 新增清扫步骤 `reapFailedContainers`：每轮扫描 `status = 'failed' AND container_id IS NOT NULL` 的实例，删除容器并清空引用（`Remove` 对已不存在容器按 404 视为成功，天然幂等）。
- **说明**：`failed` 实例既有的失败原因、审计与配额语义均未改变。

### F-28 PDF 归档非原子写入，并发下载可能读到半成品

- **级别**：中
- **位置**：[generator.go](../backend/internal/report/generator.go#L338-L356、#L463-L476) `renderPDF`
- **根因**：HTML 走 `writeFileAtomic`（临时文件 + rename），PDF 却直接 `OutputFileAndClose(path)` 写最终路径。`handleDownloadReport` 每次下载都会先重新渲染（`ReportFile` → `ExportReport`）再 `http.ServeFile`；同一实例的并发下载或多个审计员批量导出时，会同时写同一个 PDF，读方可能拿到被截断的 PDF，且失败时留下损坏的归档文件。归档不可篡改的语义也依赖“要么完整、要么不存在”。
- **修复**：PDF 改为写同目录临时文件 → `chmod 0640` → `os.Rename` 原子替换，失败路径清理临时文件；与 HTML 的落盘策略保持一致。

### F-29 start.cmd 生成的 compose.env 权限过宽、且不校验完整性

- **级别**：中
- **位置**：[start.cmd](../start.cmd#L97-L104)、[:env_incomplete](../start.cmd#L92-L95)
- **根因**：
  1. `deploy\compose.env` 内含 `HYSL_PG_PASSWORD` 与 `HYSL_ADMIN_PASSWORD`，脚本只负责创建文件，不做 ACL 收紧，Windows 下会继承父目录权限，同机其他账户可能直接读取数据库与管理员口令（Linux 侧 `start.sh`/`common.sh` 都显式 `chmod 0600`，这里是不对等的缺口）；
  2. 重复执行时只判断“文件是否存在”，若该文件被截断或手工删掉了 `HYSL_PG_PASSWORD`，脚本会把问题留到 `docker compose up` 阶段，报错信息与真实原因相距很远。
- **修复**：进入 `:env_ready` 后统一执行 `icacls ... /inheritance:r /grant:r "%USERNAME%:F"` 收紧为仅当前用户（失败只告警，不阻断）；并 `findstr` 校验 `HYSL_PG_PASSWORD` 存在，缺失时给出明确指引后以退出码 1 结束。幂等性、成功/失败退出码（0/1）与原有输出不变。

### F-30 WebSocket 升级请求在访问日志中被记成 200

- **级别**：低
- **位置**：[middleware.go](../backend/internal/httpx/middleware.go#L46-L57) `statusRecorder.Hijack`
- **根因**：`Hijack` 透传后，升级响应（101）不再经过包装层的 `WriteHeader`，`rec.status` 保持 0，`AccessLog` 兜底成 200。终端与事件通道的访问日志因此全部失真，排障时无法区分“握手成功”和“普通 200”。
- **修复**：在 `Hijack` 成功前若 `status == 0` 则记为 101。仅影响日志，不影响响应。

### F-31 403 错误消息格式串错误

- **级别**：低
- **位置**：[middleware.go](../backend/internal/auth/middleware.go#L66) `RequireAny`
- **根因**：`Newf(..., "缺少权限 %s", perms)` 传入的是 `[]Permission`，格式化输出为 `%!s([]auth.Permission=...)`，前端与排障看到的提示不可读。
- **修复**：`%s` → `%v`。

### F-32 终端录制写入失败被静默忽略

- **级别**：低
- **位置**：[terminal.go](../backend/internal/api/terminal.go#L136-L192)
- **根因**：`rec.session.Record(...)` 的返回值被丢弃。磁盘写满或只读时，会话继续跑但录制静默缺失，封存时仍按已有字节计算哈希并标记成功，审计侧无法发现“会话有留痕缺口”，与“录制不可用则拒绝建立会话”的设计目标不一致。
- **修复**：抽出 `record` 包装，首次失败打一条 `Warn`（`sync.Once`，避免每块数据刷日志），不中断会话。彻底方案（失败即断会话并标记录制不完整）涉及产品对“录制可用性”的取舍，见 D-11。

---

## 未修复项（需产品/架构确认，未擅自改动）

| 编号 | 级别 | 位置 | 问题 | 建议 |
| --- | --- | --- | --- | --- |
| D-01（已修复，见 F-33） | 中 | `instanceView`（[instances.go](../backend/internal/api/instances.go#L393-L408)）、`instance.running` 广播（[service.go](../backend/internal/instance/service.go#L255-L257)） | 观察者/审计员可读全部实例并拿到 `accessUrl`；实时通道也把 `accessUrl` 广播给所有订阅者 | 靶标本身无鉴权，拿到 URL 即可绕过终端录制直接作业，与“全程留痕”目标冲突。是否对无 `terminal:attach` 的角色脱敏 `accessUrl`、实时事件是否按 owner 过滤，属产品决策 |
| D-02 | 低 | `realtimeTopicsFor`（[ws.go](../backend/internal/api/ws.go#L12-L19)） | 给负责人下发 `audit` 主题，但角色矩阵里负责人没有 `audit:read` | 当前无审计主题广播，暂无数据泄露；需确认“负责人是否可看实时审计”，再统一矩阵与主题 |
| D-03（已修复，见 F-35） | 中 | `ReadPackage`（[package.go](../backend/internal/scene/package.go#L128-L226)）、`handleUploadScene`（[scenes.go](../backend/internal/api/scenes.go#L103-L138)） | 场景包只限制压缩后大小（`MaxBodyBytes` 默认 512MB），解压后总量无上限（tar/gzip 炸弹，仅管理员可触发）；上传用 `ParseMultipartForm` 会把大文件落到 `/tmp`，而 compose 中 `/tmp` 是 256MB tmpfs | **推测**（无 Docker 未实测）：接近上限的包可能在 tmpfs 写满后失败。建议改流式 `MultipartReader` 并增加解压总量上限 |
| D-04 | 低 | `Create`（[service.go](../backend/internal/instance/service.go#L136-L149)） | 配额检查是 `CountActiveInstances` + 后续 `INSERT`，非原子 | 并发开局可短时超出 `max_instances`。可用事务内计数或数据库约束收敛 |
| D-05 | 低 | `targetimage.Service`（[service.go](../backend/internal/targetimage/service.go#L112-L136)） | `jobs` map 只增不减，构建队列满时任务也留在内存 | 长期运行内存缓慢增长，建议对已完成任务做 LRU/过期淘汰 |
| D-06 | 低 | `Publisher.Upload`（[publisher.go](../backend/internal/scene/publisher.go#L41-L107)） | 包先落盘、后入库，入库失败时包文件残留 | 失败时删除 `pkg.Path`，或由清理任务按“未被版本引用的包”回收 |
| D-07 | 低 | `Create`（[docker.go](../backend/internal/runtime/docker.go#L170-L189)） | 靶标容器未设置 `PidsLimit`、`MemorySwap`、`ReadonlyRootfs` | 当前依赖 compose 中 dind 的 `pids_limit: 8192` 兜底，属可接受的纵深防御缺口；是否加严需评估靶标兼容性 |
| D-08 | 低 | `hysl-init.sh`（[hysl-init.sh](../deploy/docker/hysl-init.sh#L134-L157)） | 每次部署都用 `set_kv` 重写 `HYSL_DOCKER_HOST`、`HYSL_RUNTIME_*`、端口段等运行参数 | 运维手工修改 `hysl.env` 后会被覆盖。若需要保留自定义，可改为 `ensure_kv` 或显式标记“由部署脚本托管” |
| D-09（已修复，见 F-34） | 中 | compose `dind.ports`（[docker-compose.yml](../deploy/docker-compose.yml#L120-L122)） | 20000-20199 端口段发布到 `0.0.0.0` | 靶标可从宿主/LAN 直接访问，绕过平台鉴权、审计与录制。是否改为仅平台容器可达（去掉宿主机发布、经 Caddy/代理暴露）属架构决策 |
| D-10 | 低 | `FileBaseName`（[generator.go](../backend/internal/report/generator.go#L142-L155)） | 归档文件名按 `[A-Za-z0-9_-]` 过滤，理论上不同 `archive_no` 可能映射到同一文件名 | `archive_no` 由平台生成，实际风险低；如需强约束可在归档编号上做唯一性校验 |
| D-11 | 低 | `terminal.go` 录制失败处理 | 录制写失败后会话继续（本次仅补日志） | 是否需要“录制失败即拒绝/中断会话”属可用性与合规取舍 |
| D-12 | 低 | `start.sh`（[start.sh](../start.sh#L148-L171)） | 实际由 `deploy/deploy.sh` 从 `/opt/hysl/src` 克隆 main 后部署，不是当前工作树 | 若期望“本地代码一键起栈”需显式 `HYSL_SRC_DIR`，请确认产品预期 |

---

## 附：本次改动清单

- `backend/internal/instance/report.go`：报告读权限改为 owner/实例管理/复核/归档角色（F-21）
- `backend/internal/httpx/respond.go`：`ClientIP` 仅在可信对端采信转发头（F-22）
- `backend/internal/httpx/respond_test.go`：新增回归测试（F-22）
- `backend/internal/store/users.go`：刷新令牌原子轮换（F-23）
- `backend/internal/realtime/hub.go`：订阅主题白名单（F-24）
- `backend/internal/api/api.go`：实时票据路由门禁覆盖全部角色（F-25）
- `backend/internal/api/recordings.go`：回放全局配额（F-26）
- `backend/internal/instance/service.go`、`backend/internal/store/instances.go`：容器 ID 即时落库 + 失败实例容器回收（F-27）
- `backend/internal/report/generator.go`：PDF 原子写入（F-28）
- `start.cmd`：compose.env ACL 收紧与完整性校验（F-29）
- `backend/internal/httpx/middleware.go`：Hijack 记录 101（F-30）
- `backend/internal/auth/middleware.go`：403 消息格式化（F-31）
- `backend/internal/api/terminal.go`：录制写失败告警（F-32）


---

## 第二批修复（2026-12-20，用户确认 D-01 / D-03 / D-09）

### F-33 靶标 accessUrl 按权限下发（原 D-01）

- **级别**：中
- **位置**：[instances.go](../backend/internal/api/instances.go#L396-L419) `instanceView` / `canViewAccessURL`；[service.go](../backend/internal/instance/service.go#L263-L265、#L350) 实时广播
- **根因**：实例视图与 `instance.running` / `instance.started` 广播都无条件带 `accessUrl`。靶标自身无鉴权，拿到 URL 即可绕过平台终端与录制直接作业；只读角色（观察者、审计员）和任意订阅实时事件的登录用户都能拿到他人实例入口。
- **修复**：
  1. `instanceView` 改为按调用方判权，仅 **实例所有者 / `instance:manage:all`（负责人、管理员）** 返回 `accessUrl`；其它角色连字段都不下发（前端据此显示“按权限隐藏”）。
  2. 实时广播去掉 `accessUrl`，只保留 `instanceId` / `sceneKey`，入口地址统一走带鉴权的实例详情接口获取。
  3. 前端 `Console.tsx`、`Workbench.tsx` 在无 `accessUrl` 且实例运行时显示“按权限隐藏，请通过终端通道作业”，不再展示空入口。
- **测试**：[instances_view_test.go](../backend/internal/api/instances_view_test.go) 覆盖六类角色 + 未就绪实例。

### F-34 靶标端口段发布范围可配置（原 D-09）

- **级别**：中
- **位置**：[docker-compose.yml](../deploy/docker-compose.yml#L120-L124)、[common.sh](../deploy/lib/common.sh#L52-L55、#L70-L90、#L286-L288)、[deploy.sh](../deploy/deploy.sh#L139-L142)、[start.sh](../start.sh#L108-L112、#L168-L175)、[start.cmd](../start.cmd#L77-L80、#L134-L138)、[DEPLOY.md](../deploy/DEPLOY.md#L61-L74)
- **根因**：dind 把 20000-20199 无条件发布到 `0.0.0.0`，靶标可从宿主机/LAN 直连，等价于绕过平台鉴权与录制。
- **修复**：
  1. compose 改为 `${HYSL_TARGET_BIND:-127.0.0.1}:<start>-<end>:<start>-<end>`，默认只绑回环。
  2. 部署脚本新增 `resolve_target_bind`：只接受 `127.0.0.1` / `0.0.0.0`，非法值直接失败；显式设置优先，其次沿用 `compose.env` 已有值；服务器部署未设置时取 `0.0.0.0`（保证“服务器 + 外部浏览器”场景可用）并输出安全告警。
  3. `start.cmd` 生成的 `deploy\compose.env` 默认 `HYSL_TARGET_BIND=127.0.0.1`，启动完成后打印“需要局域网访问时改为 0.0.0.0”的提示。
  4. `DEPLOY.md` 增加“靶标端口发布范围”表，写清本机评估与服务器两种用法。

### F-35 场景包解压/上传上限与专用落盘目录（原 D-03）

- **级别**：中
- **位置**：[package.go](../backend/internal/scene/package.go#L26-L59、#L179-L227、#L296-L376)、[Scenes 配置](../backend/internal/config/config.go#L83-L87、#L202-L206、#L342-L351)、[scenes.go](../backend/internal/api/scenes.go#L16-L113)、[httpx/errors.go](../backend/internal/httpx/errors.go#L57-L58)
- **根因**：只限制压缩后大小，解压后总量与文件数无上限（tar/gzip 炸弹）；上传与校验都经 `ParseMultipartForm` / `os.CreateTemp("")` 落到系统 `/tmp`，而 compose 中 `/tmp` 是 256MB tmpfs，与 512MB 上传上限冲突，且写满时错误不可读。
- **修复**：
  1. 新增 `scene.Limits{MaxUncompressedBytes, MaxFiles}`，在 `tar.Next()` 返回头部后、读取内容前累计校验，超限立即拒绝；默认 2GB / 20000 个文件。
  2. 配置新增 `scene.max_package_bytes` / `max_uncompressed_bytes` / `max_package_files`（`HYSL_SCENE_*` 环境变量可覆盖），并在加载时校验必须为正数。
  3. 上传改流式 `r.MultipartReader()`，不再产生 multipart 临时文件；上传与校验的临时文件统一落在 `<package_dir>/incoming`（与最终包同盘，`rename` 不跨设备），校验结束即删除。
  4. 新增错误码 `HYSL-SYS-9003`（507）：`ENOSPC`/`EDQUOT` 映射为“存储空间不足”；请求体超出上限返回 413 而非笼统的 400。
- **测试**：[package_test.go](../backend/internal/scene/package_test.go) 新增解压总量超限、文件数超限、零值回落默认、临时目录落盘与清理、ENOSPC 识别五组用例。
