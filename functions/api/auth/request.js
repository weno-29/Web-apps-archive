// POST /api/auth/request  { email }
// ログイン用リンクをメールで送る。メールアドレスの登録有無は応答から分からないようにする

import { json, error, randomToken, sha256Hex, now, isValidEmail, requireEnv, appUrl } from '../../_lib/util.js';

const TOKEN_TTL = 15 * 60;       // リンクの有効期限：15分
const MAX_PER_WINDOW = 3;        // 15分あたりの送信上限

export async function onRequestPost(context) {
  const { request, env } = context;
  requireEnv(env, ['RESEND_API_KEY', 'MAIL_FROM']);

  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return error(400, 'メールアドレスの形式が正しくありません。', 'bad_email');

  const t = now();
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?'
  ).bind(email, t - TOKEN_TTL).first();
  if (recent && recent.n >= MAX_PER_WINDOW) {
    return error(429, '短時間に送信が続いています。15分ほど待ってから再度お試しください。', 'rate_limited');
  }

  const token = randomToken(32);
  await env.DB.prepare(
    'INSERT INTO login_tokens (token_hash, email, created_at, expires_at, used) VALUES (?, ?, ?, ?, 0)'
  ).bind(await sha256Hex(token), email, t, t + TOKEN_TTL).run();

  const link = `${appUrl(env, request)}/api/auth/verify?token=${encodeURIComponent(token)}`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [email],
      subject: '【Web Apps Archive】ログイン用リンク',
      text:
        '以下のリンクを開くとログインが完了します（15分間有効・1回限り）。\n\n' +
        link +
        '\n\nこのメールに心当たりがない場合は、何もせず破棄してください。',
      html:
        '<p>以下のボタンを押すとログインが完了します（15分間有効・1回限り）。</p>' +
        `<p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#f2a33a;color:#121212;border-radius:8px;text-decoration:none;font-weight:bold">ログインする</a></p>` +
        `<p style="color:#666;font-size:12px">ボタンが押せない場合は次のURLを開いてください：<br>${link}</p>` +
        '<p style="color:#666;font-size:12px">このメールに心当たりがない場合は、何もせず破棄してください。</p>',
    }),
  });
  if (!res.ok) {
    console.error('[auth] resend failed', res.status, await res.text().catch(() => ''));
    return error(502, 'メールを送信できませんでした。時間をおいて再度お試しください。', 'mail_failed');
  }

  return json({ ok: true });
}
