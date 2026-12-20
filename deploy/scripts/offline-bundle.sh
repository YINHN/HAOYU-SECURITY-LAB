#!/usr/bin/env bash
# 在联网机器上准备离线交付物：容器镜像 + 校验和 + 场景包。
# 产物：dist/offline/images.tar.gz、SHA256SUMS、manifest.txt
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${ROOT}/dist/offline"
# 平台镜像构建 + 运行所需的基础镜像（目标机无外网时整体导入宿主机 Docker）。
IMAGES=(
  "docker:27-dind"
  "postgres:17-alpine"
  "redis:7-alpine"
  "node:24.13.0-alpine"
  "golang:1.27.1-alpine"
  "alpine:3.20"
  "caddy:2-alpine"
)
# 靶标镜像构建所需基础镜像；WITH_TARGET_BASE=1 时一并导出。
TARGET_BASE_IMAGES=(
  "python:3.12-slim"
  "php:8.3-cli"
  "php:8.3-apache"
  "mysql:8.4"
  "alpine:3.20"
)

mkdir -p "${OUT}"

echo "==> 拉取基础镜像"
for image in "${IMAGES[@]}"; do
  docker pull "${image}"
done

echo "==> 导出镜像（${#IMAGES[@]} 个）"
docker save "${IMAGES[@]}" | gzip -9 > "${OUT}/images.tar.gz"

if [[ "${WITH_TARGET_BASE:-0}" == "1" ]]; then
  echo "==> 导出靶标构建基础镜像（${#TARGET_BASE_IMAGES[@]} 个）"
  docker save "${TARGET_BASE_IMAGES[@]}" | gzip -9 > "${OUT}/target-base-images.tar.gz"
fi

echo "==> 打包场景包"
if [[ -x "${ROOT}/bin/hysl" ]]; then
  for dir in "${ROOT}"/scenes/*/; do
    [[ -f "${dir}scene.yaml" ]] || continue
    "${ROOT}/bin/hysl" pack "${dir}" -o "${OUT}/$(basename "${dir}").hyslpkg" >/dev/null
  done
else
  echo "提示：未找到 bin/hysl，跳过场景包打包（可在目标机用 hysl pack 生成）"
fi

echo "==> 生成清单"
{
  echo "hysl offline bundle"
  echo "created_at=$(date -Iseconds)"
  echo "images=${IMAGES[*]}"
  ls -1 "${OUT}" | grep -v SHA256SUMS || true
} > "${OUT}/manifest.txt"

( cd "${OUT}" && sha256sum ./* > SHA256SUMS )

echo "==> 完成：${OUT}"
ls -lh "${OUT}"
