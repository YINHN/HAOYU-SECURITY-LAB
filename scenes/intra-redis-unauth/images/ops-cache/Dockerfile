# 内网缓存靶标：Redis 协议子集 + 无认证（仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

RUN mkdir -p /data
COPY cache_server.py /app/cache_server.py

EXPOSE 6379
# 故意保持默认无认证，禁止用于任何生产环境
CMD ["python3", "/app/cache_server.py", "6379"]
