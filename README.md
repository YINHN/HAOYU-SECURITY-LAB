# 浩宇攻防实验室 · HAOYU SECURITY LAB

面向企业内部安全团队的授权攻防演练靶场：门户 + 靶场应用 + 态势大屏。以主流业务漏洞与主流漏洞复现为素材，覆盖 **漏洞复现（REPRO）/ 攻击链（CHAIN）/ 应急响应（IR）** 三类场景，K1–K10 知识域与 L1–L4 深度分级，全程留痕、可审计、可复盘。

> 本仓库当前为 **V1.0 核心闭环**：登录与五角色 RBAC、场景注册/灰度/回滚、授权书与开局预检、实例生命周期、双通道终端、评分复盘与报告归档（HTML/PDF）均已打通。完整架构说明见 [docs/architecture.md](docs/architecture.md)。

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
>
> 临时服务器部署默认创建 `admin`、`commander1`、`trainee1`、`auditor1`、`observer1` 五个账号，口令随机生成并写入 `/etc/hysl/initial-admin.txt`。`SEED_DEMO=1` 只额外增加演示账号与示例数据，不改变这批基础账号。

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

## Ubuntu Server 24.04 临时服务器一键部署

面向临时服务器：从 GitHub 拉取 `main` 源码，在目标机完成构建、启动与反向代理。三个脚本均幂等、带错误检查，**不包含任何密钥或 token**（密钥在首次部署时本机生成）。

| 脚本 | 作用 |
| --- | --- |
| `deploy/bootstrap.sh` | 初始化系统：Docker Engine + Compose 插件、git、构建工具、Caddy、Go 1.27.1、Node.js 24.13.0 |
| `deploy/deploy.sh` | 一键部署：拉源码 → 构建后端/前端 → 启动 PostgreSQL/Redis → 迁移 → systemd → Caddy |
| `deploy/update.sh` | 拉最新 `main` → 重新构建 → 迁移 → 原子切换 → 重启 → 健康检查，失败自动回滚 |

### 前置条件

- Ubuntu Server 24.04 LTS（x86_64 / aarch64），具备 root 或 sudo 权限。
- 服务器可访问 GitHub、Docker 官方源、go.dev、nodejs.org；受限网络请先配置 HTTP 代理或改用备用镜像。
- 域名已生效：`lab.haoyu888.com`（主站）与 `screen.haoyu888.com`（大屏）的 A 记录指向本机公网 IP，安全组/防火墙放通 80、443。
- 临时服务器没有域名时，可只用 IP + 80 端口访问（见下文 `ENABLE_DOMAINS=0`）。
- 私有仓库需在服务器上自行准备 Git 凭据（SSH key 或 credential helper）；脚本不会保存任何凭据。

### 1. 获取脚本

```bash
sudo apt-get update && sudo apt-get install -y git
sudo git clone --depth 1 https://github.com/YINHN/HAOYU-SECURITY-LAB.git /opt/hysl-deploy
cd /opt/hysl-deploy
```

已手动 clone 过也可直接 `cd` 到仓库目录执行后续脚本。

### 2. 初始化系统

```bash
sudo deploy/bootstrap.sh
```

安装并固定：Docker Engine + Compose 插件、git、build-essential、Caddy、Go 1.27.1、Node.js 24.13.0。重复执行会检测版本并跳过已安装部分。

### 3. 一键部署

