// ① 決済セッション作成 API
// POST /api/create-checkout → { url }  （ログイン必須）

import { stripe } from '../_lib/stripe.js';
import { isPremium, setCustomerId } from '../_lib/db.js';
import { json, error, requireEnv, appUrl } from '../_lib/util.js';

const SUBMIT_NOTE =
  '月額500円（税込）のサブスクリプションです。申込み日から1か月ごとに自動更新され、毎月同じ日に請求されます。' +
  'アカウントページの「プランの管理」からいつでも解約でき、解約後も支払い済み期間の末日までご利用いただけます。' +
  '日割りでの返金はありません。';

export async function onRequestPost(context) {
  const { request, env } = context;
  requireEnv(env, ['STRIPE_SECRET_KEY', 'STRIPE_PRICE_ID']);

  const user = context.data.user;
  if (!user) return error(401, 'ログインが必要です。', 'login_required');
  if (isPremium(user)) return error(409, 'すでに Pro プランをご利用中です。', 'already_subscribed');

  // Stripe Customer はユーザーごとに1つ。初回だけ作成して保存する
  let customerId = user.stripe_customer_id;
  if (!customerId) {
    const customer = await stripe(env, 'POST', '/customers', {
      email: user.email,
      metadata: { user_id: user.id },
    });
    customerId = customer.id;
    await setCustomerId(env, user.id, customerId);
  }

  const base = appUrl(env, request);
  const session = await stripe(env, 'POST', '/checkout/sessions', {
    mode: 'subscription',
    customer: customerId,
    client_reference_id: user.id,
    line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
    success_url: `${base}/account/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/account/?checkout=cancel`,
    locale: 'ja',
    subscription_data: { metadata: { user_id: user.id } },
    custom_text: { submit: { message: SUBMIT_NOTE } },
  });

  return json({ url: session.url });
}
