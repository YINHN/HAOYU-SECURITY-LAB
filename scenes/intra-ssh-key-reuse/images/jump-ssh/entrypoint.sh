#!/bin/sh
# 跳板机启动脚本：生成主机密钥、注入平台口令、按实例解析核心库地址、启动 SSH。
set -eu

ssh-keygen -A

instance="${HYSL_INSTANCE_ID:-}"
db_host="core-db"
if [ -n "${instance}" ]; then
  db_host="hysl-$(printf '%s' "${instance}" | cut -c1-8)-core-db"
fi

cat > /home/ops/.my.cnf <<EOF
[client]
host=${db_host}
port=3306
user=ops_ro
password=0ps!ReadOnly
default-character-set=utf8mb4
EOF
chown ops:ops /home/ops/.my.cnf
chmod 600 /home/ops/.my.cnf

if [ -n "${HYSL_JUMPBOX_PASSWORD:-}" ]; then
  echo "hysl:${HYSL_JUMPBOX_PASSWORD}" | chpasswd
fi

mkdir -p /run/sshd /var/log
touch /var/log/auth.log

/usr/sbin/sshd -D -e 2>&1 | tee -a /var/log/auth.log &
wait $!
