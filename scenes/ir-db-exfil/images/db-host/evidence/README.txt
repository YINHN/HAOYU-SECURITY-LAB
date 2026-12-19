数据库主机取证说明（演练现场）
1. 审计切片已导出到 /srv/audit/audit-export.sql 与 access-summary.csv；
2. 业务库 audit-db 保留完整审计表，可用只读账号 auditor 查询；
3. 处置要求：
   - 确认被盗账号并禁用；
   - 统计导出范围与行数；
   - 执行 /opt/audit/bin/seal-evidence.sh 固化证据哈希；
4. 证据文件禁止修改，固化后再提交关卡。
