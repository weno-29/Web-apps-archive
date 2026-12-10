// 署名付きセッション Cookie（DBにセッション表を持たない方式）
// 値の形式: <userId>.<有効期限UNIX秒>.<HMAC署名>

import { hmacB64url, timingSafeEqual, parseCookies, now } from './util.js';

export const COOKIE_NAME = 'cdp_sid';
const MAX_AGE = 60 * 60 * 24 * 30; // 30日

export async function createSessionCookie(env, userId) {
  const exp = now() + MAX_AGE;
  const payload = `${userId}.${exp}`;
  const sig = await hmacB64url(env.SESSION_SECRET, payload);
  return `${COOKIE_NAME}=${payload}.${sig}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

// 正しく署名され期限内なら userId を返す。それ以外は null
export async function readSession(env, request) {
  if (!env.SESSION_SECRET) return null;
  const raw = parseCookies(request.headers.get('Cookie'))[COOKIE_NAME];
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [userId, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now()) return null;
  const expected = await hmacB64url(env.SESSION_SECRET, `${userId}.${expStr}`);
  return timingSafeEqual(sig, expected) ? userId : null;
}
