#!/bin/sh
# 受陷主机取证终端启动脚本。
set -eu

ssh-keygen -A

if [ -n "${HYSL_JUMPBOX_PASSWORD:-}" ]; then
  echo "hysl:${HYSL_JUMPBOX_PASSWORD}" | chpasswd
fi

mkdir -p /run/sshd /var/log
touch /var/log/auth.log

/usr/sbin/sshd -D -e 2>&1 | tee -a /var/log/auth.log &
wait $!
