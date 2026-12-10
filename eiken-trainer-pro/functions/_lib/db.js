// D1 クエリ集
import { now } from "./http.js";

export const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

export function isPremium(user) {
  return !!user && user.plan_status === "active";
}

export async function getUserById(env, id) {
  return env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
}

export async function getUserByCustomer(env, customerId) {
  return env.DB.prepare("SELECT * FROM users WHERE stripe_customer_id = ?").bind(customerId).first();
}

export async function upsertUserByEmail(env, email) {
  const e = normalizeEmail(email);
  const existing = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(e).first();
  if (existing) return existing;
  const id = crypto.randomUUID();
  const t = now();
  await env.DB.prepare(
    "INSERT INTO users (id, email, plan_status, created_at, updated_at) VALUES (?, ?, 'free', ?, ?)"
  ).bind(id, e, t, t).run();
  return getUserById(env, id);
}

/**
 * 課金状態を更新する。eventCreated が前回反映分より古い場合は無視（Webhookの順序逆転対策）。
 * 戻り値：更新したら true
 */
export async function applyBillingState(env, userId, eventCreated, fields) {
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    sets.push(`${k} = ?`);
    vals.push(v);
  }
  sets.push("status_event_at = ?", "updated_at = ?");
  vals.push(eventCreated, now(), userId, eventCreated);
  const res = await env.DB.prepare(
    `UPDATE users SET ${sets.join(", ")} WHERE id = ? AND status_event_at <= ?`
  ).bind(...vals).run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function eventSeen(env, eventId) {
  return !!(await env.DB.prepare("SELECT 1 FROM stripe_events WHERE id = ?").bind(eventId).first());
}

export async function markEvent(env, event) {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO stripe_events (id, type, received_at) VALUES (?, ?, ?)"
  ).bind(event.id, event.type, now()).run();
}
