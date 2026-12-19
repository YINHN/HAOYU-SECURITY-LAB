-- 0006_session_recordings.sql
-- V1.1：终端/跳板机会话录制索引、报告归档检索索引。
-- 录制原始字节按实例落盘，数据库只存索引与校验值；留存周期跟随实例归档时间。

CREATE TABLE IF NOT EXISTS session_recordings (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id  uuid NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    channel      text NOT NULL CHECK (channel IN ('browser_terminal', 'jumpbox')),
    actor_id     uuid REFERENCES users (id),
    actor_name   text NOT NULL DEFAULT '',
    storage_path text NOT NULL,
    started_at   timestamptz NOT NULL,
    ended_at     timestamptz,
    bytes        bigint NOT NULL DEFAULT 0,
    events       bigint NOT NULL DEFAULT 0,
    sha256       text,
    sealed       boolean NOT NULL DEFAULT false,
    retain_until timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS session_recordings_instance_idx ON session_recordings (instance_id, started_at);
CREATE INDEX IF NOT EXISTS session_recordings_retention_idx ON session_recordings (sealed, retain_until);

-- 归档检索：按归档时间倒序分页，支持场景/参与人/归档编号过滤。
CREATE INDEX IF NOT EXISTS reports_archived_idx ON reports (archived_at DESC);
CREATE INDEX IF NOT EXISTS reports_archive_no_idx ON reports (archive_no);
CREATE INDEX IF NOT EXISTS instances_scene_key_idx ON instances (scene_key);
