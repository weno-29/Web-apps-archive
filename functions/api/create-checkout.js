// POST /api/create-checkout
// ログイン中のユーザー用に Stripe Checkout Session（サブスクリプション）を作成し、決済画面の URL を返す。

import { handle, json, assertSameOrigin, requireEnv, HttpError } from "../_lib/http.js";
import { currentUser, getSubscription, isPro, setStripeCustomer, getUserById } from "../_lib/db.js";
import { stripeRequest } from "../_lib/stripe.js";
import { CHECKOUT_TERMS } from "../_lib/plan.js";

export const onRequestPost = handle(async (context) => {
  const { request, env } = context;
  assertSameOrigin(request);
  requireEnv(env, "STRIPE_SECRET_KEY", "STRIPE_PRICE_ID");

  let user = await currentUser(context, { required: true });
  if (isPro(await getSubscription(env, user.id))) {
    throw new HttpError(409, "すでにPROプランをご契約中です。変更や解約は「プラン管理」から行えます");
  }

  // Stripe の顧客を1ユーザーにつき1件だけ作る（Idempotency-Key で二重作成も防ぐ）
  if (!user.stripe_customer_id) {
    const customer = await stripeRequest(
      env, "POST", "/customers",
      { email: user.email, metadata: { user_id: user.id } },
      { idempotencyKey: `customer-${user.id}` }
    );
    await setStripeCustomer(env, user.id, customer.id);
    user = await getUserById(env, user.id);
  }

  const origin = new URL(request.url).origin;
  const session = await stripeRequest(env, "POST", "/checkout/sessions", {
    mode: "subscription",
    customer: user.stripe_customer_id,
    client_reference_id: user.id,
    line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
    metadata: { user_id: user.id, app: "signal-converter" },
    subscription_data: { metadata: { user_id: user.id, app: "signal-converter" } },
    custom_text: { submit: { message: CHECKOUT_TERMS } },
    locale: "ja",
    success_url: `${origin}/signal-converter/?checkout=success`,
    cancel_url: `${origin}/pricing/?checkout=cancel`,
  });

  return json({ url: session.url });
});
