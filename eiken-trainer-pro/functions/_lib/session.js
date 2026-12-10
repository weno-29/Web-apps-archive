// セッション管理：HttpOnly Cookie にランダムトークン、DB にはそのハッシュのみ保存
import { now, randomToken, sha256Hex } from "./http.js";
import { getUserById } from "./db.js";

const COOKIE = "sid";
const TTL = 60 * 60 * 24 * 30; // 30日

function readCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export async function createSession(env, userId) {
  const token = randomToken();
  const t = now();
  await env.DB.prepare(
    "INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)"
  ).bind(await sha256Hex(token), userId, t + TTL, t).run();
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${TTL}`;
}

export async function getSessionUser(request, env) {
  const token = readCookie(request, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id_hash = ? AND expires_at > ?"
  ).bind(await sha256Hex(token), now()).first();
  return row ? getUserById(env, row.user_id) : null;
}

export async function destroySession(request, env) {
  const token = readCookie(request, COOKIE);
  if (token) {
    await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256Hex(token)).run();
  }
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
