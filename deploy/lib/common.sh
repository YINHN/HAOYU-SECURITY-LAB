# shellcheck shell=bash
# 浩宇攻防实验室 · 共享部署函数库（完全容器化 / DinD）
#
# 该文件由 bootstrap.sh / deploy.sh / update.sh / reset.sh 以 `source` 方式引入，不单独执行。
# 约定：调用方在 source 前设置 `set -euo pipefail`；本文件只定义变量与函数，不做副作用。

# ---------- 版本与镜像 ----------
HYSL_VERSION="${HYSL_VERSION:-dev}"
HYSL_SERVER_REPO="${HYSL_SERVER_REPO:-hysl/hysl-server}"
HYSL_CADDY_REPO="${HYSL_CADDY_REPO:-hysl/hysl-caddy}"

# ---------- 域名与 TLS ----------
# 记录调用方显式传入的值（空串视为未填），用于区分“没填”与“已存在 compose.env 的配置”。
LAB_DOMAIN_INPUT="${LAB_DOMAIN-}"
SCREEN_DOMAIN_INPUT="${SCREEN_DOMAIN-}"
ENABLE_DOMAINS_INPUT="${ENABLE_DOMAINS-}"
TLS_MODE_INPUT="${TLS_MODE-}"
HYSL_ACME_EMAIL_INPUT="${HYSL_ACME_EMAIL-}"

# 默认无域名：IP 直连门户与大屏，不申请证书。域名是可选能力。
LAB_DOMAIN="${LAB_DOMAIN:-}"
SCREEN_DOMAIN="${SCREEN_DOMAIN:-}"
ENABLE_DOMAINS="${ENABLE_DOMAINS:-}"
TLS_MODE="${TLS_MODE:-}"
HYSL_ACME_EMAIL="${HYSL_ACME_EMAIL:-}"
DEFAULT_LAB_DOMAIN="lab.haoyu888.com"
DEFAULT_SCREEN_DOMAIN="screen.haoyu888.com"

# ---------- 路径与命名 ----------
HYSL_REPO_URL="${HYSL_REPO_URL:-https://github.com/YINHN/HAOYU-SECURITY-LAB.git}"
HYSL_BRANCH="${HYSL_BRANCH:-main}"
HYSL_ROOT="${HYSL_ROOT:-/opt/hysl}"
HYSL_SRC_DIR="${HYSL_SRC_DIR:-${HYSL_ROOT}/src}"
# compose env 仅保存数据库口令、域名、端口段与镜像标签，不保存账号口令。
HYSL_STATE_DIR="${HYSL_STATE_DIR:-${HYSL_ROOT}/state}"
_HYSL_COMPOSE_ENV_INPUT="${HYSL_COMPOSE_ENV-}"
HYSL_COMPOSE_ENV="${HYSL_COMPOSE_ENV:-${HYSL_STATE_DIR}/compose.env}"
# 仓库自带 start.sh/start.cmd 使用 deploy/compose.env；未显式指定且 state 尚未生成时优先复用它，
# 保证 start.sh 启动后 update.sh 仍能找到同一份站点/数据库配置。
if [[ -z "${_HYSL_COMPOSE_ENV_INPUT}" && ! -f "${HYSL_COMPOSE_ENV}" ]]; then
  _HYSL_LIB_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd -P)" || _HYSL_LIB_DIR=""
  if [[ -n "${_HYSL_LIB_DIR}" && -f "${_HYSL_LIB_DIR}/../compose.env" ]]; then
    HYSL_COMPOSE_ENV="${_HYSL_LIB_DIR}/../compose.env"
  fi
