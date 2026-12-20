# 浩宇攻防实验室 · HAOYU SECURITY LAB

面向企业内部安全团队的授权攻防演练靶场：门户 + 靶场应用 + 态势大屏。以主流业务漏洞与主流漏洞复现为素材，覆盖 **漏洞复现（REPRO）/ 攻击链（CHAIN）/ 应急响应（IR）** 三类场景，K1–K10 知识域与 L1–L4 深度分级，全程留痕、可审计、可复盘。

> 本仓库当前为 **V1.0 核心闭环**：登录与五角色 RBAC、场景注册/灰度/回滚、授权书与开局预检、实例生命周期、双通道终端、评分复盘与报告归档（HTML/PDF）均已打通。完整架构说明见 [docs/architecture.md](docs/architecture.md)。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 后端 | Go 1.27.1、chi v5、pgx v5、gorilla/websocket、Cobra |
| 数据 | PostgreSQL 17（业务 + 审计哈希链）、Redis 7（票据 + 限流） |
| 运行时 | Docker Engine API（可配置 endpoint，默认 compose 内 dind），场景容器 |
| 前端 | React 19、TypeScript、Vite 6、Tailwind CSS v4、ECharts、xterm.js |
| 部署 | 单机 Docker Compose 一套编排（hysl-server / PostgreSQL / Redis / Caddy / DinD），多阶段镜像构建 |

## 目录

```
backend/            Go 后端（hysl-server）与场景工具链（hysl）
frontend/           门户 / 控制台 / 大屏 / 工作室 / 审计
scenes/             场景包示例（scene.yaml + 靶标镜像参考）
deploy/             compose（server/pg/redis/caddy/dind）、多阶段镜像、部署/更新/重置脚本、配置模板
docs/architecture.md 架构设计（选型、模块、数据模型、API、部署、规范）
```

## 本地启动

前置：Go 1.27.1、Node.js 24.13.0、Docker（用于 compose 与靶标实例，可暂时缺省）。

```bash
# 1. 基础依赖（PostgreSQL 17 + Redis 7；本地开发只起这两个服务并暴露到回环）
HYSL_PG_PASSWORD=hysl_dev_pass docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml up -d postgres redis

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
>
> 临时服务器部署默认创建 `admin`、`commander1`、`trainee1`、`auditor1`、`observer1` 五个账号，口令随机生成并写入命名卷 `hysl-etc` 的 `/etc/hysl/initial-admin.txt`。`SEED_DEMO=1` 只额外增加演示账号与示例数据，不改变这批基础账号。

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

流程：创建场景包 → 定义靶标 → 声明元数据 → 自测 → 沙箱试跑 → 评审 → 灰度上架 → 迭代下线。版本 semver 只增不减；灰度按用户稳定分桶。上架后如需退回旧版本，可对已下架的历史版本执行 `POST /api/v1/scenes/versions/{id}/rollback`（工作室页面同样提供「回滚」按钮），流量原子切换、无需重启。

通过 API 上架即时生效（内存快照原子替换）；若绕过 API 直接改库（如 CLI `seed-demo`），注册表会在 30 秒内兜底热加载。

## Ubuntu Server 24.04 一键部署（完全容器化 / DinD）

从裸机到可访问只需三步：安装 Docker → 拉源码 → `docker compose up -d --build`。平台、PostgreSQL、Redis、Caddy 与 DinD 全部由一套 compose 编排，**不再依赖宿主机 systemd 单元，也不使用宿主机 Docker 守护进程承载靶标**。

| 脚本 | 作用 |
| --- | --- |
| `deploy/bootstrap.sh` | 只装 Docker Engine + Compose 插件 + git（以及 curl/openssl/jq 等脚本依赖） |
| `deploy/deploy.sh` | 拉 `main` → 多阶段构建镜像 → `docker compose up -d` → 健康检查 → 初始账号校验 |
| `deploy/update.sh` | 拉最新 `main` → 新标签重建 → 滚动重建 → 健康检查，失败回滚上一镜像 |
| `deploy/reset.sh` | 删除 compose 容器/卷/网络/内层镜像与平台镜像 |

### 前置条件

- Ubuntu Server 24.04 LTS（x86_64 / aarch64），具备 root 或 sudo 权限。
- 服务器可访问 GitHub、Docker 官方源与 Docker Hub（构建镜像与拉取基础镜像）；受限网络请先配置 HTTP 代理或改用私有镜像源。
- 默认不需要域名：部署后直接访问 `http://<服务器IP>/`，大屏为 `http://<服务器IP>/screen`，只放通 80 即可。
- 如需域名 + 自动 HTTPS：准备 `lab.haoyu888.com`（主站，可选 `screen.haoyu888.com` 大屏）的 A 记录指向本机公网 IP，并放通 80、443。
- 私有仓库需在服务器上自行准备 Git 凭据；脚本不会保存任何凭据。

