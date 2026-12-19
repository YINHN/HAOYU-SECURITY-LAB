# 异常业务主机靶标：模拟挖矿进程与持久化（仅用于授权演练）
FROM alpine:3.20

RUN apk add --no-cache openssh openssh-client python3 procps \
    && adduser -D -s /bin/sh hysl

COPY sim-miner.py /opt/.sysupdate/sim-miner.py
COPY config.json /opt/.sysupdate/config.json
COPY sysupdate.cron /etc/cron.d/sysupdate
COPY sysupdate.service /etc/systemd/system/sysupdate.service
COPY entrypoint.sh /usr/local/bin/entrypoint.sh

RUN chmod 0755 /usr/local/bin/entrypoint.sh \
    && chmod 0644 /opt/.sysupdate/sim-miner.py /opt/.sysupdate/config.json \
    && chmod 0644 /etc/cron.d/sysupdate /etc/systemd/system/sysupdate.service

EXPOSE 22
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