fi
HYSL_COMPOSE_FILE="${HYSL_COMPOSE_FILE:-${HYSL_SRC_DIR}/deploy/docker-compose.yml}"
HYSL_PROJECT="${HYSL_PROJECT:-hysl}"
HYSL_DIND_CONTAINER="${HYSL_DIND_CONTAINER:-hysl-dind}"
HYSL_APP_PORT="${HYSL_APP_PORT:-8080}"
HYSL_TARGET_PORT_START="${HYSL_TARGET_PORT_START:-20000}"
HYSL_TARGET_PORT_END="${HYSL_TARGET_PORT_END:-20199}"
# 靶标端口段发布地址：127.0.0.1 仅本机可达，0.0.0.0 对所有网卡开放。
# 空值表示由脚本按部署场景推断（服务器部署默认放开，并在日志中告警）。
HYSL_TARGET_BIND="${HYSL_TARGET_BIND:-}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
RELEASE_KEEP="${RELEASE_KEEP:-5}"

# 命名卷（与 compose 保持一致）
HYSL_VOL_ETC="hysl-etc"
HYSL_VOL_DATA="hysl-data"
HYSL_VOL_PG="hysl-pgdata"
HYSL_VOL_REDIS="hysl-redis"
HYSL_VOL_DIND="hysl-dind"
HYSL_VOL_CADDY_DATA="hysl-caddy-data"
HYSL_VOL_CADDY_CONFIG="hysl-caddy-config"

# 解析靶标端口段发布地址（HYSL_TARGET_BIND）。
# 服务器部署时操作者的浏览器通常不在本机，靶标端口必须对宿主机网卡可达，否则单机 IP 直连场景不可用；
# 因此未显式设置时按 0.0.0.0 放开并告警，需要收紧时显式设置 HYSL_TARGET_BIND=127.0.0.1。
resolve_target_bind() {
  local value="${HYSL_TARGET_BIND}"
  if [[ -z "${value}" && -f "${HYSL_COMPOSE_ENV}" ]]; then
    value="$(env_value "${HYSL_COMPOSE_ENV}" HYSL_TARGET_BIND)"
  fi
  if [[ -z "${value}" ]]; then
    value="0.0.0.0"
    warn "未设置 HYSL_TARGET_BIND，靶标端口段 ${HYSL_TARGET_PORT_START}-${HYSL_TARGET_PORT_END} 将发布到 0.0.0.0"
  fi
  case "${value}" in
    127.0.0.1 | 0.0.0.0) ;;
    *)
      die "HYSL_TARGET_BIND 仅支持 127.0.0.1（仅本机）或 0.0.0.0（所有网卡），当前：${value}"
      ;;
  esac
  HYSL_TARGET_BIND="${value}"
  if [[ "${value}" == "0.0.0.0" ]]; then
    warn "靶标端口对宿主机所有网卡开放，可从其它主机直连靶标（绕过平台终端与录制）；仅本机访问请设置 HYSL_TARGET_BIND=127.0.0.1"
  else
    warn "靶标端口仅发布到 127.0.0.1，浏览器与平台不在同一台机器时将无法直连靶标；需要外部访问请设置 HYSL_TARGET_BIND=0.0.0.0"
  fi
}

# ---------- 输出 ----------
log() { printf '\033[1;36m[hysl]\033[0m %s\n' "$*"; }
step() { printf '\n\033[1;34m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    die "需要 root 权限，请使用 sudo 执行：sudo $0 $*"
  fi
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "缺少命令：$1（请先执行 deploy/bootstrap.sh）"
}

require_docker() {
  require_cmd docker
  docker info >/dev/null 2>&1 || die "Docker 守护进程不可用，请确认 docker 已启动：systemctl start docker"
  docker compose version >/dev/null 2>&1 || die "缺少 Docker Compose 插件，请先执行 deploy/bootstrap.sh"
}