### 1. 获取脚本

```bash
sudo apt-get update && sudo apt-get install -y git
sudo git clone --depth 1 https://github.com/YINHN/HAOYU-SECURITY-LAB.git /opt/hysl-deploy
cd /opt/hysl-deploy
```

### 2. 初始化系统

```bash
sudo deploy/bootstrap.sh
```

只安装 Docker Engine、Compose 插件、buildx 与 git；不安装 Go、Node.js、Caddy，也不注册 `hysl-server` 服务。

### 3. 一键部署

```bash
# 默认：无域名，IP 直连 http://<服务器IP>/ 与大屏 /screen，不申请证书
sudo deploy/deploy.sh

# 可选：启用域名 + 自动 HTTPS（两个域名）
sudo env LAB_DOMAIN=lab.example.com SCREEN_DOMAIN=screen.example.com deploy/deploy.sh

# 可选：只启用主域名，大屏继续走主站 /screen
sudo env LAB_DOMAIN=lab.example.com deploy/deploy.sh

# 显式关闭域名（与默认一致；若误传 TLS_MODE，会提示并强制 off）
sudo env ENABLE_DOMAINS=0 deploy/deploy.sh

# 有域名但只需要 HTTP（例如证书暂时无法签发）
sudo env LAB_DOMAIN=lab.example.com TLS_MODE=off deploy/deploy.sh
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LAB_DOMAIN` | 空 | 主站域名（门户 / 登录 / 工作台 / 复盘）；填了才启用域名模式 |
| `SCREEN_DOMAIN` | 空 | 可选的大屏域名，根路径自动进入 `/screen`；不填时大屏走主站 `/screen` |
| `ENABLE_DOMAINS` | 自动 | 不填时：有域名则为 `1`，无域名则为 `0`；显式 `0` 强制只走 IP |
| `TLS_MODE` | 域名模式 `auto` | 域名模式默认自动 HTTPS；无域名模式强制 `off`，其它值会被忽略并提示 |
| `HYSL_ADMIN_USER` | `admin` | 管理员用户名 |
| `HYSL_ADMIN_PASSWORD` | 随机生成 | 管理员口令（≥10 位，仅首次初始化生效） |
| `SEED_DEMO` | `0` | `1` 时增加额外演示账号与示例数据 |
| `BUILD_TARGETS` | `0` | `1` 时部署/更新后只构建缺失的靶标镜像，失败不阻断平台 |
| `BUILD_PULL` | `0` | `1` 时构建平台镜像拉取最新基础镜像 |
| `HYSL_TARGET_PORT_START/END` | `20000` / `20199` | dind 发布到宿主机的靶标端口段 |
| `HYSL_REPO_URL` | 本仓库 GitHub 地址 | 源码来源；私有仓库请先配置凭据 |

部署脚本会完成：拉取 `main` → 生成/复用 `/opt/hysl/state/compose.env` → 多阶段构建 `hysl/hysl-server` 与 `hysl/hysl-caddy` → `docker compose up -d` 启动 PostgreSQL 17、Redis 7、dind、hysl-server、Caddy → 健康检查 → 验证五类初始账号 → 生成入口自检。

