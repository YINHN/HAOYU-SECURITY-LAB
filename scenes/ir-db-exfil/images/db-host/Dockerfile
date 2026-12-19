# 数据库主机审计终端靶标（仅用于授权演练）
FROM alpine:3.20

RUN apk add --no-cache openssh openssh-client mariadb-client coreutils \
    && adduser -D -s /bin/sh hysl

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
COPY seal-evidence.sh /opt/audit/bin/seal-evidence.sh
COPY evidence/audit-export.sql /srv/audit/audit-export.sql
COPY evidence/access-summary.csv /srv/audit/access-summary.csv
COPY evidence/README.txt /srv/audit/README.txt

RUN chmod 0755 /usr/local/bin/entrypoint.sh /opt/audit/bin/seal-evidence.sh \
    && chmod 0644 /srv/audit/audit-export.sql /srv/audit/access-summary.csv /srv/audit/README.txt

EXPOSE 22
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
