# HAOYU-SECURITY-LAB main 分支代码审查报告

- 审查对象：`YINHN/HAOYU-SECURITY-LAB`，`main` / `origin/main`，提交 `f138f2a`
- 审查范围：后端 Go（API、鉴权、场景、实例、评分、报告、运行时）+ 前端 React（登录、用户管理、靶场、演练、复盘、API 客户端）+ 部署配置
- 审查方式：只读代码路径追踪、路由/响应契约核对、`go build` / `go vet` / `go test`、`hysl pack/inspect`、最小场景包复现
- 环境限制：当前环境没有可用的 PostgreSQL / Redis / Docker，未启动完整栈做端到端点击复现；下文“复现”均指代码路径可确定复现或已用独立命令复现的部分

证据标记：

- `[已复现]`：用命令或独立脚本实际复现
- `[代码确认]`：前后端代码路径唯一、可确定触发
- `[需产品确认]`：实现与产品能力描述冲突，需要先确认预期

---

## 一、三个实测问题的结论

### 1. 场景无效

**结论：不是单点问题，而是“场景状态未区分 + 未上架版本不进注册表 + 灰度版本不可解析”叠加；F-01 会在部分 404/5xx 场景下掩盖真实错误并条件性切 mock。**

可确定复现路径：

1. 管理员在 Studio/Range 上传一个合法场景包，版本状态为 `uploaded`，场景状态为 `draft`。
2. `GET /api/v1/scenes/{key}` 的 `manifest` 只在内存注册表存在 `live/gray` 版本时才返回；草稿/试跑版本没有注册表条目，所以详情没有 `manifest`。
3. 靶场管理页随即显示“场景清单可解析：未获取到 manifest”“仅上传，未上架”，目标与关卡为空；场景详情页在 `targets.length === 0` 时反而把授权书判定为全部适用，开局按钮可点，点击后后端返回 `场景 xxx 未上架`。
4. 该 404 还会被前端 API 客户端尝试交给 mock 处理：
   - 如果 mock 中恰好有同 ID 的演练/场景/实例（例如演示数据），mock 返回 200 并静默把全局模式切为 mock，此后所有请求不再访问真实后端；
   - 如果 mock 中没有同 ID 数据（真实随机 UUID 的演练/实例通常如此），mock 抛错、模式不变，但页面看到的已不是后端原始错误，而是 mock 的“演练不存在/报告尚未提交”等文案。
5. 如果首个版本直接进入灰度（没有 published），列表能看到 `gray` 和 manifest，但 `Snapshot.Resolve` 要求 `Live != nil`，预检/开局仍然报“场景未上架”。

结论：场景问题是 F-06/F-07 确定造成的；F-01 会造成错误文案被掩盖，并在 mock 有同 ID 数据或后端 5xx 时把整个应用切到 mock。

对应问题：`F-01`、`F-06`、`F-07`；另有手工 tar 包被拒的 `F-11`。

### 2. 已登录仍能进入 /login

**结论：`/login` 在登录守卫之外，登录页自身也没有“已登录跳转”判断。**

对应问题：`F-05`。

### 3. 用户管理无效

**结论：列表接口本身契约一致；创建、改角色、禁用启用分别有确定的契约/方法错误。若运行中曾因 404/5xx 命中 mock 并被切到 mock，则用户管理会进一步表现为 401 或内存态“假成功”。**

- 创建：后端返回扁平用户对象，前端按 `data.user` / `data.initialPassword` 读取，必然抛 `TypeError`；服务端其实已创建成功，列表也不会刷新，重试会提示用户名已存在。
- 改角色/禁用启用：后端是 `PATCH`，前端用 `POST`，返回 405；前端 API 客户端根本没有 `patch` 方法。
- 即使直接调后端成功，角色变更/禁用/重置密码只撤销刷新令牌，已签发的访问令牌仍带旧角色且不查数据库，最长 30 分钟内继续可用。
- 列表接口本身没有字段错位；如果现场连列表都空/401，需要检查是否已因 F-01 切到 mock（mock 没有真实登录用户）；否则“列表无效”更可能是创建失败后未刷新造成的观感。

对应问题：`F-02`、`F-03`、`F-04`；`F-01` 为条件性放大因素。

---

## 二、问题清单

