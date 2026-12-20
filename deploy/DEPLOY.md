# 浩宇攻防实验室 · 部署说明（容器化 / DinD）

本仓库采用**一套 Docker Compose 编排**运行全部组件：`hysl-server`、PostgreSQL、Redis、Caddy 与 Docker-in-Docker（dind）。宿主机只负责运行 Docker Engine，不再安装 Go、Node.js、Caddy，也不再注册 `hysl-server` systemd 单元。靶标容器、靶标镜像构建、镜像导入与 `exec` 终端全部走 compose 内的 dind 内层 daemon。

## 包内容

| 文件 | 说明 |
| --- | --- |
| `docker-compose.yml` | 完整编排：caddy / hysl-server / hysl-init / postgres / redis / dind，含网络、卷、健康检查与资源限制 |
| `docker/Dockerfile` | 多阶段构建：前端 `web` → 后端 `server-build` → `server` 运行镜像；`caddy` 目标内嵌前端 dist |
| `docker/hysl-init.sh` | 首次启动生成 `/etc/hysl/config.yaml`、`hysl.env` 与五类初始账号 |
| `docker/hysl-entrypoint.sh` | 加载 `/etc/hysl/hysl.env` 后启动服务或执行子命令（migrate / seed-demo） |
| `docker/caddy-entrypoint.sh` | 按域名/TLS 变量生成 Caddyfile；默认 IP 直连，启用域名后自动 HTTPS、WS 反代 |
| `bootstrap.sh` | 只安装 Docker Engine + Compose 插件 + git 与基础工具 |
| `../start.sh` / `../start.cmd` | 仓库根一键启动：环境检查、生成 `deploy/compose.env`、起栈并等待健康检查 |
| `deploy.sh` | 一键部署：拉源码 → 生成 compose 变量 → 构建镜像 → `up -d` → 健康检查 |
| `update.sh` | 拉最新 `main` → 新标签重建 → 滚动重建 → 健康检查，失败回滚上一镜像 |
| `reset.sh` | 清空容器、卷、网络、内层镜像与平台镜像 |
| `build-targets.sh` | 按 `scenes/images/images.txt` 在 dind 内构建或离线导入靶标镜像 |
| `scripts/load-images.sh` | 离线镜像导入（宿主机 Docker 或 `--dind` 内层） |
| `scripts/offline-bundle.sh` | 联网机器导出平台/基础镜像、场景包与校验和 |
| `scripts/backup.sh` | 通过容器执行数据库、存储与审计链头备份 |
| `lib/common.sh` | 脚本共用的 compose、密钥、健康检查与 dind 函数（被 source，不单独执行） |

## 前置条件

- Ubuntu Server 24.04 LTS（x86_64 / aarch64），root 或 sudo。
- 服务器可访问 GitHub、Docker 官方源与 Docker Hub；受限网络请先配置代理或私有 registry。
- 默认无需域名：部署后直接访问 `http://<服务器IP>/`，大屏 `http://<服务器IP>/screen`，只需放通 80。
- 可选域名：`lab.haoyu888.com`（主站）与 `screen.haoyu888.com`（大屏）A 记录指向本机，80/443 放通；只填 `LAB_DOMAIN` 时大屏走主站 `/screen`。
- 私有仓库需自行准备 Git 凭据；脚本不保存凭据。
- 建议 4–8 vCPU、16 GB 内存起步；dind 默认限制 4 CPU / 8 GB。

## 拓扑

```
浏览器
  │ 80/443
  ▼
caddy（默认 IP 直连；可选自动 HTTPS、大屏域名、WS 反代、SPA）
  │ hysl-edge
  ▼
hysl-server（Go API + WS + 实例编排）
  │ hysl-backend                     │ hysl-runtime
  ├── postgres（仅内网）              ▼
  └── redis（仅内网）            dind（privileged，独立卷/资源限制）
                                     └── 内层 hysl-targets 网络
                                         └── 靶标容器（端口段发布到宿主机）
```

### 服务与端口

