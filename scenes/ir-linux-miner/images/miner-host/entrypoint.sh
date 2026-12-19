#!/bin/sh
# 异常主机启动脚本：启动 SSH、crond 与演练用模拟进程。
set -eu

ssh-keygen -A

if [ -n "${HYSL_JUMPBOX_PASSWORD:-}" ]; then
  echo "hysl:${HYSL_JUMPBOX_PASSWORD}" | chpasswd
fi

mkdir -p /run/sshd /var/log
touch /var/log/auth.log /var/log/sysupdate.log

crond -b -l 8 || true

# 后台启动模拟器，使异常进程与连接在取证时可见
nohup /usr/bin/python3 /opt/.sysupdate/sim-miner.py --daemon >>/var/log/sysupdate.log 2>&1 &

/usr/sbin/sshd -D -e 2>&1 | tee -a /var/log/auth.log &
wait $!
