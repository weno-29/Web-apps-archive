// D1 アクセス（バインディング名: DB）

import { now } from './util.js';

export const PREMIUM_STATUSES = ['active', 'trialing'];

export function isPremium(user) {
  return !!user && PREMIUM_STATUSES.includes(user.plan_status);
}

export function getUserById(env, id) {
  return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
}

export function getUserByEmail(env, email) {
  return env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
}

export function getUserByCustomer(env, customerId) {
  return env.DB.prepare('SELECT * FROM users WHERE stripe_customer_id = ?').bind(customerId).first();
}

export async function findOrCreateUser(env, email) {
  const existing = await getUserByEmail(env, email);
  if (existing) return existing;
  const id = crypto.randomUUID();
  const t = now();
  await env.DB.prepare(
    `INSERT INTO users (id, email, plan_status, created_at, updated_at)
     VALUES (?, ?, 'free', ?, ?)`
  ).bind(id, email, t, t).run();
  return getUserById(env, id);
}

export function setCustomerId(env, userId, customerId) {
  return env.DB.prepare('UPDATE users SET stripe_customer_id = ?, updated_at = ? WHERE id = ?')
    .bind(customerId, now(), userId).run();
}

export function updateSubscriptionState(env, userId, s) {
  return env.DB.prepare(
    `UPDATE users SET
       stripe_customer_id   = COALESCE(?, stripe_customer_id),
       subscription_id      = ?,
       plan_status          = ?,
       current_period_end   = ?,
       cancel_at_period_end = ?,
       updated_at           = ?
     WHERE id = ?`
  ).bind(
    s.customerId || null,
    s.subscriptionId,
    s.status,
    s.currentPeriodEnd,
    s.cancelAtPeriodEnd ? 1 : 0,
    now(),
    userId
  ).run();
}

// Webhook の二重処理防止
export async function isEventProcessed(env, eventId) {
  const row = await env.DB.prepare('SELECT event_id FROM stripe_events WHERE event_id = ?').bind(eventId).first();
  return !!row;
}

export function markEventProcessed(env, eventId, type) {
  return env.DB.prepare('INSERT OR IGNORE INTO stripe_events (event_id, type, processed_at) VALUES (?, ?, ?)')
    .bind(eventId, type, now()).run();
}

// AI 提案の1日あたり利用回数（JST 基準の日付）
function jstDay() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function consumeAiQuota(env, userId, limit) {
  const day = jstDay();
  await env.DB.prepare(
    `INSERT INTO ai_usage (user_id, day, count) VALUES (?, ?, 1)
     ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1`
  ).bind(userId, day).run();
  const row = await env.DB.prepare('SELECT count FROM ai_usage WHERE user_id = ? AND day = ?').bind(userId, day).first();
  return { used: row.count, allowed: row.count <= limit };
}