# ---------- 域名 / 站点 ----------
validate_domain() {
  local name="$1" value="$2"
  [[ "${value}" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] \
    || die "${name} 不是合法域名：${value}"
}

# 解析站点模式：显式环境变量 > 已有 compose.env > 默认无域名。
# 结果写回 LAB_DOMAIN / SCREEN_DOMAIN / ENABLE_DOMAINS / TLS_MODE。
# 老部署重跑 deploy.sh 时会沿用 compose.env 中已写定的域名配置。
resolve_site_config() {
  local file="${HYSL_COMPOSE_ENV}"
  local lab="${LAB_DOMAIN_INPUT}"
  local screen="${SCREEN_DOMAIN_INPUT}"
  local enable="${ENABLE_DOMAINS_INPUT}"
  local tls="${TLS_MODE_INPUT}"
  local email="${HYSL_ACME_EMAIL_INPUT}"
  local existing_enable=""

  if [[ -f "${file}" ]]; then
    existing_enable="$(env_value "${file}" ENABLE_DOMAINS)"
    [[ -n "${lab}" ]] || lab="$(env_value "${file}" LAB_DOMAIN)"
    [[ -n "${screen}" ]] || screen="$(env_value "${file}" SCREEN_DOMAIN)"
    [[ -n "${enable}" ]] || enable="${existing_enable}"
    [[ -n "${tls}" ]] || tls="$(env_value "${file}" TLS_MODE)"
    [[ -n "${email}" ]] || email="$(env_value "${file}" HYSL_ACME_EMAIL)"
  fi

  # 从无域名模式显式切到域名模式时，不继承无域名阶段遗留的大屏域名。
  if [[ "${existing_enable}" == "0" && -z "${SCREEN_DOMAIN_INPUT}" && -n "${LAB_DOMAIN_INPUT}" ]]; then
    screen=""
  fi

  # 显式 ENABLE_DOMAINS 优先；本次显式填了域名也视为启用；否则沿用 compose.env，最后默认关闭。
  if [[ -n "${ENABLE_DOMAINS_INPUT}" ]]; then
    enable="${ENABLE_DOMAINS_INPUT}"
  elif [[ -n "${LAB_DOMAIN_INPUT}" || -n "${SCREEN_DOMAIN_INPUT}" ]]; then
    enable=1
  elif [[ -z "${enable}" ]]; then
    if [[ -n "${lab}" || -n "${screen}" ]]; then
      enable=1
    else
      enable=0
    fi
  fi

  case "${enable}" in
    0)
      # 无域名模式只能走 HTTP；显式传了其它 TLS_MODE 时提示并忽略。
      if [[ -n "${TLS_MODE_INPUT}" && "${TLS_MODE_INPUT}" != "off" ]]; then
        warn "无域名模式（ENABLE_DOMAINS=0）强制使用 TLS_MODE=off，已忽略 TLS_MODE=${TLS_MODE_INPUT}"
      fi
      tls="off"
      ;;
    1)
      if [[ -z "${lab}" && -z "${screen}" ]]; then
        lab="${DEFAULT_LAB_DOMAIN}"
        # 显式 ENABLE_DOMAINS=1 且未填任何域名时，保持旧版默认双域名行为。
        [[ -n "${ENABLE_DOMAINS_INPUT}" ]] && screen="${DEFAULT_SCREEN_DOMAIN}"
      fi
      [[ -n "${lab}" ]] || lab="${DEFAULT_LAB_DOMAIN}"
      if [[ -z "${tls}" ]]; then
        tls="auto"
      elif [[ "${existing_enable}" == "0" && -z "${TLS_MODE_INPUT}" ]] \
        && [[ -n "${ENABLE_DOMAINS_INPUT}" || -n "${LAB_DOMAIN_INPUT}" || -n "${SCREEN_DOMAIN_INPUT}" ]]; then
        # 从无域名模式切回域名模式时，旧 compose.env 的 TLS_MODE=off 不应继续生效。
        tls="auto"
      fi
      ;;
    *)
      die "ENABLE_DOMAINS 仅支持 1（使用域名）或 0（仅 IP），当前：${enable}"
      ;;
  esac

  LAB_DOMAIN="${lab}"
  SCREEN_DOMAIN="${screen}"
  ENABLE_DOMAINS="${enable}"
  TLS_MODE="${tls}"
  HYSL_ACME_EMAIL="${email}"
}

