#!/usr/bin/env bash
# 浩宇攻防实验室 · 清空本机并准备重装（危险操作）
#
# 默认只打印将删除的内容并退出；确认无误后加 --yes 执行，执行前还需输入 RESET。
#
# 用法：
#   sudo deploy/reset.sh                     # 只打印计划（等同 --dry-run）
#   sudo deploy/reset.sh --yes               # 执行，需输入 RESET 二次确认
#   sudo deploy/reset.sh --yes --keep-targets  # 保留 hysl/target-* 镜像
#   sudo deploy/reset.sh --dry-run           # 只打印计划
set -euo pipefail

# 解析脚本绝对路径（支持任意 cwd、sudo 与软链），并校验依赖库是否随包解压
SCRIPT_PATH="${BASH_SOURCE[0]}"
if command -v readlink >/dev/null 2>&1; then
  SCRIPT_PATH="$(readlink -f -- "${SCRIPT_PATH}" 2>/dev/null || printf '%s' "${BASH_SOURCE[0]}")"
fi
SCRIPT_DIR="$(cd -- "$(dirname -- "${SCRIPT_PATH}")" >/dev/null 2>&1 && pwd -P)" || SCRIPT_DIR=""
COMMON_LIB="${SCRIPT_DIR}/lib/common.sh"
if [[ -z "${SCRIPT_DIR}" || ! -r "${COMMON_LIB}" ]]; then
  cat >&2 <<EOF
[error] 部署脚本不完整：找不到依赖库 lib/common.sh
  当前脚本：${BASH_SOURCE[0]}
  期望路径：${COMMON_LIB}
处理方式：
  1. 解压完整脚本包，保留 lib/common.sh 与 *.sh 的相对目录结构；
  2. 进入解压后的 hysl-deploy-scripts/ 目录执行：sudo ./reset.sh
  3. 不要只单独复制某个 .sh 文件到 /root 等目录。
EOF
  exit 1
fi
# shellcheck source=lib/common.sh
source "${COMMON_LIB}"

YES=0
DRY_RUN=0
KEEP_TARGETS=0

usage() {
  cat <<'EOF'
用法：reset.sh [选项]

默认只打印将删除的内容并退出。

  --yes           执行清空（仍需输入 RESET 二次确认）
  --dry-run       只打印计划，不执行
  --keep-targets  保留 hysl/target-* 靶标镜像（默认删除）
  -h, --help      显示帮助

将停止并禁用 hysl-server，移除 HYSL 管理的 Caddy 站点配置（保留 Caddy 本体），
删除 hysl 容器、数据卷、hysl-targets 网络，以及 /opt/hysl、/etc/hysl、/var/lib/hysl。
数据库与靶标实例数据会被清空且不可恢复。
EOF
}

while (( $# > 0 )); do
  case "$1" in
    --yes) YES=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --keep-targets) KEEP_TARGETS=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      die "未知参数：$1（使用 --help 查看用法）"
      ;;
  esac
  shift
done

require_root "$@"
require_systemd

# 未显式 --yes 时一律按 dry-run 处理
if (( YES == 0 )); then
  DRY_RUN=1
fi

docker_ready() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

unit_file="/etc/systemd/system/${HYSL_SERVICE}.service"
caddy_file="/etc/caddy/Caddyfile"
caddy_dropin="/etc/systemd/system/caddy.service.d/hysl.conf"

caddy_managed() {
  [[ -f "${caddy_file}" ]] && grep -q "HYSL-MANAGED" "${caddy_file}"
}

list_containers() {
  docker_ready || return 0
  docker ps -aq --filter "label=hysl.managed=true" 2>/dev/null || true
}

list_volumes() {
  docker_ready || return 0
  docker volume ls --format '{{.Name}}' 2>/dev/null | grep -E '^hysl_hysl-(pgdata|redis)$' || true
}

