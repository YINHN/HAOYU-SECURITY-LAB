# 浩宇攻防实验室 · 部署脚本包说明

本包用于 Ubuntu Server 24.04 LTS 临时服务器：从 GitHub 拉取 `main` 源码，完成构建、启动、反向代理、靶标镜像准备与后续更新。脚本幂等、带错误检查，**不包含任何密钥或 token**（密钥与初始口令在首次部署时本机生成）。

## 包内容

| 文件 | 说明 |
| --- | --- |
| `bootstrap.sh` | 初始化系统：Docker Engine + Compose 插件、git、构建工具、Caddy、Go 1.27.1、Node.js 24.13.0 |
| `deploy.sh` | 一键部署：拉源码 → 构建后端/前端 → 起 PostgreSQL/Redis → 迁移 → systemd → Caddy |
| `update.sh` | 拉最新 `main` → 重建 → 迁移 → 原子切换 → 重启 → 健康检查，失败自动回滚 |
| `build-targets.sh` | 构建或离线导入靶标镜像，校验场景声明的镜像名与标签 |
| `reset.sh` | 清空本机部署（容器/卷/网络/目录），默认只预览，需 `--yes` + `RESET` 确认 |
| `lib/common.sh` | 脚本共用的构建、密钥、Compose、Caddy 与健康检查函数（被 source，不单独执行） |
| `Caddyfile` | 入口参考示例（主站 + 大屏 + IP 兜底）；实际配置由 `deploy.sh` 按域名参数生成 |
| `DEPLOY.md` | 本说明 |

## 前置条件

- Ubuntu Server 24.04 LTS（x86_64 / aarch64），具备 root 或 sudo 权限。
- 默认域名已解析到本机公网 IP：`lab.haoyu888.com`（主站）、`screen.haoyu888.com`（大屏）；安全组/防火墙放通 80、443。
- 服务器可访问 GitHub、Docker 官方源、go.dev、nodejs.org；受限网络请先配置 HTTP 代理。
- 私有仓库需在服务器上自行准备 Git 凭据（SSH key 或 credential helper），脚本不会保存凭据。

## 从裸机到可访问：执行顺序

```bash
# 1. 将本包上传/解压到服务器，例如 /root/hysl-deploy
cd /root/hysl-deploy
chmod +x bootstrap.sh deploy.sh update.sh build-targets.sh   # zip 已保留可执行位时可跳过

# 2. 初始化系统（安装 Docker、Caddy、Go、Node.js 等，可重复执行）
sudo ./bootstrap.sh

# 3. 一键部署（默认使用两个域名并自动申请证书）
sudo ./deploy.sh

# 4. 准备靶标镜像（不执行则创建实例一定编排失败，见下文）
sudo /opt/hysl/src/deploy/build-targets.sh
# 或离线导入：
# sudo /opt/hysl/src/deploy/build-targets.sh --load /root/offline-targets

# 5. 访问
#    主站：https://lab.haoyu888.com/
#    大屏：https://screen.haoyu888.com/
#    IP 兜底：http://<服务器IP>/

# 6. 首次登录：五类初始账号见
sudo cat /etc/hysl/initial-admin.txt
```

`deploy.sh` 完成的事情：拉取 `main` 到 `/opt/hysl/src` → 构建 `hysl-server`/`hysl` 与前端静态文件到 `/opt/hysl/releases/<时间戳>` → 启动 PostgreSQL 17/Redis 7 → 执行迁移 → 原子切换 `/opt/hysl/current` → 注册并启动 `hysl-server` → 生成 `/etc/caddy/Caddyfile` 并重载 Caddy。

## 初始账号、改密与创建用户

### 五类初始账号

首次部署会为每个角色各创建一个账号，每个账号独立随机口令：

| 用户名 | 角色 |
| --- | --- |
| `admin` | 靶场管理员 |
| `commander1` | 演练负责人 |
| `trainee1` | 演练队员 |
| `auditor1` | 合规审计员 |
| `observer1` | 观察者 |

- 管理员口令可用 `HYSL_ADMIN_PASSWORD`（至少 10 位）指定，其余账号随机生成。
- 部署脚本会把**全部账号与口令打印到终端**，并写入 `/etc/hysl/initial-admin.txt`（0600）。
- 服务启动时创建尚不存在的初始账号；已存在的账号不会被覆盖，重复部署安全。

```bash
sudo cat /etc/hysl/initial-admin.txt
```

### 修改账号口令

登录取得令牌后调用改密接口（改密会撤销其它刷新令牌）：

