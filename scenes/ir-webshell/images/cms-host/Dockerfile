# 受陷主机取证终端靶标（仅用于授权演练）
FROM alpine:3.20

RUN apk add --no-cache openssh openssh-client coreutils \
    && adduser -D -s /bin/sh hysl

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
COPY verify-cleanup.sh /opt/ir/bin/verify-cleanup.sh
COPY evidence/nginx/access.log /srv/evidence/nginx/access.log
COPY evidence/www/assets/.cache/up.php /srv/www/assets/.cache/up.php
COPY evidence/triage/notes.txt /srv/evidence/triage/notes.txt

RUN mkdir -p /srv/www/uploads /home/hysl /var/log \
    && chmod 0755 /usr/local/bin/entrypoint.sh /opt/ir/bin/verify-cleanup.sh \
    && chown -R hysl:hysl /home/hysl /srv/www \
    && chmod -R u+rwX /srv/www

EXPOSE 22
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
