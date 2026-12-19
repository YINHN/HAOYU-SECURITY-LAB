#!/usr/bin/env bash
# 导出靶标镜像为可离线导入的交付物。
#
# 用法：
#   scenes/images/export-images.sh                     # 默认输出到 dist/offline-targets
#   scenes/images/export-images.sh /path/to/out        # 指定输出目录
#   WITH_BASE=1 scenes/images/export-images.sh         # 同时导出构建用基础镜像
#
# 产物：images.tar.gz、manifest.txt、SHA256SUMS（base-images.tar.gz 可选）
# 目标机导入：deploy/scripts/load-images.sh <输出目录>
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LIST="${ROOT}/scenes/images/images.txt"
OUT="${1:-${ROOT}/dist/offline-targets}"

if ! command -v docker >/dev/null 2>&1; then
  echo "未找到 docker 命令" >&2
  exit 1
fi

mkdir -p "${OUT}"

images=()
missing=()
while IFS=$'\t' read -r image context; do
  [[ -z "${image}" ]] && continue
  [[ "${image}" == \#* ]] && continue
  if docker image inspect "${image}" >/dev/null 2>&1; then
    images+=("${image}")
  else
    missing+=("${image}")
  fi
done < "${LIST}"

if (( ${#missing[@]} > 0 )); then
  echo "以下镜像尚未构建，请先执行 scenes/images/build-all.sh：" >&2
  printf '  - %s\n' "${missing[@]}" >&2
  exit 1
fi

echo "==> 导出靶标镜像（${#images[@]} 个）"
docker save "${images[@]}" | gzip -9 > "${OUT}/images.tar.gz"

if [[ "${WITH_BASE:-0}" == "1" ]]; then
  base_images=("python:3.12-slim" "php:8.3-cli" "php:8.3-apache" "mysql:8.4" "alpine:3.20")
  echo "==> 导出基础镜像（${#base_images[@]} 个）"
  docker save "${base_images[@]}" | gzip -9 > "${OUT}/base-images.tar.gz"
fi

echo "==> 生成清单"
{
  echo "hysl target images bundle"
  echo "created_at=$(date -Iseconds)"
  echo "count=${#images[@]}"
  printf 'image=%s\n' "${images[@]}"
} > "${OUT}/manifest.txt"

(
  cd "${OUT}"
  files=(images.tar.gz manifest.txt)
  [[ -f base-images.tar.gz ]] && files+=(base-images.tar.gz)
  sha256sum "${files[@]}" > SHA256SUMS
)

echo "==> 完成：${OUT}"
ls -lh "${OUT}"
