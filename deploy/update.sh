#!/usr/bin/env bash
# 浩宇攻防实验室 · 更新与回滚（幂等）
#
# 流程：拉取最新 main → 构建新版本 → 执行迁移 → 原子切换 current → 重启服务 → 健康检查；
#       构建/迁移失败不切换流量；重启或健康检查失败自动回滚到上一版本。
#
# 常用参数（环境变量）：
#   FORCE=1        无新提交时也强制重新构建
#   RELEASE_KEEP=5 保留的历史版本数
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

PREV_DIR=""
PREV_VERSION=""
PREV_COMMIT=""

rollback() {
  local reason="$1"
  warn "${reason}，回滚到 ${PREV_VERSION}"
  switch_current "${PREV_DIR}"
  if systemctl restart "${HYSL_SERVICE}" && health_check; then
    warn "已回滚到 ${PREV_VERSION}，服务恢复正常"
  else
    journalctl -u "${HYSL_SERVICE}" -n 80 --no-pager || true
    warn "回滚后仍未通过健康检查，请立即人工排查：journalctl -u ${HYSL_SERVICE} -n 200"
  fi
  exit 1
}

main() {
  require_root "$@"
  require_systemd
  use_toolchain
  for cmd in git curl systemctl; do
    require_cmd "${cmd}"
  done

  [[ -d "${HYSL_SRC_DIR}/.git" ]] || die "未找到源码目录 ${HYSL_SRC_DIR}，请先执行 deploy/deploy.sh"
  [[ -e "${HYSL_CURRENT}" ]] || die "未找到 ${HYSL_CURRENT}，请先执行 deploy/deploy.sh"
  [[ -f "${HYSL_ETC}/hysl.env" ]] || die "缺少 ${HYSL_ETC}/hysl.env，请先执行 deploy/deploy.sh"

  PREV_DIR="$(readlink -f "${HYSL_CURRENT}")"
  PREV_VERSION="$(basename "${PREV_DIR}")"
  PREV_COMMIT="$(git -C "${HYSL_SRC_DIR}" rev-parse HEAD)"
  step "当前版本"
  log "目录：${PREV_DIR}"
  log "提交：$(git -C "${HYSL_SRC_DIR}" rev-parse --short HEAD) $(git -C "${HYSL_SRC_DIR}" log -1 --pretty=%s)"

  fetch_main_src
  local new_commit
  new_commit="$(git -C "${HYSL_SRC_DIR}" rev-parse HEAD)"
  if [[ "${new_commit}" == "${PREV_COMMIT}" && "${FORCE:-0}" != "1" ]]; then
    log "main 无新提交，无需更新（如需强制重建：FORCE=1 sudo ${SCRIPT_DIR}/update.sh）"
    return 0
  fi

  build_release
  run_migrate "${RELEASE_DIR}/hysl-server"

  install_service_unit
  switch_current "${RELEASE_DIR}"

  step "重启服务并做健康检查"
  if ! systemctl restart "${HYSL_SERVICE}"; then
    journalctl -u "${HYSL_SERVICE}" -n 80 --no-pager || true
    rollback "新版本启动失败"
  fi
  if ! health_check; then
    journalctl -u "${HYSL_SERVICE}" -n 80 --no-pager || true
    rollback "新版本健康检查未通过"
  fi

  log "服务健康：http://127.0.0.1:${APP_PORT}/healthz"
  log "当前版本：$(basename "${RELEASE_DIR}")（${RELEASE_VERSION}）"
  prune_releases "${PREV_VERSION}" "$(basename "${RELEASE_DIR}")"
  log "更新完成；Caddy 入口无需变更（如需调整域名/TLS，请重新执行 deploy/deploy.sh）"
}

main "$@"
