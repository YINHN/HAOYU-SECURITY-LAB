# shellcheck shell=bash
# 浩宇攻防实验室 · 共享部署函数库
#
# 该文件由 bootstrap.sh / deploy.sh / update.sh 以 `source` 方式引入，不单独执行。
# 约定：调用方在 source 前设置 `set -euo pipefail`；本文件只定义变量与函数，不做任何副作用。

# ---------- 版本固定 ----------
GO_VERSION="${GO_VERSION:-1.27.1}"
NODE_VERSION="${NODE_VERSION:-24.13.0}"

# ---------- 域名与 TLS ----------
# 默认使用已备案/已解析的两个域名；临时服务器没有域名时设 ENABLE_DOMAINS=0，仅用 IP + 80 端口。
LAB_DOMAIN="${LAB_DOMAIN:-lab.haoyu888.com}"
SCREEN_DOMAIN="${SCREEN_DOMAIN:-screen.haoyu888.com}"
ENABLE_DOMAINS="${ENABLE_DOMAINS:-1}"
# auto：自动申请并续期证书；off：仅 HTTP（不申请证书）
TLS_MODE="${TLS_MODE:-auto}"

# ---------- 路径与命名 ----------
HYSL_REPO_URL="${HYSL_REPO_URL:-https://github.com/YINHN/HAOYU-SECURITY-LAB.git}"
HYSL_BRANCH="${HYSL_BRANCH:-main}"
HYSL_ROOT="${HYSL_ROOT:-/opt/hysl}"
HYSL_SRC_DIR="${HYSL_SRC_DIR:-${HYSL_ROOT}/src}"
HYSL_RELEASES="${HYSL_RELEASES:-${HYSL_ROOT}/releases}"
HYSL_CURRENT="${HYSL_CURRENT:-${HYSL_ROOT}/current}"
HYSL_ETC="${HYSL_ETC:-/etc/hysl}"
HYSL_DATA="${HYSL_DATA:-/var/lib/hysl}"
HYSL_LOG_DIR="${HYSL_LOG_DIR:-/var/log/hysl}"
HYSL_USER="${HYSL_USER:-hysl}"
HYSL_SERVICE="${HYSL_SERVICE:-hysl-server}"
HYSL_NETWORK="${HYSL_NETWORK:-hysl-targets}"
APP_PORT="${APP_PORT:-8080}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-60}"
RELEASE_KEEP="${RELEASE_KEEP:-5}"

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

require_systemd() {
  command -v systemctl >/dev/null 2>&1 || die "未检测到 systemd，本脚本面向 Ubuntu Server 24.04 裸机部署"
}

# ---------- 架构 ----------
detect_go_arch() {
  case "$(uname -m)" in
    x86_64 | amd64) echo "amd64" ;;
    aarch64 | arm64) echo "arm64" ;;
    *) die "不支持的 CPU 架构：$(uname -m)" ;;
  esac
}

detect_node_arch() {
  case "$(uname -m)" in
    x86_64 | amd64) echo "x64" ;;
    aarch64 | arm64) echo "arm64" ;;
    *) die "不支持的 CPU 架构：$(uname -m)" ;;
  esac
}

# 工具链固定安装位置（与 bootstrap.sh 保持一致）
go_bin_dir() { echo "/usr/local/go/bin"; }
node_home_dir() { echo "/usr/local/lib/nodejs/node-v${NODE_VERSION}-linux-$(detect_node_arch)"; }

use_toolchain() {
  local dirs
  dirs="$(go_bin_dir):$(node_home_dir)/bin"
  export PATH="${dirs}:${PATH}"
}

# ---------- 域名 / 站点 ----------
validate_domain() {
  local name="$1" value="$2"
  [[ "${value}" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] \
    || die "${name} 不是合法域名：${value}"
}

# 计算本机 IP、对外主机名与站点 URL。
# 结果：LOCAL_IP / PUBLIC_ADDR / SITE_URL
detect_public_addr() {
  LOCAL_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  if [[ -z "${LOCAL_IP}" ]]; then
    LOCAL_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit }}')"
  fi
  [[ -n "${LOCAL_IP}" ]] || LOCAL_IP="127.0.0.1"

  if [[ "${ENABLE_DOMAINS}" == "1" ]]; then
    validate_domain LAB_DOMAIN "${LAB_DOMAIN}"
    validate_domain SCREEN_DOMAIN "${SCREEN_DOMAIN}"
    [[ "${LAB_DOMAIN}" != "${SCREEN_DOMAIN}" ]] || die "LAB_DOMAIN 与 SCREEN_DOMAIN 不能相同"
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

