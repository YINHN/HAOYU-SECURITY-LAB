#!/bin/sh
# 运维主机启动脚本：生成主机密钥、注入跳板机口令、启动 SSH 并落盘认证日志。
set -eu

ssh-keygen -A

instance="${HYSL_INSTANCE_ID:-}"
cache_host="ops-cache"
if [ -n "${instance}" ]; then
  cache_host="hysl-$(printf '%s' "${instance}" | cut -c1-8)-ops-cache"
fi
printf 'http://%s:6379\n' "${cache_host}" > /etc/hysl/cache-url

if [ -n "${HYSL_JUMPBOX_PASSWORD:-}" ]; then
  echo "hysl:${HYSL_JUMPBOX_PASSWORD}" | chpasswd
fi

mkdir -p /run/sshd /var/log
touch /var/log/auth.log

# sshd 的认证日志同时输出到容器 stdout 与 /var/log/auth.log，便于取证与检测点核对
/usr/sbin/sshd -D -e 2>&1 | tee -a /var/log/auth.log &
wait $!