| 编号 | 级别 | 模块 | 文件与位置 | 现象 | 根因 | 修复建议 |
|---|---|---|---|---|---|---|
| F-01 | P0 | 前端基础设施 | `frontend/src/lib/api.ts:99-103`、`186-187`、`87-97` | 业务 404/5xx 会被 mock 接管：可返回时静默切 mock，不可返回时用 mock 错误覆盖后端错误 | `canFallback` 把 404/501（以及所有 5xx）当作后端不可用；`fromMock` 成功后全局 `setMode("mock")` | 404 不降级；仅网络错误且显式开启时降级；业务状态改用 409/422；mock 只允许显式模式；保留后端原始错误码 |
| F-02 | P1 | 用户管理 | `frontend/src/pages/Users.tsx:127-133`；`backend/internal/api/auth_handlers.go:198-203` | 创建用户提示失败，但服务端已创建 | 后端返回扁平 `{id, username, ..., generated, password?}`，前端读 `data.user.username` / `data.initialPassword` | 统一响应契约；后端返回 `{user, initialPassword}` 或前端改读扁平字段；补契约测试 |
| F-03 | P1 | 用户管理 | `Users.tsx:147`、`181`；`backend/internal/api/api.go:153`、`155`；`frontend/src/lib/api.ts:201-207` | 改角色、禁用启用无效果 | 前端 `POST`，后端路由是 `PATCH`；API 客户端没有 `patch` 方法 | 增加 `api.patch` 并改用 PATCH；或后端兼容 POST；补契约测试 |
| F-04 | P1 | 鉴权/用户管理 | `backend/internal/auth/middleware.go:10-23`；`auth/token.go:58-84`；`auth/service.go:181-190`；`api/auth_handlers.go:99-109`；`store/users.go:172-175`、`213-218`；`config/config.go:181` | 改角色、禁用、重置密码后，目标用户最长 30 分钟仍可继续操作 | `Authenticate` 只验 JWT 签名，不查用户状态与最新角色；只撤销 refresh token；`ResolvePrincipal` 已存在但未使用；`/auth/me` 的 grants 来自旧 token | 每个请求用 `ResolvePrincipal` 校验状态并取最新角色；或引入 token version/黑名单；`/auth/me` 用数据库角色；禁用时关闭该用户 WS 会话 |
| F-05 | P1 | 登录/路由 | `frontend/src/App.tsx:89`；`frontend/src/pages/Login.tsx:26-36` | 已登录仍可打开 `/login` | `/login` 在 `Guard` 外，登录页不读取当前用户 | 增加 PublicOnly 守卫；已登录时 `<Navigate>` 到角色首页 |
| F-06 | P1 | 靶场管理 | `backend/internal/api/scenes.go:30-41`、`66-68`；`scene/registry.go:65-74`、`182`；`frontend/src/pages/Range.tsx:74-75`、`125-126`、`455-520`、`803-807`；`Console.tsx:147`、`313`；`SceneDetail.tsx:81-111` | 上传后场景展示为空/校验失败；未上架场景仍出现在“可用场景”和开局下拉；详情页可点开局但后端拒绝 | 详情/列表的 manifest 只从注册表（published/gray）取；场景列表返回全部状态；前端未按状态过滤；`targets.length===0` 时详情页授权判定反而全放行 | 详情接口从数据库最新版本返回 manifest（含 uploaded/trial）；列表增加可用性字段；开局下拉只展示 published/gray；详情页未上架时禁用开局 |
| F-07 | P1 | 场景注册表 | `backend/internal/scene/registry.go:65-74`、`182`；`instance/preflight.go:84-88`；`instance/service.go:95-98` | 首个版本直接灰度时，列表可见但预检/开局报“未上架” | `Resolve` 先要求 `entry.Live != nil`，灰度-only 永远无法命中；`BuildSnapshot` 却允许只有 Gray 的条目 | 无 Live 时允许 Gray 作为兜底（或按 100% 处理）；或产品明确“必须先上架才能灰度”并禁用该按钮 |
| F-08 | P1 | 实例/评分 | `backend/internal/instance/service.go:376-380`；`backend/internal/store/scoring.go:18-20` | 第一次提交错误 flag 后，再提交正确 flag 也永远不得分 | 唯一键 + `ON CONFLICT DO NOTHING` 保留首次 `correct=false`；评分只读已存记录 | 改为 UPSERT：`correct = submissions.correct OR excluded.correct`，保留首次时间；或仅允许正确提交更新；补“先错后对”测试 |
| F-09 | P1 | 授权/实例生命周期 | `backend/internal/store/authorizations.go:97-107`、`128-130`；`backend/internal/instance/service.go:647-661` | 撤销授权书后，已运行实例继续存活到实例到期 | 撤销把 `status='revoked'`、`closed_at=now()`；清扫器只处理 `status='expired' AND closed_at IS NULL`，且撤销 handler 不销毁实例 | 撤销时同步销毁该授权书下实例；或让清扫器把 `revoked` 纳入处理；补审计 |
| F-10 | P1 | 权限矩阵 | `backend/internal/api/api.go:122`、`136-137`；`backend/internal/auth/role.go:108-137`；`frontend/src/App.tsx:129-137` | 管理员进复盘页 score/process 403；审计员/观察者进复盘页实例详情 403 | `score:read:all` 没有配套 `score:read:self` 路由权限；审计员/观察者没有 `instance:manage:all`；前端却允许 `score:read:all` 进入 | 增加 `RequireAny(score:self, score:all)`；拥有 `score:read:all` 时允许读实例；或前端路由按实际可读性收紧 |
| F-11 | P2 | 场景包上传校验 | `backend/internal/scene/package.go:138-152` | `tar czf pkg ./scene.yaml` 或带顶层目录的包上传报“场景包缺少 scene.yaml” | 只接受名字严格等于 `scene.yaml` 的根条目，没有归一化 `./` 或单顶层目录 | 归一化路径；允许唯一顶层目录；拒绝多义清单；保留 `..` 与绝对路径防护 |
| F-12 | P2 | 场景版本状态机 | `store/scenes.go:288-318`、`378-398`；`scene/publisher.go:133-143`；`Range.tsx:469`、`477`、`487`、`495-506`；`Studio.tsx:198-260` | 按钮可点但后端报状态冲突；草稿版本点“下线”后再也无法上架/回滚 | 前端按钮状态与后端状态机不一致（gray 试跑、published 灰度、deprecated 上架）；`DeprecateVersion` 无状态守卫，可把 uploaded 置为 deprecated，`published_at` 仍为空 | 前后端共用一份状态迁移表；下线仅允许 published/gray；统一错误提示；补状态机测试 |
| F-13 | P2 | 报告与归档 | `frontend/src/pages/Review.tsx:86-87`、`120`；`frontend/src/lib/report.ts:27-38`；`frontend/src/lib/analysis.ts:115-128`；`backend/internal/scoring/scoring.go:119` | 负责人在另一台机器打开复盘页看到空报告；导出的归档号是前端伪造的 `HYSL-AR-*`，与服务端 `HYSL-RPT-*` 不一致 | 复盘页只读浏览器 localStorage，不请求 `GET /instances/{id}/report`；归档号前端按实例 ID 推导 | 复盘页改为从后端读取报告与 `archiveNo`；导出走服务端 HTML/PDF；删除前端归档号生成逻辑 |
| F-14 | P2 | 报告与归档 | `instance/service.go:566-581`；`instance/report.go:28-40`、`44-57` | 负责人/管理员在他人实例提交报告后，页面立刻 404，报告“消失” | 提交写入 `actor.UserID`，读取固定查 `item.OwnerID`；有 `instance:manage:all` 的角色可代提交 | 代提交时归档到 `item.OwnerID`；或限制仅 owner 可提交；统一读写 actor |
| F-15 | P2 | 提示/评分 | `frontend/src/pages/Workbench.tsx:14-18`、`75`、`145-151`；`backend/internal/api/hints.go`；`backend/internal/instance/hints.go` | 提示与场景无关、清 localStorage 即可免扣分、复盘与服务端评分不含提示扣分 | 前端使用硬编码 `HINTS` + localStorage，从未调用后端 `/hints`；后端已实现提示记录与扣分输入 | 提示列表/使用改调后端；前端只展示服务端下发内容；移除本地扣分来源 |
| F-16 | P2 | 新建演练 | `backend/internal/api/api.go:111`；前端无 `POST /api/v1/exercises` 调用；`mock/index.ts:663` 只有 mock 路由 | 负责人无法从 UI 新建演练，只能调 API；已有授权书也无法在 UI 创建演练 | 前端只实现了列表、激活、关闭、评分封存，没有创建表单/入口 | 在 Console 或 SceneDetail 增加“新建演练”：选择已签署授权书、编号、名称、时间窗，再激活 |
| F-17 | P2（需产品确认） | 权限/实例 | `backend/internal/api/api.go:121`；`auth/role.go:117-131`；`instance/preflight.go:84-88`；`instance/service.go:91-93` | 管理员有 `instance:create` 但不在授权参与人清单时仍被拒绝，“管理端直接开局”实际不可用 | 最新提交给 admin 补了 `instance:create`，但预检/创建仍强制操作者在 `authz.Participants` | 明确产品语义：要么开局时把管理员加入参与人并审计，要么对 `instance:manage:all` 放行；同时更新 UI 文案 |
| F-18 | P2 | 实例运行时 | `backend/internal/runtime/docker.go:96`、`119`；`instance/service.go:306-313`；`store/instances.go:206-210` | 靶标端口发布到 `0.0.0.0`，跨实例容器可互通；容器删除失败后实例仍标记 destroyed，永久泄漏 | Docker `HostIp=0.0.0.0`；网络 `enable_icc=true`；删除失败只记日志仍 `MarkDestroyed`，清扫器不处理 destroyed | 端口只绑 127.0.0.1/专用网卡并用反向代理鉴权；按演练/实例隔离网络并关闭 ICC；删除失败保持 destroying 并重试 |
| F-19 | P3 | 用户管理 | `api/auth_handlers.go:113-115`；`store/migrations/0001_init.sql:10` | 33–64 字符用户名通过 handler 校验后在数据库报 500 | handler 允许 3–64，数据库约束 3–32，前端提示也是 3–32 | 统一为 32 或迁移放宽；返回 400 而非 500 |
| F-20 | P3 | 报告/上传/门户一致性 | `instance/service.go:571-573`；`store/scoring.go:114-123`；`scene/publisher.go:56-78`；`api/public.go:95-101` | 报告只校验合法 JSON；重复提交消耗归档序号；被拒上传仍覆盖场景元数据/留孤儿包；公开目录展示灰度-only 场景 | 缺少四段校验；`nextval` 先执行；上传先落盘/upsert 再校验 semver；公开目录把 Gray 当可展示版本 | 服务端校验固定四段；archive 序号仅在为空时分配；semver 校验前置或事务化并清理；公开目录与可开局口径一致 |