list_networks() {
  docker_ready || return 0
  if docker network inspect "${HYSL_NETWORK}" >/dev/null 2>&1; then
    printf '%s\n' "${HYSL_NETWORK}"
  fi
}

list_images() {
  docker_ready || return 0
  docker images --format '{{.Repository}}:{{.Tag}}' 'hysl/target-*' 2>/dev/null || true
}

print_plan() {
  step "清空计划（本机：$(hostname)）"
  warn "数据库（PostgreSQL）与靶标实例数据会被清空，且不可恢复"
  printf '\n  将停止并禁用 systemd 服务：%s\n' "${HYSL_SERVICE}"
  printf '  将删除 systemd 单元：%s\n' "${unit_file}"
  if caddy_managed; then
    printf '  将停止并禁用 Caddy，备份并移除 HYSL 站点配置：%s\n' "${caddy_file}"
  else
    printf '  Caddy：未发现 HYSL-MANAGED 配置，将保留现有 Caddy 站点配置\n'
  fi
  if [[ -f "${caddy_dropin}" ]]; then
    printf '  将删除 Caddy drop-in：%s\n' "${caddy_dropin}"
  fi

  local containers volumes networks images item
  containers="$(list_containers)"
  volumes="$(list_volumes)"
  networks="$(list_networks)"
  images="$(list_images)"

  if [[ -n "${containers}" ]]; then
    printf '  将删除容器（label=hysl.managed=true）：%s\n' "$(echo "${containers}" | tr '\n' ' ')"
  else
    printf '  容器：无 hysl 标签容器\n'
  fi
  if [[ -n "${volumes}" ]]; then
    printf '  将执行 docker compose down -v 并删除数据卷：%s\n' "$(echo "${volumes}" | tr '\n' ' ')"
  else
    printf '  数据卷：无 hysl 数据卷\n'
  fi
  if [[ -n "${networks}" ]]; then
    printf '  将删除网络：%s\n' "${networks}"
  else
    printf '  网络：%s 不存在\n' "${HYSL_NETWORK}"
  fi

  if (( KEEP_TARGETS == 1 )); then
    printf '  靶标镜像：保留 hysl/target-*（--keep-targets）\n'
  elif [[ -n "${images}" ]]; then
    printf '  将删除靶标镜像：%s\n' "$(echo "${images}" | tr '\n' ' ')"
  else
    printf '  靶标镜像：无 hysl/target-* 镜像\n'
  fi

  printf '  将删除目录：%s %s %s\n' "${HYSL_ROOT}" "${HYSL_ETC}" "${HYSL_DATA}"
  printf '\n'
}

confirm_reset() {
  local answer=""
  printf '确认清空请输入 RESET（其他输入取消）：' >&2
  if ! IFS= read -r answer; then
    die "未收到确认输入，已取消"
  fi
  [[ "${answer}" == "RESET" ]] || die "确认失败，已取消（未做任何修改）"
}

reset_systemd() {
  if [[ -f "${unit_file}" ]] || systemctl cat "${HYSL_SERVICE}" >/dev/null 2>&1; then
    step "停止并禁用 ${HYSL_SERVICE}"
    systemctl stop "${HYSL_SERVICE}" 2>/dev/null || warn "停止 ${HYSL_SERVICE} 失败（可能已停止）"
    systemctl disable "${HYSL_SERVICE}" 2>/dev/null || warn "禁用 ${HYSL_SERVICE} 失败（可能已禁用）"
    rm -f "${unit_file}"
    systemctl daemon-reload || true
    log "已移除 systemd 单元 ${unit_file}"
  else
    log "未发现 ${HYSL_SERVICE} 服务，跳过"
  fi
}

