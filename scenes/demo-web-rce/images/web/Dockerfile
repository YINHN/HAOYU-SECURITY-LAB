# 示例靶标镜像（仅用于本地/内网自建环境，镜像需离线导入）
#
# 构建：
#   docker build -t hysl/target-web-rce:1.0.0 scenes/demo-web-rce/images/web
#   docker save hysl/target-web-rce:1.0.0 -o dist/target-web-rce-1.0.0.tar
#
FROM python:3.12-slim

WORKDIR /app
COPY app.py /app/app.py

ENV PYTHONUNBUFFERED=1
EXPOSE 8080

# 故意保留命令注入点，用于授权环境内的漏洞复现演练
CMD ["python3", "/app/app.py"]