# ---------- 用户与目录 ----------
ensure_user() {
  if ! id -u "${HYSL_USER}" >/dev/null 2>&1; then
    log "创建系统用户 ${HYSL_USER}"
    useradd --system --home-dir "${HYSL_ROOT}" --shell /usr/sbin/nologin "${HYSL_USER}"
  fi
  if getent group docker >/dev/null 2>&1; then
    usermod -aG docker "${HYSL_USER}" || warn "将 ${HYSL_USER} 加入 docker 组失败"
  else
    warn "未找到 docker 组，容器运行时可能不可用"
  fi
}

ensure_data_dirs() {
  install -d -m 0750 -o "${HYSL_USER}" -g "${HYSL_USER}" \
    "${HYSL_DATA}" "${HYSL_DATA}/packages" "${HYSL_DATA}/reports" "${HYSL_DATA}/recordings" "${HYSL_DATA}/backup"
}

ensure_dirs() {
  install -d -m 0755 "${HYSL_ROOT}" "${HYSL_RELEASES}"
  ensure_data_dirs
  # /etc/hysl 组为 hysl：服务进程可读 config.yaml，但读不到 0600 的密钥文件
  install -d -m 0750 -o root -g "${HYSL_USER}" "${HYSL_ETC}"
  # Caddy 写访问日志
  install -d -m 0750 "${HYSL_LOG_DIR}"
  if id -u caddy >/dev/null 2>&1; then
    chown caddy:caddy "${HYSL_LOG_DIR}"
  fi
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

# ---------- 构建 ----------
# 结果：RELEASE_DIR / RELEASE_VERSION
build_release() {
  use_toolchain
  require_cmd go
  require_cmd npm

  local src="${HYSL_SRC_DIR}"
  [[ -f "${src}/backend/go.mod" ]] || die "源码不完整：缺少 ${src}/backend/go.mod"
  [[ -f "${src}/frontend/package.json" ]] || die "源码不完整：缺少 ${src}/frontend/package.json"

  RELEASE_VERSION="$(git -C "${src}" describe --tags --always --dirty 2>/dev/null || echo dev)"
  local ts
  ts="$(date +%Y%m%d%H%M%S)"
  RELEASE_DIR="${HYSL_RELEASES}/${ts}"
  while [[ -e "${RELEASE_DIR}" ]]; do
    RELEASE_DIR="${HYSL_RELEASES}/${ts}-${RANDOM}"
  done
  install -d -m 0755 "${RELEASE_DIR}/web"

  step "构建后端（$(go version)）"
  (
    cd "${src}/backend"
    CGO_ENABLED=0 go build -trimpath -buildvcs=false \
      -ldflags "-s -w -X main.version=${RELEASE_VERSION}" \
      -o "${RELEASE_DIR}/hysl-server" ./cmd/hysl-server
    CGO_ENABLED=0 go build -trimpath -buildvcs=false \
      -ldflags "-s -w -X main.version=${RELEASE_VERSION}" \
      -o "${RELEASE_DIR}/hysl" ./cmd/hysl
  ) || die "后端构建失败"

  step "构建前端（$(node -v) / npm $(npm -v)）"
  (
    cd "${src}/frontend"
    npm ci --no-audit --no-fund
    npm run build
    cp -a dist/. "${RELEASE_DIR}/web/"
  ) || die "前端构建失败（可检查内存是否不足或 npm registry 是否可达）"

  chmod 0755 "${RELEASE_DIR}/hysl-server" "${RELEASE_DIR}/hysl"
  chmod -R a+rX "${RELEASE_DIR}"
  log "发布目录：${RELEASE_DIR}（版本 ${RELEASE_VERSION}）"
}

# ---------- 靶标镜像 ----------
# BUILD_TARGETS=1 时在部署/更新完成后补齐缺失的靶标镜像；失败只提示，不阻断平台。
build_missing_targets() {
  [[ "${BUILD_TARGETS:-0}" == "1" ]] || return 0
  local script="${HYSL_SRC_DIR}/deploy/build-targets.sh"
  if [[ ! -x "${script}" ]]; then
    warn "未找到靶标构建脚本：${script}（跳过 BUILD_TARGETS）"
    return 0
  fi
  step "检查并构建缺失的靶标镜像"
  if "${script}" --missing; then
    log "靶标镜像已就绪（已存在的镜像未重复构建）"
    return 0
  fi
  warn "靶标镜像准备未全部成功：平台已启动，但缺失镜像的场景创建实例会编排失败"
  warn "按上方 FAIL 清单修复后重试：sudo ${script} --missing"
  return 0
}

# ---------- 配置与密钥 ----------
random_hex() { openssl rand -hex "$1"; }

# 生成（或复用）运行配置：/etc/hysl/hysl.env 与 /etc/hysl/compose.env
# 首次部署为五类角色各生成一个随机口令账号，写入 env 与 initial-admin.txt。
# 结果：INITIAL_{ADMIN,COMMANDER,TRAINEE,AUDITOR,OBSERVER}_{USER,PASSWORD}
ensure_secrets() {
  require_cmd openssl
  local env_file="${HYSL_ETC}/hysl.env"
  local compose_env="${HYSL_ETC}/compose.env"
  ADMIN_PASSWORD_FILE="${HYSL_ETC}/initial-admin.txt"

  INITIAL_ADMIN_USER="${HYSL_ADMIN_USER:-admin}"
  INITIAL_COMMANDER_USER="commander1"
  INITIAL_TRAINEE_USER="trainee1"
  INITIAL_AUDITOR_USER="auditor1"
  INITIAL_OBSERVER_USER="observer1"

  if [[ -f "${env_file}" && -f "${compose_env}" ]]; then
    log "复用已有密钥：${env_file}"
    PG_PASSWORD="$(sed -n 's/^HYSL_PG_PASSWORD=//p' "${compose_env}" | head -1)"
    [[ -n "${PG_PASSWORD}" ]] || die "compose.env 缺少 HYSL_PG_PASSWORD，请删除 ${compose_env} 后重试"

    INITIAL_ADMIN_USER="$(env_value "${env_file}" HYSL_BOOTSTRAP_ADMIN_USERNAME)"
    [[ -n "${INITIAL_ADMIN_USER}" ]] || INITIAL_ADMIN_USER="${HYSL_ADMIN_USER:-admin}"
    INITIAL_ADMIN_PASSWORD="$(env_value "${env_file}" HYSL_BOOTSTRAP_ADMIN_PASSWORD)"
    [[ -n "${INITIAL_ADMIN_PASSWORD}" ]] || die "${env_file} 缺少 HYSL_BOOTSTRAP_ADMIN_PASSWORD，请参考 README 手工补齐"
    if [[ -n "${HYSL_ADMIN_PASSWORD:-}" && "${HYSL_ADMIN_PASSWORD}" != "${INITIAL_ADMIN_PASSWORD}" ]]; then
      warn "已存在运行配置，忽略 HYSL_ADMIN_PASSWORD；如需改密请登录后调用改密接口"
    fi

    # 兼容从旧版本升级：补齐缺失的角色账号口令，服务重启时为尚不存在的账号创建。
    ensure_role_secret "${env_file}" "COMMANDER" "commander1"
    ensure_role_secret "${env_file}" "TRAINEE" "trainee1"
    ensure_role_secret "${env_file}" "AUDITOR" "auditor1"
    ensure_role_secret "${env_file}" "OBSERVER" "observer1"
    ensure_env_default "${env_file}" "HYSL_STORAGE_RECORDING_DIR" "${HYSL_DATA}/recordings"
    ensure_env_default "${env_file}" "HYSL_RECORDING_RETENTION" "720h"
    ensure_env_default "${env_file}" "HYSL_TARGET_IMAGE_SOURCE_DIR" "${HYSL_SRC_DIR}"
  else
    step "生成运行密钥与配置"
    local backup_suffix
    backup_suffix="$(date +%Y%m%d%H%M%S)"
    [[ -f "${env_file}" ]] && cp -a "${env_file}" "${env_file}.bak.${backup_suffix}"
    [[ -f "${compose_env}" ]] && cp -a "${compose_env}" "${compose_env}.bak.${backup_suffix}"

    PG_PASSWORD="$(random_hex 16)"
    local jwt_secret
    jwt_secret="$(random_hex 32)"
    INITIAL_ADMIN_PASSWORD="${HYSL_ADMIN_PASSWORD:-}"
    if [[ -n "${INITIAL_ADMIN_PASSWORD}" ]]; then
      (( ${#INITIAL_ADMIN_PASSWORD} >= 10 )) || die "HYSL_ADMIN_PASSWORD 长度至少 10 位"
    else
      INITIAL_ADMIN_PASSWORD="$(random_password)"
    fi
    INITIAL_COMMANDER_PASSWORD="$(random_password)"
    INITIAL_TRAINEE_PASSWORD="$(random_password)"
    INITIAL_AUDITOR_PASSWORD="$(random_password)"
    INITIAL_OBSERVER_PASSWORD="$(random_password)"

    cat > "${compose_env}" <<EOF
# 由 deploy.sh 生成，供 docker compose 使用；请勿提交到版本库
HYSL_PG_PASSWORD=${PG_PASSWORD}
EOF

    cat > "${env_file}" <<EOF
# 由 deploy.sh 生成，systemd 读取；含密钥，权限 0600，请勿提交到版本库
HYSL_ENV=prod
HYSL_HTTP_ADDR=127.0.0.1:${APP_PORT}
HYSL_POSTGRES_DSN=postgres://hysl:${PG_PASSWORD}@127.0.0.1:5432/hysl?sslmode=disable
HYSL_REDIS_ADDR=127.0.0.1:6379
HYSL_AUTH_JWT_SECRET=${jwt_secret}
HYSL_AUTH_TICKET_TTL=45s
HYSL_BOOTSTRAP_ADMIN_USERNAME=${INITIAL_ADMIN_USER}
HYSL_BOOTSTRAP_ADMIN_PASSWORD=${INITIAL_ADMIN_PASSWORD}
HYSL_BOOTSTRAP_COMMANDER_USERNAME=${INITIAL_COMMANDER_USER}
HYSL_BOOTSTRAP_COMMANDER_PASSWORD=${INITIAL_COMMANDER_PASSWORD}
HYSL_BOOTSTRAP_TRAINEE_USERNAME=${INITIAL_TRAINEE_USER}
HYSL_BOOTSTRAP_TRAINEE_PASSWORD=${INITIAL_TRAINEE_PASSWORD}
HYSL_BOOTSTRAP_AUDITOR_USERNAME=${INITIAL_AUDITOR_USER}
HYSL_BOOTSTRAP_AUDITOR_PASSWORD=${INITIAL_AUDITOR_PASSWORD}
HYSL_BOOTSTRAP_OBSERVER_USERNAME=${INITIAL_OBSERVER_USER}
HYSL_BOOTSTRAP_OBSERVER_PASSWORD=${INITIAL_OBSERVER_PASSWORD}
HYSL_BOOTSTRAP_DEV_SEED=false
HYSL_STORAGE_ROOT=${HYSL_DATA}
HYSL_STORAGE_PACKAGE_DIR=${HYSL_DATA}/packages
HYSL_STORAGE_REPORT_DIR=${HYSL_DATA}/reports
HYSL_STORAGE_RECORDING_DIR=${HYSL_DATA}/recordings
HYSL_RECORDING_RETENTION=720h
HYSL_TARGET_IMAGE_SOURCE_DIR=${HYSL_SRC_DIR}
HYSL_RUNTIME_DRIVER=docker
HYSL_RUNTIME_DOCKER_HOST=unix:///var/run/docker.sock
HYSL_RUNTIME_NETWORK=${HYSL_NETWORK}
HYSL_LOG_LEVEL=info
HYSL_LOG_FORMAT=json
EOF

    chmod 0600 "${env_file}" "${compose_env}"
  fi

  write_admin_file
  chmod 0600 "${ADMIN_PASSWORD_FILE}"
  log "运行配置：${env_file}（0600），初始账号：${ADMIN_PASSWORD_FILE}"
  print_initial_credentials
}

# 从 env 文件读取键值。
env_value() {
  sed -n "s/^$2=//p" "$1" | head -1
}

# 生成 20 位随机口令（去掉 base64 特殊字符，便于终端/环境变量使用）。
random_password() {
  openssl rand -base64 24 | tr -d '/+=' | cut -c1-20
}

# 旧版本升级：补齐某个角色账号的用户名与口令，并更新对应 INITIAL_* 全局变量。
ensure_role_secret() {
  local env_file="$1" prefix="$2" default_user="$3"
  local user_var="INITIAL_${prefix}_USER"
  local pass_var="INITIAL_${prefix}_PASSWORD"
  local user pass
  user="$(env_value "${env_file}" "HYSL_BOOTSTRAP_${prefix}_USERNAME")"
  [[ -n "${user}" ]] || user="${default_user}"
  pass="$(env_value "${env_file}" "HYSL_BOOTSTRAP_${prefix}_PASSWORD")"
  if [[ -z "${pass}" ]]; then
    pass="$(random_password)"
    set_env_kv "${env_file}" "HYSL_BOOTSTRAP_${prefix}_USERNAME" "${user}"
    set_env_kv "${env_file}" "HYSL_BOOTSTRAP_${prefix}_PASSWORD" "${pass}"
    log "已补齐 ${user} 的初始口令（服务重启后为尚不存在的账号创建）"
  fi
  # shellcheck disable=SC2229
  printf -v "${user_var}" '%s' "${user}"
  printf -v "${pass_var}" '%s' "${pass}"
}

# 写入五类角色的初始账号文件（0600）。
write_admin_file() {
  {
    echo "# 浩宇攻防实验室 · 初始账号（首次部署自动创建）"
    echo "# 生成时间：$(date -Iseconds)"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${INITIAL_ADMIN_USER}" "靶场管理员" "${INITIAL_ADMIN_PASSWORD}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${INITIAL_COMMANDER_USER}" "演练负责人" "${INITIAL_COMMANDER_PASSWORD}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${INITIAL_TRAINEE_USER}" "演练队员" "${INITIAL_TRAINEE_PASSWORD}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${INITIAL_AUDITOR_USER}" "合规审计员" "${INITIAL_AUDITOR_PASSWORD}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${INITIAL_OBSERVER_USER}" "观察者" "${INITIAL_OBSERVER_PASSWORD}"
    echo "# 提示：首次登录后请立即修改口令（POST /api/v1/auth/password），并删除本文件。"
  } > "${ADMIN_PASSWORD_FILE}"
  chmod 0600 "${ADMIN_PASSWORD_FILE}"
}

# 在终端打印五类角色的初始账号与口令。
print_initial_credentials() {
  step "初始账号（首次部署自动创建）"
  printf '  %-12s %-12s %s\n' "用户名" "角色" "口令"
  printf '  %-12s %-12s %s\n' "${INITIAL_ADMIN_USER}" "靶场管理员" "${INITIAL_ADMIN_PASSWORD}"
  printf '  %-12s %-12s %s\n' "${INITIAL_COMMANDER_USER}" "演练负责人" "${INITIAL_COMMANDER_PASSWORD}"
  printf '  %-12s %-12s %s\n' "${INITIAL_TRAINEE_USER}" "演练队员" "${INITIAL_TRAINEE_PASSWORD}"
  printf '  %-12s %-12s %s\n' "${INITIAL_AUDITOR_USER}" "合规审计员" "${INITIAL_AUDITOR_PASSWORD}"
  printf '  %-12s %-12s %s\n' "${INITIAL_OBSERVER_USER}" "观察者" "${INITIAL_OBSERVER_PASSWORD}"
  log "凭据文件：${ADMIN_PASSWORD_FILE}（0600）"
  warn "首次登录后请立即修改口令；如某账号已存在，其口令不会被覆盖"
}

# SEED_DEMO=1 时启用额外演示账号（trainee2 等），不影响五类基础账号；=0 显式关闭。
apply_seed_demo() {
  case "${SEED_DEMO:-}" in
    1 | true | TRUE)
      set_env_kv "${HYSL_ETC}/hysl.env" "HYSL_BOOTSTRAP_DEV_SEED" "true"
      warn "SEED_DEMO=1：将额外创建演示账号 trainee2 等（基础账号不受影响）"
      ;;
    0 | false | FALSE)
      set_env_kv "${HYSL_ETC}/hysl.env" "HYSL_BOOTSTRAP_DEV_SEED" "false"
      log "已关闭额外演示账号（dev_seed=false）"
      ;;
  esac
}

# 登录探针：返回 0 表示用户名/口令可登录。
login_probe() {
  local username="$1" password="$2" payload code
  require_cmd jq
  payload="$(jq -nc --arg u "${username}" --arg p "${password}" '{username:$u,password:$p}')"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    -X POST "http://127.0.0.1:${APP_PORT}/api/v1/auth/login" \
    -H 'Content-Type: application/json' -d "${payload}" 2>/dev/null || true)"
  [[ "${code}" == "200" ]]
}

# 部署后逐一验证五类初始账号能否登录。
verify_initial_accounts() {
  step "验证初始账号登录"
  probe_account "${INITIAL_ADMIN_USER}" "${INITIAL_ADMIN_PASSWORD}" "靶场管理员"
  probe_account "${INITIAL_COMMANDER_USER}" "${INITIAL_COMMANDER_PASSWORD}" "演练负责人"
  probe_account "${INITIAL_TRAINEE_USER}" "${INITIAL_TRAINEE_PASSWORD}" "演练队员"
  probe_account "${INITIAL_AUDITOR_USER}" "${INITIAL_AUDITOR_PASSWORD}" "合规审计员"
  probe_account "${INITIAL_OBSERVER_USER}" "${INITIAL_OBSERVER_PASSWORD}" "观察者"
}

probe_account() {
  local username="$1" password="$2" label="$3"
  if login_probe "${username}" "${password}"; then
    log "登录验证通过：${label} ${username}"
  else
    warn "登录验证未通过：${label} ${username}（账号可能已存在且口令不同，请查看 ${ADMIN_PASSWORD_FILE}）"
  fi
}

# SEED_DEMO=1 时导入示例场景/授权书/演练，属于额外演示数据。
seed_demo_data() {
  case "${SEED_DEMO:-}" in
    1 | true | TRUE) ;;
    *) return 0 ;;
  esac
  step "导入额外演示数据（SEED_DEMO=1）"
  (
    set -a
    # shellcheck disable=SC1090,SC1091
    source "${HYSL_ETC}/hysl.env"
    set +a
    "${HYSL_CURRENT}/hysl-server" seed-demo -config "${HYSL_ETC}/config.yaml"
  ) || warn "演示数据导入失败（不影响平台使用），可稍后手工执行 seed-demo"
}

