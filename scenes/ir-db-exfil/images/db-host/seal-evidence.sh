#!/bin/sh
# 证据固化脚本（演练）：计算审计切片哈希并输出关卡标识。
set -eu

source_dir="/srv/audit"
manifest="${HOME:-/home/hysl}/evidence-manifest.sha256"

for name in audit-export.sql access-summary.csv; do
  if [ ! -f "${source_dir}/${name}" ]; then
    echo "缺少证据文件：${source_dir}/${name}"
    exit 1
  fi
done

: > "${manifest}"
sha256sum "${source_dir}/audit-export.sql" >> "${manifest}"
sha256sum "${source_dir}/access-summary.csv" >> "${manifest}"

echo "证据清单已固化：${manifest}"
cat "${manifest}"
echo "关卡标识：HYSL{exfil_evidence_chain_digest}"
