#!/usr/bin/env bash
# 目标机导入离线镜像，全程不访问外部镜像仓库。
#
# 用法：
#   deploy/scripts/load-images.sh [目录]           # 导入宿主机 Docker（平台基础镜像）
#   deploy/scripts/load-images.sh --dind [目录]    # 导入 dind 内层（靶标/基础镜像）
#
# 目录默认 ./dist/offline；会先校验 SHA256SUMS（如存在）。
set -euo pipefail

DIND=0
DIR=""
DIND_CONTAINER="${HYSL_DIND_CONTAINER:-hysl-dind}"
for arg in "$@"; do
  case "${arg}" in
    --dind) DIND=1 ;;
    -h | --help)
      sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) DIR="${arg}" ;;
  esac
done
BUNDLE_DIR="${DIR:-./dist/offline}"

if [[ ! -d "${BUNDLE_DIR}" ]]; then
  echo "未找到目录 ${BUNDLE_DIR}" >&2
  exit 1
fi

if [[ -f "${BUNDLE_DIR}/SHA256SUMS" ]]; then
  echo "==> 校验离线包完整性"
  ( cd "${BUNDLE_DIR}" && sha256sum -c SHA256SUMS --ignore-missing )
fi

mapfile -t tars < <(find "${BUNDLE_DIR}" -maxdepth 1 -type f \( -name '*.tar' -o -name '*.tar.gz' -o -name '*.tgz' \) | sort)
if (( ${#tars[@]} == 0 )); then
  echo "目录中没有镜像 tar 包：${BUNDLE_DIR}" >&2
  exit 1
fi

if (( DIND == 1 )); then
  if ! docker inspect -f '{{.State.Running}}' "${DIND_CONTAINER}" 2>/dev/null | grep -q true; then
    echo "dind 容器 ${DIND_CONTAINER} 未运行，请先执行 deploy/deploy.sh" >&2
    exit 1
  fi
  echo "==> 导入到 dind 内层（${#tars[@]} 个文件）"
  for tar in "${tars[@]}"; do
    echo "  - $(basename "${tar}")"
    docker exec -i "${DIND_CONTAINER}" docker load -i - < "${tar}"
  done
  docker exec "${DIND_CONTAINER}" docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' | grep -E 'hysl/|postgres|redis|mysql|php|python|alpine' || true
  exit 0
fi

echo "==> 导入宿主机 Docker（${#tars[@]} 个文件）"
for tar in "${tars[@]}"; do
  echo "  - $(basename "${tar}")"
  docker load -i "${tar}"
done

echo "==> 当前相关镜像"
docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' | grep -E 'postgres|redis|caddy|dind|golang|node|alpine|hysl/' || true
