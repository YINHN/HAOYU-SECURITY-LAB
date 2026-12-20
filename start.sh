#!/usr/bin/env bash
# 浩宇攻防实验室 · 一键启动（Linux，完全容器化 / DinD）
#
# 默认无域名：IP 直连门户 http://localhost/ 与大屏 http://localhost/screen。
# 首次运行生成 deploy/compose.env（随机数据库/管理员口令），之后沿用不覆盖。
# 实际起栈、迁移、初始账号与健康检查仍由 deploy/deploy.sh 完成，本脚本只做环境检查与收尾。
set -euo pipefail

SCRIPT_PATH="${BASH_SOURCE[0]}"
if command -v readlink >/dev/null 2>&1; then
  SCRIPT_PATH="$(readlink -f -- "${SCRIPT_PATH}" 2>/dev/null || printf '%s' "${BASH_SOURCE[0]}")"
fi
SCRIPT_DIR="$(cd -- "$(dirname -- "${SCRIPT_PATH}")" >/dev/null 2>&1 && pwd -P)" || SCRIPT_DIR=""
[[ -n "${SCRIPT_DIR}" ]] || { echo "[error] 无法定位脚本目录" >&2; exit 1; }
cd "${SCRIPT_DIR}"

COMPOSE_FILE="${SCRIPT_DIR}/deploy/docker-compose.yml"
COMPOSE_ENV="${SCRIPT_DIR}/deploy/compose.env"
STATE_ENV="${HYSL_STATE_DIR:-/opt/hysl/state}/compose.env"

log() { printf '\033[1;36m[hysl]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

# deploy.sh 需要 root 管理 Docker 与 /opt/hysl；交互式重新执行，保留调用方显式传入的域名等变量。
if [[ "${EUID}" -ne 0 ]]; then
  if command -v sudo >/dev/null 2>&1; then
    log "需要 root 权限，使用 sudo 重新执行..."
    exec sudo -E bash "${SCRIPT_PATH}" "$@"
  fi
  die "需要 root 权限；请使用 sudo ./start.sh 执行"
fi

if ! command -v docker >/dev/null 2>&1; then
  cat >&2 <<'EOF'
[error] 未找到 Docker。请先安装 Docker Engine 与 Compose v2：
  sudo deploy/bootstrap.sh
或使用 apt：
  sudo apt-get update
  sudo apt-get install -y docker.io docker-compose-v2 git
安装后重新执行：sudo ./start.sh
EOF
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  cat >&2 <<'EOF'
[error] 未找到 Docker Compose v2 插件。
  sudo deploy/bootstrap.sh
或：
  sudo apt-get update && sudo apt-get install -y docker-compose-v2
安装后重新执行：sudo ./start.sh
EOF
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  log "Docker daemon 未运行，尝试启动..."
  if command -v systemctl >/dev/null 2>&1; then
    systemctl start docker >/dev/null 2>&1 || true
  fi
  for _ in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 1
  done
fi
if ! docker info >/dev/null 2>&1; then
  die "Docker daemon 仍不可用。请手动执行：sudo systemctl start docker；或检查 dockerd 日志"
fi

random_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1" 2>/dev/null && return 0
  fi
  od -An -N "$1" -tx1 /dev/urandom | tr -d ' \n'
}

ensure_compose_env() {
  if [[ -f "${COMPOSE_ENV}" ]]; then
    log "沿用已有配置：${COMPOSE_ENV}（不覆盖）"
    chmod 0600 "${COMPOSE_ENV}" 2>/dev/null || true
    return 0
  fi

  # 已通过 deploy.sh 部署过的机器：复制现有配置，避免换一套随机口令导致数据库无法连接。
  if [[ -f "${STATE_ENV}" ]]; then
    install -m 0600 "${STATE_ENV}" "${COMPOSE_ENV}"
    log "已从现有部署复制配置：${COMPOSE_ENV}"
    return 0
  fi

  local pg_password admin_password
  pg_password="$(random_hex 16)"
  admin_password="$(random_hex 16)"

  umask 077
  cat > "${COMPOSE_ENV}" <<EOF
# 由 start.sh 首次生成；重复执行不会覆盖，可手工修改。
# 默认无域名 IP 直连；启用域名时填写 LAB_DOMAIN / SCREEN_DOMAIN。
LAB_DOMAIN=
SCREEN_DOMAIN=
ENABLE_DOMAINS=0
TLS_MODE=off
HYSL_ACME_EMAIL=
HYSL_SITE_URL=http://localhost
HYSL_PUBLIC_HOST=localhost
HYSL_APP_PORT=8080
HYSL_TARGET_PORT_START=20000
HYSL_TARGET_PORT_END=20199
# 靶标端口发布地址：127.0.0.1 仅本机可达；浏览器在其它机器上时需改为 0.0.0.0。
# 留空由 deploy.sh 按服务器场景自动放开（0.0.0.0）并告警。
HYSL_TARGET_BIND=
HYSL_ADMIN_USER=admin
HYSL_ADMIN_PASSWORD=${admin_password}
HYSL_PG_PASSWORD=${pg_password}
SEED_DEMO=0
EOF
  chmod 0600 "${COMPOSE_ENV}"
  log "已生成 ${COMPOSE_ENV}（0600，含随机数据库与管理员口令）"
}

fail_hints() {
  echo >&2
  echo "[hysl] 排查命令：" >&2
  echo "  docker compose -p hysl --env-file ${COMPOSE_ENV} -f ${COMPOSE_FILE} ps" >&2
  echo "  docker compose -p hysl --env-file ${COMPOSE_ENV} -f ${COMPOSE_FILE} logs --tail 120 hysl-server" >&2
  echo "  docker logs --tail 120 hysl-server" >&2
}

wait_gateway() {
  command -v curl >/dev/null 2>&1 || return 0
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 3 "http://localhost/healthz" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

print_credentials() {
  echo
  echo "初始账号凭据（请立即保存，首次登录后改密）："
  if ! docker exec hysl-server cat /etc/hysl/initial-admin.txt 2>/dev/null; then
    warn "未能读取 /etc/hysl/initial-admin.txt，请执行：docker logs hysl-init"
  fi
  echo
  echo "凭据文件位于命名卷 hysl-etc:/etc/hysl/initial-admin.txt（0600）。"
}

ensure_compose_env

log "调用 deploy/deploy.sh 构建并启动完整栈..."
export HYSL_COMPOSE_ENV="${COMPOSE_ENV}"
if ! "${SCRIPT_DIR}/deploy/deploy.sh"; then
  fail_hints
  exit 1
fi

if ! wait_gateway; then
  warn "容器已启动，但 Caddy 入口未在 30 秒内通过健康检查"
  fail_hints
  exit 1
fi

echo
log "启动完成"
echo "  门户：http://localhost/"
echo "  大屏：http://localhost/screen"
target_bind="$(sed -n 's/^HYSL_TARGET_BIND=//p' "${COMPOSE_ENV}" 2>/dev/null | tail -1)"
if [[ "${target_bind}" == "0.0.0.0" ]]; then
  echo "  靶标端口：20000-20199 对宿主机所有网卡开放（可从其它机器直连，已记录为可绕过录制的通道）"
else
  echo "  靶标端口：20000-20199 仅本机可直连；需要从其它机器访问靶标，请设置 HYSL_TARGET_BIND=0.0.0.0 后重跑"
fi
print_credentials
echo
echo "日志：docker logs -f hysl-server"
echo "状态：docker compose -p hysl --env-file ${COMPOSE_ENV} -f ${HYSL_SRC_DIR:-/opt/hysl/src}/deploy/docker-compose.yml ps"
