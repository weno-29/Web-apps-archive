// GET /api/auth/verify?token=...
// メールのリンク先。トークンを1回限りで消費し、セッション Cookie を発行してアカウントページへ戻す

import { sha256Hex, now, requireEnv, appUrl } from '../../_lib/util.js';
import { findOrCreateUser } from '../../_lib/db.js';
import { createSessionCookie } from '../../_lib/session.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  requireEnv(env, ['SESSION_SECRET']);
  const base = appUrl(env, request);
  const token = new URL(request.url).searchParams.get('token') || '';

  const fail = () => Response.redirect(`${base}/account/?login=expired`, 302);
  if (!token) return fail();

  // 使用済みに更新できた場合だけ有効（同時アクセスでも1回しか通らない）
  const hash = await sha256Hex(token);
  const result = await env.DB.prepare(
    'UPDATE login_tokens SET used = 1 WHERE token_hash = ? AND used = 0 AND expires_at > ?'
  ).bind(hash, now()).run();
  if (!result.meta || result.meta.changes !== 1) return fail();

  const row = await env.DB.prepare('SELECT email FROM login_tokens WHERE token_hash = ?').bind(hash).first();
  const user = await findOrCreateUser(env, row.email);

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${base}/account/?login=success`,
      'Set-Cookie': await createSessionCookie(env, user.id),
      'Cache-Control': 'no-store',
    },
  });
}