### 一键启动（Windows / Linux）

仓库根目录提供 `start.sh`（Linux）与 `start.cmd`（Windows），默认无域名、IP 直连，适合本机或单机快速起栈。

Linux：

```bash
chmod +x start.sh
sudo ./start.sh
# 也可以直接 ./start.sh，脚本会自动用 sudo 重新执行
```

- 先检查 Docker Engine、Compose v2；缺失时提示执行 `deploy/bootstrap.sh`，并给出 apt 安装命令。
- daemon 未运行时尝试 `systemctl start docker` 并等待。
- 首次生成 `deploy/compose.env`（0600，随机 PostgreSQL 与管理员口令），已存在则沿用、不覆盖。
- 起栈逻辑薄封装 `deploy/deploy.sh`，不重复实现构建、迁移、账号与健康检查。
- 成功后打印 `http://localhost/` 与 `http://localhost/screen`，并再次提示保存初始账号凭据。

Windows：

- 需要 Docker Desktop + WSL2 后端，并切换到 Linux containers；dind 以特权容器运行，需要给 Docker Desktop 足够内存。
- 双击 `start.cmd`，或在 cmd 中执行；脚本会检查 Docker Desktop 是否运行，未运行则尝试启动并等待最多 240 秒。
- 首次生成 `deploy/compose.env`，随后执行 `docker compose -f deploy/docker-compose.yml --env-file deploy/compose.env up -d --build`。
- 自动执行 `git config core.autocrlf false`，并把 `deploy` 下已变成 CRLF 的 `*.sh` 转为 LF；仓库 `.gitattributes` 固定 `*.sh` 使用 LF，避免容器内出现 `/bin/sh^M`。
- 宿主机 80/443 必须空闲；首次构建会拉取基础镜像，耗时取决于网络。

两个脚本重复执行都是幂等的；初始账号凭据会打印到控制台，并保存在命名卷 `hysl-etc:/etc/hysl/initial-admin.txt`（0600），请立即保存并改密。失败时按提示查看 `docker compose ps` 与 `docker logs hysl-server`。

### 4. 访问与初始账号

| 入口 | 默认（无域名） | 启用域名后 |
| --- | --- | --- |
| 主站 | `http://<服务器IP>/` | `https://<LAB_DOMAIN>/` |
| 大屏 | `http://<服务器IP>/screen` | 优先 `https://<SCREEN_DOMAIN>/`；未配置时为主站 `/screen` |
| IP 兜底 | `http://<服务器IP>/` | `http://<服务器IP>/`（域名证书未就绪时仍可用） |

首次部署会为五类角色各创建一个账号，每个账号使用独立随机口令：

| 用户名 | 角色 |
| --- | --- |
| `admin` | 靶场管理员 |
| `commander1` | 演练负责人 |
| `trainee1` | 演练队员 |
| `auditor1` | 合规审计员 |
| `observer1` | 观察者 |

- 管理员口令可用 `HYSL_ADMIN_PASSWORD`（≥10 位）指定，其余账号随机生成。
- 部署脚本会打印全部账号与口令；文件位于命名卷 `hysl-etc` 的 `/etc/hysl/initial-admin.txt`（0600）。
- 服务启动时创建尚不存在的初始账号；已存在的账号不会被覆盖，重复部署安全。

```bash
docker run --rm -v hysl-etc:/etc/hysl --entrypoint cat alpine:3.20 /etc/hysl/initial-admin.txt
# 或
docker exec hysl-server cat /etc/hysl/initial-admin.txt
```

#### 修改账号口令

登录取得令牌后调用改密接口（改密会撤销其它刷新令牌）：

```bash
TOKEN=$(curl -fsS "http://127.0.0.1:8080/api/v1/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"username":"trainee1","password":"<初始口令>"}' | jq -r '.data.token.accessToken')

curl -fsS -X POST "http://127.0.0.1:8080/api/v1/auth/password" \
  -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' \
  -d '{"oldPassword":"<初始口令>","newPassword":"<至少10位的新口令>"}'
```

