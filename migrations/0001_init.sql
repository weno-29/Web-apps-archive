-- Cloudflare D1 初期スキーマ（バインディング名: DB）

CREATE TABLE IF NOT EXISTS users (
  id                   TEXT PRIMARY KEY,            -- UUID
  email                TEXT NOT NULL UNIQUE,        -- 小文字で保存
  stripe_customer_id   TEXT UNIQUE,
  subscription_id      TEXT,
  plan_status          TEXT NOT NULL DEFAULT 'free',
                       -- free / active / trialing / past_due / unpaid / canceled / incomplete ...
  current_period_end   INTEGER,                     -- UNIX秒
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,  -- 1 = 期間末で解約予約済み
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);

-- メールのログインリンク（平文トークンは保存せず SHA-256 のみ）
CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash  TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_login_tokens_email_created ON login_tokens (email, created_at);

-- Webhook の二重処理防止
CREATE TABLE IF NOT EXISTS stripe_events (
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  processed_at INTEGER NOT NULL
);

-- Pro 機能（AI 提案）の1日あたり利用回数
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id  TEXT NOT NULL,
  day      TEXT NOT NULL,       -- JST の YYYY-MM-DD
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
