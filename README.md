# 浩宇攻防实验室 · HAOYU SECURITY LAB

面向企业内部安全团队的授权攻防演练靶场：门户 + 靶场应用 + 态势大屏。以主流业务漏洞与主流漏洞复现为素材，覆盖 **漏洞复现（REPRO）/ 攻击链（CHAIN）/ 应急响应（IR）** 三类场景，K1–K10 知识域与 L1–L4 深度分级，全程留痕、可审计、可复盘。

> 本仓库当前为 **v0.5 架构与可运行骨架**：后端可启动、前端可构建、基础依赖可由 compose 拉起，核心业务链路（授权 → 开局 → 终端 → 关卡 → 评分 → 审计）已打通。完整架构说明见 [docs/architecture.md](docs/architecture.md)。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 后端 | Go 1.27.1、chi v5、pgx v5、gorilla/websocket、Cobra |
| 数据 | PostgreSQL 17（业务 + 审计哈希链）、Redis 7（票据 + 限流） |
| 运行时 | Docker Engine API（unix socket），场景容器 |
| 前端 | React 19、TypeScript、Vite 6、Tailwind CSS v4、ECharts、xterm.js |
| 部署 | 单机 systemd + Docker Compose（仅基础依赖）+ Caddy（TLS/反代） |

## 目录

```
backend/            Go 后端（hysl-server）与场景工具链（hysl）
frontend/           门户 / 控制台 / 大屏 / 工作室 / 审计
scenes/             场景包示例（scene.yaml + 靶标镜像参考）
deploy/             compose、systemd、Caddy、离线导入与升级脚本、配置模板
docs/architecture.md 架构设计（选型、模块、数据模型、API、部署、规范）
```

## 本地启动

前置：Go 1.27.1、Node.js 24.13.0、Docker（用于 compose 与靶标实例，可暂时缺省）。

```bash
# 1. 基础依赖（PostgreSQL 17 + Redis 7）
docker compose -f deploy/docker-compose.yml up -d

# 2. 构建后端二进制与前端静态资源
make build

# 3. 数据库迁移（服务启动时也会自动执行）
make migrate

# 4. 导入示例场景 + 已签署授权书 + 进行中演练
make demo

# 5. 启动平台（默认 :8080）
make run
```

另开终端启动前端开发服务器（已配置 `/api`、`/ws` 代理）：

```bash
make web-dev        # http://127.0.0.1:5173
```

或直接访问后端端口查看公开门户：`http://127.0.0.1:8080/api/v1/public/portal`。

### 演示账号

`deploy/config.dev.yaml` 中 `bootstrap.dev_seed: true` 时会创建（**仅本地环境**）：

| 账号 | 口令 | 角色 |
| --- | --- | --- |
| `admin` | `Hysl@Admin2026` | 靶场管理员 |
| `commander1` | `Hysl@Dev2026` | 演练负责人 |
| `trainee1` / `trainee2` | `Hysl@Dev2026` | 演练队员 |
| `auditor1` | `Hysl@Dev2026` | 合规审计员 |
| `observer1` | `Hysl@Dev2026` | 观察者 |

> 生产环境必须设置 `bootstrap.dev_seed: false`，并通过环境变量注入管理员初始口令。

### 没有 Docker 时

```bash
HYSL_RUNTIME_DRIVER=disabled ./bin/hysl-server serve -config deploy/config.dev.yaml
```

控制面、授权、评分、审计、大屏均可用；创建实例会返回 `HYSL-INST-5003`（运行时不可用），不会写入脏数据。`/readyz` 会明确报告 `runtime: unavailable`。

## 场景包工作流

```bash
# 校验元数据（K1–K10 / L1–L4 / REPRO|CHAIN|IR / semver / 禁止行为 / 自测项）
./bin/hysl validate scenes/demo-web-rce

# 打包为离线可导入的 .hyslpkg（内容哈希命名）
./bin/hysl pack scenes/demo-web-rce -o dist/demo-web-rce.hyslpkg

# 查看清单与校验和
./bin/hysl inspect dist/demo-web-rce.hyslpkg

# 上传 → 灰度 20% → 上架（上架零停机，不重启进程）
./bin/hysl publish dist/demo-web-rce.hyslpkg \
  --server http://127.0.0.1:8080 --token "$TOKEN" --gray 20 --publish
```