---

## 三、重点问题详述

### F-01（P0）404/5xx 被 mock 接管：错误被覆盖，条件性全局切 mock

位置：

- `frontend/src/lib/api.ts:99-103`
- `frontend/src/lib/api.ts:186-187`
- `frontend/src/lib/api.ts:87-97`
- `frontend/src/lib/mock/index.ts:1041-1057`

触发条件：后端返回 404/501/5xx，且该 `method + path` 在 mock 路由表中存在。是否真正切换模式，取决于 mock handler 是否成功返回：

- `GET /instances/{id}/score`、`/process`、`/jumpbox`、`GET /instances` 在 mock 中对任意 ID 返回 200，因此后端 404/5xx 会导致模式切到 mock。
- `GET /scenes/{key}`、preflight、report、instance 详情等只有在 mock fixtures 中存在同 ID 时才返回 200；否则 mock 抛错，模式不切，但真实错误已被 mock 文案替换。
- 真实后端使用随机 UUID 创建演练/实例，通常不会命中 mock fixtures，所以“404 一定全局切 mock”并不成立；但 5xx 或命中 mock 数据时仍会发生。

典型触发：

- 对未上架场景调用开局前校验，后端返回 `场景 xxx 未上架`（404）；mock 没有该演练 ID 时显示“演练不存在”，有同 ID 时返回 mock 预检并切换模式。
- 未提交报告时打开报告（404），mock 显示“报告尚未提交”。
- 后端 5xx（例如数据库/运行时异常）在 mock handler 可返回时被 mock 成功数据掩盖。
- 查询不存在的实例/用户（404）。

