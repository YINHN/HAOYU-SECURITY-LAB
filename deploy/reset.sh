#!/usr/bin/env bash
# 浩宇攻防实验室 · 清空容器化部署（危险操作）
#
# 默认只打印将删除的内容并退出；确认无误后加 --yes 执行，执行前还需输入 RESET。
#
# 用法：
#   sudo deploy/reset.sh                       # 只打印计划（等同 --dry-run）
#   sudo deploy/reset.sh --yes                 # 执行，需输入 RESET 二次确认
#   sudo deploy/reset.sh --yes --keep-targets  # 保留 dind 卷与内层靶标镜像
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
  --keep-targets  保留 dind 命名卷与内层靶标镜像（默认删除）
  -h, --help      显示帮助

将删除：
  - hysl compose 的全部容器与网络；
  - hysl-etc / hysl-data / hysl-pgdata / hysl-redis / hysl-caddy-* 命名卷；
  - hysl-dind 命名卷（--keep-targets 时保留，内层镜像随卷保留）；
  - 宿主机上的平台镜像 hysl/hysl-server:* 与 hysl/hysl-caddy:*；
  - /opt/hysl/state（compose 变量与数据库口令）。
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
require_docker

if (( YES == 0 )); then
  DRY_RUN=1
fi

compose_available() {
  [[ -f "${HYSL_COMPOSE_FILE}" && -f "${HYSL_COMPOSE_ENV}" ]] && docker compose version >/dev/null 2>&1
}

list_containers() {
  docker ps -a --format '{{.Names}}' 2>/dev/null \
    | grep -E '^hysl-' || true
}

list_volumes() {
  local vol
  for vol in "${HYSL_VOL_ETC}" "${HYSL_VOL_DATA}" "${HYSL_VOL_PG}" "${HYSL_VOL_REDIS}" \
    "${HYSL_VOL_CADDY_DATA}" "${HYSL_VOL_CADDY_CONFIG}" "${HYSL_VOL_DIND}"; do
    if docker volume inspect "${vol}" >/dev/null 2>&1; then
      if [[ "${vol}" == "${HYSL_VOL_DIND}" && ${KEEP_TARGETS} -eq 1 ]]; then
        continue
      fi
      printf '%s\n' "${vol}"
    fi
  done
}

list_platform_images() {
  docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null \
    | grep -E "^(${HYSL_SERVER_REPO}|${HYSL_CADDY_REPO}):" || true
}

list_target_images() {
  dind_ready || return 0
  dind_docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -E '^hysl/target-' || true
}

print_plan() {
  step "清空计划（本机：$(hostname)）"
  warn "数据库（PostgreSQL）、平台数据与靶标实例数据会被清空，且不可恢复"

  local containers volumes images targets
  containers="$(list_containers)"
  volumes="$(list_volumes)"
  images="$(list_platform_images)"
  targets="$(list_target_images)"

  if [[ -n "${containers}" ]]; then
    printf '  将停止并删除容器：%s\n' "$(echo "${containers}" | tr '\n' ' ')"
  else
    printf '  容器：无 hysl 容器\n'
  fi
  if [[ -n "${volumes}" ]]; then
    printf '  将删除命名卷：%s\n' "$(echo "${volumes}" | tr '\n' ' ')"
  else
    printf '  命名卷：无\n'
  fi
  if (( KEEP_TARGETS == 1 )); then
    printf '  靶标镜像：保留 %s 卷与内层 hysl/target-* 镜像（--keep-targets）\n' "${HYSL_VOL_DIND}"
    if [[ -n "${targets}" ]]; then
      printf '  当前内层靶标镜像：%s\n' "$(echo "${targets}" | tr '\n' ' ')"
    fi
  else
    printf '  将删除 %s 卷（含全部内层镜像与容器）\n' "${HYSL_VOL_DIND}"
  fi
  if [[ -n "${images}" ]]; then
    printf '  将删除宿主机平台镜像：%s\n' "$(echo "${images}" | tr '\n' ' ')"
  else
    printf '  平台镜像：无\n'
  fi
  printf '  将删除目录：%s\n' "${HYSL_STATE_DIR}"
  printf '  源码目录保留：%s\n' "${HYSL_SRC_DIR}"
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

reset_stack() {
  step "停止并删除 compose 容器与网络"
  if (( KEEP_TARGETS == 1 )) && dind_ready; then
    step "清理 dind 内层靶标容器（保留镜像）"
    docker exec "${HYSL_DIND_CONTAINER}" sh -c \
      'ids=$(docker ps -aq --filter label=hysl.managed=true); [ -z "$ids" ] || docker rm -f $ids' \
      >/dev/null 2>&1 || warn "清理内层靶标容器失败"
  fi
  if compose_available; then
    compose down --remove-orphans || warn "docker compose down 失败，继续清理残留容器"
  else
    warn "未找到 ${HYSL_COMPOSE_FILE} / ${HYSL_COMPOSE_ENV}，按容器名清理"
  fi
  local containers
  containers="$(list_containers)"
  if [[ -n "${containers}" ]]; then
    # shellcheck disable=SC2086
    docker rm -f ${containers} >/dev/null 2>&1 || warn "删除部分容器失败"
  fi
  docker network rm hysl-edge hysl-backend hysl-runtime >/dev/null 2>&1 || true
  log "容器与网络已清理"
}

reset_volumes() {
  step "删除命名卷"
  local vol
  for vol in $(list_volumes); do
    docker volume rm -f "${vol}" >/dev/null 2>&1 && log "已删除卷 ${vol}" || warn "删除卷 ${vol} 失败（可能仍被使用）"
  done
  if (( KEEP_TARGETS == 1 )); then
    log "按 --keep-targets 保留卷 ${HYSL_VOL_DIND}（内层靶标镜像保留）"
  fi
}

reset_images() {
  step "删除平台镜像"
  local images
  images="$(list_platform_images)"
  if [[ -n "${images}" ]]; then
    # shellcheck disable=SC2086
    docker rmi -f ${images} >/dev/null 2>&1 || warn "部分平台镜像删除失败"
    log "已删除 hysl/hysl-server:* 与 hysl/hysl-caddy:*"
  else
    log "无平台镜像需要删除"
  fi
}

reset_files() {
  step "删除部署状态目录"
  if [[ -e "${HYSL_STATE_DIR}" ]]; then
    rm -rf -- "${HYSL_STATE_DIR}"
    log "已删除 ${HYSL_STATE_DIR}"
  else
    log "${HYSL_STATE_DIR} 不存在，跳过"
  fi
}

next_steps() {
  step "清空完成"
  warn "数据库与靶标实例数据已清空，无法恢复"
  cat <<EOF

下一步重新安装：
  cd ${HYSL_SRC_DIR} && sudo deploy/deploy.sh

如需靶标镜像，部署后执行：
  sudo ${HYSL_SRC_DIR}/deploy/build-targets.sh --missing
或离线导入：
  sudo ${HYSL_SRC_DIR}/deploy/build-targets.sh --load /root/offline-targets
EOF
}

print_plan
if (( DRY_RUN == 1 )); then
  log "当前为预览模式，未做任何修改；确认后使用：sudo $0 --yes"
  exit 0
fi

confirm_reset
reset_stack
reset_volumes
reset_images
reset_files
next_steps
