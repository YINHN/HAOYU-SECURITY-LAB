# 内网 DNS 解析器靶标（仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY resolver.py /app/resolver.py
COPY blocklist.txt /etc/hysl/blocklist.txt

EXPOSE 53/tcp
EXPOSE 53/udp
CMD ["python3", "/app/resolver.py"]
