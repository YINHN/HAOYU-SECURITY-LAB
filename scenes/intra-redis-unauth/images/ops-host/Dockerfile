# 运维主机靶标：SSH 入口 + 部署配置（仅用于授权演练）
FROM alpine:3.20

RUN apk add --no-cache openssh openssh-client curl \
    && adduser -D -s /bin/sh hysl \
    && adduser -D -s /bin/sh deploy

RUN mkdir -p /home/hysl/.ssh /home/deploy/.ssh /opt/ops /var/log \
    && chmod 700 /home/hysl/.ssh /home/deploy/.ssh

COPY deploy.env /opt/ops/deploy.env
COPY keyfetch.sh /usr/local/bin/keyfetch.sh
COPY sshd_config /etc/ssh/sshd_config
COPY entrypoint.sh /usr/local/bin/entrypoint.sh

RUN chmod 0755 /usr/local/bin/keyfetch.sh /usr/local/bin/entrypoint.sh \
    && chown root:root /usr/local/bin/keyfetch.sh \
    && chmod 0644 /opt/ops/deploy.env

EXPOSE 22
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
