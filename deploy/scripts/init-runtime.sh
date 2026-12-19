#!/usr/bin/env bash
# 初始化单机运行时：目录、权限、容器网络与离线镜像导入。
set -euo pipefail

NETWORK="${HYSL_RUNTIME_NETWORK:-hysl-targets}"
DATA_ROOT="${HYSL_DATA_ROOT:-/var/lib/hysl}"
LOG_ROOT="${HYSL_LOG_ROOT:-/var/log/hysl}"

echo "==> 创建数据目录 ${DATA_ROOT}"
install -d -m 0750 -o hysl -g hysl "${DATA_ROOT}" "${DATA_ROOT}/packages" "${DATA_ROOT}/reports" "${DATA_ROOT}/recordings" "${DATA_ROOT}/backup"
install -d -m 0750 -o hysl -g hysl "${LOG_ROOT}"

echo "==> 检查容器运行时"
if ! docker info >/dev/null 2>&1; then
  echo "docker 不可用，请先安装并启动容器运行时" >&2
  exit 1
fi

echo "==> 确保演练网络 ${NETWORK}"
if ! docker network inspect "${NETWORK}" >/dev/null 2>&1; then
  docker network create --driver bridge --label hysl.managed=true "${NETWORK}"
else
  echo "网络已存在，跳过"
fi

if [[ $# -gt 0 ]]; then
  echo "==> 导入离线镜像"
  for image in "$@"; do
    if docker image inspect "${image}" >/dev/null 2>&1; then
      echo "镜像已存在: ${image}"
      continue
    fi
    echo "缺少镜像 ${image}，请先执行 deploy/scripts/load-images.sh" >&2
    exit 1
  done
fi

echo "==> 运行时初始化完成"
docker network inspect "${NETWORK}" --format '网络 {{.Name}} / {{.Driver}} / 子网 {{range .IPAM.Config}}{{.Subnet}}{{end}}'
