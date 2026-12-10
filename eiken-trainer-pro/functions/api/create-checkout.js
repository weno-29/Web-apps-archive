// POST /api/create-checkout
// ログイン中ユーザーの Stripe Checkout Session（サブスク）を作成し、決済URLを返す。
import { json, error, sameOrigin, appUrl } from "../_lib/http.js";
import { getSessionUser } from "../_lib/session.js";
import { isPremium } from "../_lib/db.js";
import { stripeRequest } from "../_lib/stripe.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request, env)) return error(403, "bad_origin", "不正なリクエスト元です。");

  const user = await getSessionUser(request, env);
  if (!user) return error(401, "not_logged_in", "ログインしてください。");
  if (isPremium(user)) return error(409, "already_active", "すでに有料プランをご利用中です。");

  let body = {};
  try { body = await request.json(); } catch { /* 空でも可 */ }
  // 最終確認画面（特商法・定期購入の表示）で同意したことをサーバー側でも確認
  if (body.agreed !== true) return error(400, "not_agreed", "利用規約と契約内容への同意が必要です。");

  if (!env.STRIPE_PRICE_ID) return error(500, "config", "STRIPE_PRICE_ID が設定されていません。");

  try {
    const session = await stripeRequest(env, "POST", "/checkout/sessions", {
      mode: "subscription",
      line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
      client_reference_id: user.id,
      // 既存の Stripe 顧客がいれば再利用し、二重登録を防ぐ
      customer: user.stripe_customer_id || undefined,
      customer_email: user.stripe_customer_id ? undefined : user.email,
      metadata: { user_id: user.id },
      subscription_data: { metadata: { user_id: user.id } },
      locale: "ja",
      allow_promotion_codes: "true",
      success_url: appUrl(env, "/?checkout=success"),
      cancel_url: appUrl(env, "/?checkout=cancel"),
    });
    return json({ url: session.url });
  } catch (e) {
    console.error("create-checkout failed:", e.message);
    return error(502, "stripe_error", "決済ページを作成できませんでした。時間をおいて再度お試しください。");
  }
}