#### 追加其它账号

五个基础账号已默认创建；如需更多队员/负责人，管理员登录后调用 `POST /api/v1/users`：

```bash
curl -fsS -X POST "http://127.0.0.1:8080/api/v1/users" \
  -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' \
  -d '{"username":"trainee2","displayName":"演练队员·李四","role":"trainee","password":"<至少10位>"}'
```

角色可选：`trainee`、`commander`、`auditor`、`observer`、`admin`。

#### 额外演示数据（可选）

```bash
sudo env SEED_DEMO=1 deploy/deploy.sh
```

只额外增加演示账号 `trainee2`（口令 `Hysl@Dev2026`）并导入示例场景、授权书与演练，**不改变五类基础账号**；仅限临时/演示环境。

### 5. compose 拓扑、端口与卷

```
浏览器 ── 80/443 ──> caddy ── hysl-edge ──> hysl-server ── hysl-backend ──> postgres / redis
                                              │
                                              └── hysl-runtime ──> dind（tcp://dind:2375）
                                                                       └──> 内层靶标容器（hysl-targets）
```

| 服务 | 端口 | 说明 |
| --- | --- | --- |
| `caddy` | `80`、`443`、`443/udp` | 默认 IP 直连；启用域名后自动 HTTPS、大屏域名、WS 反代、SPA 静态资源 |
| `hysl-server` | `127.0.0.1:8080` | API、WebSocket、健康检查；公网只经 Caddy |
| `dind` | `20000-20199` | 靶标端口段；平台在段内分配，dind 统一发布到宿主机 |
| `postgres` / `redis` | 仅内网 | 不发布端口，只加入 `hysl-backend` |

| 命名卷 | 容器内路径 | 用途 |
| --- | --- | --- |
| `hysl-etc` | `/etc/hysl` | `config.yaml`、`hysl.env`、`initial-admin.txt` |
| `hysl-data` | `/var/lib/hysl` | `packages` / `reports` / `recordings` / `backup` |
| `hysl-pgdata` | PostgreSQL 数据目录 | 业务与审计数据 |
| `hysl-redis` | `/data` | 票据与限流 |
| `hysl-dind` | `/var/lib/docker` | 内层镜像与靶标容器 |
| `hysl-caddy-data` / `hysl-caddy-config` | `/data` / `/config` | 证书、ACME 账户与 Caddy 配置 |

宿主机只保留源码与 compose 变量：

| 路径 | 用途 |
| --- | --- |
| `/opt/hysl/src` | 源码（`git` 工作区，跟踪 `main`） |
| `/opt/hysl/state/compose.env` | 数据库口令、域名、端口段、镜像标签，0600 |

### 6. 更新与回滚

```bash
sudo deploy/update.sh                # 拉最新 main、按新提交打标签重建、滚动重建、健康检查
sudo env FORCE=1 deploy/update.sh    # 无新提交也强制重建
```

- 构建失败：不切换镜像，旧容器继续运行。
- 启动或健康检查失败：自动把 `HYSL_SERVER_IMAGE` / `HYSL_CADDY_IMAGE` 指回上一标签并重新 `up -d`。
- 历史镜像默认保留 5 个（`RELEASE_KEEP` 可调）。
- 数据库迁移随新版本启动自动执行；回滚只回退镜像，不回滚已应用的迁移，涉及破坏性变更时需先备份。

彻底清空重装：

```bash
sudo deploy/reset.sh                       # 只打印将删除的内容
sudo deploy/reset.sh --yes                 # 执行，需输入 RESET 二次确认
sudo deploy/reset.sh --yes --keep-targets  # 保留 dind 卷与内层靶标镜像
```

数据库、平台数据与靶标实例数据会被清空且不可恢复；细节见 [deploy/DEPLOY.md](deploy/DEPLOY.md)。