| 服务 | 宿主端口 | 说明 |
| --- | --- | --- |
| `caddy` | `80/tcp`、`443/tcp`、`443/udp` | 唯一公网入口 |
| `hysl-server` | `127.0.0.1:8080` | 健康检查与运维；公网只经 Caddy |
| `dind` | `${HYSL_TARGET_BIND}:20000-20199` | 靶标端口段，平台在段内分配，dind 统一发布；默认只绑 `127.0.0.1` |
| `postgres` | 不发布 | 仅 `hysl-backend` |
| `redis` | 不发布 | 仅 `hysl-backend` |

### 靶标端口发布范围（`HYSL_TARGET_BIND`）

靶标容器自身没有鉴权，能直连靶标端口就等于绕过平台终端与过程录制。端口段的发布地址由 `HYSL_TARGET_BIND` 控制：

| 场景 | 取值 | 说明 |
| --- | --- | --- |
| 本机评估（浏览器与 Docker 同机） | `127.0.0.1` | 仅本机可直连靶标，compose 默认值 |
| 服务器部署（浏览器在其它机器） | `0.0.0.0` | 靶标端口对宿主机所有网卡开放，建议配合安全组/防火墙限制来源 |

- `deploy.sh` / `start.sh` 在未显式设置时按服务器场景取 `0.0.0.0`，并在日志中告警；要收紧就在执行时显式指定：`HYSL_TARGET_BIND=127.0.0.1 sudo ./deploy.sh`。
- `start.cmd` 生成的 `deploy\compose.env` 默认 `HYSL_TARGET_BIND=127.0.0.1`；需要局域网其它机器访问靶标时改为 `0.0.0.0` 后重跑。
- 收紧为 `127.0.0.1` 后，浏览器必须与平台同机才能直连靶标；否则请改用平台内的终端通道。

### 命名卷

| 卷 | 容器内路径 | 用途 |
| --- | --- | --- |
| `hysl-etc` | `/etc/hysl` | `config.yaml`、`hysl.env`、`initial-admin.txt` |
| `hysl-data` | `/var/lib/hysl` | `packages` / `reports` / `recordings` / `backup` |
| `hysl-pgdata` | `/var/lib/postgresql/data` | 业务、评分与审计链 |
| `hysl-redis` | `/data` | 终端/实时票据与限流 |
| `hysl-dind` | `/var/lib/docker` | 内层镜像、靶标容器与匿名卷 |
| `hysl-caddy-data` | `/data` | 证书、ACME 账户 |
| `hysl-caddy-config` | `/config` | Caddy 运行时配置 |

宿主机仅保留：

| 路径 | 用途 |
| --- | --- |
| `/opt/hysl/src` | 源码（跟踪 `main`） |
| `/opt/hysl/state/compose.env` | 数据库口令、域名、端口段、镜像标签（0600） |

## 首次部署

```bash
sudo apt-get update && sudo apt-get install -y git
sudo git clone --depth 1 https://github.com/YINHN/HAOYU-SECURITY-LAB.git /opt/hysl-deploy
cd /opt/hysl-deploy

# 1. 安装 Docker Engine + Compose + git
sudo deploy/bootstrap.sh

# 2. 一键部署（默认无域名：IP 直连门户与大屏，不申请证书）
sudo deploy/deploy.sh

# 可选：首次登录前准备靶标镜像（否则创建实例会编排失败）
sudo env BUILD_TARGETS=1 deploy/deploy.sh
```

常见变体：

```bash
# 启用域名 + 自动 HTTPS（主站 + 独立大屏）
sudo env LAB_DOMAIN=lab.example.com SCREEN_DOMAIN=screen.example.com deploy/deploy.sh
# 只启用主域名，大屏走主站 /screen
sudo env LAB_DOMAIN=lab.example.com deploy/deploy.sh
# 显式关闭域名（与默认一致）
sudo env ENABLE_DOMAINS=0 deploy/deploy.sh
# 有域名但只走 HTTP
sudo env LAB_DOMAIN=lab.example.com TLS_MODE=off deploy/deploy.sh
# 指定管理员初始口令
sudo env HYSL_ADMIN_PASSWORD='<至少10位>' deploy/deploy.sh
# 额外演示数据（仅临时环境）
sudo env SEED_DEMO=1 deploy/deploy.sh
```