现象：

- 真实错误被 mock 的 200 或 mock 错误文案顶替，排查方向被带偏。
- `fromMock` 成功后执行 `setMode("mock")`，此后所有请求都走 mock，不再访问后端。
- 若之前是真实登录且模式被切换，mock 层没有当前用户：用户管理列表等接口会 401；若重新用 mock 账号登录，则所有“创建/改角色/禁用/重置密码”只改内存，刷新即丢失。

根因：

- `canFallback` 允许 `404`、`501` 和所有 5xx 进入 mock。
- 业务状态（未上架、未提交报告）用 404 表达，与“资源不存在”混在一起。
- mock 切换是全局副作用，没有恢复和显著提示。

修复建议：

1. 404 永不触发 mock 降级；5xx 也不应静默降级。只允许网络错误且构建时显式 `VITE_HYSL_MOCK=on`。
2. 业务状态改用 409/422（如“场景未上架”“报告未提交”），并保留明确错误码。
3. mock 模式只允许在登录前或显式演示入口开启，运行期不允许静默切换。
4. 增加 Playwright/前端单测：后端 404/500 时页面必须显示后端错误，且 `api.mode()` 仍为 `http`。

### F-02（P1）创建用户响应结构不一致

位置：

- 前端：`frontend/src/pages/Users.tsx:127-133`
- 后端：`backend/internal/api/auth_handlers.go:198-203`

触发条件：管理员在用户管理页创建用户，口令非空。

后端实际响应（服务端用户已创建）：

```json
{
  "id": "...",
  "username": "alice",
  "displayName": "Alice",
  "role": "trainee",
  "status": "active",
  "generated": false
}
```

前端读取：

```ts
const data = await api.post<{ user: UserRow; initialPassword: string }>(...);
setCreated({ username: data.user.username, password: data.initialPassword });
```

`data.user` 为 `undefined`，读取 `.username` 抛 `TypeError`，被 `catch` 捕获后显示错误；`await load()` 不会执行，列表不刷新。用户重试会得到“用户名已存在”。

修复建议：二选一统一契约。推荐后端返回 `{ user: userView(user), initialPassword: ..., generated: ... }`，同时保留 `password` 兼容；并新增 API 契约测试。

### F-03（P1）改角色/禁用启用方法不匹配

位置：

- 前端：`Users.tsx:147`（角色）、`Users.tsx:181`（状态）
- 后端：`backend/internal/api/api.go:153`、`155`（均为 `Patch`）
- 前端客户端：`frontend/src/lib/api.ts:201-207`（只有 `get/post/postForm`）

触发条件：管理员点击“改角色”或“禁用/启用”。

结果：请求 `POST /api/v1/users/{id}/role` 或 `/status`，chi 返回 405；前端 `canFallback` 对 405 不放行，直接展示错误。数据库不变。

修复建议：新增 `api.patch` 并改用 PATCH；或后端同时注册 POST。建议两种方法都加契约测试，避免再次漂移。

### F-04（P1）禁用/改角色/重置密码不即时生效

位置：

- `backend/internal/auth/middleware.go:10-23`：只 `ParseAccess`，不查数据库
- `backend/internal/auth/token.go:58-84`：访问令牌自带 role
- `backend/internal/auth/service.go:181-190`：`ResolvePrincipal` 已实现状态/角色校验，但未被 `Authenticate` 使用
- `backend/internal/api/auth_handlers.go:99-109`：`/auth/me` 返回数据库 user，但 grants 来自旧 token
- `backend/internal/store/users.go:172-175`、`213-218`：角色/禁用只撤销 refresh token
- `backend/internal/config/config.go:181`：访问令牌默认 30 分钟

