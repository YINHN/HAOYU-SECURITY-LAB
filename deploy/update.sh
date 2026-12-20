#!/usr/bin/env bash
# 浩宇攻防实验室 · 更新与回滚（完全容器化 / DinD，幂等）
#
# 流程：拉取最新 main → 以新提交为标签构建平台镜像 → docker compose up -d 滚动重建
#       → 健康检查；构建失败不切换流量，健康检查失败自动回滚到上一镜像。
#
# 常用参数（环境变量）：
#   FORCE=1          无新提交时也强制重建
#   RELEASE_KEEP=5   保留的平台镜像标签数量
#   BUILD_TARGETS=1  更新后检查并构建缺失的靶标镜像（失败不阻断平台）
#   BUILD_PULL=1     构建镜像时拉取最新基础镜像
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
  2. 进入解压后的 hysl-deploy-scripts/ 目录执行：sudo ./update.sh
  3. 不要只单独复制某个 .sh 文件到 /root 等目录。
EOF
  exit 1
fi
# shellcheck source=lib/common.sh
source "${COMMON_LIB}"

PREV_VERSION=""
PREV_SERVER_IMAGE=""
PREV_CADDY_IMAGE=""

rollback() {
  local reason="$1"
  warn "${reason}，回滚到 ${PREV_VERSION}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_VERSION "${PREV_VERSION}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_SERVER_IMAGE "${PREV_SERVER_IMAGE}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_CADDY_IMAGE "${PREV_CADDY_IMAGE}"
  if compose up -d --remove-orphans && wait_health; then
    warn "已回滚到 ${PREV_VERSION}，服务恢复正常"
  else
    compose ps || true
    compose logs --no-color --tail 120 hysl-server || true
    warn "回滚后仍未通过健康检查，请立即人工排查：docker compose -p ${HYSL_PROJECT} logs hysl-server"
  fi
  exit 1
}

main() {
  require_root "$@"
  require_docker
  require_cmd git
  require_cmd curl
  require_cmd openssl

  [[ -d "${HYSL_SRC_DIR}/.git" ]] || die "未找到源码目录 ${HYSL_SRC_DIR}，请先执行 deploy/deploy.sh"
  [[ -f "${HYSL_COMPOSE_ENV}" ]] || die "缺少 ${HYSL_COMPOSE_ENV}，请先执行 deploy/deploy.sh"
  [[ -f "${HYSL_COMPOSE_FILE}" ]] || die "缺少 ${HYSL_COMPOSE_FILE}，请先执行 deploy/deploy.sh"

  PREV_VERSION="$(env_value "${HYSL_COMPOSE_ENV}" HYSL_VERSION)"
  PREV_SERVER_IMAGE="$(env_value "${HYSL_COMPOSE_ENV}" HYSL_SERVER_IMAGE)"
  PREV_CADDY_IMAGE="$(env_value "${HYSL_COMPOSE_ENV}" HYSL_CADDY_IMAGE)"
  [[ -n "${PREV_VERSION}" && -n "${PREV_SERVER_IMAGE}" && -n "${PREV_CADDY_IMAGE}" ]] \
    || die "compose 变量缺少 HYSL_VERSION / HYSL_SERVER_IMAGE / HYSL_CADDY_IMAGE，请重新执行 deploy/deploy.sh"

  # 老版本 compose.env 没有 HYSL_TARGET_BIND，更新时补齐，避免靶标端口被静默切回仅回环。
  resolve_target_bind
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_TARGET_BIND "${HYSL_TARGET_BIND}"

  step "当前版本"
  log "提交：$(git -C "${HYSL_SRC_DIR}" rev-parse --short HEAD) $(git -C "${HYSL_SRC_DIR}" log -1 --pretty=%s)"
  log "镜像：${PREV_SERVER_IMAGE} / ${PREV_CADDY_IMAGE}"

  local prev_commit new_commit
  prev_commit="$(git -C "${HYSL_SRC_DIR}" rev-parse HEAD)"
  fetch_main_src
  new_commit="$(git -C "${HYSL_SRC_DIR}" rev-parse HEAD)"
  if [[ "${new_commit}" == "${prev_commit}" && "${FORCE:-0}" != "1" ]]; then
    log "main 无新提交，无需更新（如需强制重建：FORCE=1 sudo ${SCRIPT_DIR}/update.sh）"
    return 0
  fi

  local new_version
  new_version="$(git -C "${HYSL_SRC_DIR}" rev-parse --short=12 HEAD)"
  export HYSL_VERSION="${new_version}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_VERSION "${new_version}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_SERVER_IMAGE "${HYSL_SERVER_REPO}:${new_version}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_CADDY_IMAGE "${HYSL_CADDY_REPO}:${new_version}"

  compose_config_check
  if ! build_platform_images; then
    warn "新镜像构建失败，未切换流量"
    set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_VERSION "${PREV_VERSION}"
    set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_SERVER_IMAGE "${PREV_SERVER_IMAGE}"
    set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_CADDY_IMAGE "${PREV_CADDY_IMAGE}"
    exit 1
  fi

  step "滚动重建容器（新版本 ${new_version}）"
  compose up -d --remove-orphans || rollback "新版本容器启动失败"
  if ! wait_health; then
    rollback "新版本健康检查未通过"
  fi
  log "服务健康：http://127.0.0.1:${HYSL_APP_PORT}/healthz"
  log "当前镜像：${HYSL_SERVER_REPO}:${new_version} / ${HYSL_CADDY_REPO}:${new_version}"

  verify_initial_accounts
  build_missing_targets
  prune_platform_images "${HYSL_SERVER_REPO}" "${new_version}" "${PREV_VERSION}"
  prune_platform_images "${HYSL_CADDY_REPO}" "${new_version}" "${PREV_VERSION}"
  log "更新完成；域名/TLS 变更请重新执行 deploy/deploy.sh"
}

main "$@"
