-- 英検トレーナー 課金システム 初期スキーマ（Cloudflare D1 / SQLite）

CREATE TABLE IF NOT EXISTS users (
  id                   TEXT PRIMARY KEY,              -- UUID
  email                TEXT NOT NULL UNIQUE,          -- 小文字に正規化して保存
  stripe_customer_id   TEXT UNIQUE,
  subscription_id      TEXT,
  plan_status          TEXT NOT NULL DEFAULT 'free',  -- free / active / past_due / canceled
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,    -- 1 = 期間末で解約予定
  current_period_end   INTEGER,                       -- UNIX秒
  status_event_at      INTEGER NOT NULL DEFAULT 0,    -- 最後に反映したStripeイベントの created（順序逆転対策）
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id_hash    TEXT PRIMARY KEY,                        -- セッショントークンのSHA-256
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,                        -- ログインリンク用トークンのSHA-256
  email      TEXT NOT NULL,
  expires_at INTEGER NOT NULL,                        -- 発行から15分
  used_at    INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_tokens_email ON login_tokens(email, created_at);

CREATE TABLE IF NOT EXISTS stripe_events (
  id          TEXT PRIMARY KEY,                       -- evt_...（二重処理防止）
  type        TEXT NOT NULL,
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quiz_results (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level      TEXT NOT NULL,                           -- p1 / g1
  score      INTEGER NOT NULL,
  total      INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quiz_results_user ON quiz_results(user_id, created_at);
