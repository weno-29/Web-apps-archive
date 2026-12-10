// POST /api/webhook
// Stripe からのイベントを署名検証のうえ受信し、D1 の課金ステータスを更新する。
//
// 処理するイベント：
//   checkout.session.completed      … 初回決済完了 → active
//   customer.subscription.updated   … 状態変化（更新・期間末解約予約・支払い遅延など）
//   customer.subscription.deleted   … 解約確定 → canceled
//   invoice.payment_failed          … 支払い失敗 → past_due
import { json, error } from "../_lib/http.js";
import { verifyStripeSignature, stripeRequest, mapStatus, periodEnd } from "../_lib/stripe.js";
import { getUserById, getUserByCustomer, applyBillingState, eventSeen, markEvent } from "../_lib/db.js";

async function findUser(env, { userId, customerId }) {
  if (userId) {
    const u = await getUserById(env, userId);
    if (u) return u;
  }
  return customerId ? getUserByCustomer(env, customerId) : null;
}

async function handle(env, event) {
  const obj = event.data.object;
  const at = event.created;

  switch (event.type) {
    case "checkout.session.completed": {
      if (obj.mode !== "subscription") return "ignored";
      const user = await findUser(env, { userId: obj.client_reference_id || obj.metadata?.user_id, customerId: obj.customer });
      if (!user) return "user_not_found";
      // 最新の状態と期間終了日をサブスクから取得
      const sub = obj.subscription
        ? await stripeRequest(env, "GET", `/subscriptions/${obj.subscription}`)
        : null;
      await applyBillingState(env, user.id, at, {
        stripe_customer_id: obj.customer,
        subscription_id: obj.subscription,
        plan_status: sub ? mapStatus(sub.status) : "active",
        cancel_at_period_end: sub?.cancel_at_period_end ? 1 : 0,
        current_period_end: periodEnd(sub),
      });
      return "activated";
    }

    case "customer.subscription.updated": {
      const user = await findUser(env, { userId: obj.metadata?.user_id, customerId: obj.customer });
      if (!user) return "user_not_found";
      // 別のサブスク（古いもの）の更新で現行の状態を上書きしない
      if (user.subscription_id && user.subscription_id !== obj.id) return "other_subscription";
      await applyBillingState(env, user.id, at, {
        stripe_customer_id: obj.customer,
        subscription_id: obj.id,
        plan_status: mapStatus(obj.status),
        cancel_at_period_end: obj.cancel_at_period_end ? 1 : 0,
        current_period_end: periodEnd(obj),
      });
      return "updated";
    }

    case "customer.subscription.deleted": {
      const user = await findUser(env, { userId: obj.metadata?.user_id, customerId: obj.customer });
      if (!user) return "user_not_found";
      if (user.subscription_id && user.subscription_id !== obj.id) return "other_subscription";
      await applyBillingState(env, user.id, at, {
        plan_status: "canceled",
        cancel_at_period_end: 0,
        current_period_end: periodEnd(obj),
      });
      return "canceled";
    }

    case "invoice.payment_failed": {
      const user = await findUser(env, { customerId: obj.customer });
      if (!user) return "user_not_found";
      await applyBillingState(env, user.id, at, { plan_status: "past_due" });
      return "past_due";
    }

    default:
      return "ignored";
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  // 署名検証には加工前の生のボディが必要
  const raw = await request.text();

  let event;
  try {
    event = await verifyStripeSignature(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET);
  } catch (e) {
    console.warn("webhook signature rejected:", e.message);
    return error(400, "invalid_signature", "署名を検証できませんでした。");
  }

  if (await eventSeen(env, event.id)) return json({ received: true, duplicate: true });

  try {
    const result = await handle(env, event);
    await markEvent(env, event);
    return json({ received: true, result });
  } catch (e) {
    // 500 を返すと Stripe が自動で再送する（記録していないので再送時に再処理される）
    console.error(`webhook ${event.type} failed:`, e.message);
    return error(500, "processing_failed", "処理に失敗しました。");
  }
}
