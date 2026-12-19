# 业务数据库靶标：审计记录与导出痕迹（仅用于授权演练）
FROM mysql:8.4

ENV MYSQL_ROOT_PASSWORD=LabRoot!2026 \
    MYSQL_DATABASE=audit_center

COPY my.cnf /etc/mysql/conf.d/lab.cnf
COPY init/ /docker-entrypoint-initdb.d/

EXPOSE 3306
