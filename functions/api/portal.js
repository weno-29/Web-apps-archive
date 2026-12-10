// POST /api/portal
// Stripe カスタマーポータル（解約・カード変更・請求履歴）の URL を発行する。

import { handle, json, assertSameOrigin, requireEnv, HttpError } from "../_lib/http.js";
import { currentUser } from "../_lib/db.js";
import { stripeRequest } from "../_lib/stripe.js";

export const onRequestPost = handle(async (context) => {
  const { request, env } = context;
  assertSameOrigin(request);
  requireEnv(env, "STRIPE_SECRET_KEY");

  const user = await currentUser(context, { required: true });
  if (!user.stripe_customer_id) {
    throw new HttpError(400, "まだご契約の記録がありません");
  }

  const portal = await stripeRequest(env, "POST", "/billing_portal/sessions", {
    customer: user.stripe_customer_id,
    return_url: `${new URL(request.url).origin}/signal-converter/`,
    locale: "ja",
  });
  return json({ url: portal.url });
});