### 7. 运维命令

```bash
docker compose -p hysl --env-file /opt/hysl/state/compose.env -f /opt/hysl/src/deploy/docker-compose.yml ps
docker logs -f hysl-server
docker logs -f hysl-caddy
docker logs -f hysl-dind
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz    # 数据库 / Redis / 容器运行时明细
docker exec hysl-dind docker ps --filter name=hysl-
sudo deploy/scripts/backup.sh
```

### 8. TLS 与证书

- 默认无域名模式：`TLS_MODE=off`，只提供 `http://<服务器IP>/`，不申请证书，也不会因为站点地址为空导致 Caddy 启动失败。
- 填了 `LAB_DOMAIN`（或显式 `ENABLE_DOMAINS=1`）后进入域名模式，Caddy 自动申请、续期证书并持久化到 `hysl-caddy-data` 卷。
- 首次签发要求 80/443 可达且域名已解析到本机；证书就绪前可通过 `http://<服务器IP>/` 兜底。
- 域名模式可显式 `TLS_MODE=off` 只服务 HTTP；无域名模式下传入其它 `TLS_MODE` 会被忽略并打印提示。
- 域名 HTTP 入口 301 跳转 HTTPS，IP 入口保持 HTTP。
- `HYSL_ACME_EMAIL` 可选，用于 ACME 账户邮箱。

### 9. 靶标镜像（构建与离线导入都走 dind）

平台启动不依赖靶标镜像，但创建实例时运行时会按 `scene.yaml` 的 `targets[].image` 在 dind 内启动容器；**内层缺少镜像时，实例一定「编排失败」**。

```bash
# 部署/更新时自动补齐缺失镜像（写入 dind，失败不阻断平台）
sudo env BUILD_TARGETS=1 deploy/deploy.sh
sudo env BUILD_TARGETS=1 deploy/update.sh

# 手动构建（上下文从宿主机流式发送到 dind，默认 PULL=never）
sudo deploy/build-targets.sh
sudo deploy/build-targets.sh --missing
sudo deploy/build-targets.sh --scene web-sqli
sudo deploy/build-targets.sh --list

# 离线导入到 dind 内层（联网机先执行 scenes/images/export-images.sh）
sudo deploy/build-targets.sh --load /root/offline-targets
sudo deploy/scripts/load-images.sh --dind /root/offline-targets
```

- 镜像名与标签来自 `scenes/images/images.txt`，并与 `scene.yaml` 交叉校验。
- 构建与导入通过 `docker exec -i hysl-dind docker ...` 完成，不写宿主机 Docker。
- 基础镜像（`python:3.12-slim`、`php:8.3-*`、`mysql:8.4`、`alpine:3.20`）也必须先 `docker load` 进 dind，离线构建才能成功。
- 平台管理端「靶标镜像」页面的构建/导入接口同样通过 `HYSL_DOCKER_HOST` 访问 dind。

### 10. DinD 安全边界与资源建议

- `dind` 使用 `privileged: true`，等价于宿主机 root 能力；它是本方案唯一的高权限容器。请确保宿主机只运行受信工作负载，不要把 dind 的 2375 端口发布到公网或宿主机回环之外。
- dind 只加入 `hysl-runtime` 网络（与 Caddy、PostgreSQL、Redis 隔离）；靶标容器只加入 dind 内层的 `hysl-targets` 桥接网络，无法直接访问 compose 内网。
- 平台以非 root 用户（uid 10001）运行，根文件系统只读，仅挂载 `hysl-etc` 与 `hysl-data` 两个卷，`cap_drop: ALL`。
- 建议资源：4–8 vCPU、16 GB 内存起步；`HYSL_DIND_CPUS`（默认 4）与 `HYSL_DIND_MEMORY`（默认 8g）限制内层构建与靶标总量；靶标端口段默认 200 个，每个发布端口会占用一个 docker-proxy 进程，实例规模更大时按需调大并同步调整宿主机资源。
- 备份 `hysl-etc`、`hysl-data` 与 `hysl-pgdata` 三个卷即可恢复业务；`compose.env` 中的数据库口令必须与卷一起备份。
- 私有仓库凭据由操作者自行配置，脚本不会写入或回显凭据。

