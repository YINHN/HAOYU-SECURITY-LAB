#!/usr/bin/env bash
# 浩宇攻防实验室 · 一键部署（幂等，可重复执行）
#
# 流程：拉取 main 源码 → 生成/复用运行密钥 → 构建后端二进制与前端静态文件
#       → 启动 PostgreSQL/Redis → 执行迁移 → 切换 current → 注册 systemd
#       → 健康检查 → 生成并重载 Caddy（主站 + 大屏 + IP 兜底）。
#
# 常用参数（环境变量）：
#   LAB_DOMAIN=lab.haoyu888.com       主站域名
#   SCREEN_DOMAIN=screen.haoyu888.com 大屏域名
#   ENABLE_DOMAINS=0                  不使用域名，仅 IP + 80 端口
#   TLS_MODE=off                      域名走 HTTP，不申请证书
#   HYSL_ADMIN_USER=admin             管理员用户名
#   HYSL_ADMIN_PASSWORD=...           管理员口令（≥10 位；未设置则随机生成）
#   SEED_DEMO=1                       额外演示账号与示例数据（不影响五类基础账号，仅临时环境）
#   BUILD_TARGETS=1                   部署后检查并构建缺失的靶标镜像（失败不阻断平台启动）
#   HYSL_REPO_URL=...                 GitHub 仓库地址（私有仓库请先配置凭据，脚本不保存 token）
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
  2. 进入解压后的 hysl-deploy-scripts/ 目录执行：sudo ./deploy.sh
  3. 不要只单独复制某个 .sh 文件到 /root 等目录。
EOF
  exit 1
fi
# shellcheck source=lib/common.sh
source "${COMMON_LIB}"

check_ports() {
  local port
  for port in 80 443; do
    if [[ "${port}" == "443" ]] && [[ "${ENABLE_DOMAINS}" != "1" || "${TLS_MODE}" == "off" ]]; then
      continue
    fi
    if ss -ltnH "sport = :${port}" 2>/dev/null | grep -q .; then
      if systemctl is-active --quiet caddy; then
        log "端口 ${port} 已由 Caddy 监听（复用）"
      else
        warn "端口 ${port} 已被其它进程占用，Caddy 可能无法启动；排查：ss -ltnp | grep ':${port}'"
      fi
    fi
  done
}

preflight() {
  case "${TLS_MODE}" in
    auto | off) ;;
    *) die "TLS_MODE 仅支持 auto（默认，自动申请证书）或 off（纯 HTTP），当前：${TLS_MODE}" ;;
  esac
  case "${ENABLE_DOMAINS}" in
    0 | 1) ;;
    *) die "ENABLE_DOMAINS 仅支持 1（使用域名）或 0（仅 IP），当前：${ENABLE_DOMAINS}" ;;
  esac

  use_toolchain
  for cmd in git go npm docker curl openssl caddy ss jq; do
    require_cmd "${cmd}"
  done
  docker compose version >/dev/null 2>&1 || die "缺少 docker compose 插件，请先执行 deploy/bootstrap.sh"
  systemctl is-active --quiet docker || die "Docker 未运行，请执行：systemctl start docker"
  check_ports
}

print_plan() {
  local screen_scheme="https"
  if [[ "${TLS_MODE}" == "off" ]]; then
    screen_scheme="http"
  fi
  step "部署计划"
  log "源码：${HYSL_REPO_URL}（分支 ${HYSL_BRANCH}）→ ${HYSL_SRC_DIR}"
  log "发布：${HYSL_RELEASES}（current 软链切换）"
  log "配置：${HYSL_ETC}（密钥运行时生成，脚本不含任何 token）"
  if [[ "${ENABLE_DOMAINS}" == "1" ]]; then
    log "主站：${SITE_URL}"
    log "大屏：${screen_scheme}://${SCREEN_DOMAIN}/screen"
    if [[ "${TLS_MODE}" != "off" ]]; then
      warn "自动 HTTPS 需要 ${LAB_DOMAIN} / ${SCREEN_DOMAIN} 的 A 记录指向本机，且 80/443 已放通"
    fi
  else
    log "站点：http://${LOCAL_IP}/（仅 IP，不申请证书）"
  fi
  log "IP 兜底：http://${LOCAL_IP}/ 始终可用"
}

summary() {
  local screen_scheme="https"
  if [[ "${TLS_MODE}" == "off" ]]; then
    screen_scheme="http"
  fi
  step "部署完成"
  log "主站：${SITE_URL}"
  if [[ "${ENABLE_DOMAINS}" == "1" ]]; then
    log "大屏：${screen_scheme}://${SCREEN_DOMAIN}/screen（需在该域名单独登录）"
  fi
  log "IP 兜底：http://${LOCAL_IP}/"
  log "初始账号：admin / commander1 / trainee1 / auditor1 / observer1（口令见 ${ADMIN_PASSWORD_FILE}，上方已输出）"
  case "${SEED_DEMO:-}" in
    1 | true | TRUE)
      log "SEED_DEMO=1：额外演示账号与示例场景已导入（基础账号口令不受影响）"
      ;;
  esac
  log "改密：POST /api/v1/auth/password；追加账号：POST /api/v1/users（详见 README）"
  log "服务管理：systemctl status ${HYSL_SERVICE} caddy"
  log "服务日志：journalctl -u ${HYSL_SERVICE} -f"
  log "后续更新：sudo ${SCRIPT_DIR}/update.sh"
}

main() {
  require_root "$@"
  require_systemd
  detect_public_addr
  preflight
  print_plan

  ensure_user
  ensure_dirs
  fetch_main_src
  ensure_secrets
  install_runtime_config
  apply_seed_demo
  set_env_kv "${HYSL_ETC}/hysl.env" "HYSL_HTTP_PUBLIC_BASE_URL" "${SITE_URL}"

  build_release

  start_dependencies
  wait_postgres
  run_migrate "${RELEASE_DIR}/hysl-server"

  switch_current "${RELEASE_DIR}"
  setup_container_network
  install_service_unit
  restart_service

  step "等待服务健康检查"
  if ! health_check; then
    journalctl -u "${HYSL_SERVICE}" -n 80 --no-pager || true
    die "服务健康检查失败（http://127.0.0.1:${APP_PORT}/healthz）"
  fi
  log "服务健康：http://127.0.0.1:${APP_PORT}/healthz"

  verify_initial_accounts
  seed_demo_data

  setup_caddy_logdir
  render_caddy
  reload_caddy
  edge_probe

  build_missing_targets

  summary
}

main "$@"
