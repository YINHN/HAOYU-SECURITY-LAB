# 首批 12 个场景的靶标镜像

每个场景的靶标源码位于该场景包的 `images/<target-key>/` 下，与 `scene.yaml` 的
`targets[]` 一一对应；镜像名、内部端口、健康检查路径以 `scene.yaml` 为准。
共享的构建与导出脚本放在本目录。

## 目录与清单

```
scenes/<scene-key>/images/<target-key>/
├── Dockerfile
└── 应用源码 / 初始化 SQL / 取证样本
scenes/images/
├── images.txt          # 镜像名 → 构建上下文（唯一事实来源）
├── build-all.sh        # 批量构建
├── export-images.sh    # 导出离线交付物
└── README.md
```

镜像统一打 `hysl/target-*:1.0.0` 标签，`images.txt` 中的镜像名必须与
`scene.yaml` 的 `targets[].image` 完全一致（提交前由脚本校验）。

## 构建与离线交付

```bash
# 联网机器（允许拉取基础镜像）
PULL=always scenes/images/build-all.sh

# 纯离线机器：先 docker load 基础镜像，再构建（默认 --pull=never）
docker load -i base-images.tar.gz
scenes/images/build-all.sh

# 只重建部分镜像
scenes/images/build-all.sh sqli upload

# 导出离线包（目标机用 deploy/scripts/load-images.sh 导入）
scenes/images/export-images.sh
deploy/scripts/load-images.sh dist/offline-targets

# 需要连基础镜像一起交付时（用于目标机侧二次构建）
WITH_BASE=1 scenes/images/export-images.sh
```

基础镜像：`python:3.12-slim`、`php:8.3-cli`、`php:8.3-apache`、`mysql:8.4`、`alpine:3.20`。

## 运行期约定

- 容器命名：`hysl-<实例ID前8位>-<target key>`。应用内的互联地址按同一规则计算，
  读取平台注入的 `HYSL_INSTANCE_ID`，因此同一实例内可自动解析对端靶标。
- 跳板机通道：平台把随机口令通过 `HYSL_JUMPBOX_PASSWORD` 注入容器，SSH 镜像启动时
  写入 `hysl` 用户；用户名固定为 `hysl`。
- 健康检查：`scene.yaml` 中 `healthcheck` 均为 HTTP 靶标的 `/healthz`；`tcp`/`ssh`
  靶标不声明健康检查。
- 数据库/缓存等 tcp 靶标只监听容器内部端口，不对外暴露业务协议以外的能力。

## 靶标与关卡标识

| 场景 | 靶标（镜像） | 关卡标识位置 |
| --- | --- | --- |
| intra-redis-unauth | ops-cache（target-redis-unauth） | 写入 SSH 公钥后 `GET hysl:goal:redis-write` |
| | ops-host（target-ops-host） | `/opt/ops/deploy.env` |
| | ops-cache | `GET /console?key=ops-console-7f3a9c` |
| intra-php-deserial | expense-app（target-php-deserial） | `/var/www/config/lab_rce.flag`、`database.php` |
| | report-mysql（target-mysql-report） | `finance_exports.token` |
| intra-ssh-key-reuse | ops-portal（target-ops-portal） | 备份包 `b4/handover/flag.txt` |
| | jump-ssh（target-jumpbox-ops） | `/home/ops/jumpbox.ok` |
| | core-db（target-mysql-core） | `finance_ledger.export_tag` |
| intra-api-idor | ticket-api（target-ticket-api） | 工单 1024 附件 7 |
| | ops-console（target-ops-console） | `/api/v1/whoami`、`/api/v1/vault/export` |
| web-sqli | shop-web（target-shop-sqli） | 由 shop-db 数据回显 |
| | shop-db（target-mysql-shop） | `site_config`、`orders.export_marker` |
| web-upload | upload-portal（target-upload-portal） | 绕过响应、`/var/www/config/runtime.inc`、`master.key` |
| web-ssrf | img-proxy（target-img-proxy） | 由 imds / objstore 返回 |
| | imds（target-imds） | `/latest/meta-data/`、凭据接口 |
| | objstore（target-objstore） | 预签名导出包 |
| ir-webshell | cms-host（target-ir-host） | 访问日志、样本文件注释、复测脚本输出 |
| ir-linux-miner | miner-host（target-linux-miner） | 模拟器文件头、systemd 单元、config.json |
| ir-db-exfil | audit-db（target-mysql-audit） | `audit_events.note` |
| | db-host（target-db-host） | 证据固化脚本输出 |
| traffic-dns-tunnel | sensor（target-dns-sensor） | TXT 应答、解码后的载荷 |
| log-http-c2 | log-vault（target-log-vault） | 代理/审计日志、规则校验接口 |

## 演练账号（仅靶场内部使用）

| 服务 | 凭据 |
| --- | --- |
| ops-portal | `ops` / `Ops@2024` |
| ops-host / jump-ssh / cms-host / miner-host / db-host | `hysl` + 平台下发口令；`ops` 使用备份包内私钥 |
| report-mysql | `expense_ro` / `Exp3nse!ReadOnly` |
| core-db | `ops_ro` / `0ps!ReadOnly` |
| shop-db | `shop_web` / `Sh0p!Web2026` |
| audit-db | `auditor` / `Aud1t!2026` |
| ticket-api | `Authorization: Bearer emp-token-1001` |
| ops-console | `X-Ops-Key: ops-key-7f3a9c2e` |
| MySQL root | `LabRoot!2026` |

## 安全边界

- 所有「恶意」能力都只做无害模拟：WebShell 样本固定返回文本、不执行命令；挖矿进程
  仅发送心跳、不计算哈希、不占满 CPU；C2 只回固定 JSON；矿池与元数据服务均为本地
  模拟，不连接任何外部地址。
- 反序列化、SQL 注入、上传、SSRF 等漏洞只在容器内可复现，容器受平台 CPU/内存限额
  与演练网段约束，不含对外攻击载荷。
- 场景内所有凭据、密钥、证书、私钥均为演练专用假数据，Debian/Alpine 软件源只在
  构建阶段使用。

## 已知限制

- 靶标镜像需要在具备 Docker 的机器上构建；本仓库不包含构建产物（`dist/` 已忽略）。
- 容器间互联依赖平台注入的 `HYSL_INSTANCE_ID`；脱离平台单独 `docker run` 调试时，
  请用 `--name` 指定与 target key 相同的容器名，或按 README 的命名规则手动建网络别名。
