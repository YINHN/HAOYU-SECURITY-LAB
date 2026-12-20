#!/bin/sh
# 浩宇攻防实验室 · 配置与初始账号初始化（一次性容器）
#
# 幂等：/etc/hysl 卷已存在配置时复用密钥，只刷新域名、端口段等部署参数；
# 首次运行生成 JWT 密钥与五类角色随机口令，并写入 /etc/hysl/initial-admin.txt。
set -eu

ETC_DIR="${HYSL_ETC_DIR:-/etc/hysl}"
DATA_DIR="${HYSL_DATA_DIR:-/var/lib/hysl}"
TEMPLATE="${HYSL_CONFIG_TEMPLATE:-/opt/hysl/templates/config.prod.yaml}"
ENV_FILE="${ETC_DIR}/hysl.env"
CONFIG_FILE="${ETC_DIR}/config.yaml"
CREDENTIAL_FILE="${ETC_DIR}/initial-admin.txt"
SERVICE_UID="${HYSL_SERVICE_UID:-10001}"

log() { printf '[hysl-init] %s\n' "$*"; }
warn() { printf '[hysl-init][warn] %s\n' "$*" >&2; }

random_hex() { openssl rand -hex "$1"; }
random_password() { openssl rand -base64 24 | tr -d '/+=' | cut -c1-20; }

get_kv() {
    # get_kv <file> <key>
    sed -n "s/^$2=//p" "$1" 2>/dev/null | head -1
}

set_kv() {
    # set_kv <file> <key> <value>：存在则替换，不存在则追加；不使用 sed，避免 URL/特殊字符转义问题。
    file="$1"
    key="$2"
    value="$3"
    tmp="${file}.tmp"
    if grep -q "^${key}=" "$file" 2>/dev/null; then
        awk -v k="${key}" -v v="${value}" '
            { pos = index($0, "="); name = pos ? substr($0, 1, pos - 1) : $0 }
            name == k { print k "=" v; next }
            { print }
        ' "$file" > "$tmp"
    else
        cp "$file" "$tmp"
        printf '%s=%s\n' "$key" "$value" >> "$tmp"
    fi
    cat "$tmp" > "$file"
    rm -f "$tmp"
}

ensure_kv() {
    # ensure_kv <file> <key> <value>：仅在缺失时写入，保留既有密钥。
    file="$1"
    key="$2"
    value="$3"
    if ! grep -q "^${key}=" "$file" 2>/dev/null; then
        printf '%s=%s\n' "$key" "$value" >> "$file"
    fi
}

require_env() {
    # require_env <name>
    eval "value=\${$1:-}"
    if [ -z "${value}" ]; then
        warn "缺少必需环境变量 $1"
        exit 1
    fi
}

require_env HYSL_PG_PASSWORD

umask 077
mkdir -p "${ETC_DIR}" "${DATA_DIR}/packages" "${DATA_DIR}/reports" "${DATA_DIR}/recordings" "${DATA_DIR}/backup"

if [ ! -f "${CONFIG_FILE}" ]; then
    if [ ! -f "${TEMPLATE}" ]; then
        warn "缺少配置模板 ${TEMPLATE}"
        exit 1
    fi
    cp "${TEMPLATE}" "${CONFIG_FILE}"
    log "已生成 ${CONFIG_FILE}"
else
    log "复用已有配置 ${CONFIG_FILE}"
fi

if [ ! -f "${ENV_FILE}" ]; then
    : > "${ENV_FILE}"
    log "首次初始化运行环境文件 ${ENV_FILE}"
fi

admin_user="${HYSL_ADMIN_USER:-admin}"
[ -n "${admin_user}" ] || admin_user="admin"

# ---- 只生成一次的秘密 ----
if [ -z "$(get_kv "${ENV_FILE}" HYSL_AUTH_JWT_SECRET)" ]; then
    set_kv "${ENV_FILE}" HYSL_AUTH_JWT_SECRET "$(random_hex 32)"
fi

ensure_account() {
    # ensure_account <PREFIX> <默认用户名> <可选口令>
    prefix="$1"
    default_user="$2"
    provided_password="${3:-}"
    user_key="HYSL_BOOTSTRAP_${prefix}_USERNAME"
    pass_key="HYSL_BOOTSTRAP_${prefix}_PASSWORD"
    ensure_kv "${ENV_FILE}" "${user_key}" "${default_user}"
    if [ -z "$(get_kv "${ENV_FILE}" "${pass_key}")" ]; then
        if [ -n "${provided_password}" ]; then
            if [ "${#provided_password}" -lt 10 ]; then
                warn "HYSL_ADMIN_PASSWORD 长度至少 10 位"
                exit 1
            fi
            password="${provided_password}"
        else
            password="$(random_password)"
        fi
        set_kv "${ENV_FILE}" "${pass_key}" "${password}"
    fi
}

ensure_account ADMIN "${admin_user}" "${HYSL_ADMIN_PASSWORD:-}"
ensure_account COMMANDER "commander1" ""
ensure_account TRAINEE "trainee1" ""
ensure_account AUDITOR "auditor1" ""
ensure_account OBSERVER "observer1" ""

# ---- 随部署变化的运行参数 ----
site_url="${HYSL_SITE_URL:-http://127.0.0.1}"
public_host="${HYSL_PUBLIC_HOST:-127.0.0.1}"
port_start="${HYSL_TARGET_PORT_START:-20000}"
port_end="${HYSL_TARGET_PORT_END:-20199}"
seed_demo="${SEED_DEMO:-0}"
case "${seed_demo}" in
    1 | true | TRUE) dev_seed="true" ;;
    *) dev_seed="false" ;;
