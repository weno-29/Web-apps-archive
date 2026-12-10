// POST /api/login  { email, next? }
// ログイン用リンクをメールで送る。パスワードは使わない。
// 登録の有無が外から分からないよう、結果は常に { ok: true } を返す。

import { handle, json, assertSameOrigin, readJson, HttpError } from "../_lib/http.js";
import { randomToken, sha256Hex } from "../_lib/crypto.js";
import { insertLoginToken, countRecentLoginTokens, purgeOldLoginTokens } from "../_lib/db.js";
import { sendLoginEmail } from "../_lib/mail.js";

const TOKEN_TTL_SEC = 15 * 60;
const MAX_PER_HOUR = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 同じサイト内のパスだけを許可する（外部サイトへの転送に悪用されないように）
export function safeNextPath(next) {
  return typeof next === "string" && /^\/(?!\/)[\w\-./?=&%]*$/.test(next) ? next : "/signal-converter/";
}

export const onRequestPost = handle(async ({ request, env }) => {
  assertSameOrigin(request);
  const body = await readJson(request);
  const email = String(body.email || "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new HttpError(400, "メールアドレスの形式が正しくありません");
  }

  if ((await countRecentLoginTokens(env, email, 3600)) >= MAX_PER_HOUR) {
    return json({ ok: true }); // 送りすぎを防ぐ。応答は通常時と同じ
  }

  const token = randomToken();
  await insertLoginToken(env, await sha256Hex(token), email, safeNextPath(body.next), TOKEN_TTL_SEC);
  const link = `${new URL(request.url).origin}/api/verify?token=${token}`;
  await sendLoginEmail(env, email, link);
  await purgeOldLoginTokens(env);
  return json({ ok: true });
});