触发条件：管理员修改目标用户角色、禁用目标用户、重置目标用户口令；目标用户已持有有效访问令牌。

现象：

- 目标用户继续以旧角色调用 API，最长 30 分钟。
- 禁用后仍可访问，直到访问令牌过期或刷新失败。
- 重置密码不会踢掉当前会话（只撤销 refresh token）。
- 目标用户刷新页面时，`/auth/me` 显示新角色，但 `grants` 仍是旧角色，菜单与实际权限不一致。
- 已建立的终端 WebSocket 不会因禁用而断开。

修复建议：

1. `Authenticate` 每次请求调用 `ResolvePrincipal`（或在 token 中加入 `token_version` 并与数据库比对），同时校验 `status='active'`。
2. `/auth/me` 的 grants 用数据库最新 role 计算。
3. 角色/状态/口令变更后，使访问令牌失效（token version、短 TTL + 强制刷新、或黑名单）。
4. 禁用用户时关闭其终端会话；在审计中记录强制下线。
5. 增加测试：禁用后旧 token 下一次请求必须 401。

### F-05（P1）已登录仍能进入 /login

位置：

- `frontend/src/App.tsx:89`：`<Route path="/login" element={<LoginPage />} />` 在 `Guard` 外
- `frontend/src/pages/Login.tsx:26-36`：不读取当前用户，不跳转

触发条件：已登录状态下地址栏访问 `/login`，或从其他页面手动跳转。

修复建议：增加 PublicOnly 包装：`user` 存在时 `<Navigate to={ROLE_LANDING[user.role]} replace />`；或在 `LoginPage` 内做同样判断。

### F-06（P1）未上架场景：详情无 manifest、仍可被选择开局

位置：

- 后端详情：`backend/internal/api/scenes.go:66-68`（只有注册表命中才写 `manifest`）
- 后端列表：`backend/internal/api/scenes.go:30-41`（同样只从注册表取 manifest）
- 注册表：`backend/internal/scene/registry.go:65-74`（只解析 live/gray）、`182`（快照允许 gray-only）
- 前端 Range：`frontend/src/pages/Range.tsx:74-75`（默认选中第一个场景，可能是草稿）、`125-126`（可用性判断）、`455-520`（版本操作）、`803-807`（开局下拉全量）
- 前端 Console：`Console.tsx:147`、`313`（“可用场景”数量实际是全部场景）
- 前端详情：`SceneDetail.tsx:81-111`（`targets.length===0` 时授权书全适用，`canStart` 可成立）

触发条件：

- 上传后不发布，直接在 Range/Console/SceneDetail 查看或开局。
- 或上传新版本后，想预览新版本 manifest（详情仍返回旧 live manifest）。
- 或场景状态为 offline/deprecated，仍出现在下拉。

现象：

- 详情没有 targets/objectives/attackPath，校验显示“未获取到 manifest”。
- “可用场景”计数与“已上架且可立即开局”描述不符。
- 开局下拉可选未上架场景，预检返回“场景 xxx 未上架”；该 404 还会触发 F-01。

修复建议：

1. `GET /api/v1/scenes/{key}` 从数据库最新版本读取 manifest（至少对 `scene:publish` 角色），并附带 `state`、`available`。
2. 列表返回 `available` 或 `launchable`；Console/Range 的开局下拉只显示 `published/gray`。
3. 详情页未上架时禁用开局按钮，并明确提示“先上架/灰度”。
4. `targets.length===0` 不应默认判定授权书适用，应返回“信息不完整，禁止开局”。

### F-07（P1）灰度首版无法 Resolve

位置：

- `backend/internal/scene/registry.go:65-74`
- `backend/internal/scene/registry.go:182`
- `backend/internal/instance/preflight.go:84-88`
- `backend/internal/instance/service.go:95-98`

触发条件：某场景没有任何 published 版本，直接把首个 uploaded 版本置为 gray（前端允许），场景列表可见 gray manifest。

根因：`Resolve` 第一行就要求 `entry.Live != nil`，灰度分支永远走不到；但 `BuildSnapshot` 又会收录只有 Gray 的条目，造成“列表有、预检无”。

修复建议：`Resolve` 在 `Live == nil && Gray != nil` 时允许按灰度比例命中（无 live 时可将 gray 视为 100%）；或产品明确必须先 published 再 gray，并在 UI/后端同时禁止首版灰度。

### F-08（P1）第一次 flag 错误后永远无法得分

位置：

- `backend/internal/instance/service.go:376-380`
- `backend/internal/store/scoring.go:18-20`

触发条件：同一实例、同一关卡、同一用户，第一次提交错误值，第二次提交正确值。

根因：

- `submissions` 有 `(instance_id, objective_id, actor_id)` 唯一约束。
- `INSERT ... ON CONFLICT DO NOTHING` 保留第一次的 `correct=false`。
- `ComputeScore` 只读取已存记录的 `correct`，第二次正确提交虽然返回 `correct=true`，但不会更新记录，也不会计分。

修复建议：

```sql
INSERT INTO submissions (...) VALUES (...)
ON CONFLICT (instance_id, objective_id, actor_id)
DO UPDATE SET
  correct = submissions.correct OR EXCLUDED.correct,
  value_hash = CASE WHEN EXCLUDED.correct THEN EXCLUDED.value_hash ELSE submissions.value_hash END
RETURNING (xmax = 0) AS inserted;
```

