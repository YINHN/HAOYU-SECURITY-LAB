# 内部工单 API 靶标（仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY app.py /app/app.py
COPY data /app/data

EXPOSE 8080
CMD ["python3", "/app/app.py"]
