#!/bin/sh
# 浩宇攻防实验室 · hysl-server 容器入口
#
# 从 /etc/hysl/hysl.env 加载运行参数（密钥、DSN、Docker endpoint 等），
# 然后把参数原样交给容器命令；无参数时启动平台服务。
set -eu

if [ -r /etc/hysl/hysl.env ]; then
    set -a
    # shellcheck disable=SC1091
    . /etc/hysl/hysl.env
    set +a
fi

if [ "$#" -gt 0 ]; then
    exec "$@"
fi

exec /usr/local/bin/hysl-server serve -config "${HYSL_CONFIG:-/etc/hysl/config.yaml}"