或在 service 层：正确提交时执行 `UPDATE ... SET correct=true`；同时明确 `repeated` 语义。必须补“先错后对”测试。

### F-09（P1）撤销授权书不销毁运行中实例

位置：

- `backend/internal/store/authorizations.go:97-107`：撤销写 `status='revoked'`、`closed_at=now()`
- `backend/internal/store/authorizations.go:128-130`：清扫器只查 `status='expired' AND closed_at IS NULL`
- `backend/internal/instance/service.go:647-661`：只对 `ExpiredSignedAuthorizations` 结果销毁实例

触发条件：负责人撤销一张已签署授权书，且其下存在 running/stopped 实例。

现象：实例继续运行到 `instances.expires_at`（创建时取“实例 TTL / 演练结束 / 授权窗口结束”最小值，授权窗口可能很长）；撤销只阻止新开局。

修复建议：撤销 handler 内查询 `InstancesByAuthorization` 并逐一 `destroy(..., "授权撤销强制销毁")`；或清扫器增加 revoked 分支（不能依赖 `closed_at IS NULL`）。补充审计事件。

### F-10（P1）权限矩阵：`score:read:all` 没有配套接口权限

位置：

- `backend/internal/api/api.go:122`：`GET /instances/{id}` 路由要求 `scene:read`，但 service 只允许 owner 或 `instance:manage:all`
- `backend/internal/api/api.go:136-137`：score/process 路由要求 `score:read:self`
- `backend/internal/auth/role.go:108-137`：auditor/observer 只有 `score:read:all`，没有 `instance:manage:all`；admin 只有 `score:read:all`，没有 `score:read:self`
- `frontend/src/App.tsx:129-137`：复盘页允许 `score:read:self` 或 `score:read:all`

触发条件：

- admin 打开 `/review/:instanceId`：实例可读（有 `instance:manage:all`），但 score/process 403。
- auditor/observer 打开复盘页：实例详情先 403。
- 只有 commander（同时有 `score:self`、`score:all`、`instance:manage:all`）完整可用。

修复建议：权限矩阵按“能力”而非“角色”对齐：

1. 增加 `RequireAny(score:read:self, score:read:all)`。
2. `score:read:all` 角色同时获得只读实例能力（或在 `loadAccessible` 中放行 `score:all`）。
3. 前端路由与后端能力保持同一张表；补角色×接口的权限测试。

### F-11（P2，已复现）场景包只认根路径 `scene.yaml`

复现命令：

```bash
cd /tmp/pkgtest
tar czf /tmp/dot-prefix.hyslpkg ./scene.yaml ./docs
cd /workspace/HAOYU-SECURITY-LAB-saep4jnu/backend
go run ./cmd/hysl inspect /tmp/dot-prefix.hyslpkg
# 输出：场景包缺少 scene.yaml
```

位置：`backend/internal/scene/package.go:138-152`。

根因：`name := filepath.ToSlash(header.Name)` 后严格比较 `name == ManifestFileName`；`./scene.yaml`、`pkg/scene.yaml` 都不匹配。`hysl pack` 生成的包正常，但用户手工 `tar` 很常见。

修复建议：清理 `./` 前缀；若所有条目都在同一个顶层目录下，允许去掉该目录后查找；同时保留绝对路径与 `..` 防护；多份 `scene.yaml` 时报错。

### F-12（P2）版本状态机前后端不一致，草稿可被“下线”卡死

位置：

- `backend/internal/store/scenes.go:288-318`（trial 只允许 uploaded/trial；gray 只允许 uploaded/trial/gray）
- `backend/internal/store/scenes.go:378-398`（deprecate 无任何状态守卫）
- `backend/internal/scene/publisher.go:133-143`（published 幂等；offline/deprecated 拒绝发布）
- `frontend/src/pages/Range.tsx:469`（gray 可试跑）、`477`（published 可灰度）、`487`（deprecated/offline 可上架）
- `frontend/src/pages/Studio.tsx:198-260`（同类按钮条件）

已确认的不一致：

1. 灰度版本点“试跑”：前端允许，后端 `MarkVersionTrial` 拒绝（只允许 uploaded/trial）。
2. 已发布版本点“灰度”：Range 允许，后端 `MarkVersionGray` 拒绝。
3. 已下线/已废弃版本点“上架”：前端允许，后端 `Publish` 拒绝。
4. 任意版本（包括 uploaded）点“下线”：后端成功置为 deprecated；该版本 `published_at` 为空，`Publish` 拒绝 deprecated，`Rollback` 又要求 `published_at` 非空，版本永久卡死。

修复建议：抽一份状态迁移表，前后端共用；`DeprecateVersion` 增加 `state IN ('published','gray')` 守卫；按钮按同一张表禁用；补状态机测试。

### F-13（P2）复盘页报告只读本地，归档号是前端伪造

位置：

