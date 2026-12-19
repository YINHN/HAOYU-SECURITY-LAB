#!/usr/bin/env bash
# 备份：数据库全量 + 本地存储（场景包/报告）+ 审计链头哈希，写入 /var/lib/hysl/backup。
set -euo pipefail

DATA_ROOT="${HYSL_DATA_ROOT:-/var/lib/hysl}"
BACKUP_DIR="${HYSL_BACKUP_DIR:-${DATA_ROOT}/backup}"
PG_DSN="${HYSL_POSTGRES_DSN:-postgres://hysl:hysl_dev_pass@127.0.0.1:5432/hysl?sslmode=disable}"
STAMP="$(date +%Y%m%d%H%M%S)"

install -d -m 0750 "${BACKUP_DIR}"

echo "==> 数据库备份"
pg_dump --format=custom --no-owner --dbname="${PG_DSN}" > "${BACKUP_DIR}/hysl-db-${STAMP}.dump"

echo "==> 存储备份"
tar -czf "${BACKUP_DIR}/hysl-storage-${STAMP}.tar.gz" -C "${DATA_ROOT}" packages reports

echo "==> 记录审计链头"
psql "${PG_DSN}" -Atc "SELECT seq || ' ' || hash FROM audit_logs ORDER BY seq DESC LIMIT 1" \
  > "${BACKUP_DIR}/audit-head-${STAMP}.txt"

echo "==> 清理 14 天前的备份"
find "${BACKUP_DIR}" -type f -mtime +14 -delete

ls -lh "${BACKUP_DIR}" | tail -6
