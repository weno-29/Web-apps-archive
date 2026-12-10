// POST /api/portal
// Stripe カスタマーポータル（解約・カード変更・請求書確認）の URL を発行する。
import { json, error, sameOrigin, appUrl } from "../_lib/http.js";
import { getSessionUser } from "../_lib/session.js";
import { stripeRequest } from "../_lib/stripe.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request, env)) return error(403, "bad_origin", "不正なリクエスト元です。");

  const user = await getSessionUser(request, env);
  if (!user) return error(401, "not_logged_in", "ログインしてください。");
  if (!user.stripe_customer_id) return error(404, "no_customer", "お支払い情報が登録されていません。");

  try {
    const portal = await stripeRequest(env, "POST", "/billing_portal/sessions", {
      customer: user.stripe_customer_id,
      return_url: appUrl(env, "/?portal=return"),
      locale: "ja",
    });
    return json({ url: portal.url });
  } catch (e) {
    console.error("portal failed:", e.message);
    return error(502, "stripe_error", "管理ページを開けませんでした。時間をおいて再度お試しください。");
  }
}