- `frontend/src/pages/Review.tsx:86-87`：注释明确“确保 mock 适配层已接管”，随后 `loadReport` 只读本地
- `frontend/src/lib/report.ts:27-38`：本地优先，mock 次之
- `frontend/src/lib/analysis.ts:115-128`：`HYSL-AR-YYYYMMDD-NNN` 由实例 ID 推导
- `backend/internal/scoring/scoring.go:119`：服务端实际格式是 `HYSL-RPT-YYYYMMDD-NNNNN`

触发条件：负责人在另一台机器/另一个浏览器打开复盘页；或负责人导出报告。

现象：报告正文为空（或读到本机其他会话的缓存），导出的 HTML/PDF 带伪造归档号，与服务端归档不一致。

修复建议：复盘页必须 `GET /api/v1/instances/{id}/report`；展示服务端 `archiveNo`；导出调用 `/report/export` 与 `/report/export/{format}`；删除前端归档号生成与本地报告读取。

### F-14（P2）报告提交 actor 与读取 owner 不一致

位置：

- `backend/internal/instance/service.go:566-581`：`UpsertReport` 与 `AssignReportArchive` 使用 `actor.UserID`
- `backend/internal/instance/report.go:28-40`、`44-57`、`89-104`：读取固定用 `item.OwnerID`

触发条件：commander 或 admin 进入他人实例，通过 Console 报告弹窗提交报告（两者都有 `instance:manage:all`；commander 有 `report:submit`）。

结果：报告写入 `(instance, commander)`，页面随后读取 `(instance, owner)` 得到 404；报告在 UI 中“消失”，但数据库里存在一条孤立记录。

修复建议：当操作者不是 owner 且具备 `instance:manage:all` 时，报告 actor 使用 `item.OwnerID`；或明确限制仅 owner 可提交。读写必须使用同一 actor 规则。

### F-15（P2）提示功能绕过服务端

位置：

- `frontend/src/pages/Workbench.tsx:14-18`：硬编码 `HINTS`
- `frontend/src/pages/Workbench.tsx:75`、`145-151`：localStorage 读写
- 后端：`backend/internal/api/hints.go`、`backend/internal/instance/hints.go`，已实现接口与扣分
- 评分：`HintUsages` 来自服务端 `hint_usages`

触发条件：队员使用提示。

结果：

- 展示的提示文本来自固定数组，与当前场景 `objective.hints` 无关。
- 使用记录只存浏览器，清空 localStorage 即可反复“首次提示”。
- 服务端评分看不到提示使用，提示扣分恒为 0。
- 复盘页读本地记录，换浏览器就不一致。

修复建议：Workbench 调用 `GET /instances/{id}/hints` 获取服务端提示与已用状态；点击时 `POST /instances/{id}/hints`；前端只渲染服务端结果；移除 `HINTS` 常量与本地扣分。

### F-16（P2）“新建演练”没有前端入口

位置：

- 后端已有 `POST /api/v1/exercises`：`backend/internal/api/api.go:111`
- 前端没有调用；`frontend/src/lib/mock/index.ts:663` 只有 mock 路由
- `frontend/src/pages/SceneDetail.tsx:396` 只调用激活已有演练

触发条件：负责人签署授权书后，想在 UI 创建并激活演练。

结果：没有创建表单/入口，只能手工调 API；UI 只能激活后端已存在的演练。结合 F-10/F-17，管理端演练链路不完整。

修复建议：在 Console 或 SceneDetail 增加创建演练表单（授权书、编号、名称、起止时间），创建后自动刷新并允许激活；补 e2e。

### F-17（P2，需产品确认）管理员直接开局仍被参与人校验拦截

位置：

- `backend/internal/auth/role.go:117-131`：admin 已有 `instance:create`
- `backend/internal/instance/preflight.go:84-88`：参与人只按 `authz.Participants` 判断
- `backend/internal/instance/service.go:91-93`：创建同样拒绝
- `frontend/src/pages/Range.tsx`：管理端开局入口按 `instance:create` 展示

触发条件：管理员不在授权书参与人清单（通常是常态）。

结果：管理员预检显示“当前用户不在授权参与人清单内”，创建返回 403；“管理员直接开局”不可用。

说明：这可能是产品有意要求管理员也必须被授权。若如此，应更新 UI 文案并明确由负责人把管理员加入参与人；若产品要求管理员可越权开局，则后端需对 `instance:manage:all` 放行并写高风险审计。**先确认产品语义再改。**

### F-18（P2）运行时暴露与容器回收缺陷

18a 端口与网络隔离

- 位置：`backend/internal/runtime/docker.go:96`、`119`
- 现象：靶标端口以 `HostIp=0.0.0.0` 发布到宿主机所有网卡；`hysl-targets` 网络 `enable_icc=true`，不同实例容器可互通。
- 风险：绕过平台/Caddy 的鉴权直接访问靶标；跨用户横向移动。
- 建议：只绑 `127.0.0.1` 或专用内网地址，统一由反代鉴权；按演练/实例划分网络并关闭 ICC；补充网络策略测试。

18b 容器删除失败不重试

