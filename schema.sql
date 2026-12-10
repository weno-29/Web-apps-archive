-- Signal Converter 課金システム用 D1 スキーマ
-- 適用: npx wrangler d1 execute signal-converter-billing --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
  id                 TEXT PRIMARY KEY,            -- ランダムな UUID
  email              TEXT NOT NULL UNIQUE,        -- 小文字に正規化して保存
  stripe_customer_id TEXT UNIQUE,                 -- 初回の決済時に作成
  created_at         INTEGER NOT NULL             -- UNIX 秒
);

CREATE TABLE IF NOT EXISTS subscriptions (
  stripe_subscription_id TEXT PRIMARY KEY,
  user_id                TEXT NOT NULL REFERENCES users(id),
  status                 TEXT NOT NULL,           -- Stripe の値そのまま（active / past_due / canceled など）
  price_id               TEXT NOT NULL,
  current_period_end     INTEGER,                 -- 現在の請求期間の終了（UNIX 秒）
  cancel_at_period_end   INTEGER NOT NULL DEFAULT 0, -- 1 = 期間末で解約予約済み
  updated_at             INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);

-- 処理済み Webhook イベント（同じイベントの再送を二重に処理しない）
CREATE TABLE IF NOT EXISTS stripe_events (
  event_id    TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  received_at INTEGER NOT NULL
);

-- ログイン用リンクのトークン（値そのものではなく SHA-256 を保存）
CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  next_path  TEXT,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_tokens_email ON login_tokens(email, created_at);