```bash
TOKEN=$(curl -fsS "http://127.0.0.1:8080/api/v1/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"username":"trainee1","password":"<初始口令>"}' | jq -r '.data.token.accessToken')

curl -fsS -X POST "http://127.0.0.1:8080/api/v1/auth/password" \
  -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' \
  -d '{"oldPassword":"<初始口令>","newPassword":"<至少10位的新口令>"}'
```

### 追加其它账号

五个基础账号已默认创建；如需更多队员/负责人，管理员登录后调用 `POST /api/v1/users`：

```bash
# 追加演练队员
curl -fsS -X POST "http://127.0.0.1:8080/api/v1/users" \
  -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' \
  -d '{"username":"trainee2","displayName":"演练队员·李四","role":"trainee","password":"<至少10位>"}'
```

角色可选：`trainee`、`commander`、`auditor`、`observer`、`admin`。新账号可直接在登录页使用。

### 额外演示数据（可选）

```bash
sudo env SEED_DEMO=1 ./deploy.sh
```

只额外增加演示账号 `trainee2`（口令 `Hysl@Dev2026`）并导入示例场景、授权书与演练，**不改变五类基础账号及其口令**。仅限临时/演示环境。

## 靶标镜像：必须在目标机构建或导入

平台自身启动不依赖靶标镜像，但创建实例时，运行时会按 `scenes/*/scene.yaml` 中 `targets[].image` 启动容器。**目标机没有对应镜像时，实例一定「编排失败」**，且界面通常只显示状态，不显示具体原因。

> 同一个服务器重新部署时，已有镜像仍在，**不需要重建**；只有换服务器、清理过 Docker（如 `docker system prune -a`）或首次部署时，才需要构建或 `--load` 导入。

### 部署时自动补齐缺失镜像（可选）

`deploy.sh` 与 `update.sh` 支持 `BUILD_TARGETS=1`（默认关闭）：

```bash
sudo env BUILD_TARGETS=1 ./deploy.sh
sudo env BUILD_TARGETS=1 ./update.sh
```

- 部署/更新完成后逐个 `docker image inspect`，只构建缺失的镜像；已存在的镜像不会重复构建。
- 某个镜像构建失败时，只列出场景与镜像名，**不阻断平台启动**；最后汇总提示仍需处理的镜像。
- 基础镜像仍需提前就绪（见 `scenes/images/README.md`），默认 `PULL=never`。

### 在目标机构建

```bash
# 全部靶标镜像
sudo /opt/hysl/src/deploy/build-targets.sh

# 只构建缺失的镜像（幂等，等价于 BUILD_TARGETS=1 使用的模式）
sudo /opt/hysl/src/deploy/build-targets.sh --missing

# 只构建指定场景（可重复 -s 或逗号分隔）
sudo /opt/hysl/src/deploy/build-targets.sh --scene web-sqli
sudo /opt/hysl/src/deploy/build-targets.sh -s web-sqli -s web-upload

# 只查看场景、镜像名与构建上下文
sudo /opt/hysl/src/deploy/build-targets.sh --list
```

- 镜像名与标签来自 `scenes/images/images.txt`，并与 `scene.yaml` 的 `targets[].image` 交叉校验，例如 `hysl/target-shop-sqli:1.0.0`。
- 构建完成后逐个 `docker image inspect` 校验，输出成功/失败清单及镜像 ID（`sha256:...`）。
- 默认 `PULL=never`，适合离线目标机；基础镜像需提前导入（见 `scenes/images/README.md`）。可联网构建时使用 `PULL=always`。
- 需要留档时加 `--record /root/targets.tsv`，记录镜像名、镜像 ID 与场景，便于固定 digest 核对。

### 离线导入 tar

在联网机器导出：

```bash
scenes/images/export-images.sh          # 生成 dist/offline-targets/*.tar
scp dist/offline-targets/*.tar root@<服务器>:/root/offline-targets/
```

目标机导入并校验：

```bash
sudo /opt/hysl/src/deploy/build-targets.sh --load /root/offline-targets
```

`--load` 会 `docker load` 目录下所有 `*.tar` / `*.tar.gz` / `*.tgz`，然后按场景清单逐个校验；也可继续使用 `deploy/scripts/load-images.sh`。

### 常见失败原因排查

1. **镜像缺失**
   ```bash
   docker image inspect hysl/target-shop-sqli:1.0.0
   docker images 'hysl/target-*'
   ```
   核对 `scene.yaml` 的 `targets[].image` 与 `images.txt` 是否完全一致，然后重新构建或 `--load` 导入。

