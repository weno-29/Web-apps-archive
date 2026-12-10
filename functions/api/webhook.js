// ② Webhook 受信 API
// POST /api/webhook  （Stripe からのみ呼ばれる。署名検証必須）
//
// 受け取るイベント:
//   checkout.session.completed     … 初回の申込み完了
//   customer.subscription.created  … （順序が前後した場合の保険）
//   customer.subscription.updated  … 解約予約・支払い遅延・更新
//   customer.subscription.deleted  … 解約の確定
//   invoice.payment_failed         … カード決済の失敗
//
// どのイベントでも、該当サブスクリプションを Stripe API から取り直して
// 最新状態を DB に書く。到着順が前後しても常に正しい状態に収束する。

import { stripe, verifyWebhookSignature, periodEndOf, subscriptionIdOfInvoice } from '../_lib/stripe.js';
import { getUserById, getUserByCustomer, updateSubscriptionState, isEventProcessed, markEventProcessed } from '../_lib/db.js';
import { json, error, requireEnv } from '../_lib/util.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  requireEnv(env, ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']);

  // 署名検証には「生の」ボディが必要。JSON.parse より先に text() で読む
  const rawBody = await request.text();
  const check = await verifyWebhookSignature(
    rawBody,
    request.headers.get('Stripe-Signature'),
    env.STRIPE_WEBHOOK_SECRET
  );
  if (!check.ok) {
    console.warn('[webhook] signature rejected:', check.reason);
    return error(400, 'Invalid signature', 'bad_signature');
  }

  const event = JSON.parse(rawBody);
  if (await isEventProcessed(env, event.id)) {
    return json({ received: true, duplicate: true });
  }

  const obj = event.data && event.data.object;
  let subscriptionId = null;
  let userIdHint = null;

  switch (event.type) {
    case 'checkout.session.completed':
      if (obj.mode !== 'subscription') break;
      subscriptionId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription && obj.subscription.id;
      userIdHint = obj.client_reference_id;
      break;
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      subscriptionId = obj.id;
      userIdHint = obj.metadata && obj.metadata.user_id;
      break;
    case 'invoice.payment_failed':
      subscriptionId = subscriptionIdOfInvoice(obj);
      break;
    default:
      // 購読していないイベントは何もせず 200 を返す（再送を防ぐ）
      return json({ received: true, ignored: event.type });
  }

  if (subscriptionId) {
    await syncSubscription(env, subscriptionId, userIdHint);
  }

  await markEventProcessed(env, event.id, event.type);
  return json({ received: true });
}

async function syncSubscription(env, subscriptionId, userIdHint) {
  const sub = await stripe(env, 'GET', `/subscriptions/${encodeURIComponent(subscriptionId)}`);
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer && sub.customer.id;

  let user = null;
  if (userIdHint) user = await getUserById(env, userIdHint);
  if (!user && sub.metadata && sub.metadata.user_id) user = await getUserById(env, sub.metadata.user_id);
  if (!user && customerId) user = await getUserByCustomer(env, customerId);
  if (!user) {
    // 該当ユーザーがいない（他サービスの決済など）。エラーにすると Stripe が再送し続けるので記録だけ残す
    console.warn('[webhook] no user for subscription', subscriptionId, customerId);
    return;
  }

  await updateSubscriptionState(env, user.id, {
    customerId,
    subscriptionId: sub.id,
    status: sub.status, // active / trialing / past_due / unpaid / canceled / incomplete ...
    currentPeriodEnd: periodEndOf(sub),
    cancelAtPeriodEnd: !!sub.cancel_at_period_end,
  });
}