# 更新 env 文件中的单个键（存在则替换，不存在则追加）
set_env_kv() {
  local file="$1" key="$2" value="$3"
  if grep -q "^${key}=" "${file}"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "${file}"
  else
    printf '%s=%s\n' "${key}" "${value}" >> "${file}"
  fi
}

# 仅在 env 文件缺少该键时追加，保留用户已有配置
ensure_env_default() {
  local file="$1" key="$2" value="$3"
  if ! grep -q "^${key}=" "${file}"; then
    printf '%s=%s\n' "${key}" "${value}" >> "${file}"
    log "已补充 ${key}=${value}"
  fi
}

install_runtime_config() {
  local template="${HYSL_SRC_DIR}/deploy/config.prod.yaml"
  [[ -f "${template}" ]] || die "缺少配置模板：${template}"
  if [[ -f "${HYSL_ETC}/config.yaml" ]]; then
    log "复用已有配置：${HYSL_ETC}/config.yaml"
  else
    install -m 0640 -o root -g "${HYSL_USER}" "${template}" "${HYSL_ETC}/config.yaml"
    log "生成配置：${HYSL_ETC}/config.yaml"
  fi
  # 靶标实例访问入口随本次部署的域名/IP 更新
  set_env_kv "${HYSL_ETC}/hysl.env" "HYSL_RUNTIME_PUBLIC_HOST" "${PUBLIC_ADDR}"
}

