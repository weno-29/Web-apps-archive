// Stripe REST API クライアントと Webhook 署名検証（SDK不使用・Web Crypto のみ）

const API = "https://api.stripe.com/v1";

// ネストしたオブジェクトを Stripe 形式の form-urlencoded に変換する
// 例: { line_items: [{ price: "p", quantity: 1 }] } → line_items[0][price]=p&line_items[0][quantity]=1
export function toForm(obj, prefix = "", params = new URLSearchParams()) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === "object") toForm(value, name, params);
    else params.append(name, String(value));
  }
  return params;
}

export async function stripeRequest(env, method, path, body) {
  if (!env.STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY is not set");
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: body ? toForm(body).toString() : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.error?.message || `Stripe API error ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

function hexToBytes(hex) {
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length % 2) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Stripe-Signature ヘッダーを検証し、イベントオブジェクトを返す。
 * 署名方式：HMAC-SHA256(secret, `${t}.${rawBody}`) と v1 署名の比較。
 * crypto.subtle.verify は定数時間で比較する。
 */
export async function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) throw new Error("missing signature or secret");
  let t = null;
  const v1 = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2).map((s) => s.trim());
    if (k === "t") t = Number(v);
    if (k === "v1" && v) v1.push(v);
  }
  if (!Number.isFinite(t) || v1.length === 0) throw new Error("malformed signature header");
  if (Math.abs(nowSec - t) > toleranceSec) throw new Error("timestamp outside tolerance");

  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
  );
  const payload = new TextEncoder().encode(`${t}.${rawBody}`);
  for (const sig of v1) {
    const bytes = hexToBytes(sig);
    if (bytes && bytes.length === 32 && (await crypto.subtle.verify("HMAC", key, bytes, payload))) {
      return JSON.parse(rawBody);
    }
  }
  throw new Error("signature mismatch");
}

// 期間終了日時：APIバージョン 2025-03-31 以降は subscription items 側に移動したため両方を見る
export function periodEnd(sub) {
  return sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end ?? null;
}

// Stripe のサブスク状態 → アプリの plan_status
export function mapStatus(stripeStatus) {
  switch (stripeStatus) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default: // incomplete, paused など
      return "free";
  }
}