# 计算本机 IP、对外主机名与站点 URL：LOCAL_IP / PUBLIC_ADDR / SITE_URL
detect_public_addr() {
  LOCAL_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  if [[ -z "${LOCAL_IP}" ]]; then
    LOCAL_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit }}')"
  fi
  [[ -n "${LOCAL_IP}" ]] || LOCAL_IP="127.0.0.1"

  if [[ "${ENABLE_DOMAINS}" == "1" ]]; then
    validate_domain LAB_DOMAIN "${LAB_DOMAIN}"
    if [[ -n "${SCREEN_DOMAIN}" ]]; then
      validate_domain SCREEN_DOMAIN "${SCREEN_DOMAIN}"
      [[ "${LAB_DOMAIN}" != "${SCREEN_DOMAIN}" ]] || die "LAB_DOMAIN 与 SCREEN_DOMAIN 不能相同"
    fi
    PUBLIC_ADDR="${LAB_DOMAIN}"
    if [[ "${TLS_MODE}" == "off" ]]; then
      SITE_URL="http://${LAB_DOMAIN}"
    else
      SITE_URL="https://${LAB_DOMAIN}"
    fi
  else
    PUBLIC_ADDR="${LOCAL_IP}"
    SITE_URL="http://${LOCAL_IP}"
  fi
}

# 大屏入口：独立大屏域名（可选）或主站 /screen。
screen_site_url() {
  local scheme="http"
  [[ "${TLS_MODE}" == "off" ]] || scheme="https"
  if [[ "${ENABLE_DOMAINS}" == "1" && -n "${SCREEN_DOMAIN}" ]]; then
    printf '%s://%s/screen' "${scheme}" "${SCREEN_DOMAIN}"
  else
    printf '%s/screen' "${SITE_URL}"
  fi
}

# ---------- compose env ----------
env_value() { sed -n "s/^$2=//p" "$1" 2>/dev/null | head -1; }

set_env_kv() {
  local file="$1" key="$2" value="$3" tmp
  mkdir -p "$(dirname "${file}")"
  [[ -f "${file}" ]] || : > "${file}"
  tmp="${file}.tmp"
  if grep -q "^${key}=" "${file}" 2>/dev/null; then
    awk -v k="${key}" -v v="${value}" '
      { pos = index($0, "="); name = pos ? substr($0, 1, pos - 1) : $0 }
      name == k { print k "=" v; next }
      { print }
    ' "${file}" > "${tmp}"
  else
    cp "${file}" "${tmp}"
    printf '%s=%s\n' "${key}" "${value}" >> "${tmp}"
  fi
  cat "${tmp}" > "${file}"
  rm -f "${tmp}"
  chmod 0600 "${file}"
}

ensure_env_kv() {
  local file="$1" key="$2" value="$3"
  if ! grep -q "^${key}=" "${file}" 2>/dev/null; then
    printf '%s=%s\n' "${key}" "${value}" >> "${file}"
  fi
}

