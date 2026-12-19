-- 0003_hints.sql
-- 关卡提示与使用记录：提示文本随场景版本落库，使用记录用于过程留痕与扣分。
-- 迁移只向前、幂等，向后兼容旧版本二进制（旧版本不读取新增列/表）。

ALTER TABLE objectives
    ADD COLUMN IF NOT EXISTS hints text[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS hint_usages (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id  uuid NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    actor_id     uuid NOT NULL REFERENCES users (id),
    objective_id uuid NOT NULL REFERENCES objectives (id) ON DELETE CASCADE,
    hint_index   int NOT NULL CHECK (hint_index >= 0),
    hint_text    text NOT NULL,
    penalty      numeric(6, 2) NOT NULL DEFAULT 0 CHECK (penalty >= 0),
    used_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (instance_id, actor_id, objective_id, hint_index)
);
CREATE INDEX IF NOT EXISTS hint_usages_instance_idx ON hint_usages (instance_id, actor_id, used_at);
