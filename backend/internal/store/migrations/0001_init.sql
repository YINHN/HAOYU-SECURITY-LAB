-- 0001_init.sql
-- 浩宇攻防实验室 核心数据模型（单机 PostgreSQL 17）
-- 设计约束：审计日志仅追加（触发器阻断 UPDATE/DELETE），授权书到期不可续期。

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 用户与角色
CREATE TABLE users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    username      text NOT NULL UNIQUE CHECK (username ~ '^[A-Za-z0-9_.-]{3,32}$'),
    display_name  text NOT NULL DEFAULT '',
    role          text NOT NULL CHECK (role IN ('trainee', 'commander', 'auditor', 'admin', 'observer')),
    password_hash text NOT NULL,
    status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz
);
CREATE INDEX users_role_idx ON users (role);

-- 刷新令牌（可撤销，落库仅存哈希）
CREATE TABLE refresh_tokens (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    issued_at  timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    user_agent text NOT NULL DEFAULT '',
    client_ip  text NOT NULL DEFAULT ''
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

-- 授权书：绑定目标网段、时间窗、参与人、禁止行为
CREATE TABLE authorizations (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code               text NOT NULL UNIQUE,
    title              text NOT NULL,
    target_cidrs       text[] NOT NULL,
    window_start       timestamptz NOT NULL,
    window_end         timestamptz NOT NULL,
    participants       uuid[] NOT NULL DEFAULT '{}',
    prohibited_actions jsonb NOT NULL DEFAULT '[]'::jsonb,
    status             text NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'signed', 'expired', 'revoked', 'destroyed')),
    signer_name        text NOT NULL DEFAULT '',
    signer_org         text NOT NULL DEFAULT '',
    signature_hash     text,
    signed_by          uuid REFERENCES users (id),
    signed_at          timestamptz,
    closed_at          timestamptz,
    created_by         uuid NOT NULL REFERENCES users (id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT authorizations_window_ck CHECK (window_end > window_start)
);
CREATE INDEX authorizations_status_idx ON authorizations (status, window_end);

-- 场景元数据（K1–K10 / L1–L4 / REPRO|CHAIN|IR）
CREATE TABLE scenes (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    key               text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
    name              text NOT NULL,
    type              text NOT NULL CHECK (type IN ('REPRO', 'CHAIN', 'IR')),
    knowledge_domain  text NOT NULL CHECK (knowledge_domain ~ '^K([1-9]|10)$'),
    depth             text NOT NULL CHECK (depth IN ('L1', 'L2', 'L3', 'L4')),
    summary           text NOT NULL DEFAULT '',
    skill_points      text[] NOT NULL DEFAULT '{}',
    attack_path       jsonb NOT NULL DEFAULT '[]'::jsonb,
    status            text NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'trial', 'gray', 'published', 'deprecated', 'offline')),
    current_version   text,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);

-- 场景版本（semver，包校验和，灰度比例）
CREATE TABLE scene_versions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scene_id       uuid NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    semver         text NOT NULL CHECK (semver ~ '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'),
    package_sha256 text NOT NULL,
    package_size   bigint NOT NULL CHECK (package_size > 0),
    package_path   text NOT NULL,
    manifest       jsonb NOT NULL,
    state          text NOT NULL DEFAULT 'uploaded'
        CHECK (state IN ('uploaded', 'trial', 'gray', 'published', 'deprecated', 'offline')),
    gray_percent   int NOT NULL DEFAULT 0 CHECK (gray_percent BETWEEN 0 AND 100),
    uploaded_by    uuid REFERENCES users (id),
    uploaded_at    timestamptz NOT NULL DEFAULT now(),
    promoted_at    timestamptz,
    published_at   timestamptz,
    UNIQUE (scene_id, semver)
);
CREATE INDEX scene_versions_state_idx ON scene_versions (state);

-- 演练
CREATE TABLE exercises (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code             text NOT NULL UNIQUE,
    name             text NOT NULL,
    authorization_id uuid NOT NULL REFERENCES authorizations (id),
    status           text NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'ready', 'active', 'closed', 'destroyed')),
    start_at         timestamptz NOT NULL,
    end_at           timestamptz NOT NULL,
    created_by       uuid NOT NULL REFERENCES users (id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    activated_at     timestamptz,
    closed_at        timestamptz,
    destroyed_at     timestamptz,
    CONSTRAINT exercises_window_ck CHECK (end_at > start_at)
);
CREATE INDEX exercises_status_idx ON exercises (status, end_at);

