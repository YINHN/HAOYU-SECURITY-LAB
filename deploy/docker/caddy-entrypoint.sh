#!/bin/sh
# 浩宇攻防实验室 · Caddy 入口
#
# 按环境变量生成 Caddyfile：主站域名、大屏域名、IP 兜底、WebSocket 反代，
# 证书与自动 HTTPS 由 Caddy 管理，证书目录 /data 落命名卷。
set -eu

LAB_DOMAIN="${LAB_DOMAIN:-lab.haoyu888.com}"
SCREEN_DOMAIN="${SCREEN_DOMAIN:-screen.haoyu888.com}"
ENABLE_DOMAINS="${ENABLE_DOMAINS:-1}"
TLS_MODE="${TLS_MODE:-auto}"
ACME_EMAIL="${HYSL_ACME_EMAIL:-}"
UPSTREAM="${HYSL_UPSTREAM:-hysl-server:8080}"
WEB_ROOT="${HYSL_WEB_ROOT:-/srv/hysl}"
CADDYFILE="${HYSL_CADDYFILE:-/etc/caddy/Caddyfile}"
CADDY_DATA_DIR="${HYSL_CADDY_DATA_DIR:-/data}"
CADDY_CONFIG_DIR="${HYSL_CADDY_CONFIG_DIR:-/config}"

log() { printf '[hysl-caddy] %s\n' "$*"; }

hsts=""
global_extra=""
if [ "${ENABLE_DOMAINS}" = "1" ] && [ "${TLS_MODE}" != "off" ]; then
    hsts='Strict-Transport-Security "max-age=31536000; includeSubDomains"'
else
    global_extra="auto_https off"
fi

mkdir -p "$(dirname "${CADDYFILE}")" "${CADDY_DATA_DIR}" "${CADDY_CONFIG_DIR}"

{
    echo "{"
    echo "	admin off"
    echo "	storage file_system ${CADDY_DATA_DIR}"
    if [ -n "${ACME_EMAIL}" ]; then
        echo "	email ${ACME_EMAIL}"
    fi
    if [ -n "${global_extra}" ]; then
        echo "	${global_extra}"
    fi
    echo "}"
    echo
    cat <<EOF
(hysl_app) {
	encode zstd gzip
	root * ${WEB_ROOT}

	header {
EOF
    if [ -n "${hsts}" ]; then
        echo "		${hsts}"
    fi
    cat <<EOF
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		Permissions-Policy "geolocation=(), microphone=(), camera=()"
		Content-Security-Policy "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; font-src 'self' data:"
		-Server
	}

	# WebSocket：事件通道与浏览器终端，关闭缓冲保证实时性
	@ws path /ws/*
	handle @ws {
		reverse_proxy ${UPSTREAM} {
			flush_interval -1
		}
	}

	handle /api/* {
		reverse_proxy ${UPSTREAM}
	}

	handle /healthz {
		reverse_proxy ${UPSTREAM}
	}

	# 前端单页应用回退
	handle {
		try_files {path} /index.html
		file_server
	}

	log {
		format json
	}
}

# 大屏站点：根路径进入 /screen
(hysl_screen_app) {
	handle / {
		redir / /screen 302
	}
	import hysl_app
}
EOF

    if [ "${ENABLE_DOMAINS}" = "1" ]; then
        if [ "${TLS_MODE}" = "off" ]; then
            echo
            echo "# 靶场主站（HTTP）"
            echo "http://${LAB_DOMAIN} {"
            echo "	import hysl_app"
            echo "}"
            echo
            echo "# 态势大屏（HTTP）"
            echo "http://${SCREEN_DOMAIN} {"
            echo "	import hysl_screen_app"
            echo "}"
        else
            echo
            echo "# 靶场主站（自动 HTTPS）"
            echo "https://${LAB_DOMAIN} {"
            echo "	import hysl_app"
            echo "}"
            echo
            echo "# 态势大屏（自动 HTTPS）"
            echo "https://${SCREEN_DOMAIN} {"
            echo "	import hysl_screen_app"
            echo "}"
            echo
            echo "# 域名 HTTP 入口统一跳转 HTTPS"
            echo "http://${LAB_DOMAIN} {"
            echo "	redir https://{host}{uri} permanent"
            echo "}"
            echo "http://${SCREEN_DOMAIN} {"
            echo "	redir https://{host}{uri} permanent"
            echo "}"
        fi
    fi

    echo
    echo "# IP 直连兜底：无域名或证书未就绪时仍可访问"
    echo "http:// {"
    echo "	import hysl_app"
    echo "}"
} > "${CADDYFILE}"

log "Caddyfile 已生成：${CADDYFILE}（域名 ${ENABLE_DOMAINS}，TLS ${TLS_MODE}）"
if ! caddy validate --config "${CADDYFILE}" --adapter caddyfile >/dev/null; then
    caddy validate --config "${CADDYFILE}" --adapter caddyfile || true
    log "Caddyfile 校验失败"
    exit 1
fi

exec caddy run --config "${CADDYFILE}" --adapter caddyfile
