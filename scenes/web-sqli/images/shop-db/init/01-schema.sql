-- 商品业务库初始化（演练数据）
CREATE DATABASE IF NOT EXISTS shop DEFAULT CHARSET utf8mb4;
USE shop;

CREATE TABLE IF NOT EXISTS products (
    id        INT PRIMARY KEY AUTO_INCREMENT,
    name      VARCHAR(64) NOT NULL,
    category  VARCHAR(32) NOT NULL,
    price     DECIMAL(10, 2) NOT NULL,
    status    TINYINT NOT NULL DEFAULT 1
) ENGINE=InnoDB;

INSERT INTO products (name, category, price, status) VALUES
  ('无线键盘', 'digital', 199.00, 1),
  ('降噪耳机', 'digital', 899.00, 1),
  ('台灯', 'home', 129.00, 1),
  ('折叠椅', 'outdoor', 249.00, 1),
  ('笔记本支架', 'office', 89.00, 1);

CREATE TABLE IF NOT EXISTS users (
    id            INT PRIMARY KEY AUTO_INCREMENT,
    username      VARCHAR(32) NOT NULL,
    password_hash VARCHAR(128) NOT NULL,
    role          VARCHAR(16) NOT NULL,
    reset_token   VARCHAR(128) NOT NULL DEFAULT ''
) ENGINE=InnoDB;

INSERT INTO users (username, password_hash, role, reset_token) VALUES
  ('admin', '$2y$10$Qm9ndXNIYXNoRm9yTGFiT25seTEyMzQ1Ng', 'admin', 'HYSL{sqli_union_admin_password_hash}'),
  ('service', '$2y$10$U2VydmljZUFjY291bnRMYWJPbmx5MTIzNDU', 'service', 'RT-0002');

CREATE TABLE IF NOT EXISTS orders (
    id            INT PRIMARY KEY AUTO_INCREMENT,
    order_no      VARCHAR(32) NOT NULL,
    customer      VARCHAR(64) NOT NULL,
    amount        DECIMAL(10, 2) NOT NULL,
    export_marker VARCHAR(128) NOT NULL
) ENGINE=InnoDB;

INSERT INTO orders (order_no, customer, amount, export_marker) VALUES
  ('SO-2026-0001', '周野', 199.00, 'MARK-0001'),
  ('SO-2026-0002', '陈默', 1148.00, 'HYSL{sqli_order_table_export_marker}'),
  ('SO-2026-0003', '林岚', 249.00, 'MARK-0003');

CREATE TABLE IF NOT EXISTS site_config (
    name  VARCHAR(32) PRIMARY KEY,
    value VARCHAR(128) NOT NULL
) ENGINE=InnoDB;

INSERT INTO site_config (name, value) VALUES
  ('site_name', '云集商城'),
  ('injection_probe', 'HYSL{sqli_boolean_probe_confirmed}'),
  ('cache_ttl', '300');

CREATE USER IF NOT EXISTS 'shop_web'@'%' IDENTIFIED BY 'Sh0p!Web2026';
GRANT SELECT ON shop.* TO 'shop_web'@'%';
FLUSH PRIVILEGES;