`deploy.sh` 的执行步骤：

1. 拉取 `main` 到 `/opt/hysl/src`。
2. 生成/复用 `/opt/hysl/state/compose.env`（数据库口令只生成一次）。
3. 以当前提交为标签构建 `hysl/hysl-server:<sha>` 与 `hysl/hysl-caddy:<sha>`。
4. `docker compose up -d`：先运行 `hysl-init` 初始化 `/etc/hysl`，再启动 postgres/redis/dind，最后启动 server 与 caddy。
5. 轮询 `http://127.0.0.1:8080/healthz`，验证五类账号登录，执行入口自检。

站点模式规则：

- 不填 `LAB_DOMAIN` / `SCREEN_DOMAIN`：自动 `ENABLE_DOMAINS=0`、`TLS_MODE=off`，只生成 IP 直连站点 `http://<IP>/` 与 `http://<IP>/screen`。
- 填了 `LAB_DOMAIN`：自动进入域名模式，TLS 默认 `auto`；`SCREEN_DOMAIN` 可选，不填时大屏走主站 `/screen`。
- 显式 `ENABLE_DOMAINS=1` 但未填域名：沿用旧版默认域名 `lab.haoyu888.com` / `screen.haoyu888.com`。
- 无域名模式会强制 `TLS_MODE=off`；若显式传了 `auto` 等值，脚本会打印提示并忽略，避免 Caddy 生成空站点地址。
- 已存在的 `compose.env` 中写定的站点配置优先于“未填写”的默认值；老部署重跑 `deploy.sh` 或 `update.sh` 不会被自动切到无域名模式。要切换模式，显式传 `ENABLE_DOMAINS` / `LAB_DOMAIN` 后重新执行 `deploy.sh`。

## 一键启动（Windows / Linux）

仓库根的 `start.sh` / `start.cmd` 面向本机或单机快速起栈，默认 IP 直连、无域名。

Linux：

```bash
chmod +x start.sh
sudo ./start.sh
```

- 检查 Docker Engine 与 Compose v2；缺失时提示 `deploy/bootstrap.sh` 和 apt 安装命令；daemon 未运行会尝试 `systemctl start docker`。
- 首次生成仓库内 `deploy/compose.env`（0600，随机 PostgreSQL/管理员口令），已存在则沿用。
- 构建、迁移、初始账号、健康检查全部交给 `deploy/deploy.sh`，本脚本只做环境检查与结果展示。

Windows：

- 前置：Docker Desktop + WSL2 后端 + Linux containers；dind 是特权容器，建议给 Docker Desktop 至少 8 GB 内存。
- 双击 `start.cmd` 或 cmd 执行；Docker Desktop 未运行会自动启动并等待最多 240 秒。
- 生成 `deploy/compose.env` 后执行 `docker compose -f deploy/docker-compose.yml --env-file deploy/compose.env up -d --build`。
- 脚本会设置 `git config core.autocrlf false` 并把 `deploy/**/*.sh` 转为 LF；仓库 `.gitattributes` 固定 shell 脚本 LF，避免容器内 `/bin/sh^M`。
- 80/443 必须未被 IIS、nginx、其它 Docker 容器等占用。

两个入口都幂等：重复执行不会覆盖已有 `compose.env`。成功后打印 `http://localhost/`、`http://localhost/screen`，初始账号凭据同时保存在命名卷 `hysl-etc:/etc/hysl/initial-admin.txt`（0600）。失败时检查 `docker compose ps` 与 `docker logs hysl-server`。

## 初始账号

首次启动会创建五类角色账号，口令独立随机：

| 用户名 | 角色 |
| --- | --- |
| `admin` | 靶场管理员 |
| `commander1` | 演练负责人 |
| `trainee1` | 演练队员 |
| `auditor1` | 合规审计员 |
| `observer1` | 观察者 |

查看凭据：

```bash
docker exec hysl-server cat /etc/hysl/initial-admin.txt
```

