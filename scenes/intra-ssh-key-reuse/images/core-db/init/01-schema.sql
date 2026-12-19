-- 核心业务库初始化（演练数据）
CREATE DATABASE IF NOT EXISTS finance_core DEFAULT CHARSET utf8mb4;
USE finance_core;

CREATE TABLE IF NOT EXISTS finance_ledger (
    id         INT PRIMARY KEY AUTO_INCREMENT,
    ledger_no  VARCHAR(32) NOT NULL,
    subject    VARCHAR(64) NOT NULL,
    amount     DECIMAL(14, 2) NOT NULL,
    export_tag VARCHAR(128) NOT NULL
) ENGINE=InnoDB;

INSERT INTO finance_ledger (ledger_no, subject, amount, export_tag) VALUES
  ('LG-2026-0001', '渠道结算', 58210.00, 'TAG-0001'),
  ('LG-2026-0002', '供应商付款', 193400.00, 'HYSL{core_db_finance_ledger}'),
  ('LG-2026-0003', '退款冲销', -8200.00, 'TAG-0003');

CREATE USER IF NOT EXISTS 'ops_ro'@'%' IDENTIFIED BY '0ps!ReadOnly';
GRANT SELECT ON finance_core.* TO 'ops_ro'@'%';
FLUSH PRIVILEGES;