# ---------- 基础依赖（PostgreSQL / Redis） ----------
compose() {
  docker compose -p hysl --env-file "${HYSL_ETC}/compose.env" \
    -f "${HYSL_SRC_DIR}/deploy/docker-compose.yml" "$@"
}

start_dependencies() {
  require_cmd docker
  docker compose version >/dev/null 2>&1 || die "缺少 docker compose 插件，请先执行 deploy/bootstrap.sh"
  step "启动基础依赖（PostgreSQL 17 + Redis 7）"
  compose up -d postgres redis || die "基础依赖启动失败，请检查 docker 状态与镜像是否可用"
}

wait_postgres() {
  step "等待 PostgreSQL 就绪"
  for _ in $(seq 1 60); do
    if compose exec -T postgres pg_isready -U hysl -d hysl >/dev/null 2>&1; then
      log "PostgreSQL 已就绪"
      return 0
    fi
    sleep 2
  done
  die "PostgreSQL 在 120 秒内未就绪，请执行 docker logs hysl-postgres 排查"
}

# ---------- 迁移与服务 ----------
run_migrate() {
  local binary="$1"
  step "执行数据库迁移"
  (
    set -a
    # shellcheck disable=SC1090,SC1091
    source "${HYSL_ETC}/hysl.env"
    set +a
    "${binary}" migrate -config "${HYSL_ETC}/config.yaml"
  ) || die "数据库迁移失败"
  log "迁移完成"
}

