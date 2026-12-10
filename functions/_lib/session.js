// ログイン状態を保持する署名付き Cookie
// 値は「ユーザーID.有効期限.署名」。DB を引かずに改ざんを検出できる。

import { hmacKey, hmacSign, toBase64Url, fromBase64Url } from "./crypto.js";

export const COOKIE_NAME = "sc_session";
const MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30日

function getSecret(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new Error("環境変数 SESSION_SECRET が未設定か短すぎます（32文字以上）");
  }
  return env.SESSION_SECRET;
}

function cookieAttrs(maxAge) {
  return `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export async function createSessionCookie(env, userId, nowSec = Math.floor(Date.now() / 1000)) {
  const payload = `${userId}.${nowSec + MAX_AGE_SEC}`;
  const sig = toBase64Url(await hmacSign(await hmacKey(getSecret(env)), payload));
  return `${COOKIE_NAME}=${payload}.${sig}; ${cookieAttrs(MAX_AGE_SEC)}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; ${cookieAttrs(0)}`;
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// 正しい Cookie なら { userId } を、それ以外は null を返す
export async function readSession(request, env, nowSec = Math.floor(Date.now() / 1000)) {
  const raw = readCookie(request, COOKIE_NAME);
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (!(Number(exp) > nowSec)) return null;
  try {
    const key = await hmacKey(getSecret(env));
    const ok = await crypto.subtle.verify("HMAC", key, fromBase64Url(sig), new TextEncoder().encode(`${userId}.${exp}`));
    return ok ? { userId } : null;
  } catch {
    return null;
  }
}
