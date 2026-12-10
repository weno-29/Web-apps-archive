// GET  /api/history … クイズ履歴（端末間同期）。有料会員のみ。
// POST /api/history … クイズ結果を1件保存
import { json, error, now, sameOrigin } from "../_lib/http.js";
import { getSessionUser } from "../_lib/session.js";
import { isPremium } from "../_lib/db.js";

async function premiumUser(context) {
  const user = await getSessionUser(context.request, context.env);
  if (!user) return [null, error(401, "not_logged_in", "ログインしてください。")];
  if (!isPremium(user)) return [null, error(402, "payment_required", "有料プランの登録が必要です。")];
  return [user, null];
}

export async function onRequestGet(context) {
  const [user, err] = await premiumUser(context);
  if (err) return err;
  const { results } = await context.env.DB.prepare(
    "SELECT level, score, total, created_at FROM quiz_results WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100"
  ).bind(user.id).all();
  return json({ history: results });
}

export async function onRequestPost(context) {
  if (!sameOrigin(context.request, context.env)) return error(403, "bad_origin", "不正なリクエスト元です。");
  const [user, err] = await premiumUser(context);
  if (err) return err;
  let b;
  try { b = await context.request.json(); } catch { return error(400, "bad_json", "不正なデータです。"); }
  const level = b.level === "g1" ? "g1" : b.level === "p1" ? "p1" : null;
  const total = Number(b.total), score = Number(b.score);
  if (!level || !Number.isInteger(total) || !Number.isInteger(score) || total < 1 || total > 100 || score < 0 || score > total) {
    return error(400, "bad_input", "不正なデータです。");
  }
  await context.env.DB.prepare(
    "INSERT INTO quiz_results (user_id, level, score, total, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(user.id, level, score, total, now()).run();
  return json({ saved: true });
}