switch_current() {
  local release="$1"
  ln -sfn "${release}" "${HYSL_CURRENT}.tmp"
  mv -Tf "${HYSL_CURRENT}.tmp" "${HYSL_CURRENT}"
  log "current -> ${release}"
}

install_service_unit() {
  local unit_src="${HYSL_SRC_DIR}/deploy/systemd/${HYSL_SERVICE}.service"
  [[ -f "${unit_src}" ]] || die "缺少 systemd 单元：${unit_src}"
  step "注册 systemd 服务 ${HYSL_SERVICE}"
  install -m 0644 "${unit_src}" "/etc/systemd/system/${HYSL_SERVICE}.service"
  systemctl daemon-reload
  systemctl enable "${HYSL_SERVICE}" >/dev/null 2>&1 || true
}

restart_service() {
  if ! systemctl restart "${HYSL_SERVICE}"; then
    journalctl -u "${HYSL_SERVICE}" -n 50 --no-pager || true
    die "服务启动失败，请查看：journalctl -u ${HYSL_SERVICE} -n 100 --no-pager"
  fi
}

setup_container_network() {
  require_cmd docker
  step "初始化靶标容器网络 ${HYSL_NETWORK}"
  if ! docker network inspect "${HYSL_NETWORK}" >/dev/null 2>&1; then
    docker network create --driver bridge --label hysl.managed=true "${HYSL_NETWORK}" >/dev/null
    log "已创建网络 ${HYSL_NETWORK}"
  else
    log "网络已存在：${HYSL_NETWORK}"
  fi
  if id -u "${HYSL_USER}" >/dev/null 2>&1 && getent group docker >/dev/null 2>&1; then
    usermod -aG docker "${HYSL_USER}" || true
  fi
}