# 生成或更新 /opt/hysl/state/compose.env（0600）。
ensure_compose_env() {
  mkdir -p "${HYSL_STATE_DIR}"
  chmod 0700 "${HYSL_STATE_DIR}"
  local file="${HYSL_COMPOSE_ENV}"
  if [[ ! -f "${file}" ]]; then
    : > "${file}"
    chmod 0600 "${file}"
  fi

  local pg_password
  pg_password="$(env_value "${file}" HYSL_PG_PASSWORD)"
  if [[ -z "${pg_password}" ]]; then
    pg_password="$(openssl rand -hex 16)"
    set_env_kv "${file}" HYSL_PG_PASSWORD "${pg_password}"
  fi

  set_env_kv "${file}" LAB_DOMAIN "${LAB_DOMAIN}"
  set_env_kv "${file}" SCREEN_DOMAIN "${SCREEN_DOMAIN}"
  set_env_kv "${file}" ENABLE_DOMAINS "${ENABLE_DOMAINS}"
  set_env_kv "${file}" TLS_MODE "${TLS_MODE}"
  set_env_kv "${file}" HYSL_ACME_EMAIL "${HYSL_ACME_EMAIL}"
  set_env_kv "${file}" HYSL_SITE_URL "${SITE_URL}"
  set_env_kv "${file}" HYSL_PUBLIC_HOST "${PUBLIC_ADDR}"
  set_env_kv "${file}" HYSL_APP_PORT "${HYSL_APP_PORT}"
  set_env_kv "${file}" HYSL_TARGET_PORT_START "${HYSL_TARGET_PORT_START}"
  set_env_kv "${file}" HYSL_TARGET_PORT_END "${HYSL_TARGET_PORT_END}"
  set_env_kv "${file}" HYSL_TARGET_BIND "${HYSL_TARGET_BIND:-127.0.0.1}"
  set_env_kv "${file}" HYSL_ADMIN_USER "${HYSL_ADMIN_USER:-admin}"
  if [[ -n "${SEED_DEMO:-}" ]]; then
    set_env_kv "${file}" SEED_DEMO "${SEED_DEMO}"
  else
    ensure_env_kv "${file}" SEED_DEMO "0"
  fi
  set_env_kv "${file}" HYSL_VERSION "${HYSL_VERSION}"
  ensure_env_kv "${file}" HYSL_SERVER_IMAGE "${HYSL_SERVER_REPO}:${HYSL_VERSION}"
  ensure_env_kv "${file}" HYSL_CADDY_IMAGE "${HYSL_CADDY_REPO}:${HYSL_VERSION}"
  chmod 0600 "${file}"
  log "compose 变量：${file}（0600，仅数据库口令/域名/端口/镜像标签）"
}

# ---------- 源码 ----------
fetch_main_src() {
  if [[ -d "${HYSL_SRC_DIR}/.git" ]]; then
    log "更新源码：${HYSL_SRC_DIR}（分支 ${HYSL_BRANCH}）"
    git -C "${HYSL_SRC_DIR}" remote set-url origin "${HYSL_REPO_URL}"
    git -C "${HYSL_SRC_DIR}" fetch --prune --depth 1 origin "${HYSL_BRANCH}" \
      || die "拉取源码失败：请确认服务器可访问 GitHub，且仓库凭据有效（脚本不保存任何 token）"
    git -C "${HYSL_SRC_DIR}" reset --hard "origin/${HYSL_BRANCH}" >/dev/null
  else
    log "克隆源码到 ${HYSL_SRC_DIR}"
    install -d -m 0755 "$(dirname "${HYSL_SRC_DIR}")"
    rm -rf "${HYSL_SRC_DIR:?}"
    git clone --branch "${HYSL_BRANCH}" --depth 1 "${HYSL_REPO_URL}" "${HYSL_SRC_DIR}" \
      || die "克隆源码失败：私有仓库请先配置访问凭据，或手动 clone 到 ${HYSL_SRC_DIR}"
  fi
  git -C "${HYSL_SRC_DIR}" config --local core.fileMode true || true
  log "当前提交：$(git -C "${HYSL_SRC_DIR}" rev-parse --short HEAD) $(git -C "${HYSL_SRC_DIR}" log -1 --pretty=%s)"
}

# ---------- compose ----------
compose() {
  docker compose --project-name "${HYSL_PROJECT}" \
    --env-file "${HYSL_COMPOSE_ENV}" \
    -f "${HYSL_COMPOSE_FILE}" "$@"
}

compose_config_check() {
  step "校验 compose 配置"
  compose config --quiet || die "docker compose config 校验失败"
  log "compose 配置有效：${HYSL_COMPOSE_FILE}"
}

# 构建平台镜像（hysl-server / hysl-caddy），标签来自 compose env。
build_platform_images() {
  [[ -f "${HYSL_COMPOSE_FILE}" ]] || die "缺少 compose 文件：${HYSL_COMPOSE_FILE}"
  step "构建平台镜像（多阶段 Dockerfile，宿主机无需 Go/Node/Caddy）"
  local args=(build)
  if [[ "${BUILD_PULL:-0}" == "1" ]]; then
    args+=(--pull)
  fi
  if ! compose "${args[@]}" hysl-init hysl-server caddy; then
    warn "镜像构建失败（前端 npm ci 或后端 go build 出错，请查看上方日志）"
    return 1
  fi
  log "镜像就绪：$(env_value "${HYSL_COMPOSE_ENV}" HYSL_SERVER_IMAGE)、$(env_value "${HYSL_COMPOSE_ENV}" HYSL_CADDY_IMAGE)"
}

