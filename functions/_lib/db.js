// D1 へのアクセスをここに集約する（SQL は schema.sql と対応）

import { HttpError } from "./http.js";
import { readSession } from "./session.js";
import { periodEnd } from "./stripe.js";

// 有料機能を使える契約ステータス。past_due はカード再請求中の猶予期間として含める。
export const PRO_STATUSES = ["active", "trialing", "past_due"];

const now = () => Math.floor(Date.now() / 1000);

function db(env) {
  if (!env.DB) throw new Error("D1 バインディング DB が設定されていません");
  return env.DB;
}

/* ---------- users ---------- */

export function getUserById(env, id) {
  return db(env).prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
}

export function getUserByCustomer(env, customerId) {
  return db(env).prepare("SELECT * FROM users WHERE stripe_customer_id = ?").bind(customerId).first();
}

export async function upsertUserByEmail(env, email) {
  await db(env)
    .prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING")
    .bind(crypto.randomUUID(), email, now())
    .run();
  return db(env).prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
}

export function setStripeCustomer(env, userId, customerId) {
  return db(env)
    .prepare("UPDATE users SET stripe_customer_id = ? WHERE id = ? AND stripe_customer_id IS NULL")
    .bind(customerId, userId)
    .run();
}

// ログイン中のユーザーを返す。required=true なら未ログイン時に 401
export async function currentUser(context, { required = false } = {}) {
  const session = await readSession(context.request, context.env);
  const user = session ? await getUserById(context.env, session.userId) : null;
  if (!user && required) throw new HttpError(401, "ログインしてください");
  return user;
}

/* ---------- subscriptions ---------- */

export function upsertSubscription(env, userId, sub, priceId) {
  return db(env)
    .prepare(
      `INSERT INTO subscriptions
         (stripe_subscription_id, user_id, status, price_id, current_period_end, cancel_at_period_end, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(stripe_subscription_id) DO UPDATE SET
         status = excluded.status,
         price_id = excluded.price_id,
         current_period_end = excluded.current_period_end,
         cancel_at_period_end = excluded.cancel_at_period_end,
         updated_at = excluded.updated_at`
    )
    .bind(sub.id, userId, sub.status, priceId, periodEnd(sub), sub.cancel_at_period_end ? 1 : 0, now())
    .run();
}

// 有効な契約があればそれを、なければ最新の契約（解約済みなど）を返す
export async function getSubscription(env, userId) {
  const placeholders = PRO_STATUSES.map(() => "?").join(",");
  const active = await db(env)
    .prepare(
      `SELECT * FROM subscriptions WHERE user_id = ? AND status IN (${placeholders})
       ORDER BY current_period_end DESC LIMIT 1`
    )
    .bind(userId, ...PRO_STATUSES)
    .first();
  if (active) return active;
  return db(env)
    .prepare("SELECT * FROM subscriptions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1")
    .bind(userId)
    .first();
}

export function isPro(sub) {
  return !!sub && PRO_STATUSES.includes(sub.status);
}

/* ---------- stripe_events（Webhook の二重処理防止） ---------- */

export async function isEventProcessed(env, eventId) {
  return !!(await db(env).prepare("SELECT 1 FROM stripe_events WHERE event_id = ?").bind(eventId).first());
}

export function markEventProcessed(env, event) {
  return db(env)
    .prepare("INSERT OR IGNORE INTO stripe_events (event_id, type, received_at) VALUES (?, ?, ?)")
    .bind(event.id, event.type, now())
    .run();
}

/* ---------- login_tokens（メールのログイン用リンク） ---------- */

export function insertLoginToken(env, tokenHash, email, nextPath, ttlSec) {
  const t = now();
  return db(env)
    .prepare("INSERT INTO login_tokens (token_hash, email, next_path, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(tokenHash, email, nextPath, t + ttlSec, t)
    .run();
}

export async function countRecentLoginTokens(env, email, windowSec) {
  const row = await db(env)
    .prepare("SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?")
    .bind(email, now() - windowSec)
    .first();
  return row ? Number(row.n) : 0;
}

// 未使用かつ期限内のトークンを使用済みにし、そのメールアドレスを返す（一度きり）
export function consumeLoginToken(env, tokenHash) {
  const t = now();
  return db(env)
    .prepare(
      `UPDATE login_tokens SET used_at = ?
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
       RETURNING email, next_path`
    )
    .bind(t, tokenHash, t)
    .first();
}

export function purgeOldLoginTokens(env) {
  return db(env).prepare("DELETE FROM login_tokens WHERE expires_at < ?").bind(now() - 86400).run();
}
