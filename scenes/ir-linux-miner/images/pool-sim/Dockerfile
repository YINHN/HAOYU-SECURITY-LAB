# 矿池模拟靶标（无害，仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY pool_server.py /app/pool_server.py

EXPOSE 3333
CMD ["python3", "/app/pool_server.py"]