# ---------- Caddy ----------
# 按 ENABLE_DOMAINS / LAB_DOMAIN / SCREEN_DOMAIN / TLS_MODE 生成 /etc/caddy/Caddyfile。
# 证书由 Caddy 自动管理，本函数不写死任何证书路径。
# 站点约定：
#   - 主站：https://<LAB_DOMAIN>（TLS_MODE=off 时为 http://）
#   - 大屏：https://<SCREEN_DOMAIN>，根路径重定向到 /screen
#   - 兜底：http://<任意 Host>，用于 IP 直连或证书尚未就绪时访问
render_caddy() {
  require_cmd caddy

  local rendered
  rendered="$(mktemp)"
  generate_caddyfile "${rendered}"

  caddy validate --config "${rendered}" --adapter caddyfile >/dev/null 2>&1 \
    || { caddy validate --config "${rendered}" --adapter caddyfile; rm -f "${rendered}"; die "Caddy 配置校验失败"; }

  if [[ -f /etc/caddy/Caddyfile ]] && ! grep -q "HYSL-MANAGED" /etc/caddy/Caddyfile; then
    local backup
    backup="/etc/caddy/Caddyfile.bak.$(date +%Y%m%d%H%M%S)"
    cp -a /etc/caddy/Caddyfile "${backup}"
    warn "已备份原有 Caddy 配置到 ${backup}"
  fi
  install -d -m 0755 /etc/caddy
  install -m 0644 "${rendered}" /etc/caddy/Caddyfile
  rm -f "${rendered}"
  log "Caddy 配置已写入 /etc/caddy/Caddyfile"
}

