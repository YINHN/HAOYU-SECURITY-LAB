# 报销系统靶标：PHP 反序列化入口 + 数据库配置（仅用于授权演练）
FROM php:8.3-cli

RUN apt-get update \
    && apt-get install -y --no-install-recommends default-mysql-client \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONUNBUFFERED=1 \
    HYSL_LAB=1

WORKDIR /var/www
COPY html /var/www/html
COPY lib /var/www/lib
COPY config /var/www/config
RUN printf 'HYSL{php_pop_chain_command_exec}\n' > /var/www/config/lab_rce.flag

EXPOSE 8080
# 单文件路由：所有请求进入 index.php
CMD ["php", "-S", "0.0.0.0:8080", "/var/www/html/index.php"]
