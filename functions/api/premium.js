// GET /api/premium
// PRO 機能のスクリプトを、有効な契約のあるユーザーにだけ配信する。
// スクリプト本体は公開リポジトリに置かず、KV（PREMIUM_KV）に保存しておく。

import { handle, HttpError } from "../_lib/http.js";
import { currentUser, getSubscription, isPro } from "../_lib/db.js";

export const PREMIUM_KEY = "signal-converter-pro.js";

export const onRequestGet = handle(async (context) => {
  const user = await currentUser(context, { required: true });
  if (!isPro(await getSubscription(context.env, user.id))) {
    throw new HttpError(402, "PROプランのご契約が必要です");
  }
  if (!context.env.PREMIUM_KV) throw new Error("KV バインディング PREMIUM_KV が設定されていません");

  const code = await context.env.PREMIUM_KV.get(PREMIUM_KEY);
  if (!code) throw new HttpError(503, "PRO機能の読み込みに失敗しました（管理者の設定待ち）");

  return new Response(code, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
