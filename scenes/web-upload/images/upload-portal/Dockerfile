# 头像上传靶标：黑名单绕过 + 上传目录可解析（仅用于授权演练）
FROM php:8.3-apache

RUN sed -ri 's/^Listen 80$/Listen 8080/' /etc/apache2/ports.conf \
    && sed -ri 's/<VirtualHost \*:80>/<VirtualHost *:8080>/' /etc/apache2/sites-available/000-default.conf \
    && printf '<FilesMatch "\\.(phtml|php7)$">\n  SetHandler application/x-httpd-php\n</FilesMatch>\n' > /etc/apache2/conf-available/hysl-php-handler.conf \
    && a2enconf hysl-php-handler

COPY html /var/www/html
COPY config /var/www/config

RUN mkdir -p /var/www/html/uploads \
    && chown -R www-data:www-data /var/www/html/uploads \
    && chmod 0775 /var/www/html/uploads

EXPOSE 8080
