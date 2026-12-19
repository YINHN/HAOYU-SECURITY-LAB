# 跳板机靶标：SSH 密钥复用入口 + 数据库客户端（仅用于授权演练）
FROM alpine:3.20

RUN apk add --no-cache openssh openssh-client mariadb-client \
    && adduser -D -s /bin/sh hysl \
    && adduser -D -s /bin/sh ops

COPY authorized_keys /home/ops/.ssh/authorized_keys
COPY my.cnf /home/ops/.my.cnf
COPY jumpbox.ok /home/ops/jumpbox.ok
COPY sshd_config /etc/ssh/sshd_config
COPY entrypoint.sh /usr/local/bin/entrypoint.sh

RUN mkdir -p /home/ops/.ssh /var/log \
    && chown -R ops:ops /home/ops \
    && chmod 700 /home/ops/.ssh \
    && chmod 600 /home/ops/.ssh/authorized_keys /home/ops/.my.cnf \
    && chmod 0644 /home/ops/jumpbox.ok \
    && chmod 0755 /usr/local/bin/entrypoint.sh

EXPOSE 22
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
