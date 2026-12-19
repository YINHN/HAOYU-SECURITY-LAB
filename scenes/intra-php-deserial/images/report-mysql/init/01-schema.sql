-- 内部报表库初始化（演练数据，非真实业务）
CREATE DATABASE IF NOT EXISTS finance_report DEFAULT CHARSET utf8mb4;
USE finance_report;

CREATE TABLE IF NOT EXISTS finance_exports (
    id          INT PRIMARY KEY AUTO_INCREMENT,
    batch_no    VARCHAR(32) NOT NULL,
    owner       VARCHAR(64) NOT NULL,
    token       VARCHAR(128) NOT NULL,
    row_count   INT NOT NULL DEFAULT 0,
    created_at  DATETIME NOT NULL
) ENGINE=InnoDB;

INSERT INTO finance_exports (batch_no, owner, token, row_count, created_at) VALUES
  ('EXP-2026-1101', 'finance-ops', 'EXP-TOKEN-1101', 1280, '2026-11-01 09:30:00'),
  ('EXP-2026-1203', 'finance-ops', 'HYSL{report_db_export_token}', 24680, '2026-12-03 22:41:00'),
  ('EXP-2026-1207', 'audit-temp', 'EXP-TOKEN-1207', 96, '2026-12-07 10:05:00');

CREATE TABLE IF NOT EXISTS cost_centers (
    id          INT PRIMARY KEY AUTO_INCREMENT,
    code        VARCHAR(32) NOT NULL,
    name        VARCHAR(64) NOT NULL,
    budget      DECIMAL(14, 2) NOT NULL
) ENGINE=InnoDB;

INSERT INTO cost_centers (code, name, budget) VALUES
  ('CC-1001', '研发中心', 1200000.00),
  ('CC-1002', '市场中心', 800000.00),
  ('CC-1003', '职能平台', 350000.00);

CREATE USER IF NOT EXISTS 'expense_ro'@'%' IDENTIFIED BY 'Exp3nse!ReadOnly';
GRANT SELECT ON finance_report.* TO 'expense_ro'@'%';
FLUSH PRIVILEGES;
