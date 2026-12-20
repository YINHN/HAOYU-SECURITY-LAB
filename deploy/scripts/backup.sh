#!/usr/bin/env bash
# 备份：数据库全量 + 本地存储（场景包/报告/录制）+ 审计链头哈希，写入 hysl-data 卷的 backup 目录。
#
# 容器化部署下没有宿主机数据目录，全部通过 docker exec 在容器内完成：
#   docker exec hysl-postgres pg_dump ... | docker exec -i hysl-server cat > ...
set -euo pipefail

PG_CONTAINER="${HYSL_PG_CONTAINER:-hysl-postgres}"
SERVER_CONTAINER="${HYSL_SERVER_CONTAINER:-hysl-server}"
DATA_ROOT="${HYSL_DATA_ROOT:-/var/lib/hysl}"
BACKUP_DIR="${HYSL_BACKUP_DIR:-${DATA_ROOT}/backup}"
STAMP="$(date +%Y%m%d%H%M%S)"

for cmd in docker; do
  command -v "${cmd}" >/dev/null 2>&1 || { echo "缺少命令：${cmd}" >&2; exit 1; }
done
docker inspect -f '{{.State.Running}}' "${PG_CONTAINER}" 2>/dev/null | grep -q true \
  || { echo "PostgreSQL 容器 ${PG_CONTAINER} 未运行" >&2; exit 1; }
docker inspect -f '{{.State.Running}}' "${SERVER_CONTAINER}" 2>/dev/null | grep -q true \
  || { echo "hysl-server 容器 ${SERVER_CONTAINER} 未运行" >&2; exit 1; }

pg_password="$(docker exec "${PG_CONTAINER}" printenv POSTGRES_PASSWORD)"
pg_dump_cmd=(pg_dump -h 127.0.0.1 -U hysl -d hysl -Fc)
psql_cmd=(psql -h 127.0.0.1 -U hysl -d hysl -Atc "SELECT seq || ' ' || hash FROM audit_logs ORDER BY seq DESC LIMIT 1")

echo "==> 数据库备份"
docker exec -e "PGPASSWORD=${pg_password}" "${PG_CONTAINER}" "${pg_dump_cmd[@]}" \
  | docker exec -i "${SERVER_CONTAINER}" sh -c 'cat > "$1"' sh "${BACKUP_DIR}/hysl-db-${STAMP}.dump"

echo "==> 存储备份（packages / reports / recordings）"
docker exec "${SERVER_CONTAINER}" tar -czf "${BACKUP_DIR}/hysl-storage-${STAMP}.tar.gz" \
  -C "${DATA_ROOT}" packages reports recordings

echo "==> 记录审计链头"
docker exec -e "PGPASSWORD=${pg_password}" "${PG_CONTAINER}" "${psql_cmd[@]}" \
  | docker exec -i "${SERVER_CONTAINER}" sh -c 'cat > "$1"' sh "${BACKUP_DIR}/audit-head-${STAMP}.txt"

echo "==> 清理 14 天前的备份"
docker exec "${SERVER_CONTAINER}" find "${BACKUP_DIR}" -type f -mtime +14 -delete

docker exec "${SERVER_CONTAINER}" ls -lh "${BACKUP_DIR}" | tail -6