# Caddy 发行版单元默认只允许写自己的日志目录；追加一个 drop-in 放行实验室日志目录。
setup_caddy_logdir() {
  local dir="/etc/systemd/system/caddy.service.d"
  install -d -m 0755 "${dir}"
  cat > "${dir}/hysl.conf" <<EOF
[Service]
# 由 deploy/deploy.sh 生成：允许 Caddy 写入浩宇实验室访问日志
ReadWritePaths=${HYSL_LOG_DIR}
EOF
  systemctl daemon-reload
}

# 生成 Caddyfile 到指定路径（与 render_caddy 拆分，便于离线校验）。
generate_caddyfile() {
  local out="$1"
  local auto_https="off" hsts="" scheme="" redirects="0" screen_url="未启用域名"
  if [[ "${ENABLE_DOMAINS}" == "1" ]]; then
    if [[ "${TLS_MODE}" == "off" ]]; then
      scheme="http"
    else
      scheme="https"
      auto_https="" # 留空表示使用 Caddy 默认的自动 HTTPS
      redirects="1"
      hsts='Strict-Transport-Security "max-age=31536000; includeSubDomains"'
    fi
    screen_url="${scheme}://${SCREEN_DOMAIN}/screen"
  fi

  # 共享站点片段：静态资源 + API/WS 反代 + SPA 回退
  {
    cat <<EOF
# 本文件由 deploy/deploy.sh 生成（HYSL-MANAGED），请勿手工修改。
# 修改入口请调整 deploy/lib/common.sh:generate_caddyfile 或 deploy/Caddyfile 示例后重新部署。
# 主站：${SITE_URL}；大屏：${screen_url}

{
EOF
    if [[ -n "${auto_https}" ]]; then
      printf '\tauto_https %s\n' "${auto_https}"
    fi
    cat <<EOF
	admin off
}

(hysl_app) {
	encode zstd gzip
	root * ${HYSL_CURRENT}/web

	header {
EOF
    if [[ -n "${hsts}" ]]; then
      printf '\t\t%s\n' "${hsts}"
    fi
    cat <<EOF
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		Permissions-Policy "geolocation=(), microphone=(), camera=()"
		Content-Security-Policy "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; font-src 'self' data:"
		-Server
	}

	# WebSocket：事件通道与浏览器终端，关闭缓冲保证实时性
	@ws path /ws/*
	handle @ws {
		reverse_proxy 127.0.0.1:${APP_PORT} {
			flush_interval -1
		}
	}

	handle /api/* {
		reverse_proxy 127.0.0.1:${APP_PORT}
	}

	handle /healthz {
		reverse_proxy 127.0.0.1:${APP_PORT}
	}

	# 前端单页应用回退
	handle {
		try_files {path} /index.html
		file_server
	}

	log {
		output file ${HYSL_LOG_DIR}/caddy-access.log {
			roll_size 50MiB
			roll_keep 10
		}
		format json
	}
}

# 大屏站点：根路径进入 /screen，其余路由与主站一致
(hysl_screen_app) {
	handle / {
		redir / /screen 302
	}
	import hysl_app
}
EOF

    if [[ "${ENABLE_DOMAINS}" == "1" ]]; then
      cat <<EOF

# 靶场主站（门户 / 登录 / 工作台 / 复盘）
${scheme}://${LAB_DOMAIN} {
	import hysl_app
}

# 态势大屏
${scheme}://${SCREEN_DOMAIN} {
	import hysl_screen_app
}
EOF
      if [[ "${redirects}" == "1" ]]; then
        cat <<EOF

# 域名 HTTP 入口统一跳转 HTTPS
http://${LAB_DOMAIN} {
	redir https://{host}{uri} permanent
}
http://${SCREEN_DOMAIN} {
	redir https://{host}{uri} permanent
}
EOF
      fi
    fi

    cat <<EOF

# IP 直连兜底：无域名、或证书尚未签发时仍可通过 http://<服务器IP>/ 访问
http:// {
	import hysl_app
}
EOF
  } > "${out}"
}

reload_caddy() {
  step "重载 Caddy"
  if systemctl is-active --quiet caddy; then
    systemctl reload caddy 2>/dev/null || systemctl restart caddy
  else
    systemctl enable --now caddy
  fi
  systemctl is-active --quiet caddy || die "Caddy 启动失败，请查看：journalctl -u caddy -n 100 --no-pager"
  log "Caddy 已运行"
}

# ---------- 健康检查 ----------
health_check() {
  local url="http://127.0.0.1:${APP_PORT}/healthz"
  for _ in $(seq 1 "${HEALTH_TIMEOUT}"); do
    if curl -fsS --max-time 2 "${url}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# 入口自检：通过本机回环访问 Caddy，验证站点路由可用。
# 证书签发依赖 DNS 与 80/443 放通，首次可能尚未就绪，因此失败只提示不中断。
edge_probe() {
  local url host
  if [[ "${ENABLE_DOMAINS}" == "1" && "${TLS_MODE}" != "off" ]]; then
    host="${LAB_DOMAIN}"
    url="https://${host}/healthz"
    for _ in $(seq 1 10); do
      if curl -kfsS --max-time 5 --resolve "${host}:443:127.0.0.1" "${url}" >/dev/null 2>&1; then
        log "入口自检通过：https://${host}/"
        return 0
      fi
      sleep 1
    done
    warn "入口自检未通过：${url}（多为 DNS 未生效或 80/443 未放通，证书签发可能仍在进行）"
    return 0
  fi

  host="${LAB_DOMAIN}"
  [[ "${ENABLE_DOMAINS}" == "1" ]] || host="${LOCAL_IP}"
  url="http://${host}/healthz"
  for _ in $(seq 1 10); do
    if curl -fsS --max-time 5 -H "Host: ${host}" "http://127.0.0.1/healthz" >/dev/null 2>&1; then
      log "入口自检通过：http://${host}/"
      return 0
    fi
    sleep 1
  done
  warn "入口自检未通过：${url}（请检查 caddy 状态与端口 80 是否被占用）"
  return 0
}

# ---------- 其他 ----------
prune_releases() {
  local keep_from="${1:-}" keep_to="${2:-}"
  mapfile -t releases < <(find "${HYSL_RELEASES}" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort)
  local total="${#releases[@]}"
  if (( total <= RELEASE_KEEP )); then
    return 0
  fi
  local removable=$((total - RELEASE_KEEP))
  local item
  for item in "${releases[@]}"; do
    (( removable > 0 )) || break
    if [[ "${item}" == "${keep_from}" || "${item}" == "${keep_to}" ]]; then
      continue
    fi
    rm -rf "${HYSL_RELEASES:?}/${item}"
    log "清理旧版本：${item}"
    removable=$((removable - 1))
  done
}