- `HYSL_ADMIN_PASSWORD` 只影响首次创建管理员；已存在的账号不会被覆盖。
- 凭据文件每次 `up` 会重写为当前 `hysl.env` 中的口令；若账号早已存在且改过密，以实际口令为准。
- 登录后请立即调用 `POST /api/v1/auth/password` 改密。

## 配置项

compose 变量位于 `/opt/hysl/state/compose.env`（0600），容器内运行配置位于命名卷 `hysl-etc`。通过仓库根 `start.sh` / `start.cmd` 启动时，配置位于 `deploy/compose.env`（0600，已加入 `.gitignore` 与 `.dockerignore`），`deploy.sh`/`update.sh` 会自动复用。

| 变量 | 位置 | 说明 |
| --- | --- | --- |
| `HYSL_PG_PASSWORD` | compose.env | PostgreSQL 口令，首次部署生成；必须与卷一起备份 |
| `LAB_DOMAIN` / `SCREEN_DOMAIN` | compose.env | 可选站点域名；`SCREEN_DOMAIN` 不填时大屏走主站 `/screen` |
| `ENABLE_DOMAINS` / `TLS_MODE` | compose.env | 不填时按是否提供域名自动判断；无域名模式强制 `TLS_MODE=off` |
| `HYSL_SITE_URL` / `HYSL_PUBLIC_HOST` | compose.env | 写入 `HYSL_HTTP_PUBLIC_BASE_URL` 与靶标访问地址主机；无域名时为服务器 IP |
| `HYSL_TARGET_PORT_START/END` | compose.env | 靶标端口段，必须与 dind `ports` 一致 |
| `HYSL_TARGET_BIND` | compose.env | 靶标端口段发布地址：`127.0.0.1`（默认，仅本机可直连）或 `0.0.0.0`（所有网卡） |
| `HYSL_SCENE_MAX_PACKAGE_BYTES` | `/etc/hysl/hysl.env` | 场景包上传大小上限（压缩后），默认 512MB |
| `HYSL_SCENE_MAX_UNCOMPRESSED_BYTES` | `/etc/hysl/hysl.env` | 场景包解压后总大小上限，默认 2GB；超限直接拒绝 |
| `HYSL_SCENE_MAX_PACKAGE_FILES` | `/etc/hysl/hysl.env` | 场景包内文件数上限，默认 20000 |
| `HYSL_DIND_CPUS` / `HYSL_DIND_MEMORY` | 环境变量 | dind 资源限制，默认 4 / 8g |
| `HYSL_DOCKER_HOST` | `/etc/hysl/hysl.env` | 平台连接的 Docker endpoint，默认 `tcp://dind:2375` |
| `HYSL_RUNTIME_PORT_RANGE_START/END` | `/etc/hysl/hysl.env` | 运行时端口分配范围，默认 20000-20199 |
| `HYSL_AUTH_JWT_SECRET` | `/etc/hysl/hysl.env` | JWT 密钥，首次生成，0600 |

`HYSL_RUNTIME_DOCKER_HOST` 是配置文件的完整键；`HYSL_DOCKER_HOST` 是部署脚本使用的短别名。两者同时存在时以 `HYSL_RUNTIME_DOCKER_HOST` 为准。

修改 `config.yaml` 或 `hysl.env` 后重启服务：

```bash
docker restart hysl-server
```

## 靶标镜像

平台自身启动不依赖靶标镜像；创建实例时，运行时会在 dind 内按 `scene.yaml` 的 `targets[].image` 启动容器。**内层缺少镜像时实例一定编排失败**。

### 在线构建

```bash
sudo deploy/build-targets.sh              # 全部
sudo deploy/build-targets.sh --missing    # 只构建缺失
sudo deploy/build-targets.sh --scene web-sqli
sudo deploy/build-targets.sh --list
```

脚本把宿主机上的构建上下文打成 tar 流，通过 `docker exec -i hysl-dind docker build -` 发给内层 daemon；镜像只存在于 `hysl-dind` 卷。默认 `PULL=never`，基础镜像需预先导入。

### 离线导入

联网机器：

