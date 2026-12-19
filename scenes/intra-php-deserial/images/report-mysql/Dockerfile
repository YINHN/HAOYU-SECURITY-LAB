# 内部报表库靶标（仅用于授权演练）
FROM mysql:8.4

ENV MYSQL_ROOT_PASSWORD=LabRoot!2026 \
    MYSQL_DATABASE=finance_report

COPY my.cnf /etc/mysql/conf.d/lab.cnf
COPY init/ /docker-entrypoint-initdb.d/

EXPOSE 3306
