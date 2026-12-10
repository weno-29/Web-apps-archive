// GET  /api/auth/verify?token=… … 確認ボタンだけのページを返す
// POST /api/auth/verify         … トークンを消費してログイン
//
// GET で即ログインさせないのは、メールの安全確認機能（リンク先の自動プレビュー）が
// トークンを先に使い切ってしまう事故を防ぐため。
import { now, sha256Hex, appUrl } from "../../_lib/http.js";
import { upsertUserByEmail } from "../../_lib/db.js";
import { createSession } from "../../_lib/session.js";

const page = (inner) => new Response(
`<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>ログイン｜英検トレーナー</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f5ef;color:#1c2b3a;font-family:"Hiragino Sans",system-ui,sans-serif}
.c{background:#fffdf8;border:1px solid #d8d2c4;border-radius:10px;padding:32px 28px;max-width:360px;margin:16px;text-align:center}
button,a.b{display:inline-block;margin-top:16px;padding:12px 28px;border:0;border-radius:6px;background:#c73e3a;color:#fff;font-size:16px;cursor:pointer;text-decoration:none}</style>
</head><body><div class="c">${inner}</div></body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } }
);

export async function onRequestGet(context) {
  const token = new URL(context.request.url).searchParams.get("token") || "";
  if (!/^[0-9a-f]{64}$/.test(token)) {
    return page(`<p>リンクが正しくありません。</p><a class="b" href="/">トップへ戻る</a>`);
  }
  return page(`<p>英検トレーナーにログインします。</p>
<form method="post" action="/api/auth/verify"><input type="hidden" name="token" value="${token}">
<button type="submit">ログインする</button></form>`);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const form = await request.formData();
  const token = String(form.get("token") || "");
  if (!/^[0-9a-f]{64}$/.test(token)) {
    return page(`<p>リンクが正しくありません。</p><a class="b" href="/">トップへ戻る</a>`);
  }

  const hash = await sha256Hex(token);
  const t = now();
  // 未使用かつ有効期限内のトークンだけを「使用済み」にする（1回限り）
  const res = await env.DB.prepare(
    "UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?"
  ).bind(t, hash, t).run();
  if ((res.meta?.changes ?? 0) === 0) {
    return page(`<p>このリンクは期限切れか、すでに使用済みです。<br>もう一度ログインリンクを送信してください。</p><a class="b" href="/">トップへ戻る</a>`);
  }

  const row = await env.DB.prepare("SELECT email FROM login_tokens WHERE token_hash = ?").bind(hash).first();
  const user = await upsertUserByEmail(env, row.email);
  const cookie = await createSession(env, user.id);

  return new Response(null, {
    status: 303,
    headers: { location: appUrl(env, "/?login=success"), "set-cookie": cookie, "cache-control": "no-store" },
  });
}
