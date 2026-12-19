#!/usr/bin/env bash
# 平台升级：预置新版本二进制 → 迁移数据库 → 重启 → 健康检查 → 失败自动回滚。
# 停服窗口目标 ≤5 分钟；场景包上架走热加载，不占用该窗口。
set -euo pipefail

BINARY="${1:?用法: upgrade.sh <新版本二进制或发布目录>}"
RELEASES="${HYSL_RELEASES:-/opt/hysl/releases}"
CURRENT="${HYSL_CURRENT:-/opt/hysl/current}"
SERVICE="${HYSL_SERVICE:-hysl-server}"
HEALTH_URL="${HYSL_HEALTH_URL:-http://127.0.0.1:8080/readyz}"
VERSION="$(date +%Y%m%d%H%M%S)"

if [[ -d "${BINARY}" ]]; then
  SRC_BINARY="${BINARY}/hysl-server"
else
  SRC_BINARY="${BINARY}"
fi
[[ -x "${SRC_BINARY}" ]] || { echo "找不到可执行文件: ${SRC_BINARY}" >&2; exit 1; }

mkdir -p "${RELEASES}/${VERSION}"
install -m 0755 "${SRC_BINARY}" "${RELEASES}/${VERSION}/hysl-server"
PREVIOUS_TARGET="$(readlink -f "${CURRENT}" || true)"

rollback() {
  echo "==> 升级失败，回滚到 ${PREVIOUS_TARGET}" >&2
  if [[ -n "${PREVIOUS_TARGET}" && -d "${PREVIOUS_TARGET}" ]]; then
    ln -sfn "${PREVIOUS_TARGET}" "${CURRENT}"
    systemctl restart "${SERVICE}" || true
  fi
  exit 1
}

echo "==> 预置版本 ${VERSION}"
ln -sfn "${RELEASES}/${VERSION}" "${CURRENT}"

echo "==> 执行数据库迁移（向后兼容，可重复执行）"
set -a
# shellcheck disable=SC1091
source /etc/hysl/hysl.env
set +a
"${CURRENT}/hysl-server" migrate -config /etc/hysl/config.yaml || rollback

echo "==> 开始停服窗口"
START_TS=$(date +%s)
systemctl restart "${SERVICE}" || rollback

echo "==> 健康检查"
for _ in $(seq 1 30); do
  if curl -fsS --max-time 3 "${HEALTH_URL}" >/dev/null 2>&1; then
    END_TS=$(date +%s)
    echo "升级完成，停服 $((END_TS - START_TS)) 秒（目标 ≤300 秒）"
    exit 0
  fi
  sleep 2
done

rollback