# ---------- 启动与健康检查 ----------
start_stack() {
  local build="${1:-0}"
  local args=(up -d --remove-orphans)
  if [[ "${build}" == "1" ]]; then
    args+=(--build)
  fi
  step "启动完整编排（PostgreSQL / Redis / dind / hysl-server / Caddy）"
  compose "${args[@]}" || die "docker compose up -d 失败，请查看：docker compose -p ${HYSL_PROJECT} ps -a"
}

health_check() {
  local url="http://127.0.0.1:${HYSL_APP_PORT}/healthz"
  curl -fsS --max-time 3 "${url}" >/dev/null 2>&1
}

wait_health() {
  step "等待 hysl-server 健康检查"
  local i
  for ((i = 1; i <= HEALTH_TIMEOUT; i++)); do
    if health_check; then
      log "服务健康：http://127.0.0.1:${HYSL_APP_PORT}/healthz"
      return 0
    fi
    sleep 1
  done
  compose ps || true
  compose logs --no-color --tail 80 hysl-init hysl-server || true
  return 1
}

ready_report() {
  curl -fsS --max-time 5 "http://127.0.0.1:${HYSL_APP_PORT}/readyz" 2>/dev/null || true
}

# 从 hysl-etc 卷读取初始账号文件（由 hysl-init 生成）。
read_credentials() {
  compose run --rm --no-deps --entrypoint cat hysl-init /etc/hysl/initial-admin.txt 2>/dev/null || true
}

print_initial_credentials() {
  local content
  content="$(read_credentials)"
  if [[ -z "${content}" ]]; then
    warn "未能读取初始账号文件，请执行：docker compose -p ${HYSL_PROJECT} logs hysl-init"
    return 0
  fi
  step "初始账号（首次部署自动创建）"
  printf '%s\n' "${content}"
  log "凭据文件位于命名卷 ${HYSL_VOL_ETC}:/etc/hysl/initial-admin.txt（0600）"
  warn "首次登录后请立即修改口令；已存在的账号不会被覆盖"
}

# 逐一验证五类初始账号能否登录。
verify_initial_accounts() {
  local content user password ok=0 fail=0
  content="$(read_credentials)"
  [[ -n "${content}" ]] || return 0
  step "验证初始账号登录"
  while IFS=$'\t' read -r user password; do
    [[ -n "${user}" && -n "${password}" ]] || continue
    if login_probe "${user}" "${password}"; then
      log "登录验证通过：${user}"
      ok=$((ok + 1))
    else
      warn "登录验证未通过：${user}（账号可能已存在且口令不同）"
      fail=$((fail + 1))
    fi
  done < <(printf '%s\n' "${content}" | awk '
    /^用户名：/ {
      u = $1; sub(/^用户名：/, "", u);
      p = $NF; sub(/^口令：/, "", p);
      print u "\t" p
    }')
  log "登录验证结果：通过 ${ok}，未通过 ${fail}"
}

login_probe() {
  local username="$1" password="$2" payload code
  require_cmd jq
  payload="$(jq -nc --arg u "${username}" --arg p "${password}" '{username:$u,password:$p}')"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    -X POST "http://127.0.0.1:${HYSL_APP_PORT}/api/v1/auth/login" \
    -H 'Content-Type: application/json' -d "${payload}" 2>/dev/null || true)"
  [[ "${code}" == "200" ]]
}

# 通过容器入口加载 /etc/hysl/hysl.env 后执行子命令（migrate / seed-demo）。
run_hysl() {
  compose run --rm --no-deps hysl-server "$@"
}

seed_demo_data() {
  case "${SEED_DEMO:-0}" in
    1 | true | TRUE) ;;
    *) return 0 ;;
  esac
  step "导入额外演示数据（SEED_DEMO=1）"
  run_hysl seed-demo -config /etc/hysl/config.yaml \
    || warn "演示数据导入失败（不影响平台使用），可稍后手工执行 seed-demo"
}

