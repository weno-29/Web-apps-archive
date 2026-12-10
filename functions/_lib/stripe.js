// Stripe API の最小クライアントと Webhook 署名検証
// 公式SDKを使わず fetch + Web Crypto で実装しているため、ビルド工程なしで動きます。

import { HttpError } from "./http.js";
import { hmacKey, hmacSign, toHex, timingSafeEqual } from "./crypto.js";

const API_BASE = "https://api.stripe.com/v1";

// { line_items: [{ price: "x", quantity: 1 }] } → line_items[0][price]=x&line_items[0][quantity]=1
export function encodeForm(obj, prefix = "", out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === "object") encodeForm(value, name, out);
    else out.append(name, String(value));
  }
  return out;
}

export async function stripeRequest(env, method, path, params, { idempotencyKey } = {}) {
  if (!env.STRIPE_SECRET_KEY) throw new Error("環境変数 STRIPE_SECRET_KEY が設定されていません");
  const headers = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let url = API_BASE + path;
  const init = { method, headers };
  if (params) {
    const form = encodeForm(params);
    if (method === "GET") url += "?" + form.toString();
    else {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      init.body = form.toString();
    }
  }

  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.error?.message || `Stripe API エラー (${res.status})`;
    console.error("Stripe error", method, path, res.status, msg);
    throw new HttpError(502, "決済サービスとの通信でエラーが発生しました");
  }
  return data;
}

// Stripe-Signature ヘッダーを検証し、正しければイベントのオブジェクトを返す。
// 署名対象は「タイムスタンプ + "." + 受信した生のボディ」。
export async function verifyWebhook(payload, sigHeader, secret, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
  if (!sigHeader) throw new HttpError(400, "Stripe-Signature ヘッダーがありません");

  let timestamp = null;
  const signatures = [];
  for (const part of sigHeader.split(",")) {
    const [k, v] = part.split("=", 2).map((s) => s && s.trim());
    if (k === "t") timestamp = Number(v);
    else if (k === "v1" && v) signatures.push(v);
  }
  if (!Number.isFinite(timestamp) || signatures.length === 0) {
    throw new HttpError(400, "Stripe-Signature ヘッダーの形式が正しくありません");
  }
  if (Math.abs(nowSec - timestamp) > toleranceSec) {
    throw new HttpError(400, "Webhook のタイムスタンプが古すぎます");
  }

  const key = await hmacKey(secret, ["sign"]);
  const expected = toHex(await hmacSign(key, `${timestamp}.${payload}`));
  if (!signatures.some((s) => timingSafeEqual(s, expected))) {
    throw new HttpError(400, "Webhook の署名が一致しません");
  }
  return JSON.parse(payload);
}

// API バージョンにより current_period_end の場所が異なるため両方に対応
export function periodEnd(sub) {
  return sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
}