reset_caddy() {
  if [[ -f "${caddy_dropin}" ]]; then
    rm -f "${caddy_dropin}"
    systemctl daemon-reload || true
    log "已移除 Caddy drop-in ${caddy_dropin}"
  fi
  if caddy_managed; then
    step "停止 Caddy 并移除 HYSL 站点配置（保留 Caddy 本体）"
    local backup
    backup="${caddy_file}.hysl-reset.$(date +%Y%m%d%H%M%S)"
    cp -a "${caddy_file}" "${backup}"
    rm -f "${caddy_file}"
    systemctl stop caddy 2>/dev/null || true
    systemctl disable caddy 2>/dev/null || true
    log "原配置已备份到 ${backup}；Caddy 已停止并禁用"
  else
    warn "未发现 HYSL-MANAGED 的 Caddyfile，保留现有 Caddy 配置"
  fi
}

reset_docker() {
  if ! docker_ready; then
    warn "Docker 不可用，跳过容器/卷/网络/镜像清理"
    return 0
  fi
  step "清理 Docker 资源"

  local compose_file="${HYSL_SRC_DIR}/deploy/docker-compose.yml"
  if [[ -f "${compose_file}" ]]; then
    local args=(-p hysl -f "${compose_file}")
    [[ -f "${HYSL_ETC}/compose.env" ]] && args+=(--env-file "${HYSL_ETC}/compose.env")
    if docker compose "${args[@]}" down -v --remove-orphans; then
      log "已执行 docker compose down -v（PostgreSQL/Redis 数据卷已删除）"
    else
      warn "docker compose down -v 失败，继续清理残留容器与卷"
    fi
  else
    warn "未找到 ${compose_file}，改用容器/卷名直接清理"
  fi

  local containers
  containers="$(list_containers)"
  if [[ -n "${containers}" ]]; then
    # shellcheck disable=SC2086
    docker rm -f ${containers} >/dev/null 2>&1 || warn "删除部分容器失败"
    log "已删除 hysl 标签容器"
  fi
  docker rm -f hysl-postgres hysl-redis >/dev/null 2>&1 || true
  docker volume rm -f hysl_hysl-pgdata hysl_hysl-redis >/dev/null 2>&1 || true

  if docker network inspect "${HYSL_NETWORK}" >/dev/null 2>&1; then
    docker network rm "${HYSL_NETWORK}" >/dev/null 2>&1 || warn "删除网络 ${HYSL_NETWORK} 失败（可能仍被使用）"
    log "已删除网络 ${HYSL_NETWORK}"
  fi

  if (( KEEP_TARGETS == 1 )); then
    log "按 --keep-targets 保留 hysl/target-* 镜像"
  else
    local images
    images="$(list_images)"
    if [[ -n "${images}" ]]; then
      # shellcheck disable=SC2086
      docker rmi -f ${images} >/dev/null 2>&1 || warn "部分靶标镜像删除失败"
      log "已删除 hysl/target-* 镜像"
    fi
  fi
}

reset_files() {
  step "删除运行目录"
  local path
  for path in "${HYSL_ROOT}" "${HYSL_ETC}" "${HYSL_DATA}"; do
    if [[ -e "${path}" ]]; then
      rm -rf -- "${path}"
      log "已删除 ${path}"
    else
      log "${path} 不存在，跳过"
    fi
  done
}

next_steps() {
  step "清空完成"
  warn "数据库与靶标实例数据已清空，无法恢复"
  cat <<'EOF'

下一步重新安装：
  1. git clone https://github.com/YINHN/HAOYU-SECURITY-LAB.git /opt/hysl-deploy
  2. cd /opt/hysl-deploy && sudo deploy/bootstrap.sh
  3. sudo deploy/deploy.sh

如需靶标镜像，部署后执行：
  sudo /opt/hysl/src/deploy/build-targets.sh --missing
或
  sudo /opt/hysl/src/deploy/build-targets.sh --load /root/offline-targets
EOF
}

print_plan
if (( DRY_RUN == 1 )); then
  log "当前为预览模式，未做任何修改；确认后使用：sudo $0 --yes"
  exit 0
fi

confirm_reset
reset_systemd
reset_caddy
reset_docker
reset_files
next_steps
