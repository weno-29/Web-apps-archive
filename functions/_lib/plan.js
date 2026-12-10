// プランの表示内容。料金そのものは Stripe の Price（STRIPE_PRICE_ID）が正となるため、
// 金額を変えるときは Stripe 側の Price と、この表記・pricing/ ・legal/ の表記をそろえてください。

export const PLAN = {
  name: "Signal Converter PRO",
  priceLabel: "月額500円（税込）",
};

// Stripe Checkout の申込ボタン直上に表示する文言（特商法の最終確認画面の表示事項）。上限1,200文字。
export const CHECKOUT_TERMS = [
  `【申込内容】${PLAN.name}（1アカウント分の有料機能の利用権）`,
  `【料金】${PLAN.priceLabel}。自動更新の定期契約です。`,
  "【支払時期・方法】申込時に初回分をクレジットカードで決済し、以降は毎月の契約更新日に自動で決済します。",
  "【提供時期】決済完了後すぐにご利用いただけます。",
  "【解約】いつでも「プラン管理」から解約できます。解約後も支払済みの期間の末日まではご利用いただけ、次回以降の請求は発生しません。日割りでの返金はありません。",
].join("\n");
