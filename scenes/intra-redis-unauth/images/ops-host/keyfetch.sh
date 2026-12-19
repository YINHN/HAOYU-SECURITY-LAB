#!/bin/sh
# 从缓存服务同步公钥；仅用于演练环境的密钥自动下发模拟。
# 公钥由学员通过无认证的缓存服务写入，属场景内的预期链路。
set -eu

user="${1:-hysl}"
url_file="/etc/hysl/cache-url"

if [ ! -f "${url_file}" ]; then
  exit 0
fi

base="$(cat "${url_file}")"
curl -fsS --max-time 2 "${base}/key-sync?user=${user}" 2>/dev/null || true
