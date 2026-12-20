# syntax=docker/dockerfile:1
#
# 浩宇攻防实验室 · 平台镜像（多阶段）
#
#   target=server  平台服务：Go 二进制 + 配置模板 + 内置场景源码
#   target=caddy   Caddy 入口：内嵌前端 dist，自动 HTTPS / WebSocket 反代
#
# 构建由 deploy/deploy.sh 通过 docker compose build 触发；前端 dist 与后端二进制
# 都在镜像内完成，宿主机不需要 Go / Node.js / Caddy。

ARG NODE_IMAGE=node:24.13.0-alpine
ARG GO_IMAGE=golang:1.27.1-alpine
ARG RUNTIME_IMAGE=alpine:3.20
ARG CADDY_IMAGE=caddy:2-alpine

FROM ${NODE_IMAGE} AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM ${GO_IMAGE} AS server-build
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -buildvcs=false \
        -ldflags "-s -w -X main.version=${VERSION}" \
        -o /out/hysl-server ./cmd/hysl-server \
    && CGO_ENABLED=0 go build -trimpath -buildvcs=false \
        -ldflags "-s -w -X main.version=${VERSION}" \
        -o /out/hysl ./cmd/hysl

FROM ${RUNTIME_IMAGE} AS server
RUN apk add --no-cache ca-certificates tzdata openssl \
    && addgroup -g 10001 -S hysl \
    && adduser -u 10001 -S -G hysl -h /var/lib/hysl -s /sbin/nologin hysl \
    && install -d -m 0750 -o hysl -g hysl /etc/hysl /var/lib/hysl /opt/hysl/src

COPY --from=server-build /out/hysl-server /usr/local/bin/hysl-server
COPY --from=server-build /out/hysl /usr/local/bin/hysl
COPY deploy/docker/hysl-entrypoint.sh /usr/local/bin/hysl-entrypoint
COPY deploy/docker/hysl-init.sh /usr/local/bin/hysl-init
COPY deploy/config.prod.yaml /opt/hysl/templates/config.prod.yaml
# 靶标镜像构建上下文：target_image.source_dir 默认为 /opt/hysl/src
COPY scenes /opt/hysl/src/scenes
RUN chmod 0755 /usr/local/bin/hysl-entrypoint /usr/local/bin/hysl-init \
    && chmod 0644 /opt/hysl/templates/config.prod.yaml

ENV HYSL_CONFIG=/etc/hysl/config.yaml
USER hysl
ENTRYPOINT ["/usr/local/bin/hysl-entrypoint"]

FROM ${CADDY_IMAGE} AS caddy
COPY --from=web /src/frontend/dist /srv/hysl
COPY deploy/docker/caddy-entrypoint.sh /usr/local/bin/caddy-entrypoint
RUN chmod 0755 /usr/local/bin/caddy-entrypoint
ENTRYPOINT ["/usr/local/bin/caddy-entrypoint"]
