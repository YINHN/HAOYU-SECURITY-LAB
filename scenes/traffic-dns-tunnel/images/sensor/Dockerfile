# 流量与日志取证台靶标（仅用于授权演练）
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY app.py /app/app.py
RUN mkdir -p /srv/evidence

EXPOSE 8080
CMD ["python3", "/app/app.py"]
