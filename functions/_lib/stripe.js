// Stripe REST API を fetch で直接呼ぶ（SDK・ビルド工程なし）
// 秘密鍵は必ず context.env.STRIPE_SECRET_KEY から渡す

import { hmacHex, timingSafeEqual, now } from './util.js';

const API = 'https://api.stripe.com/v1';

// { a: { b: [1, 2] } } → a[b][0]=1&a[b][1]=2 （Stripe のフォーム形式）
export function encodeForm(obj, prefix = '', out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((v, i) => {
        if (v !== null && typeof v === 'object') encodeForm(v, `${name}[${i}]`, out);
        else out.append(`${name}[${i}]`, String(v));
      });
    } else if (typeof value === 'object') {
      encodeForm(value, name, out);
    } else {
      out.append(name, String(value));
    }
  }
  return out;
}

export async function stripe(env, method, path, params) {
  const init = {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  };
  let url = API + path;
  if (params && method === 'GET') url += '?' + encodeForm(params).toString();
  else if (params) init.body = encodeForm(params).toString();

  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || `Stripe API error ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Stripe-Signature ヘッダーの検証
// 形式: t=1700000000,v1=<hex>,v1=<hex>,v0=...
// 署名対象は `${t}.${生のリクエストボディ}`、鍵は whsec_... 文字列そのもの
export async function verifyWebhookSignature(rawBody, header, secret, toleranceSec = 300) {
  if (!header || !secret) return { ok: false, reason: 'missing signature or secret' };
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=', 2);
    if (k === 't') timestamp = v;
    else if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || !signatures.length) return { ok: false, reason: 'malformed header' };

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now() - ts) > toleranceSec) {
    return { ok: false, reason: 'timestamp outside tolerance' };
  }
  const expected = await hmacHex(secret, `${timestamp}.${rawBody}`);
  const match = signatures.some((sig) => timingSafeEqual(sig, expected));
  return match ? { ok: true } : { ok: false, reason: 'signature mismatch' };
}

// API バージョンにより current_period_end の位置が異なる（2025-03 以降は items 側）
export function periodEndOf(sub) {
  if (sub.current_period_end) return sub.current_period_end;
  const item = sub.items && sub.items.data && sub.items.data[0];
  return (item && item.current_period_end) || null;
}

// 同様に invoice → subscription の参照位置も API バージョンで異なる
export function subscriptionIdOfInvoice(inv) {
  if (typeof inv.subscription === 'string') return inv.subscription;
  if (inv.subscription && inv.subscription.id) return inv.subscription.id;
  const d = inv.parent && inv.parent.subscription_details;
  if (d && d.subscription) return typeof d.subscription === 'string' ? d.subscription : d.subscription.id;
  return null;
}
