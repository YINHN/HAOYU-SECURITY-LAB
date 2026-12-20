#!/usr/bin/env bash
# 浩宇攻防实验室 · 一键部署（完全容器化 / DinD，幂等）
#
# 流程：拉取 main 源码 → 生成/复用 compose 变量与数据库口令 → 多阶段构建平台镜像
#       → docker compose up -d 启动 PostgreSQL/Redis/dind/hysl-server/Caddy
#       → 健康检查 → 初始账号校验 → 入口自检 →（可选）补齐靶标镜像。
#
# 宿主机只依赖 Docker Engine + Compose 插件 + git，不再安装 Go/Node.js/Caddy，
# 也不再注册 systemd 单元；靶标容器运行在 compose 内的 dind。
#
# 常用参数（环境变量）：
#   默认无域名：IP 直连 http://<服务器IP>/，大屏 /screen，不申请证书。
#   LAB_DOMAIN=lab.haoyu888.com       启用主站域名（可选）
#   SCREEN_DOMAIN=screen.haoyu888.com 启用独立大屏域名（可选；不填时大屏走主站 /screen）
#   ENABLE_DOMAINS=0|1                显式关闭/开启域名；不填时按是否提供域名自动判断
#   TLS_MODE=auto|off                 域名模式默认 auto 自动 HTTPS；无域名模式强制 off
#   HYSL_ADMIN_USER=admin             管理员用户名
#   HYSL_ADMIN_PASSWORD=...           管理员口令（≥10 位；仅首次初始化生效）
#   SEED_DEMO=1                       额外演示账号与示例数据（仅临时环境）
#   BUILD_TARGETS=1                   部署后检查并构建缺失的靶标镜像（失败不阻断平台）
#   BUILD_PULL=1                      构建平台镜像时拉取最新基础镜像
#   HYSL_TARGET_PORT_START/END        靶标端口段（默认 20000-20199）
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
      if [[ -n "$(docker ps -q --filter "publish=${port}" --filter "name=hysl-caddy" 2>/dev/null)" ]]; then
        log "端口 ${port} 已由 hysl-caddy 监听（复用）"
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
  [[ "${HYSL_TARGET_PORT_START}" =~ ^[0-9]+$ && "${HYSL_TARGET_PORT_END}" =~ ^[0-9]+$ ]] \
    || die "HYSL_TARGET_PORT_START/END 必须是数字"
  (( HYSL_TARGET_PORT_START >= 1024 && HYSL_TARGET_PORT_END <= 65535 && HYSL_TARGET_PORT_START <= HYSL_TARGET_PORT_END )) \
    || die "靶标端口段非法：${HYSL_TARGET_PORT_START}-${HYSL_TARGET_PORT_END}"
}

print_plan() {
  local range_size
  range_size=$((HYSL_TARGET_PORT_END - HYSL_TARGET_PORT_START + 1))
  step "部署计划"
  log "源码：${HYSL_REPO_URL}（分支 ${HYSL_BRANCH}）→ ${HYSL_SRC_DIR}"
  log "compose 变量：${HYSL_COMPOSE_ENV}（0600）"
  log "持久化：命名卷 ${HYSL_VOL_ETC} / ${HYSL_VOL_DATA} / ${HYSL_VOL_PG} / ${HYSL_VOL_REDIS} / ${HYSL_VOL_DIND} / ${HYSL_VOL_CADDY_DATA}"
  log "容器运行时：dind（${HYSL_DIND_CONTAINER}，privileged，独立卷与资源限制）"
  log "靶标端口段：${HYSL_TARGET_PORT_START}-${HYSL_TARGET_PORT_END}（${range_size} 个，绑定 ${HYSL_TARGET_BIND}）"
  log "主站：${SITE_URL}/"
  log "大屏：$(screen_site_url)"
  if [[ "${ENABLE_DOMAINS}" == "1" ]]; then
    if [[ "${TLS_MODE}" != "off" ]]; then
      local domains="${LAB_DOMAIN}"
      [[ -n "${SCREEN_DOMAIN}" ]] && domains="${LAB_DOMAIN} / ${SCREEN_DOMAIN}"
      warn "自动 HTTPS 需要 ${domains} 的 A 记录指向本机，且 80/443 已放通"
    fi
  else
    log "站点模式：无域名（IP 直连，不申请证书；443 不对外）"
  fi
  log "IP 兜底：http://${LOCAL_IP}/ 始终可用"
  if [[ "${HYSL_TARGET_BIND}" == "0.0.0.0" ]]; then
    log "靶标端口：${HYSL_TARGET_PORT_START}-${HYSL_TARGET_PORT_END} 对宿主机所有网卡开放（HYSL_TARGET_BIND=0.0.0.0）"
  else
    log "靶标端口：${HYSL_TARGET_PORT_START}-${HYSL_TARGET_PORT_END} 仅本机可直连（HYSL_TARGET_BIND=127.0.0.1）"
  fi
}