### 11. 离线交付

联网机器执行 `deploy/scripts/offline-bundle.sh`（`WITH_TARGET_BASE=1` 可附带靶标构建基础镜像），产物在 `dist/offline/`（镜像 tar.gz、场景包、`SHA256SUMS`、`manifest.txt`）。目标机：

```bash
# 平台与构建基础镜像 → 宿主机 Docker
sudo deploy/scripts/load-images.sh dist/offline
# 靶标与基础镜像 → dind 内层
sudo deploy/scripts/load-images.sh --dind dist/offline
sudo deploy/build-targets.sh --load dist/offline-targets
```

全过程可完全不访问外部镜像仓库。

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

## 评分与报告归档

- 评分口径：`关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分`；过程分内部权重 5:3:2（操作密度 / 双通道覆盖 / 时效）。
- 禁止行为违规由演练负责人记录，按次进入扣分；评分封存后拒绝任何成绩变更。
- 首次提交报告即分配归档编号 `HYSL-RPT-<YYYYMMDD>-<五位序号>`；导出接口生成 HTML 与 PDF 双份文件，PDF 内嵌中文字体子集，离线可读；报告内容带 SHA-256 指纹，重复导出可校验一致。
- 报告正文按 FR-503 四段组织：目标与授权范围 / 过程与攻击路径 / 证据与影响 / 加固与复测建议；前端「报告与归档」面板支持下载 HTML/PDF，「记录违规」仅对演练负责人可见。

## 安全与合规要点

- **授权即边界**：开局前预检演练时间窗、授权书状态、授权时间窗、参与人、全部靶标网段与禁止行为声明，六项结果逐条展示；创建实例时服务端再次校验，前端无法绕过；未签署不可开局，到期强制销毁且无续期接口。
- **审计只读**：`audit_logs` 仅追加，数据库触发器阻断 `UPDATE/DELETE/TRUNCATE`；`prev_hash → hash` 链式可校验；管理员同样只读。
- **职责分离**：管理员负责平台与场景上架，不参与授权签署与演练指挥；审计员只读。
- **密钥管理**：JWT 密钥与数据库口令只通过命名卷 `hysl-etc` 中的 `/etc/hysl/hysl.env`（0600）注入，启动时校验长度并拒绝生产默认值。
- **靶标隔离**：实例仅加入 dind 内层的 `hysl-targets` 桥接网络，按场景声明的网段纳管，实例销毁时强制删除容器与匿名卷；靶标与 compose 控制面网络隔离。

## API

统一响应信封：`{"code":"HYSL-OK","message":"ok","data":{…},"requestId":"…"}`；错误码分段 `HYSL-AUTH/AUTHZ/SCENE/INST/EXER/SCORE/SYS`。完整端点表、WebSocket 协议与权限矩阵见 [docs/architecture.md](docs/architecture.md#5-api-约定)。

## 当前状态与后续

- 已实现（V1.0）：认证与五角色 RBAC；场景注册、解析校验、灰度、上架、回滚；授权书创建/签署/撤销、开局前六项预检、到期强制销毁；实例创建/启动/停止/回收与标签化；浏览器终端（一次性票据 + `docker exec`）与跳板机凭证双通道；关卡、过程分、违规扣分、报告复核与封存；报告归档编号与 HTML/PDF 双份导出；审计哈希链、态势大屏、场景工具链、完全容器化（DinD）部署与升级脚本。
- 待目标机联调：真实 DinD 环境下的实例编排、靶标端口发布与终端链路复核、跳板机 SSH 镜像、过程录屏留存策略。
- 待产品确认：报告归档与过程记录留存年限、镜像签名与 SBOM、禁止行为文案对齐策略、跨演练能力画像。
