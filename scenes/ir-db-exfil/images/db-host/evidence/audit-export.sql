-- 数据库审计导出切片（演练数据）
-- 导出范围：2026-12-14 02:00 ~ 03:00
INSERT INTO audit_events (occurred_at, account, source_ip, action, object, rows_read, note) VALUES
('2026-12-14 02:13:58','svc_report','10.60.10.88','login','-',0,'非工作时段登录；首次出现该来源地址 HYSL{exfil_compromised_service_account}'),
('2026-12-14 02:16:41','svc_report','10.60.10.88','bulk_export','customers,orders',184223,'整表导出；范围与行数 HYSL{exfil_table_scope_and_rows}');
