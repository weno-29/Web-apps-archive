// GET /api/me
// フロントエンドが機能の出し分けに使う、ログイン状態と契約状態。

import { handle, json } from "../_lib/http.js";
import { currentUser, getSubscription, isPro } from "../_lib/db.js";

export const onRequestGet = handle(async (context) => {
  const user = await currentUser(context);
  if (!user) return json({ loggedIn: false, pro: false });

  const sub = await getSubscription(context.env, user.id);
  return json({
    loggedIn: true,
    email: user.email,
    pro: isPro(sub),
    hasBilling: !!user.stripe_customer_id,
    subscription: sub
      ? {
          status: sub.status,
          currentPeriodEnd: sub.current_period_end,
          cancelAtPeriodEnd: !!sub.cancel_at_period_end,
        }
      : null,
  });
});
