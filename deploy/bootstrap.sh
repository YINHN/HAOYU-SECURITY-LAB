#!/usr/bin/env bash
# 浩宇攻防实验室 · Ubuntu Server 24.04 LTS 系统初始化（幂等，可重复执行）
#
# 只安装：Docker Engine + Compose 插件 + git，以及脚本必需的 curl/openssl/jq 等基础工具。
# 不再安装 Go、Node.js、Caddy，也不再注册 systemd 服务；
# 平台与 Caddy 全部由 deploy/deploy.sh 通过 docker compose 运行。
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
  2. 进入解压后的 hysl-deploy-scripts/ 目录执行：sudo ./bootstrap.sh
  3. 不要只单独复制某个 .sh 文件到 /root 等目录。
EOF
  exit 1
fi
# shellcheck source=lib/common.sh
source "${COMMON_LIB}"

APT_PACKAGES=(
  ca-certificates curl gnupg git jq openssl iproute2
)

check_os() {
  local pretty="未知"
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    pretty="${PRETTY_NAME:-未知}"
  fi
  if [[ "${ID:-}" != "ubuntu" || "${VERSION_ID:-}" != "24.04" ]]; then
    warn "本脚本面向 Ubuntu Server 24.04 LTS，当前系统：${pretty}，将继续但可能需要手工适配"
  else
    log "系统检查通过：${pretty}"
  fi

  case "$(uname -m)" in
    x86_64 | aarch64) ;;
    *) die "仅支持 x86_64 / aarch64，当前：$(uname -m)" ;;
  esac
}

apt_install() {
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$@"
}

install_base_packages() {
  step "更新 apt 索引并安装基础工具"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y || die "apt-get update 失败，请检查网络或 apt 代理配置"
  apt_install "${APT_PACKAGES[@]}" || die "基础工具安装失败"
  log "基础工具就绪：git $(git --version | awk '{print $3}')，curl $(curl --version | head -1 | awk '{print $2}')"
}

install_docker() {
  step "安装 Docker Engine 与 Compose 插件"
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    log "已安装：$(docker --version)，$(docker compose version --short)"
  else
    install -d -m 0755 /etc/apt/keyrings
    if [[ ! -s /etc/apt/keyrings/docker.asc ]]; then
      curl -fsSL --retry 3 --connect-timeout 10 https://download.docker.com/linux/ubuntu/gpg \
        -o /etc/apt/keyrings/docker.asc || die "下载 Docker GPG 密钥失败"
      chmod a+r /etc/apt/keyrings/docker.asc
    fi

    local arch codename
    arch="$(dpkg --print-architecture)"
    codename="$(. /etc/os-release && echo "${VERSION_CODENAME:-noble}")"
    cat > /etc/apt/sources.list.d/docker.list <<EOF
deb [arch=${arch} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${codename} stable
EOF
    apt-get update -y || die "添加 Docker 源后 apt-get update 失败"
    apt_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin \
      || die "Docker 安装失败"
    log "已安装：$(docker --version)，$(docker compose version --short)"
  fi

  systemctl enable --now docker || die "启动 Docker 服务失败"
  docker info >/dev/null 2>&1 || die "Docker 守护进程不可用，请检查：systemctl status docker"
}

summary() {
  step "环境就绪（宿主机仅需 Docker + Compose + git）"
  printf '  %-10s %s\n' "docker" "$(docker --version 2>/dev/null || echo '缺失')"
  printf '  %-10s %s\n' "compose" "$(docker compose version --short 2>/dev/null || echo '缺失')"
  printf '  %-10s %s\n' "git" "$(git --version 2>/dev/null || echo '缺失')"
  log "下一步：sudo ${SCRIPT_DIR}/deploy.sh"
}

main() {
  require_root "$@"
  check_os
  install_base_packages
  install_docker
  summary
}

main "$@"
