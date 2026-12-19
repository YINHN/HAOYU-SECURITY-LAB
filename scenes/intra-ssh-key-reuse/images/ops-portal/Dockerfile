# 运维门户靶标：HTTPS + 弱口令 + 备份越权（仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY app.py /app/app.py
COPY tls /app/tls
COPY backups /srv/backups

RUN chmod 600 /srv/backups/b4/keys/id_rsa \
    && chmod 0644 /srv/backups/b4/handover/*.txt

EXPOSE 8443
CMD ["python3", "/app/app.py"]
