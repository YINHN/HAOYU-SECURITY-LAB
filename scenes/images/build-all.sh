#!/usr/bin/env bash
# 构建首批 12 个场景的全部靶标镜像。
#
# 用法：
#   scenes/images/build-all.sh                # 构建全部镜像（默认不拉取基础镜像）
#   PULL=always scenes/images/build-all.sh    # 联网机器上允许拉取基础镜像
#   scenes/images/build-all.sh sqli upload    # 只构建名字包含关键字的镜像
#
# 离线构建前提：python:3.12-slim / php:8.3-cli / php:8.3-apache / mysql:8.4 / alpine:3.20
# 已通过 docker load 预先导入；脚本本身不访问外部镜像仓库（PULL=never）。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LIST="${ROOT}/scenes/images/images.txt"
PULL="${PULL:-never}"

if ! command -v docker >/dev/null 2>&1; then
  echo "未找到 docker 命令" >&2
  exit 1
fi

if [[ ! -f "${LIST}" ]]; then
  echo "未找到镜像清单：${LIST}" >&2
  exit 1
fi

filters=("$@")
built=0

while IFS=$'\t' read -r image context; do
  [[ -z "${image}" ]] && continue
  [[ "${image}" == \#* ]] && continue

  if (( ${#filters[@]} > 0 )); then
    matched=0
    for filter in "${filters[@]}"; do
      [[ "${image}" == *"${filter}"* ]] && matched=1
    done
    (( matched == 0 )) && continue
  fi

  if [[ ! -f "${ROOT}/${context}/Dockerfile" ]]; then
    echo "缺少 Dockerfile：${context}" >&2
    exit 1
  fi

  echo "==> 构建 ${image}（上下文 ${context}）"
  docker build --pull="${PULL}" -t "${image}" "${ROOT}/${context}"
  built=$((built + 1))
done < "${LIST}"

echo "==> 完成，共构建 ${built} 个镜像"
docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' | grep 'hysl/target-' || true