```bash
# 默认：主站 https://lab.haoyu888.com，大屏 https://screen.haoyu888.com，自动申请证书
sudo deploy/deploy.sh

# 域名不同
sudo env LAB_DOMAIN=lab.example.com SCREEN_DOMAIN=screen.example.com deploy/deploy.sh

# 临时服务器没有域名：仅 IP + 80 端口，不申请证书
sudo env ENABLE_DOMAINS=0 deploy/deploy.sh

# 有域名但只需要 HTTP（例如证书暂时无法签发）
sudo env TLS_MODE=off deploy/deploy.sh
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LAB_DOMAIN` | `lab.haoyu888.com` | 主站域名（门户 / 登录 / 工作台 / 复盘） |
| `SCREEN_DOMAIN` | `screen.haoyu888.com` | 态势大屏域名，根路径自动进入 `/screen` |
| `ENABLE_DOMAINS` | `1` | `0` 表示不使用域名，仅 IP + 80 端口 |
| `TLS_MODE` | `auto` | `auto` 自动 HTTPS；`off` 域名走 HTTP，不申请证书 |
| `HYSL_ADMIN_USER` | `admin` | 管理员用户名 |
| `HYSL_ADMIN_PASSWORD` | 随机生成 | 管理员口令（≥10 位）；其余角色口令自动随机 |
| `SEED_DEMO` | `0` | `1` 时增加额外演示账号与示例数据，不影响基础账号 |
| `BUILD_TARGETS` | `0` | `1` 时部署/更新后只构建缺失的靶标镜像，失败不阻断平台 |
| `HYSL_REPO_URL` | 本仓库 GitHub 地址 | 源码来源；私有仓库请先配置凭据 |

部署脚本会完成：拉取 `main` → 构建 `hysl-server`/`hysl` 与前端静态文件 → 启动 PostgreSQL 17 与 Redis 7 → 执行迁移 → 切换 `current` 软链 → 注册并启动 `hysl-server` → 生成 `/etc/caddy/Caddyfile` 并重载 Caddy。

### 4. 访问

| 入口 | 地址 | 说明 |
| --- | --- | --- |
| 主站 | `https://lab.haoyu888.com/` | 门户、登录、控制台、工作台、复盘 |
| 大屏 | `https://screen.haoyu888.com/` | 自动跳转 `/screen`；与主站不同源，需在该域名单独登录 |
| IP 兜底 | `http://<服务器IP>/` | 无域名或证书尚未就绪时使用 |

首次部署会为五类角色各创建一个账号，每个账号使用独立随机口令：

| 用户名 | 角色 |
| --- | --- |
| `admin` | 靶场管理员 |
| `commander1` | 演练负责人 |
| `trainee1` | 演练队员 |
| `auditor1` | 合规审计员 |
| `observer1` | 观察者 |

- 管理员口令可用 `HYSL_ADMIN_PASSWORD`（≥10 位）指定，其余账号随机生成。
- 部署脚本会在终端打印全部账号与口令，并写入 `/etc/hysl/initial-admin.txt`（0600）。
- 服务启动时创建尚不存在的初始账号；已存在的账号不会被覆盖，重复部署安全。

```bash
sudo cat /etc/hysl/initial-admin.txt   # 0600；登录后立即改密并删除该文件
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
# 追加演练队员
curl -fsS -X POST "http://127.0.0.1:8080/api/v1/users" \
  -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' \
  -d '{"username":"trainee2","displayName":"演练队员·李四","role":"trainee","password":"<至少10位>"}'
```

角色可选：`trainee`（演练队员）、`commander`（演练负责人）、`auditor`（合规审计员）、`observer`（观察者）、`admin`（靶场管理员）。新账号可直接在登录页使用。

#### 额外演示数据（可选）

`SEED_DEMO=1` 只增加额外演示账号与示例数据，不影响上述五类基础账号：

```bash
sudo env SEED_DEMO=1 deploy/deploy.sh
```

会额外创建演示账号 `trainee2`（口令 `Hysl@Dev2026`），并导入示例场景、授权书与演练。**仅限临时/演示环境**；正式环境保持默认关闭。

### 5. 目录与配置

| 路径 | 用途 |
| --- | --- |
| `/opt/hysl/src` | 源码（`git` 工作区，跟踪 `main`） |
| `/opt/hysl/releases/<时间戳>` | 每次构建的不可变产物（二进制 + `web/`） |
| `/opt/hysl/current` | 指向当前版本的软链，原子切换 |
| `/etc/hysl/config.yaml` | 运行配置（来自 `deploy/config.prod.yaml`） |
| `/etc/hysl/hysl.env` | systemd 读取的密钥与运行参数，0600 |
| `/etc/hysl/compose.env` | Compose 使用的数据库口令，0600 |
| `/etc/hysl/initial-admin.txt` | 五类角色初始账号口令，0600 |
| `/var/lib/hysl` | 场景包、报告、备份 |
| `/var/log/hysl` | Caddy 访问日志 |

