// GET /api/content … 有料コンテンツ（全語彙）。有料会員のみ。
import { json, error } from "../_lib/http.js";
import { getSessionUser } from "../_lib/session.js";
import { isPremium } from "../_lib/db.js";
import { PREMIUM_VOCAB } from "../_lib/content.js";

export async function onRequestGet(context) {
  const user = await getSessionUser(context.request, context.env);
  if (!user) return error(401, "not_logged_in", "ログインしてください。");
  if (!isPremium(user)) return error(402, "payment_required", "有料プランの登録が必要です。");
  return json({ vocab: PREMIUM_VOCAB });
}
