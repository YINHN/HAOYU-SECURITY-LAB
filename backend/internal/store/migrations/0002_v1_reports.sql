-- 0002_v1_reports.sql
-- V1.0：报告归档编号与 HTML/PDF 导出、禁止行为违规记录。
-- 迁移只向前、幂等，向后兼容旧版本二进制。

-- 归档编号全局序列：HYSL-RPT-<YYYYMMDD>-<五位序号>
CREATE SEQUENCE IF NOT EXISTS report_archive_seq START 1;

ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS archive_no text UNIQUE,
    ADD COLUMN IF NOT EXISTS archived_at timestamptz,
    ADD COLUMN IF NOT EXISTS html_path text,
    ADD COLUMN IF NOT EXISTS pdf_path text,
    ADD COLUMN IF NOT EXISTS exported_at timestamptz;

-- 禁止行为违规记录：由演练负责人复核裁定，参与扣分计算。
CREATE TABLE IF NOT EXISTS compliance_violations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id uuid NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    actor_id    uuid NOT NULL REFERENCES users (id),
    action      text NOT NULL,
    detail      text NOT NULL DEFAULT '',
    occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS compliance_violations_instance_idx ON compliance_violations (instance_id, occurred_at);
