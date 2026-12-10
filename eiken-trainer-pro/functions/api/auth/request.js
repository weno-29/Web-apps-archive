// POST /api/auth/request  { email }
// ログイン用リンクをメール送信する（Resend API）。登録の有無にかかわらず同じ応答を返す。
import { json, error, now, randomToken, sha256Hex, sameOrigin, appUrl } from "../../_lib/http.js";
import { normalizeEmail } from "../../_lib/db.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_TTL = 15 * 60;       // 15分
const MAX_PER_HOUR = 5;          // 同じアドレスへの送信上限

async function sendMail(env, to, link) {
  const text =
`英検トレーナーへのログインリンクです。
下のリンクを開き、「ログインする」ボタンを押してください（15分間有効・1回限り）。

${link}

このメールに心当たりがない場合は、破棄してください。`;

  if (!env.RESEND_API_KEY) {
    // 開発時のみ：メールを送らずログに出す
    if (env.DEV_MODE === "1") { console.log(`[DEV] login link for ${to}: ${link}`); return; }
    throw new Error("RESEND_API_KEY is not set");
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject: "【英検トレーナー】ログインリンク", text }),
  });
  if (!res.ok) throw new Error(`Resend error ${res.status}: ${await res.text()}`);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request, env)) return error(403, "bad_origin", "不正なリクエスト元です。");

  let body;
  try { body = await request.json(); } catch { return error(400, "bad_json", "不正なデータです。"); }
  const email = normalizeEmail(body.email);
  if (!EMAIL_RE.test(email) || email.length > 254) return error(400, "bad_email", "メールアドレスの形式が正しくありません。");

  const t = now();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?"
  ).bind(email, t - 3600).first();
  if ((recent?.n ?? 0) >= MAX_PER_HOUR) {
    return error(429, "too_many", "送信回数の上限に達しました。1時間ほどおいて再度お試しください。");
  }

  const token = randomToken();
  await env.DB.prepare(
    "INSERT INTO login_tokens (token_hash, email, expires_at, created_at) VALUES (?, ?, ?, ?)"
  ).bind(await sha256Hex(token), email, t + TOKEN_TTL, t).run();

  try {
    await sendMail(env, email, appUrl(env, `/api/auth/verify?token=${token}`));
  } catch (e) {
    console.error("send mail failed:", e.message);
    return error(502, "mail_failed", "メールを送信できませんでした。時間をおいて再度お試しください。");
  }
  return json({ sent: true });
}
