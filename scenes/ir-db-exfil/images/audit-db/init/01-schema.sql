-- 业务数据库审计记录（演练数据）
CREATE DATABASE IF NOT EXISTS audit_center DEFAULT CHARSET utf8mb4;
USE audit_center;

CREATE TABLE IF NOT EXISTS audit_events (
    id         INT PRIMARY KEY AUTO_INCREMENT,
    occurred_at DATETIME NOT NULL,
    account    VARCHAR(32) NOT NULL,
    source_ip  VARCHAR(32) NOT NULL,
    action     VARCHAR(32) NOT NULL,
    object     VARCHAR(128) NOT NULL,
    rows_read  INT NOT NULL DEFAULT 0,
    note       VARCHAR(160) NOT NULL DEFAULT ''
) ENGINE=InnoDB;

INSERT INTO audit_events (occurred_at, account, source_ip, action, object, rows_read, note) VALUES
  ('2026-12-14 02:13:58', 'svc_report', '10.60.10.88', 'login', '-', 0, '非工作时段登录；首次出现该来源地址 HYSL{exfil_compromised_service_account}'),
  ('2026-12-14 02:14:26', 'svc_report', '10.60.10.88', 'query', 'customers', 120, '探测表结构'),
  ('2026-12-14 02:15:03', 'svc_report', '10.60.10.88', 'query', 'orders', 340, '探测表结构'),
  ('2026-12-14 02:16:41', 'svc_report', '10.60.10.88', 'bulk_export', 'customers,orders', 184223, '整表导出；范围与行数 HYSL{exfil_table_scope_and_rows}'),
  ('2026-12-14 02:21:12', 'svc_report', '10.60.10.88', 'logout', '-', 0, '会话结束'),
  ('2026-12-14 09:02:07', 'dba_admin', '10.60.10.21', 'login', '-', 0, '日常工作登录');

CREATE TABLE IF NOT EXISTS export_jobs (
    id         INT PRIMARY KEY AUTO_INCREMENT,
    account    VARCHAR(32) NOT NULL,
    target     VARCHAR(128) NOT NULL,
    row_count  INT NOT NULL,
    created_at DATETIME NOT NULL
) ENGINE=InnoDB;

INSERT INTO export_jobs (account, target, row_count, created_at) VALUES
  ('svc_report', 'customers,orders', 184223, '2026-12-14 02:16:41');

CREATE USER IF NOT EXISTS 'auditor'@'%' IDENTIFIED BY 'Aud1t!2026';
GRANT SELECT ON audit_center.* TO 'auditor'@'%';
FLUSH PRIVILEGES;