```bash
scenes/images/export-images.sh            # 靶标镜像 → dist/offline-targets
deploy/scripts/offline-bundle.sh          # 平台/基础镜像 → dist/offline
WITH_TARGET_BASE=1 deploy/scripts/offline-bundle.sh  # 附带靶标构建基础镜像
```

目标机：

```bash
# 平台与构建基础镜像 → 宿主机 Docker
sudo deploy/scripts/load-images.sh dist/offline

# 靶标镜像与靶标基础镜像 → dind 内层
sudo deploy/scripts/load-images.sh --dind dist/offline-targets
sudo deploy/build-targets.sh --load /root/offline-targets
```

校验：

```bash
docker exec hysl-dind docker images 'hysl/target-*'
sudo deploy/build-targets.sh --list
```

> 完全离线时，`docker compose build` 仍需要 Go module 缓存与 npm 依赖。请在联网机器上先 `docker compose build`，用 `docker save hysl/hysl-server:<sha> hysl/hysl-caddy:<sha>` 导出平台镜像，目标机 `docker load` 后直接 `docker compose up -d`；或预置 Go module / npm 缓存后再离线构建。

### 常见失败原因

1. **镜像缺失**：`docker exec hysl-dind docker image inspect <镜像>`；确认 `images.txt` 与 `scene.yaml` 完全一致。
2. **基础镜像缺失**：离线构建时 `python:3.12-slim`、`php:8.3-*`、`mysql:8.4`、`alpine:3.20` 必须已导入 dind。
3. **`hysl-targets` 网络缺失**：平台启动时会自动创建；若 dind 启动失败会导致创建失败，先检查 `docker logs hysl-dind`。
4. **端口段耗尽/冲突**：查看 `docker compose ... ps` 与 `docker port hysl-dind`；扩大 `HYSL_TARGET_PORT_START/END` 后重建 dind 与 server。
5. **真实原因**：`docker logs hysl-server | grep -i provision`，再 `docker exec hysl-dind docker logs <靶标容器>`。

## 更新、回滚与重装

```bash
sudo deploy/update.sh                # 拉 main、新标签重建、滚动重建、健康检查
sudo env FORCE=1 deploy/update.sh    # 无新提交也强制重建
```

- 构建失败：不修改运行中的镜像，旧容器继续服务。
- 启动/健康检查失败：把镜像标签回退到上一版本并重新 `up -d`，然后再次健康检查。
- 迁移随新版本启动执行；回滚只回退镜像，不回滚数据库迁移。破坏性变更前请先备份。
- 默认保留最近 5 个镜像标签（`RELEASE_KEEP`）。

```bash
sudo deploy/reset.sh                       # 预览
sudo deploy/reset.sh --yes                 # 执行，输入 RESET 确认
sudo deploy/reset.sh --yes --keep-targets  # 保留 dind 卷与内层靶标镜像
```

## 备份

```bash
sudo deploy/scripts/backup.sh
```

通过容器完成：`pg_dump` → `hysl-data:/var/lib/hysl/backup`，同时打包 `packages`、`reports`、`recordings`，记录审计链头哈希，并清理 14 天前备份。

需要异地保存时导出卷：

```bash
docker run --rm -v hysl-data:/data -v "$PWD":/backup alpine:3.20 \
  tar -czf /backup/hysl-data-$(date +%F).tar.gz -C /data .
docker run --rm -v hysl-etc:/data -v "$PWD":/backup alpine:3.20 \
  tar -czf /backup/hysl-etc-$(date +%F).tar.gz -C /data .
```

## 运维与排查

```bash
docker compose -p hysl --env-file /opt/hysl/state/compose.env -f /opt/hysl/src/deploy/docker-compose.yml ps
docker logs -f hysl-server
docker logs -f hysl-caddy
docker logs -f hysl-dind
docker logs hysl-init                 # 初始化与初始账号输出
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz
docker exec hysl-server cat /etc/hysl/hysl.env
docker exec hysl-dind docker info
```