summary() {
  step "部署完成"
  log "主站：${SITE_URL}/"
  log "大屏：$(screen_site_url)"
  log "IP 兜底：http://${LOCAL_IP}/"
  log "靶标端口：${HYSL_TARGET_PORT_START}-${HYSL_TARGET_PORT_END} 绑定 ${HYSL_TARGET_BIND}"
  if [[ "${ENABLE_DOMAINS}" == "1" && -n "${SCREEN_DOMAIN}" ]]; then
    log "独立大屏域名需单独登录；主站 ${SITE_URL}/screen 同样可访问"
  fi
  log "初始账号：admin / commander1 / trainee1 / auditor1 / observer1（口令见上方输出）"
  case "${SEED_DEMO:-0}" in
    1 | true | TRUE) log "SEED_DEMO=1：额外演示账号与示例场景已导入（基础账号口令不受影响）" ;;
  esac
  cat <<EOF
运行状态：cd ${HYSL_SRC_DIR} && sudo docker compose --env-file ${HYSL_COMPOSE_ENV} -f deploy/docker-compose.yml ps
服务日志：docker logs -f hysl-server
Caddy 日志：docker logs -f hysl-caddy
dind 日志：docker logs -f hysl-dind
健康检查：curl -fsS http://127.0.0.1:${HYSL_APP_PORT}/readyz
后续更新：sudo ${SCRIPT_DIR}/update.sh
彻底重装：sudo ${SCRIPT_DIR}/reset.sh --yes
EOF
}

main() {
  require_root "$@"
  require_docker
  require_cmd git
  require_cmd curl
  require_cmd openssl
  require_cmd jq
  require_cmd ss
  resolve_site_config
  detect_public_addr
  resolve_target_bind
  preflight
  print_plan

  fetch_main_src

  # 每次部署使用当前提交作为镜像标签，便于 update.sh 回滚。
  HYSL_VERSION="$(git -C "${HYSL_SRC_DIR}" rev-parse --short=12 HEAD)"
  export HYSL_VERSION
  ensure_compose_env
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_VERSION "${HYSL_VERSION}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_SERVER_IMAGE "${HYSL_SERVER_REPO}:${HYSL_VERSION}"
  set_env_kv "${HYSL_COMPOSE_ENV}" HYSL_CADDY_IMAGE "${HYSL_CADDY_REPO}:${HYSL_VERSION}"

  compose_config_check
  start_stack 1

  if ! wait_health; then
    die "hysl-server 未通过健康检查，请查看上方日志或：docker compose -p ${HYSL_PROJECT} logs hysl-init hysl-server"
  fi
  log "容器运行时明细：$(ready_report)"

  verify_initial_accounts
  seed_demo_data
  print_initial_credentials
  edge_probe
  build_missing_targets

  summary
}

main "$@"