### 6. 更新与回滚

```bash
sudo deploy/update.sh                # 拉最新 main、重建、迁移、切换、重启、健康检查
sudo env FORCE=1 deploy/update.sh    # 无新提交也强制重建
```

任何阶段失败都不会切换流量；重启或健康检查失败会自动切回上一版本并重启。历史版本默认保留 5 个（`RELEASE_KEEP` 可调）。

彻底清空重装：

```bash
sudo deploy/reset.sh                  # 只打印将删除的内容
sudo deploy/reset.sh --yes            # 执行，需输入 RESET 二次确认
sudo deploy/reset.sh --yes --keep-targets  # 保留靶标镜像
```

数据库与靶标实例数据会被清空，且不可恢复；细节见 [deploy/DEPLOY.md](deploy/DEPLOY.md)。

### 7. 运维命令

```bash
systemctl status hysl-server caddy
journalctl -u hysl-server -f
journalctl -u caddy -f
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz    # 数据库 / Redis / 容器运行时明细
docker ps --filter name=hysl-
sudo deploy/scripts/backup.sh
```

### 8. TLS 与证书

- 域名模式使用 Caddy 自动 HTTPS：证书申请、续期、存储均由 Caddy 管理，脚本不写死任何证书路径。
- 首次签发要求 80/443 可达且域名已解析到本机；证书就绪前可通过 `http://<服务器IP>/` 兜底访问。
- `TLS_MODE=off` 只服务 HTTP；`ENABLE_DOMAINS=0` 完全不申请证书。
- 域名 HTTP 入口会 301 跳转到 HTTPS，IP 入口保持 HTTP。

### 9. 靶标镜像

平台自身启动不依赖靶标镜像，但创建实例时运行时会按 `scene.yaml` 的 `targets[].image` 启动容器；**目标机缺少镜像时，实例一定「编排失败」**。同机重新部署镜像仍在，无需重建；换服务器或清理过 Docker 后才需要构建/导入。

```bash
# 部署/更新时自动补齐缺失镜像（只构建缺失项，失败不阻断平台）
sudo env BUILD_TARGETS=1 deploy/deploy.sh
sudo env BUILD_TARGETS=1 deploy/update.sh

# 手动构建（默认 PULL=never，需先导入基础镜像）
sudo deploy/build-targets.sh
sudo deploy/build-targets.sh --missing
sudo deploy/build-targets.sh --scene web-sqli
sudo deploy/build-targets.sh --list

# 离线导入（联网机先执行 scenes/images/export-images.sh）
sudo deploy/build-targets.sh --load /root/offline-targets
```

脚本按 `scenes/images/images.txt` 构建场景声明的镜像名与固定标签，并用 `docker image inspect` 校验、输出成功/失败清单与镜像 ID。镜像缺失、`hysl-targets` 网络、Docker socket 权限、端口占用的完整排查见 [deploy/DEPLOY.md](deploy/DEPLOY.md)。

靶标容器只会加入 `hysl-targets` 桥接网络，与平台进程隔离。

### 10. 安全说明

- 脚本不含任何口令、token 或证书；JWT 密钥、数据库口令、五类初始账号口令均在首次部署时用 `openssl` 生成并写入 0600 文件。
- `hysl-server` 以系统用户 `hysl` 运行，systemd 单元启用 `ProtectSystem=strict`、只读 `/opt/hysl` 与 `/etc/hysl`。
- 私有仓库凭据由操作者自行配置，脚本不会写入或回显凭据。

## 生产部署（单机，手工/离线）

