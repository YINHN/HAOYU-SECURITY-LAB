# C2 心跳模拟靶标（无害，仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY beacon_server.py /app/beacon_server.py

EXPOSE 8443
CMD ["python3", "/app/beacon_server.py"]