- 位置：`backend/internal/instance/service.go:306-313`；`backend/internal/store/instances.go:206-210`
- 现象：`rt.Remove` 失败只记录 “will retry on next sweep”，随后仍 `MarkDestroyed`；清扫器只查 `pending/provisioning/running/stopped`，destroyed 永远不会重试。
- 结果：容器/端口/磁盘资源永久泄漏。
- 建议：删除失败保持 `destroying` 并加入清扫重试；或记录 cleanup 队列表；只有删除成功才 `destroyed`。

### F-19（P3）用户名长度上限不一致

- 位置：`backend/internal/api/auth_handlers.go:113-115`（3–64）；`backend/internal/store/migrations/0001_init.sql:10`（3–32）；前端提示 3–32
- 触发：创建 33–64 字符用户名
- 现象：handler 校验通过，PostgreSQL CHECK 失败，返回 500 而不是 400
- 建议：统一为 32（或迁移放宽），并在 handler 返回明确校验错误

### F-20（P3）低优先级一致性

1. **报告四段未在服务端校验**：`instance/service.go:571-573` 只校验 `json.Valid`，`{}` 也能提交；FR-503 的四段约束只在部分前端逻辑里。建议服务端校验固定字段非空。
2. **归档序号重复消耗**：`store/scoring.go:114-123` 每次重提交先 `nextval`，即使 `archive_no` 已存在；注释称幂等，但序号会跳号。建议先条件更新，仅当 `archive_no IS NULL` 时取序号。
3. **上传副作用顺序**：`scene/publisher.go:56-78` 先落盘、再 `UpsertScene`，最后才校验 semver；被拒的旧版本仍会覆盖场景名称/摘要等元数据，并留下孤儿包。建议 semver 校验前置，或把元数据写入纳入事务并在失败时清理文件。
4. **公开目录包含灰度-only 场景**：`api/public.go:95-101` 在 `Live == nil` 时用 `Gray` 展示；结合 F-07，门户可能展示一个无法开局的场景。建议公开目录与“可开局”口径一致。

---

## 四、已核对但未发现问题的部分

- `GET /api/v1/users` 列表契约前后端一致：后端返回 `{users,total,page,pageSize,totalPages,roleLabels}`，前端读 `data.users`；单独看列表接口没有字段错位。
- 用户列表/创建/改角色/状态/重置密码的审计调用齐全（`user.create`、`user.role_update`、`user.status_update`、`user.password_reset`）。
- “至少保留一名启用管理员”“不能修改自己的角色/禁用自己”在后端有并发锁保护（`userAdminLock`）。
- `go build ./...`、`go vet ./...`、`go test ./...` 全部通过；但 `internal/api` 没有任何测试，这是本次多个契约问题未被发现的直接原因。
- 演练关闭/销毁后，实例会被 `ExpiredInstances` 的演练结束分支回收；问题仅在“撤销授权书”路径（F-09）。

---

## 五、优先级排序与分批结论

### 第一批：止血（P0 + 直接影响三项实测问题）

顺序建议：

1. **F-01**：先移除 404/5xx→mock 的自动降级，避免后续复现被 mock 数据或 mock 错误文案污染；这是排查其它问题的前提。
2. **F-02 + F-03**：用户创建/改角色/禁用启用的契约与方法一次对齐。
3. **F-04**：访问令牌按数据库校验；否则“禁用/改角色”即使接口修好仍不即时。
4. **F-05**：登录页已登录跳转。
5. **F-06 + F-07**：场景详情返回最新 manifest；开局列表按状态过滤；灰度-only 可解析。
6. **F-08**：flag 提交改为可纠正的 UPSERT。
7. **F-09**：撤销授权书立即销毁实例。
8. **F-10**：复盘相关权限用 `RequireAny` 对齐。

**是否可合并成一批：可以，但建议拆成三个独立 PR 便于回归：**

- PR-A：`F-01` + `F-06/F-07`（API 客户端与场景可用性）
- PR-B：`F-02/F-03/F-04/F-05`（用户、鉴权、登录路由）
- PR-C：`F-08/F-09/F-10`（实例、评分、权限）

三者之间没有代码依赖，但都属于“主流程必须正确”的同一稳定化批次，应一起验收。

### 第二批：模块补齐（P2）

优先：`F-13/F-14`（报告复盘链路）→ `F-11/F-12`（上传与版本状态）→ `F-15`（提示防绕过）→ `F-16/F-17`（演练创建/管理员开局，先确认产品）→ `F-18`（运行时隔离与回收）。

### 第三批：一致性/低风险（P3）

`F-19`、`F-20` 可合并为一个清理 PR。

### 总体判断

- 三个实测问题都不是单文件 bug：场景问题由“注册表只认 live/gray + 列表不筛状态 + 详情不返回草稿 manifest”叠加；用户管理由“创建响应错位 + 改角色/状态方法错位 + 访问令牌不刷新”叠加；F-01 会在部分 404/5xx 下掩盖错误或切 mock，放大排查难度。
- **F-01 建议最先修**，否则修好用户接口后，仍可能因为一次 404/5xx 让页面切到 mock 或显示 mock 错误，验收会反复“看起来没修好”。
- 第一批可以合并为一个稳定化批次，但建议按 PR-A/B/C 拆分提交；第二批按模块单独排期，不建议和第一批混在一起，避免回归面过大。