esac

set_kv "${ENV_FILE}" HYSL_ENV "prod"
set_kv "${ENV_FILE}" HYSL_CONFIG "${CONFIG_FILE}"
set_kv "${ENV_FILE}" HYSL_HTTP_ADDR ":8080"
set_kv "${ENV_FILE}" HYSL_HTTP_PUBLIC_BASE_URL "${site_url}"
set_kv "${ENV_FILE}" HYSL_POSTGRES_DSN "postgres://hysl:${HYSL_PG_PASSWORD}@postgres:5432/hysl?sslmode=disable"
set_kv "${ENV_FILE}" HYSL_REDIS_ADDR "redis:6379"
set_kv "${ENV_FILE}" HYSL_DOCKER_HOST "tcp://dind:2375"
set_kv "${ENV_FILE}" HYSL_RUNTIME_DRIVER "docker"
set_kv "${ENV_FILE}" HYSL_RUNTIME_PUBLIC_HOST "${public_host}"
set_kv "${ENV_FILE}" HYSL_RUNTIME_BIND_HOST "0.0.0.0"
set_kv "${ENV_FILE}" HYSL_RUNTIME_NETWORK "hysl-targets"
set_kv "${ENV_FILE}" HYSL_RUNTIME_PORT_RANGE_START "${port_start}"
set_kv "${ENV_FILE}" HYSL_RUNTIME_PORT_RANGE_END "${port_end}"
set_kv "${ENV_FILE}" HYSL_STORAGE_ROOT "${DATA_DIR}"
set_kv "${ENV_FILE}" HYSL_STORAGE_PACKAGE_DIR "${DATA_DIR}/packages"
set_kv "${ENV_FILE}" HYSL_STORAGE_REPORT_DIR "${DATA_DIR}/reports"
set_kv "${ENV_FILE}" HYSL_STORAGE_RECORDING_DIR "${DATA_DIR}/recordings"
set_kv "${ENV_FILE}" HYSL_RECORDING_RETENTION "${HYSL_RECORDING_RETENTION:-720h}"
set_kv "${ENV_FILE}" HYSL_TARGET_IMAGE_SOURCE_DIR "/opt/hysl/src"
set_kv "${ENV_FILE}" HYSL_TARGET_IMAGE_BUILD_TIMEOUT "${HYSL_TARGET_IMAGE_BUILD_TIMEOUT:-30m}"
set_kv "${ENV_FILE}" HYSL_BOOTSTRAP_DEV_SEED "${dev_seed}"
set_kv "${ENV_FILE}" HYSL_LOG_LEVEL "${HYSL_LOG_LEVEL:-info}"
set_kv "${ENV_FILE}" HYSL_LOG_FORMAT "${HYSL_LOG_FORMAT:-json}"

chmod 0600 "${ENV_FILE}"
chmod 0640 "${CONFIG_FILE}"

# ---- 初始账号凭据文件 ----
admin_password="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_ADMIN_PASSWORD)"
commander_user="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_COMMANDER_USERNAME)"
commander_password="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_COMMANDER_PASSWORD)"
trainee_user="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_TRAINEE_USERNAME)"
trainee_password="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_TRAINEE_PASSWORD)"
auditor_user="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_AUDITOR_USERNAME)"
auditor_password="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_AUDITOR_PASSWORD)"
observer_user="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_OBSERVER_USERNAME)"
observer_password="$(get_kv "${ENV_FILE}" HYSL_BOOTSTRAP_OBSERVER_PASSWORD)"

{
    echo "# 浩宇攻防实验室 · 初始账号（首次启动自动创建，已存在的账号不会被覆盖）"
    echo "# 生成时间：$(date -Iseconds)"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${admin_user}" "靶场管理员" "${admin_password}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${commander_user}" "演练负责人" "${commander_password}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${trainee_user}" "演练队员" "${trainee_password}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${auditor_user}" "合规审计员" "${auditor_password}"
    printf '用户名：%-12s 角色：%-10s 口令：%s\n' "${observer_user}" "观察者" "${observer_password}"
    echo "# 提示：首次登录后请立即修改口令（POST /api/v1/auth/password），并删除本文件。"
} > "${CREDENTIAL_FILE}"
chmod 0600 "${CREDENTIAL_FILE}"

chown -R "${SERVICE_UID}:${SERVICE_UID}" "${ETC_DIR}" "${DATA_DIR}"
chmod 0750 "${ETC_DIR}" "${DATA_DIR}"

log "配置就绪：${CONFIG_FILE}、${ENV_FILE}（0600）"
log "初始账号："
printf '  %-12s %-12s %s\n' "用户名" "角色" "口令"
printf '  %-12s %-12s %s\n' "${admin_user}" "靶场管理员" "${admin_password}"
printf '  %-12s %-12s %s\n' "${commander_user}" "演练负责人" "${commander_password}"
printf '  %-12s %-12s %s\n' "${trainee_user}" "演练队员" "${trainee_password}"
printf '  %-12s %-12s %s\n' "${auditor_user}" "合规审计员" "${auditor_password}"
printf '  %-12s %-12s %s\n' "${observer_user}" "观察者" "${observer_password}"
log "Docker endpoint：tcp://dind:2375；靶标端口段：${port_start}-${port_end}"
