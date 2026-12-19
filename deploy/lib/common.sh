# 浩宇攻防实验室 · 共享部署函数库
#
# 该文件由 bootstrap.sh / deploy.sh / update.sh 以 `source` 方式引入，不单独执行。
# 约定：调用方在 source 前设置 `set -euo pipefail`；本文件只定义变量与函数，不做任何副作用。

# ---------- 版本固定 ----------
GO_VERSION="${GO_VERSION:-1.27.1}"
NODE_VERSION="${NODE_VERSION:-24.13.0}"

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
  export PATH="$(go_bin_dir):$(node_home_dir)/bin:${PATH}"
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

ensure_dirs() {
  install -d -m 0755 "${HYSL_ROOT}" "${HYSL_RELEASES}"
  install -d -m 0750 -o "${HYSL_USER}" -g "${HYSL_USER}" \
    "${HYSL_DATA}" "${HYSL_DATA}/packages" "${HYSL_DATA}/reports" "${HYSL_DATA}/backup"
  # Caddy 需要写访问日志目录
  install -d -m 0750 "${HYSL_LOG_DIR}"
  if id -u caddy >/dev/null 2>&1; then
    chown caddy:caddy "${HYSL_LOG_DIR}"
  fi
  install -d -m 0750 "${HYSL_ETC}"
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
  RELEASE_DIR="${HYSL_RELEASES}/$(date +%Y%m%d%H%M%S)"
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

# ---------- 配置与密钥 ----------
random_hex() { openssl rand -hex "$1"; }

# 生成（或复用）运行配置：/etc/hysl/hysl.env 与 /etc/hysl/compose.env
# 结果：INITIAL_ADMIN_USER / ADMIN_PASSWORD_FILE / PG_PASSWORD
ensure_secrets() {
  require_cmd openssl
  local env_file="${HYSL_ETC}/hysl.env"
  local compose_env="${HYSL_ETC}/compose.env"
  INITIAL_ADMIN_USER="${HYSL_ADMIN_USER:-admin}"
  ADMIN_PASSWORD_FILE="${HYSL_ETC}/initial-admin.txt"

  if [[ -f "${env_file}" && -f "${compose_env}" ]]; then
    log "复用已有密钥：${env_file}"
    PG_PASSWORD="$(sed -n 's/^HYSL_PG_PASSWORD=//p' "${compose_env}" | head -1)"
    [[ -n "${PG_PASSWORD}" ]] || die "compose.env 缺少 HYSL_PG_PASSWORD，请删除 ${compose_env} 后重试"
    return 0
  fi

  step "生成运行密钥与配置"
  local backup_suffix
  backup_suffix="$(date +%Y%m%d%H%M%S)"
  [[ -f "${env_file}" ]] && cp -a "${env_file}" "${env_file}.bak.${backup_suffix}"
  [[ -f "${compose_env}" ]] && cp -a "${compose_env}" "${compose_env}.bak.${backup_suffix}"

  PG_PASSWORD="$(random_hex 16)"
  local jwt_secret admin_password
  jwt_secret="$(random_hex 32)"
  admin_password="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-20)"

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
HYSL_BOOTSTRAP_ADMIN_PASSWORD=${admin_password}
HYSL_BOOTSTRAP_DEV_SEED=false
HYSL_STORAGE_ROOT=${HYSL_DATA}
HYSL_STORAGE_PACKAGE_DIR=${HYSL_DATA}/packages
HYSL_STORAGE_REPORT_DIR=${HYSL_DATA}/reports
HYSL_RUNTIME_DRIVER=docker
HYSL_RUNTIME_DOCKER_HOST=unix:///var/run/docker.sock
HYSL_RUNTIME_NETWORK=${HYSL_NETWORK}
HYSL_LOG_LEVEL=info
HYSL_LOG_FORMAT=json
EOF

  chmod 0600 "${env_file}" "${compose_env}"
  {
    echo "初始管理员账号：${INITIAL_ADMIN_USER}"
    echo "初始管理员口令：${admin_password}"
    echo "生成时间：$(date -Iseconds)"
    echo "提示：首次登录后请立即修改口令，并删除本文件。"
  } > "${ADMIN_PASSWORD_FILE}"
  chmod 0600 "${ADMIN_PASSWORD_FILE}"
  log "密钥已生成：${env_file}（0600），初始口令见 ${ADMIN_PASSWORD_FILE}"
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

install_runtime_config() {
  local template="${HYSL_SRC_DIR}/deploy/config.prod.yaml"
  [[ -f "${template}" ]] || die "缺少配置模板：${template}"
  if [[ -f "${HYSL_ETC}/config.yaml" ]]; then
    log "复用已有配置：${HYSL_ETC}/config.yaml"
  else
    install -m 0640 "${template}" "${HYSL_ETC}/config.yaml"
    log "生成配置：${HYSL_ETC}/config.yaml"
  fi
  # 对外访问地址随本次部署的域名/IP 更新（容器内靶标入口）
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
  local i
  for i in $(seq 1 60); do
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
    # shellcheck disable=SC1090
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
  systemctl restart "${HYSL_SERVICE}" || die "服务启动失败，请查看：journalctl -u ${HYSL_SERVICE} -n 100 --no-pager"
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
# 参数：site_addr（如 ":80" / "https://example.com"）、auto_https（on/off）
render_caddy() {
  local site_addr="$1" auto_https="$2"
  local template="${HYSL_SRC_DIR}/deploy/Caddyfile.template"
  [[ -f "${template}" ]] || die "缺少 Caddy 模板：${template}"
  require_cmd caddy

  local rendered
  rendered="$(mktemp)"
  sed -e "s|__SITE_ADDR__|${site_addr}|g" \
    -e "s|__AUTO_HTTPS__|${auto_https}|g" \
    -e "s|__ROOT__|${HYSL_CURRENT}/web|g" \
    -e "s|__PORT__|${APP_PORT}|g" \
    "${template}" > "${rendered}"

  caddy validate --config "${rendered}" --adapter caddyfile >/dev/null 2>&1 \
    || { caddy validate --config "${rendered}" --adapter caddyfile; rm -f "${rendered}"; die "Caddy 配置校验失败"; }

  if [[ -f /etc/caddy/Caddyfile ]] && ! grep -q "HYSL-MANAGED" /etc/caddy/Caddyfile; then
    local backup="/etc/caddy/Caddyfile.bak.$(date +%Y%m%d%H%M%S)"
    cp -a /etc/caddy/Caddyfile "${backup}"
    warn "已备份原有 Caddy 配置到 ${backup}"
  fi
  install -d -m 0755 /etc/caddy
  install -m 0644 "${rendered}" /etc/caddy/Caddyfile
  rm -f "${rendered}"
  log "Caddy 配置已写入 /etc/caddy/Caddyfile（站点 ${site_addr}）"
}

reload_caddy() {
  step "重载 Caddy"
  if systemctl is-active --quiet caddy; then
    systemctl reload caddy 2>/dev/null || systemctl restart caddy
  else
    systemctl enable --now caddy
  fi
  log "Caddy 已运行"
}

# ---------- 健康检查 ----------
health_check() {
  local url="http://127.0.0.1:${APP_PORT}/healthz"
  local i
  for i in $(seq 1 "${HEALTH_TIMEOUT}"); do
    if curl -fsS --max-time 2 "${url}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# ---------- 其他 ----------
detect_public_addr() {
  if [[ -n "${DOMAIN:-}" ]]; then
    PUBLIC_ADDR="${DOMAIN}"
  else
    PUBLIC_ADDR="$(hostname -I 2>/dev/null | awk '{print $1}')"
    if [[ -z "${PUBLIC_ADDR}" ]]; then
      PUBLIC_ADDR="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit }}')"
    fi
    [[ -n "${PUBLIC_ADDR}" ]] || PUBLIC_ADDR="127.0.0.1"
  fi
}

site_url() {
  if [[ -n "${DOMAIN:-}" ]]; then
    echo "${SITE_SCHEME}://${DOMAIN}"
  else
    echo "http://${PUBLIC_ADDR}"
  fi
}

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
