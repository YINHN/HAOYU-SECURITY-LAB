-- 0005_auth_version.sql
-- 访问令牌版本：角色/状态/口令变更时递增，使已签发的访问令牌立即失效。

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS auth_version int NOT NULL DEFAULT 0;
