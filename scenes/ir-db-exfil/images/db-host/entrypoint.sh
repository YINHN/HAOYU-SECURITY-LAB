#!/bin/sh
# 数据库主机审计终端启动脚本：注入平台口令、写入只读审计账号、启动 SSH。
set -eu

ssh-keygen -A

instance="${HYSL_INSTANCE_ID:-}"
db_host="audit-db"
if [ -n "${instance}" ]; then
  db_host="hysl-$(printf '%s' "${instance}" | cut -c1-8)-audit-db"
fi

if id hysl >/dev/null 2>&1; then
  cat > /home/hysl/.my.cnf <<EOF
[client]
host=${db_host}
port=3306
user=auditor
password=Aud1t!2026
default-character-set=utf8mb4
EOF
  chown hysl:hysl /home/hysl/.my.cnf
  chmod 600 /home/hysl/.my.cnf
fi

if [ -n "${HYSL_JUMPBOX_PASSWORD:-}" ]; then
  echo "hysl:${HYSL_JUMPBOX_PASSWORD}" | chpasswd
fi

mkdir -p /run/sshd /var/log
touch /var/log/auth.log

/usr/sbin/sshd -D -e 2>&1 | tee -a /var/log/auth.log &
wait $!
