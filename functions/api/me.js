// GET /api/me → ログイン状態と課金ステータス（フロントの表示切り替え用）

import { isPremium } from '../_lib/db.js';
import { json } from '../_lib/util.js';

export async function onRequestGet(context) {
  const user = context.data.user;
  if (!user) return json({ loggedIn: false, isPremium: false, plan: 'free' });
  return json({
    loggedIn: true,
    email: user.email,
    plan: user.plan_status,
    isPremium: isPremium(user),
    currentPeriodEnd: user.current_period_end,
    cancelAtPeriodEnd: !!user.cancel_at_period_end,
    hasBillingAccount: !!user.stripe_customer_id,
  });
}