2. **`hysl-targets` 网络缺失**
   ```bash
   docker network inspect hysl-targets \
     || docker network create --driver bridge --label hysl.managed=true hysl-targets
   ```
   `deploy.sh` 会自动创建该网络；靶标容器只会加入此桥接网络。

3. **Docker socket 权限**
   ```bash
   ls -l /var/run/docker.sock
   groups hysl
   sudo usermod -aG docker hysl && sudo systemctl restart hysl-server
   journalctl -u hysl-server -n 100 | grep -i docker
   ```
   `hysl-server` 以 `hysl` 用户运行，必须能访问 `/var/run/docker.sock`。

4. **端口占用 / 资源不足**
   ```bash
   docker ps -a --filter name=hysl-
   ss -ltnp | grep -E ':(80|443|8080)\b'
   docker system df
   ```
   宿主机端口冲突、磁盘或内存不足都会导致容器启动失败；清理 `hysl-<实例ID>-<靶标>` 容器后重试。

5. **查看真实原因**
   ```bash
   journalctl -u hysl-server -n 200 --no-pager | grep -i -E 'provision|instance|docker'
   docker logs hysl-<实例ID前8位>-<target-key>
   ```
   实例失败原因会以 `instance provision failed` 写入服务日志。

## 域名与 IP 兜底

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LAB_DOMAIN` | `lab.haoyu888.com` | 主站域名（门户 / 登录 / 工作台 / 复盘） |
| `SCREEN_DOMAIN` | `screen.haoyu888.com` | 大屏域名，根路径 302 到 `/screen` |
| `ENABLE_DOMAINS` | `1` | `0` 表示不使用域名，仅 IP + 80 端口 |
| `TLS_MODE` | `auto` | `auto` 自动 HTTPS；`off` 域名走 HTTP，不申请证书 |
| `HYSL_ADMIN_USER` | `admin` | 管理员用户名 |
| `HYSL_ADMIN_PASSWORD` | 随机生成 | 管理员口令（≥10 位）；其余角色口令自动随机 |
| `SEED_DEMO` | `0` | `1` 时增加额外演示账号与示例数据，不影响基础账号 |
| `BUILD_TARGETS` | `0` | `1` 时部署/更新后只构建缺失的靶标镜像，失败不阻断平台 |
| `HYSL_REPO_URL` | 本仓库 GitHub 地址 | 源码来源 |

```bash
# 域名不同
sudo env LAB_DOMAIN=lab.example.com SCREEN_DOMAIN=screen.example.com ./deploy.sh

# 没有域名：仅 IP + 80 端口，不申请证书
sudo env ENABLE_DOMAINS=0 ./deploy.sh

# 有域名但只走 HTTP
sudo env TLS_MODE=off ./deploy.sh
```

- 主站与大屏共用同一套 API/WebSocket 反代；大屏根路径自动进入 `/screen`。
- 两个域名不同源，大屏需要在该域名单独登录（浏览器令牌按源隔离）。
- 无论是否启用域名，`http://<服务器IP>/` 始终保留为兜底入口。
- 证书就绪前也可以先用 IP 入口验证平台是否正常。

## TLS 模式

| 模式 | 行为 |
| --- | --- |
| `TLS_MODE=auto`（默认） | Caddy 自动申请并续期证书；HTTP 入口 301 跳转 HTTPS |
| `TLS_MODE=off` | 域名只服务 HTTP，不申请证书 |
| `ENABLE_DOMAINS=0` | 不配置域名站点，仅 `http://<IP>/` |

- 证书申请、续期、存储全部由 Caddy 管理，脚本不写死任何证书路径。
- 自动签发要求域名 A 记录已指向本机，且 80/443 可从公网访问。
- 证书申请期间 Caddy 会重试，不影响 IP 入口与后端 `:8080` 服务。

## 更新与回滚

```bash
sudo ./update.sh                # 拉最新 main、重建、迁移、切换、重启、健康检查
sudo env FORCE=1 ./update.sh    # 无新提交也强制重建
```

- 构建或迁移失败：不切换流量，旧版本继续运行。
- 重启或健康检查失败：自动切回上一版本并重启，输出回滚结果。
- 历史版本默认保留 5 个，可用 `RELEASE_KEEP` 调整。
- 域名/TLS 变更请重新执行 `deploy.sh`；日常代码更新用 `update.sh` 即可。

## 清空并重装（reset.sh）

