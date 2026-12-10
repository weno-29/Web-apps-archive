// GET /api/me … ログイン状態と課金状態
import { json } from "../_lib/http.js";
import { getSessionUser } from "../_lib/session.js";
import { isPremium } from "../_lib/db.js";

export async function onRequestGet(context) {
  const user = await getSessionUser(context.request, context.env);
  if (!user) return json({ loggedIn: false, premium: false });
  return json({
    loggedIn: true,
    email: user.email,
    plan: user.plan_status,
    premium: isPremium(user),
    cancelAtPeriodEnd: !!user.cancel_at_period_end,
    currentPeriodEnd: user.current_period_end,
    hasBilling: !!user.stripe_customer_id,
  });
}
