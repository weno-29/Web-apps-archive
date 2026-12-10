// GET  /api/verify?token=…  … 確認ボタンだけのページを表示する
// POST /api/verify          … トークンを消費してログインを完了する
//
// メールソフトのリンク事前チェック（自動でURLを開く機能）でトークンが
// 使われてしまわないよう、GET では消費せずボタン押下（POST）で完了させる。

import { handle, assertSameOrigin } from "../_lib/http.js";
import { sha256Hex } from "../_lib/crypto.js";
import { consumeLoginToken, upsertUserByEmail } from "../_lib/db.js";
import { createSessionCookie } from "../_lib/session.js";
import { safeNextPath } from "./login.js";

function page(title, bodyHtml, status = 200) {
  return new Response(
    `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#E7E9EB;color:#17191C;
font-family:'Hiragino Sans','Yu Gothic',sans-serif;padding:16px}
main{max-width:420px;width:100%;background:#F4F5F6;border:1px solid #B9BEC4;border-radius:10px;padding:28px;text-align:center}
h1{font-size:1.15rem;margin:0 0 12px}p{color:#5A6068;font-size:.9rem;line-height:1.8}
button,a.btn{display:inline-block;margin-top:14px;font:700 .95rem sans-serif;padding:12px 22px;border-radius:6px;
border:1px solid #17191C;background:#17191C;color:#fff;cursor:pointer;text-decoration:none}</style></head>
<body><main>${bodyHtml}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }
  );
}

const TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;

export const onRequestGet = handle(async ({ request }) => {
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!TOKEN_RE.test(token)) {
    return page("リンクが無効です", `<h1>リンクが無効です</h1><p>もう一度ログイン用リンクを送信してください。</p>
      <a class="btn" href="/signal-converter/">Signal Converter へ戻る</a>`, 400);
  }
  return page("ログイン", `<h1>Signal Converter にログイン</h1>
    <p>下のボタンを押すとログインが完了します。</p>
    <form method="post" action="/api/verify"><input type="hidden" name="token" value="${token}">
    <button type="submit">ログインする</button></form>`);
});

export const onRequestPost = handle(async ({ request, env }) => {
  assertSameOrigin(request);
  const form = await request.formData().catch(() => null);
  const token = String(form?.get("token") || "");
  const row = TOKEN_RE.test(token) ? await consumeLoginToken(env, await sha256Hex(token)) : null;

  if (!row) {
    return page("リンクの期限切れ", `<h1>このリンクは使用済みか期限切れです</h1>
      <p>ログイン用リンクの有効期限は15分で、一度だけ使えます。もう一度送信してください。</p>
      <a class="btn" href="/signal-converter/">Signal Converter へ戻る</a>`, 400);
  }

  const user = await upsertUserByEmail(env, row.email);
  const next = safeNextPath(row.next_path);
  return new Response(null, {
    status: 303,
    headers: {
      Location: next + (next.includes("?") ? "&" : "?") + "login=ok",
      "Set-Cookie": await createSessionCookie(env, user.id),
      "Cache-Control": "no-store",
    },
  });
});
