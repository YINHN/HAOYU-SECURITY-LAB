#!/usr/bin/env bash
# 在联网机器上准备离线交付物：容器镜像 + 校验和 + 场景包。
# 产物：dist/offline/images.tar.gz、SHA256SUMS、manifest.txt
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${ROOT}/dist/offline"
IMAGES=(
  "postgres:17-alpine"
  "redis:7-alpine"
  "caddy:2-alpine"
)

mkdir -p "${OUT}"

echo "==> 拉取基础镜像"
for image in "${IMAGES[@]}"; do
  docker pull "${image}"
done

echo "==> 导出镜像（${#IMAGES[@]} 个）"
docker save "${IMAGES[@]}" | gzip -9 > "${OUT}/images.tar.gz"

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
