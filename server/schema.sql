-- Cấu trúc bảng của database Coach, chép từ bản đang chạy (24/12/2026).
CREATE TABLE app_doc (key text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text);
CREATE TABLE workout (id text PRIMARY KEY, date date NOT NULL, day text, with_pt boolean NOT NULL DEFAULT false, data jsonb NOT NULL, by_role text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX workout_date_idx ON workout (date DESC);
CREATE TABLE measure (id text PRIMARY KEY, date date NOT NULL, data jsonb NOT NULL, by_role text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX measure_date_idx ON measure (date DESC);
CREATE TABLE habit (date date PRIMARY KEY, data jsonb NOT NULL DEFAULT '{}', by_role text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE meal_photo (id text PRIMARY KEY, date date NOT NULL, kind text NOT NULL DEFAULT 'meal', img text, note text, ai jsonb, by_role text, created_at timestamptz NOT NULL DEFAULT now(), ref text);
CREATE INDEX meal_photo_date_idx ON meal_photo (date);
CREATE TABLE activity (id text PRIMARY KEY, date date NOT NULL, data jsonb NOT NULL DEFAULT '{}', by_role text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX activity_date_idx ON activity (date);
CREATE TABLE push_sub (endpoint text PRIMARY KEY, role text NOT NULL, sub jsonb NOT NULL, ua text, created_at timestamptz NOT NULL DEFAULT now(), last_ok timestamptz, fails integer NOT NULL DEFAULT 0);
CREATE TABLE push_log (key text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());