# 入口自检：经 Caddy 访问 /healthz，验证域名/IP 路由。
edge_probe() {
  local url host
  if [[ "${ENABLE_DOMAINS}" == "1" && "${TLS_MODE}" != "off" ]]; then
    host="${LAB_DOMAIN}"
    url="https://${host}/healthz"
    local i
    for ((i = 1; i <= 10; i++)); do
      if curl -kfsS --max-time 5 --resolve "${host}:443:127.0.0.1" "${url}" >/dev/null 2>&1; then
        log "入口自检通过：https://${host}/"
        return 0
      fi
      sleep 1
    done
    warn "入口自检未通过：${url}（DNS 未生效、80/443 未放通或证书签发中）"
    return 0
  fi

  host="${LAB_DOMAIN}"
  [[ "${ENABLE_DOMAINS}" == "1" ]] || host="${LOCAL_IP}"
  if curl -fsS --max-time 5 -H "Host: ${host}" "http://127.0.0.1/healthz" >/dev/null 2>&1; then
    log "入口自检通过：http://${host}/"
  else
    warn "入口自检未通过：http://${host}/（请检查 Caddy 日志：docker logs ${HYSL_PROJECT}-caddy）"
  fi
}

# ---------- dind（内层 daemon） ----------
dind_ready() {
  docker inspect -f '{{.State.Running}}' "${HYSL_DIND_CONTAINER}" 2>/dev/null | grep -q true
}

require_dind() {
  dind_ready || die "dind 容器 ${HYSL_DIND_CONTAINER} 未运行，请先执行 deploy/deploy.sh"
  docker exec "${HYSL_DIND_CONTAINER}" docker info >/dev/null 2>&1 \
    || die "无法连接 dind 内层 daemon，请查看：docker logs ${HYSL_DIND_CONTAINER}"
}

dind_docker() { docker exec "${HYSL_DIND_CONTAINER}" docker "$@"; }

dind_docker_stdin() { docker exec -i "${HYSL_DIND_CONTAINER}" docker "$@"; }

# ---------- 靶标镜像 ----------
build_missing_targets() {
  [[ "${BUILD_TARGETS:-0}" == "1" ]] || return 0
  local script="${HYSL_SRC_DIR}/deploy/build-targets.sh"
  if [[ ! -x "${script}" ]]; then
    warn "未找到靶标构建脚本：${script}（跳过 BUILD_TARGETS）"
    return 0
  fi
  step "检查并构建缺失的靶标镜像（写入 dind 内层）"
  if "${script}" --missing; then
    log "靶标镜像已就绪（已存在的镜像未重复构建）"
    return 0
  fi
  warn "靶标镜像准备未全部成功：平台已启动，但缺失镜像的场景创建实例会编排失败"
  warn "按上方 FAIL 清单修复后重试：sudo ${script} --missing"
  return 0
}

# ---------- 镜像清理 ----------
prune_platform_images() {
  local repo="$1" keep_tag="$2" previous_tag="${3:-}" tag
  local tags
  tags="$(docker images --format '{{.Tag}}' "${repo}" 2>/dev/null | grep -v '<none>' | sort -u || true)"
  [[ -n "${tags}" ]] || return 0
  local total count=0 removable
  total="$(printf '%s\n' "${tags}" | wc -l)"
  if (( total <= RELEASE_KEEP )); then
    return 0
  fi
  removable=$((total - RELEASE_KEEP))
  while IFS= read -r tag; do
    (( removable > 0 )) || break
    [[ -z "${tag}" ]] && continue
    [[ "${tag}" == "${keep_tag}" || "${tag}" == "${previous_tag}" || "${tag}" == "local" ]] && continue
    docker rmi "${repo}:${tag}" >/dev/null 2>&1 && log "清理旧镜像：${repo}:${tag}"
    removable=$((removable - 1))
    count=$((count + 1))
  done <<< "${tags}"
  return 0
}
