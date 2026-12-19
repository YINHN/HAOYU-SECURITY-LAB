#!/usr/bin/env bash
# 目标机导入离线镜像，全程不访问外部镜像仓库。
set -euo pipefail

BUNDLE_DIR="${1:-./dist/offline}"

if [[ ! -f "${BUNDLE_DIR}/images.tar.gz" ]]; then
  echo "未找到 ${BUNDLE_DIR}/images.tar.gz" >&2
  exit 1
fi

if [[ -f "${BUNDLE_DIR}/SHA256SUMS" ]]; then
  echo "==> 校验离线包完整性"
  ( cd "${BUNDLE_DIR}" && sha256sum -c SHA256SUMS --ignore-missing )
fi

echo "==> 导入镜像"
gunzip -c "${BUNDLE_DIR}/images.tar.gz" | docker load

echo "==> 当前相关镜像"
docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' | grep -E 'postgres|redis|caddy|hysl/' || true