```bash
# 1. 目标机准备用户与目录
sudo useradd --system --home /opt/hysl --shell /usr/sbin/nologin hysl
sudo install -d -m 0755 /opt/hysl/releases /etc/hysl
sudo install -d -m 0750 -o hysl -g hysl /var/lib/hysl /var/log/hysl

# 2. 离线镜像与二进制
deploy/scripts/load-images.sh deploy/dist/offline          # 目标机
sudo install -d -m 0755 /opt/hysl/releases/<版本>/web
sudo install -m 0755 bin/hysl-server /opt/hysl/releases/<版本>/hysl-server
sudo cp -r frontend/dist/* /opt/hysl/releases/<版本>/web/
sudo ln -sfn /opt/hysl/releases/<版本> /opt/hysl/current

# 3. 配置与密钥
sudo cp deploy/config.prod.yaml /etc/hysl/config.yaml
sudo cp deploy/hysl.env.example /etc/hysl/hysl.env
sudo chmod 0600 /etc/hysl/hysl.env   # 填入数据库口令、JWT 密钥、管理员口令

# 4. 运行时网络与 systemd
deploy/scripts/init-runtime.sh
sudo cp deploy/systemd/hysl-server.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now hysl-server

# 5. 反向代理（TLS + WS + SPA + 大屏域名 + IP 兜底）
# 推荐直接执行 deploy/deploy.sh 自动生成；手工部署可参考 deploy/Caddyfile
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

健康检查：`curl http://127.0.0.1:8080/readyz`。

### 升级（停服 ≤5 分钟）

源码部署使用 `sudo deploy/update.sh`（自动拉取 main、构建、回滚）；离线二进制升级使用：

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

## 评分与报告归档

- 评分口径：`关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分`；过程分内部权重 5:3:2（操作密度 / 双通道覆盖 / 时效）。
- 禁止行为违规由演练负责人记录，按次进入扣分；评分封存后拒绝任何成绩变更。
- 首次提交报告即分配归档编号 `HYSL-RPT-<YYYYMMDD>-<五位序号>`；导出接口生成 HTML 与 PDF 双份文件，PDF 内嵌中文字体子集，离线可读；报告内容带 SHA-256 指纹，重复导出可校验一致。
- 报告正文按 FR-503 四段组织：目标与授权范围 / 过程与攻击路径 / 证据与影响 / 加固与复测建议；前端「报告与归档」面板支持下载 HTML/PDF，「记录违规」仅对演练负责人可见。

## 安全与合规要点

- **授权即边界**：开局前预检演练时间窗、授权书状态、授权时间窗、参与人、全部靶标网段与禁止行为声明，六项结果逐条展示；创建实例时服务端再次校验，前端无法绕过；未签署不可开局，到期强制销毁且无续期接口。
- **审计只读**：`audit_logs` 仅追加，数据库触发器阻断 `UPDATE/DELETE/TRUNCATE`；`prev_hash → hash` 链式可校验；管理员同样只读。
- **职责分离**：管理员负责平台与场景上架，不参与授权签署与演练指挥；审计员只读。
- **密钥管理**：JWT 密钥与数据库口令只通过 `/etc/hysl/hysl.env`（0600）注入，启动时校验长度并拒绝生产默认值。
- **靶标隔离**：实例仅加入 `hysl-targets` 桥接网络，按场景声明的网段纳管，实例销毁时强制删除容器与匿名卷。

## API

统一响应信封：`{"code":"HYSL-OK","message":"ok","data":{…},"requestId":"…"}`；错误码分段 `HYSL-AUTH/AUTHZ/SCENE/INST/EXER/SCORE/SYS`。完整端点表、WebSocket 协议与权限矩阵见 [docs/architecture.md](docs/architecture.md#5-api-约定)。

## 当前状态与后续

- 已实现（V1.0）：认证与五角色 RBAC；场景注册、解析校验、灰度、上架、回滚；授权书创建/签署/撤销、开局前六项预检、到期强制销毁；实例创建/启动/停止/回收与标签化；浏览器终端（一次性票据 + `docker exec`）与跳板机凭证双通道；关卡、过程分、违规扣分、报告复核与封存；报告归档编号与 HTML/PDF 双份导出；审计哈希链、态势大屏、场景工具链、离线部署与升级脚本。
- 待目标机联调：真实 Docker 环境下的实例编排与终端链路复核、跳板机 SSH 镜像、过程录屏留存策略。
- 待产品确认：报告归档与过程记录留存年限、镜像签名与 SBOM、禁止行为文案对齐策略、跨演练能力画像。
