#!/usr/bin/env bash
# 浩宇攻防实验室 · Ubuntu Server 24.04 LTS 系统初始化（幂等，可重复执行）
#
# 安装内容：Docker Engine + Compose 插件、git、构建工具、Caddy、Go 1.27.1、Node.js 24.13.0。
# 不包含任何密钥或 token；仅准备运行环境。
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
  ca-certificates curl gnupg git build-essential make jq openssl xz-utils
)

WORK_TMP=""
cleanup() {
  if [[ -n "${WORK_TMP}" && -d "${WORK_TMP}" ]]; then
    rm -rf "${WORK_TMP}"
  fi
}
trap cleanup EXIT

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
  log "基础工具就绪：git $(git --version | awk '{print $3}')，make $(make --version | head -1 | awk '{print $3}')"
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

install_caddy() {
  step "安装 Caddy 反向代理"
  if command -v caddy >/dev/null 2>&1; then
    log "已安装：$(caddy version | head -1)"
  else
    apt_install caddy || die "Caddy 安装失败"
    log "已安装：$(caddy version | head -1)"
  fi
  systemctl enable caddy >/dev/null 2>&1 || true
}

install_go() {
  step "安装 Go ${GO_VERSION}"
  use_toolchain
  if command -v go >/dev/null 2>&1 && [[ "$(go version 2>/dev/null | awk '{print $3}')" == "go${GO_VERSION}" ]]; then
    log "已安装：$(go version)"
    return 0
  fi

  local arch tarball base got=0 want
  arch="$(detect_go_arch)"
  tarball="go${GO_VERSION}.linux-${arch}.tar.gz"
  WORK_TMP="$(mktemp -d)"

  for base in https://go.dev/dl https://golang.google.cn/dl; do
    if curl -fL --retry 3 --connect-timeout 10 -o "${WORK_TMP}/${tarball}" "${base}/${tarball}"; then
      got=1
      log "已下载 ${base}/${tarball}"
      break
    fi
    warn "下载源不可用：${base}，尝试备用源"
  done
  (( got == 1 )) || die "下载 Go ${GO_VERSION} 失败，请检查网络，或手动解压到 /usr/local/go"

  want="${GO_SHA256:-}"
  if [[ -z "${want}" ]]; then
    want="$(curl -fsSL --max-time 20 'https://go.dev/dl/?mode=json&include=all' 2>/dev/null \
      | jq -r --arg f "${tarball}" '.[].files[] | select(.filename == $f) | .sha256' 2>/dev/null \
      | head -1 || true)"
  fi
  if [[ -n "${want}" && "${want}" != "null" ]]; then
    echo "${want}  ${WORK_TMP}/${tarball}" | sha256sum -c - >/dev/null || die "Go 压缩包 SHA256 校验失败"
    log "Go 压缩包 SHA256 校验通过"
  else
    warn "未获取到 Go 官方 SHA256，跳过校验（可通过 GO_SHA256 显式指定）"
  fi

  rm -rf /usr/local/go
  tar -C /usr/local -xzf "${WORK_TMP}/${tarball}" || die "解压 Go 失败"
  rm -rf "${WORK_TMP}"
  WORK_TMP=""
  ln -sfn /usr/local/go/bin/go /usr/local/bin/go
  ln -sfn /usr/local/go/bin/gofmt /usr/local/bin/gofmt
  log "已安装：$(/usr/local/go/bin/go version)"
}

install_node() {
  step "安装 Node.js ${NODE_VERSION}"
  if command -v node >/dev/null 2>&1 && [[ "$(node -v 2>/dev/null)" == "v${NODE_VERSION}" ]]; then
    log "已安装：node $(node -v)，npm $(npm -v)"
    return 0
  fi

  local arch tarball base got=0 want home
  arch="$(detect_node_arch)"
  tarball="node-v${NODE_VERSION}-linux-${arch}.tar.xz"
  home="$(node_home_dir)"
  WORK_TMP="$(mktemp -d)"

  for base in "https://nodejs.org/dist/v${NODE_VERSION}" "https://npmmirror.com/mirrors/node/v${NODE_VERSION}"; do
    if curl -fL --retry 3 --connect-timeout 10 -o "${WORK_TMP}/${tarball}" "${base}/${tarball}"; then
      got=1
      log "已下载 ${base}/${tarball}"
      break
    fi
    warn "下载源不可用：${base}，尝试备用源"
  done
  (( got == 1 )) || die "下载 Node.js ${NODE_VERSION} 失败，请检查网络"

  want="${NODE_SHA256:-}"
  if [[ -z "${want}" ]]; then
    want="$(curl -fsSL --max-time 20 "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" 2>/dev/null \
      | awk -v f="${tarball}" '$2 == f { print $1 }' | head -1 || true)"
  fi
  if [[ -n "${want}" ]]; then
    echo "${want}  ${WORK_TMP}/${tarball}" | sha256sum -c - >/dev/null || die "Node.js 压缩包 SHA256 校验失败"
    log "Node.js 压缩包 SHA256 校验通过"
  else
    warn "未获取到 Node.js 官方 SHA256，跳过校验（可通过 NODE_SHA256 显式指定）"
  fi

  install -d -m 0755 "$(dirname "${home}")"
  rm -rf "${home}"
  tar -C "$(dirname "${home}")" -xJf "${WORK_TMP}/${tarball}" || die "解压 Node.js 失败"
  rm -rf "${WORK_TMP}"
  WORK_TMP=""
  # 固定版本统一暴露到 /usr/local/bin，避免与系统包管理器冲突
  local bin
  for bin in node npm npx corepack; do
    if [[ -e "${home}/bin/${bin}" ]]; then
      ln -sfn "${home}/bin/${bin}" "/usr/local/bin/${bin}"
    fi
  done
  log "已安装：node $(node -v)，npm $(npm -v)"
}

write_profile() {
  step "写入工具链环境变量 /etc/profile.d/hysl-toolchain.sh"
  cat > /etc/profile.d/hysl-toolchain.sh <<EOF
# 由 deploy/bootstrap.sh 生成：固定版本工具链（Go ${GO_VERSION} / Node.js ${NODE_VERSION}）
export PATH="$(go_bin_dir):$(node_home_dir)/bin:\$PATH"
EOF
  chmod 0644 /etc/profile.d/hysl-toolchain.sh
}

summary() {
  step "环境就绪"
  use_toolchain
  printf '  %-10s %s\n' "go" "$(go version 2>/dev/null || echo '缺失')"
  printf '  %-10s %s\n' "node" "node $(node -v 2>/dev/null || echo '缺失')"
  printf '  %-10s %s\n' "npm" "npm $(npm -v 2>/dev/null || echo '缺失')"
  printf '  %-10s %s\n' "docker" "$(docker --version 2>/dev/null || echo '缺失')"
  printf '  %-10s %s\n' "compose" "$(docker compose version --short 2>/dev/null || echo '缺失')"
  printf '  %-10s %s\n' "caddy" "$(caddy version 2>/dev/null | head -1 || echo '缺失')"
  printf '  %-10s %s\n' "git" "$(git --version 2>/dev/null || echo '缺失')"
  log "下一步：sudo ${SCRIPT_DIR}/deploy.sh"
}

main() {
  require_root "$@"
  require_systemd
  check_os
  install_base_packages
  install_docker
  install_caddy
  install_go
  install_node
  write_profile
  ensure_user
  summary
}

main "$@"