流程：创建场景包 → 定义靶标 → 声明元数据 → 自测 → 沙箱试跑 → 评审 → 灰度上架 → 迭代下线。版本 semver 只增不减；灰度按用户稳定分桶。

通过 API 上架即时生效（内存快照原子替换）；若绕过 API 直接改库（如 CLI `seed-demo`），注册表会在 30 秒内兜底热加载。

## 生产部署（单机）

```bash
# 1. 目标机准备用户与目录
sudo useradd --system --home /opt/hysl --shell /usr/sbin/nologin hysl
sudo install -d -m 0755 /opt/hysl/releases /opt/hysl/web /etc/hysl
sudo install -d -m 0750 -o hysl -g hysl /var/lib/hysl /var/log/hysl

# 2. 离线镜像与二进制
deploy/scripts/load-images.sh deploy/dist/offline          # 目标机
sudo install -m 0755 bin/hysl-server /opt/hysl/releases/<版本>/hysl-server
sudo ln -sfn /opt/hysl/releases/<版本> /opt/hysl/current
sudo cp -r frontend/dist/* /opt/hysl/web/

# 3. 配置与密钥
sudo cp deploy/config.prod.yaml /etc/hysl/config.yaml
sudo cp deploy/hysl.env.example /etc/hysl/hysl.env
sudo chmod 0600 /etc/hysl/hysl.env   # 填入数据库口令、JWT 密钥、管理员口令

# 4. 运行时网络与 systemd
deploy/scripts/init-runtime.sh
sudo cp deploy/systemd/hysl-server.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now hysl-server

# 5. 反向代理（TLS + WS + SPA）
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

健康检查：`curl http://127.0.0.1:8080/readyz`。

### 升级（停服 ≤5 分钟）

```bash
sudo deploy/scripts/upgrade.sh ./hysl-server-<新版本>
```

脚本会预置版本目录、执行幂等迁移、重启服务、轮询 `/readyz`，失败自动回滚到上一版本。场景包更新走热加载，不占用该窗口。

### 离线交付

联网机器执行 `deploy/scripts/offline-bundle.sh`，产物在 `dist/offline/`（镜像 tar.gz、场景包、`SHA256SUMS`、`manifest.txt`），目标机用 `load-images.sh` 导入，全过程不访问外部镜像仓库。

## 常用命令

```bash
make help          # 查看全部目标
make test          # Go 单测（评分公式/权限矩阵/场景包）
make lint          # go vet + tsc --noEmit
make backend       # 仅构建 hysl-server 与 hysl
make web           # 仅构建前端
make compose-up    # 拉起 PostgreSQL / Redis
make demo          # 导入演示数据
```

## 安全与合规要点

- **授权即边界**：开局校验授权书状态、时间窗、参与人、目标网段覆盖；未签署不可开局，到期强制销毁且无续期接口。
- **审计只读**：`audit_logs` 仅追加，数据库触发器阻断 `UPDATE/DELETE/TRUNCATE`；`prev_hash → hash` 链式可校验；管理员同样只读。
- **职责分离**：管理员负责平台与场景上架，不参与授权签署与演练指挥；审计员只读。
- **密钥管理**：JWT 密钥与数据库口令只通过 `/etc/hysl/hysl.env`（0600）注入，启动时校验长度并拒绝生产默认值。
- **靶标隔离**：实例仅加入 `hysl-targets` 桥接网络，按场景声明的网段纳管，实例销毁时强制删除容器与匿名卷。

## API

统一响应信封：`{"code":"HYSL-OK","message":"ok","data":{…},"requestId":"…"}`；错误码分段 `HYSL-AUTH/AUTHZ/SCENE/INST/EXER/SCORE/SYS`。完整端点表、WebSocket 协议与权限矩阵见 [docs/architecture.md](docs/architecture.md#5-api-约定)。

## 当前状态与后续

- 已实现：认证与五角色 RBAC、授权书与合规守卫、演练生命周期、场景注册表热加载与灰度、实例状态机、双通道终端、关卡与评分、审计哈希链、态势大屏、场景工具链、离线部署与升级脚本。
- 待联调/待产品确认：真实 Docker 环境下的实例编排与终端链路复核、跳板机镜像、过程录屏留存策略、镜像签名与 SBOM、跨演练能力画像。