用于临时服务器彻底重来。**默认只打印将删除的内容并退出**，不会修改任何东西。

```bash
# 预览（默认行为，等同 --dry-run）
sudo ./reset.sh

# 执行：仍需手动输入 RESET 二次确认
sudo ./reset.sh --yes

# 保留 hysl/target-* 靶标镜像，避免重装后重新构建
sudo ./reset.sh --yes --keep-targets
```

会执行：

- 停止并禁用 `hysl-server`，删除其 systemd 单元。
- 停止并禁用 Caddy，备份并移除 `HYSL-MANAGED` 的 `/etc/caddy/Caddyfile`（保留 Caddy 本体与其它非 HYSL 配置）。
- `docker compose down -v` 清空 PostgreSQL/Redis 数据卷，删除 `label=hysl.managed=true` 容器与 `hysl-targets` 网络。
- 默认删除 `hysl/target-*` 镜像；`--keep-targets` 可保留。
- 删除 `/opt/hysl`、`/etc/hysl`、`/var/lib/hysl`（源码、releases、current、数据目录）。

> **数据库与靶标实例数据会被清空，且无法恢复。** 执行前请确认不再需要演练数据。

清空后重新安装：

```bash
git clone https://github.com/YINHN/HAOYU-SECURITY-LAB.git /opt/hysl-deploy
cd /opt/hysl-deploy
sudo deploy/bootstrap.sh
sudo deploy/deploy.sh
```

重装后如需靶标镜像，执行 `sudo /opt/hysl/src/deploy/build-targets.sh --missing`，或 `--load` 导入离线 tar。

## 常用运维命令

```bash
systemctl status hysl-server caddy
journalctl -u hysl-server -f
journalctl -u caddy -f
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz    # 数据库 / Redis / 容器运行时明细
docker ps --filter name=hysl-
docker images 'hysl/target-*'
docker logs hysl-postgres
docker logs hysl-redis
sudo /opt/hysl/src/deploy/scripts/backup.sh   # 备份脚本随源码仓库提供
```

## 目录与配置

| 路径 | 用途 |
| --- | --- |
| `/opt/hysl/src` | 源码（Git 工作区，跟踪 `main`） |
| `/opt/hysl/releases/<时间戳>` | 每次构建的不可变产物 |
| `/opt/hysl/current` | 指向当前版本的软链，原子切换 |
| `/etc/hysl/config.yaml` | 运行配置（来自仓库 `deploy/config.prod.yaml`） |
| `/etc/hysl/hysl.env` | systemd 读取的密钥与运行参数，0600 |
| `/etc/hysl/compose.env` | Compose 使用的数据库口令，0600 |
| `/etc/hysl/initial-admin.txt` | 五类角色初始账号口令，0600 |
| `/var/lib/hysl` | 场景包、报告、备份 |
| `/var/log/hysl` | Caddy 访问日志 |

## 常见问题

- 报错 `找不到依赖库 lib/common.sh`：说明只复制了单个 `.sh` 文件。请解压完整脚本包，保持 `bootstrap.sh` 与 `lib/common.sh` 的相对目录结构，再进入解压目录执行。
- 三个脚本都会通过 `BASH_SOURCE` 解析自身绝对路径，支持任意当前目录、`sudo` 与软链执行；只要 `lib/` 与脚本位于同一目录即可。
- 登录失败：确认使用的是 `/etc/hysl/initial-admin.txt` 中的口令；若已改密，以新口令为准。
- 实例「编排失败」：先按上文准备靶标镜像，再检查 `hysl-targets` 网络、Docker socket 权限与端口占用。
- 端口被占用：`ss -ltnp | grep -E ':80|:443'`，释放端口或停止冲突服务后重新执行 `deploy.sh`。
- 证书未签发：确认两个域名的 A 记录与 80/443 放通；期间可先用 `http://<服务器IP>/` 验证平台。

## 安全说明

- 脚本不含任何口令、token 或证书；JWT 密钥、数据库口令、五类初始账号口令均在首次部署时用 `openssl` 生成并写入 0600 文件。
- `HYSL_ADMIN_PASSWORD` 仅用于管理员账号；已存在的账号不会被覆盖。
- `hysl-server` 以系统用户 `hysl` 运行，systemd 单元启用 `ProtectSystem=strict`，只读 `/opt/hysl` 与 `/etc/hysl`。
- 私有仓库凭据由操作者自行配置，脚本不会写入或回显凭据。
- 靶标镜像需在目标机构建或离线导入；靶标容器只加入 `hysl-targets` 桥接网络。