-- 靶标（场景实例化时使用）
CREATE TABLE targets (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scene_version_id uuid NOT NULL REFERENCES scene_versions (id) ON DELETE CASCADE,
    key              text NOT NULL,
    name             text NOT NULL,
    image            text NOT NULL,
    scheme           text NOT NULL DEFAULT 'http' CHECK (scheme IN ('http', 'https', 'ssh', 'tcp')),
    internal_port    int NOT NULL CHECK (internal_port > 0 AND internal_port < 65536),
    network          text NOT NULL DEFAULT '',
    channel          text NOT NULL DEFAULT 'browser_terminal'
        CHECK (channel IN ('browser_terminal', 'jumpbox', 'both')),
    healthcheck      text NOT NULL DEFAULT '',
    UNIQUE (scene_version_id, key)
);

-- 关卡与技能点
CREATE TABLE objectives (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scene_version_id uuid NOT NULL REFERENCES scene_versions (id) ON DELETE CASCADE,
    key              text NOT NULL,
    name             text NOT NULL,
    points           int NOT NULL CHECK (points >= 0),
    skill_points     text[] NOT NULL DEFAULT '{}',
    flag_hash        text NOT NULL,
    UNIQUE (scene_version_id, key)
);

-- 靶场实例
CREATE TABLE instances (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exercise_id      uuid NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
    scene_version_id uuid NOT NULL REFERENCES scene_versions (id),
    scene_key        text NOT NULL,
    target_key       text NOT NULL,
    target_network   text NOT NULL DEFAULT '',
    owner_id         uuid NOT NULL REFERENCES users (id),
    status           text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'provisioning', 'running', 'stopped', 'destroying', 'destroyed', 'failed')),
    container_id     text,
    access_url       text,
    jumpbox_password text,
    expires_at       timestamptz NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    started_at       timestamptz,
    stopped_at       timestamptz,
    destroyed_at     timestamptz,
    destroy_reason   text
);
CREATE INDEX instances_owner_idx ON instances (owner_id, status);
CREATE INDEX instances_exercise_idx ON instances (exercise_id, status);
CREATE INDEX instances_expiry_idx ON instances (status, expires_at);

-- 过程记录（终端与跳板机双通道）
CREATE TABLE process_events (
    id          bigserial PRIMARY KEY,
    instance_id uuid NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    actor_id    uuid REFERENCES users (id),
    channel     text NOT NULL CHECK (channel IN ('browser_terminal', 'jumpbox')),
    kind        text NOT NULL,
    payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
    occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX process_events_instance_idx ON process_events (instance_id, occurred_at);

-- 关卡提交
CREATE TABLE submissions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id  uuid NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    objective_id uuid NOT NULL REFERENCES objectives (id),
    actor_id     uuid NOT NULL REFERENCES users (id),
    value_hash   text NOT NULL,
    correct      boolean NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (instance_id, objective_id, actor_id)
);

-- 报告
CREATE TABLE reports (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id  uuid NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    actor_id     uuid NOT NULL REFERENCES users (id),
    content      jsonb NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    reviewed_by  uuid REFERENCES users (id),
    review_score numeric(6, 2),
    reviewed_at  timestamptz,
    UNIQUE (instance_id, actor_id)
);

-- 评分明细
CREATE TABLE score_sheets (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exercise_id       uuid NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
    instance_id       uuid NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    actor_id          uuid NOT NULL REFERENCES users (id),
    depth             text NOT NULL,
    level_score       numeric(10, 2) NOT NULL,
    depth_coefficient numeric(4, 2) NOT NULL,
    skill_coverage    numeric(10, 2) NOT NULL,
    deductions        numeric(10, 2) NOT NULL,
    process_score     numeric(10, 2) NOT NULL,
    report_score      numeric(10, 2) NOT NULL,
    total             numeric(10, 2) NOT NULL,
    detail            jsonb NOT NULL DEFAULT '{}'::jsonb,
    sealed_at         timestamptz,
    computed_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (instance_id, actor_id)
);

-- 审计日志：仅追加，哈希链防篡改
CREATE TABLE audit_logs (
    seq          bigserial PRIMARY KEY,
    id           uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    occurred_at  timestamptz NOT NULL DEFAULT now(),
    actor_id     uuid,
    actor_name   text NOT NULL DEFAULT '',
    actor_role   text NOT NULL DEFAULT '',
    action       text NOT NULL,
    resource_type text NOT NULL,
    resource_id  text NOT NULL DEFAULT '',
    result       text NOT NULL CHECK (result IN ('success', 'failure', 'denied')),
    request_id   text NOT NULL DEFAULT '',
    client_ip    text NOT NULL DEFAULT '',
    user_agent   text NOT NULL DEFAULT '',
    detail       jsonb NOT NULL DEFAULT '{}'::jsonb,
    prev_hash    text NOT NULL,
    hash         text NOT NULL
);
CREATE INDEX audit_logs_occurred_idx ON audit_logs (occurred_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id);
CREATE INDEX audit_logs_resource_idx ON audit_logs (resource_type, resource_id);

CREATE OR REPLACE FUNCTION audit_logs_block_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only: % denied', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();

CREATE TRIGGER audit_logs_no_truncate
    BEFORE TRUNCATE ON audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_mutation();
