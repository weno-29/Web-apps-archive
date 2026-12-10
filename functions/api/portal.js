// ③ カスタマーポータル連携 API
// POST /api/portal → { url }  （解約・カード変更・請求書の確認）

import { stripe } from '../_lib/stripe.js';
import { json, error, requireEnv, appUrl } from '../_lib/util.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  requireEnv(env, ['STRIPE_SECRET_KEY']);

  const user = context.data.user;
  if (!user) return error(401, 'ログインが必要です。', 'login_required');
  if (!user.stripe_customer_id) {
    return error(404, 'お支払い情報がまだ登録されていません。', 'no_customer');
  }

  const session = await stripe(env, 'POST', '/billing_portal/sessions', {
    customer: user.stripe_customer_id,
    return_url: `${appUrl(env, request)}/account/`,
    locale: 'ja',
  });
  return json({ url: session.url });
}
