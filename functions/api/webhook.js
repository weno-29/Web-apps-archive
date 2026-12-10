// POST /api/webhook
// Stripe からのイベントを署名検証したうえで受け取り、D1 の契約ステータスを更新する。
//
// 受け付けるイベント:
//   checkout.session.completed      … 申込完了 → 契約を登録
//   customer.subscription.updated   … 解約予約・支払失敗などの状態変化
//   customer.subscription.deleted   … 契約終了
//
// 同じ Stripe アカウントで書籍の単発販売もしているため、このアプリの契約
// （STRIPE_PRICE_ID を含み、登録済みユーザーに紐づくもの）以外は無視する。

import { handle, json, requireEnv } from "../_lib/http.js";
import { stripeRequest, verifyWebhook } from "../_lib/stripe.js";
import {
  getUserById, getUserByCustomer, setStripeCustomer, upsertSubscription,
  isEventProcessed, markEventProcessed,
} from "../_lib/db.js";

export const onRequestPost = handle(async ({ request, env }) => {
  requireEnv(env, "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_ID");

  // 署名は「受信したままの生のボディ」に対して計算されるため、JSON として読む前に検証する
  const payload = await request.text();
  const event = await verifyWebhook(payload, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET);

  if (await isEventProcessed(env, event.id)) return json({ received: true, duplicate: true });

  let result = "ignored";
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.mode === "subscription" && session.subscription) {
        result = await syncSubscription(env, session.subscription, session.client_reference_id);
      }
      break;
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      result = await syncSubscription(env, event.data.object.id, null);
      break;
  }

  // 処理が成功したときだけ記録する（途中で失敗すれば 500 を返し、Stripe が再送する）
  await markEventProcessed(env, event);
  return json({ received: true, result });
});

// イベント本文ではなく Stripe から最新の契約を取り直して保存する。
// イベントの到着順が前後しても、常に最新の状態が残る。
async function syncSubscription(env, subscriptionId, hintedUserId) {
  const sub = await stripeRequest(env, "GET", `/subscriptions/${encodeURIComponent(subscriptionId)}`);

  const item = sub.items?.data?.find((i) => i.price?.id === env.STRIPE_PRICE_ID);
  if (!item) return "ignored:other-product";

  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
  const userId = hintedUserId || sub.metadata?.user_id;
  let user = userId ? await getUserById(env, userId) : null;
  if (!user && customerId) user = await getUserByCustomer(env, customerId);
  if (!user) return "ignored:unknown-user";

  if (!user.stripe_customer_id && customerId) await setStripeCustomer(env, user.id, customerId);
  await upsertSubscription(env, user.id, sub, item.price.id);
  return `synced:${sub.status}`;
}
