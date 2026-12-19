# 内网元数据服务靶标（无害模拟，仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY app.py /app/app.py

EXPOSE 80
CMD ["python3", "/app/app.py"]
