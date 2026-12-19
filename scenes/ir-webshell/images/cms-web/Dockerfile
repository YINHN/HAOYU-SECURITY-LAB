# 受陷 CMS 站点靶标（仅用于授权演练）
FROM php:8.3-apache

RUN sed -ri 's/^Listen 80$/Listen 8080/' /etc/apache2/ports.conf \
    && sed -ri 's/<VirtualHost \*:80>/<VirtualHost *:8080>/' /etc/apache2/sites-available/000-default.conf

COPY html/index.php /var/www/html/index.php

EXPOSE 8080