| 现象 | 排查 |
| --- | --- |
| `hysl-server` 未启动 | `docker logs hysl-init` 看配置生成；`docker logs hysl-server` 看 DSN/Redis/dind |
| `/readyz` 中 runtime 不可用 | `docker logs hysl-dind`，确认 2375 未被防火墙拦截 |
| 创建实例失败「镜像未就绪」 | 按上文构建/导入靶标镜像到 dind |
| 靶标打不开 | 确认访问 `http://<域名或IP>:<端口>`，端口在 20000-20199 且已放通 |
| 证书未签发 | 域名 A 记录、80/443 放通；`docker logs hysl-caddy` |
| 80/443 被占用 | `ss -ltnp | grep -E ':80|:443'`，停止冲突服务后 `docker restart hysl-caddy` |
| 初始化失败 | 检查 `HYSL_PG_PASSWORD` 是否在 compose.env；`hysl-init` 需要写 `hysl-etc`/`hysl-data` |
| 修改了域名不生效 | 重新执行 `deploy/deploy.sh`（会刷新 compose.env 并重建 Caddy 配置） |

## 从旧版 systemd 部署迁移

旧版使用宿主机 systemd、`/opt/hysl/current`、`/etc/hysl`、`/var/lib/hysl` 与 `hysl_hysl-pgdata` 卷；新版全部改为命名卷。迁移步骤：

1. **备份旧数据**（在旧版仍可运行时）：
   ```bash
   sudo -u postgres pg_dump -Fc hysl > /root/hysl-old.dump   # 或使用旧 DSN
   sudo tar -czf /root/hysl-old-data.tar.gz -C /var/lib/hysl packages reports recordings
   sudo cp /etc/hysl/hysl.env /root/hysl-old.env
   ```
2. **停用旧服务**：
   ```bash
   sudo systemctl disable --now hysl-server caddy
   sudo rm -f /etc/systemd/system/hysl-server.service
   sudo systemctl daemon-reload
   ```
3. **部署新版**：
   ```bash
   cd /opt/hysl-deploy && sudo deploy/deploy.sh
   ```
4. **恢复数据库**：新版首次启动已建表，直接恢复会冲突；推荐先 `reset` 或使用空库，再导入：
   ```bash
   docker exec -i hysl-postgres pg_restore -U hysl -d hysl --clean --if-exists < /root/hysl-old.dump
   docker restart hysl-server
   ```
   若旧库包含新版迁移未覆盖的对象，请先在测试环境验证。
5. **恢复文件**：把旧 `/var/lib/hysl` 内容复制进 `hysl-data` 卷：
   ```bash
   docker run --rm -i -v hysl-data:/data alpine:3.20 \
     tar -xzf - -C /data < /root/hysl-old-data.tar.gz
   docker restart hysl-server
   ```
6. **账号**：账号数据随数据库恢复，口令保持旧值；新版 `initial-admin.txt` 只是用新生成的环境变量重写，**不会覆盖已存在账号**。用旧口令登录即可。
7. 确认无误后，再删除旧目录 `/opt/hysl/current`、`/opt/hysl/releases` 与旧 systemd 配置。

## 安全边界与资源建议

- **dind 是本方案唯一的高权限组件**（`privileged: true`）。不要发布 2375 端口到公网；只允许受信容器加入 `hysl-backend`。
- dind 只加入 `hysl-runtime` 网络（不对 Caddy、PostgreSQL、Redis 暴露 2375）；靶标容器只在内层 `hysl-targets`，无法直接访问 compose 控制面。
- `hysl-server` 以 uid 10001 运行、根文件系统只读、`cap_drop: ALL`，只挂载两个数据卷。
- 建议资源：4–8 vCPU / 16 GB 起；`HYSL_DIND_CPUS=4`、`HYSL_DIND_MEMORY=8g` 限制内层；靶标端口段每个端口对应一个 docker-proxy，规模扩大时同步增加宿主机资源。
- 数据库口令、JWT 密钥、账号口令均在本机生成，脚本不包含任何密钥；私有仓库凭据由操作者自行配置。
- 定期备份 `hysl-etc`、`hysl-data`、`hysl-pgdata`；`compose.env` 必须与卷一起备份，否则数据库口令无法恢复。
