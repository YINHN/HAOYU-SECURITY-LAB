-- 0004_exercise_scene.sql
-- 演练绑定场景：新建演练时即确定靶标场景，列表与详情可直接展示，不再依赖实例反推。
-- 历史演练保留空字符串，表示未绑定场景，仍可按原方式开局。

ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS scene_key text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS exercises_scene_idx ON exercises (scene_key);
