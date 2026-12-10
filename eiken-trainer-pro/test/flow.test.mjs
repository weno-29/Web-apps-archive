// 課金フローの結合テスト： node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1, installFetchMock, calls, fakeSubs, dispatch, signStripe } from "./harness.mjs";
import { verifyStripeSignature, toForm } from "../functions/_lib/stripe.js";

const APP = "https://eiken.example";
const WHSEC = "whsec_test_secret";
const env = {
  DB: makeD1(), APP_URL: APP, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: WHSEC,
  STRIPE_PRICE_ID: "price_500", RESEND_API_KEY: "re_x", MAIL_FROM: "test <no-reply@eiken.example>",
};
installFetchMock();

let cookie = "";
const req = (method, p, { body, headers = {}, raw } = {}) => new Request(APP + p, {
  method,
  headers: { origin: APP, cookie, ...(body ? { "content-type": "application/json" } : {}), ...headers },
  body: raw ?? (body ? JSON.stringify(body) : undefined),
});
const call = async (...a) => {
  const res = await dispatch(req(...a), env);
  const ct = res.headers.get("content-type") || "";
  return { res, status: res.status, data: ct.includes("json") ? await res.json() : await res.text() };
};
let evtN = 0;
async function sendEvent(type, object, created = Math.floor(Date.now() / 1000)) {
  const payload = JSON.stringify({ id: `evt_${++evtN}`, type, created, data: { object } });
  const sig = await signStripe(payload, WHSEC);
  return call("POST", "/api/webhook", { raw: payload, headers: { "stripe-signature": sig, origin: "" } });
}

test("署名検証：正しい署名・改ざん・期限切れ・不正ヘッダー", async () => {
  const body = '{"id":"evt_x","type":"t"}';
  const ok = await signStripe(body, WHSEC);
  assert.equal((await verifyStripeSignature(body, ok, WHSEC)).id, "evt_x");
  await assert.rejects(verifyStripeSignature(body + " ", ok, WHSEC), /mismatch/);
  await assert.rejects(verifyStripeSignature(body, ok, "whsec_other"), /mismatch/);
  const old = await signStripe(body, WHSEC, Math.floor(Date.now() / 1000) - 600);
  await assert.rejects(verifyStripeSignature(body, old, WHSEC), /tolerance/);
  await assert.rejects(verifyStripeSignature(body, "garbage", WHSEC), /malformed/);
  // 複数の v1（シークレット切替時）のうち1つが合えば通る
  const two = ok.replace("v1=", "v1=" + "0".repeat(64) + ",v1=");
  assert.equal((await verifyStripeSignature(body, two, WHSEC)).id, "evt_x");
});

test("toForm：Stripe形式のネスト表現", () => {
  const f = toForm({ line_items: [{ price: "p", quantity: 1 }], metadata: { user_id: "u" }, x: undefined });
  assert.equal(decodeURIComponent(f.toString()), "line_items[0][price]=p&line_items[0][quantity]=1&metadata[user_id]=u");
});

test("未ログインでは課金系APIを使えない", async () => {
  assert.deepEqual((await call("GET", "/api/me")).data, { loggedIn: false, premium: false });
  assert.equal((await call("POST", "/api/create-checkout", { body: { agreed: true } })).status, 401);
  assert.equal((await call("GET", "/api/content")).status, 401);
  assert.equal((await call("POST", "/api/portal")).status, 401);
});

test("メールリンクでログイン（GETでは消費しない・1回限り）", async () => {
  assert.equal((await call("POST", "/api/auth/request", { body: { email: "bad" } })).status, 400);
  assert.equal((await call("POST", "/api/auth/request", { body: { email: "a@b.c" }, headers: { origin: "https://evil.example" } })).status, 403);

  const r = await call("POST", "/api/auth/request", { body: { email: "  Weno@Example.com " } });
  assert.equal(r.status, 200);
  const mail = calls.filter((c) => c.api === "resend").at(-1);
  assert.deepEqual(mail.body.to, ["weno@example.com"]);
  const token = mail.body.text.match(/token=([0-9a-f]{64})/)[1];

  // GET は確認ページだけ（安全確認機能による先読み対策）
  const g = await call("GET", "/api/auth/verify?token=" + token);
  assert.match(g.data, /ログインする/);

  const form = new URLSearchParams({ token });
  const v = await dispatch(new Request(APP + "/api/auth/verify", { method: "POST", body: form }), env);
  assert.equal(v.status, 303);
  assert.equal(v.headers.get("location"), APP + "/?login=success");
  const sc = v.headers.get("set-cookie");
  assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Lax/);
  cookie = sc.split(";")[0];

  // 再利用は拒否
  const again = await dispatch(new Request(APP + "/api/auth/verify", { method: "POST", body: new URLSearchParams({ token }) }), env);
  assert.equal(again.status, 200); assert.match(await again.text(), /使用済み/);

  const me = (await call("GET", "/api/me")).data;
  assert.equal(me.loggedIn, true); assert.equal(me.email, "weno@example.com"); assert.equal(me.premium, false);
});

test("送信回数制限（1時間5回）", async () => {
  for (let i = 0; i < 4; i++) assert.equal((await call("POST", "/api/auth/request", { body: { email: "weno@example.com" } })).status, 200);
  assert.equal((await call("POST", "/api/auth/request", { body: { email: "weno@example.com" } })).status, 429);
});

test("無料会員：有料コンテンツ・履歴同期は 402", async () => {
  assert.equal((await call("GET", "/api/content")).status, 402);
  assert.equal((await call("GET", "/api/history")).status, 402);
  assert.equal((await call("POST", "/api/portal")).status, 404); // まだ Stripe 顧客なし
});

test("Checkout作成：同意必須・パラメータ・Origin検証", async () => {
  assert.equal((await call("POST", "/api/create-checkout", { body: {} })).status, 400);
  assert.equal((await call("POST", "/api/create-checkout", { body: { agreed: true }, headers: { origin: "https://evil.example" } })).status, 403);
  const r = await call("POST", "/api/create-checkout", { body: { agreed: true } });
  assert.equal(r.status, 200);
  assert.match(r.data.url, /^https:\/\/checkout\.stripe\.com\//);
  const c = calls.filter((x) => x.path === "/checkout/sessions").at(-1);
  assert.equal(c.auth, "Bearer sk_test_x");
  assert.equal(c.body.mode, "subscription");
  assert.equal(c.body["line_items[0][price]"], "price_500");
  assert.equal(c.body.customer_email, "weno@example.com");
  assert.equal(c.body.success_url, APP + "/?checkout=success");
  assert.ok(c.body.client_reference_id);
});

test("Webhook：署名不正は 400、DBは変わらない", async () => {
  const payload = JSON.stringify({ id: "evt_bad", type: "checkout.session.completed", created: 1, data: { object: {} } });
  const r = await call("POST", "/api/webhook", { raw: payload, headers: { "stripe-signature": await signStripe(payload, "whsec_wrong") } });
  assert.equal(r.status, 400);
  assert.equal((await call("GET", "/api/me")).data.premium, false);
});

test("決済完了 → 有料化 → コンテンツ・履歴同期・ポータル", async () => {
  const userId = env.DB._raw.prepare("SELECT id FROM users WHERE email='weno@example.com'").get().id;
  const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86400;
  // 新しいAPIバージョンでは期間終了日が items 側にある
  fakeSubs.sub_1 = { id: "sub_1", status: "active", cancel_at_period_end: false, items: { data: [{ current_period_end: periodEnd }] } };
  const r = await sendEvent("checkout.session.completed", {
    id: "cs_test_1", mode: "subscription", client_reference_id: userId, customer: "cus_1", subscription: "sub_1",
  });
  assert.equal(r.status, 200); assert.equal(r.data.result, "activated");

  const me = (await call("GET", "/api/me")).data;
  assert.equal(me.premium, true); assert.equal(me.plan, "active");
  assert.equal(me.currentPeriodEnd, periodEnd); assert.equal(me.hasBilling, true);

  const content = (await call("GET", "/api/content")).data;
  assert.equal(content.vocab.p1.length, 48); assert.equal(content.vocab.g1.length, 48);

  assert.equal((await call("POST", "/api/history", { body: { level: "g1", score: 7, total: 10 } })).status, 200);
  assert.equal((await call("POST", "/api/history", { body: { level: "g1", score: 11, total: 10 } })).status, 400);
  const h = (await call("GET", "/api/history")).data.history;
  assert.equal(h.length, 1); assert.equal(h[0].score, 7);

  const p = await call("POST", "/api/portal");
  assert.equal(p.status, 200); assert.match(p.data.url, /billing\.stripe\.com/);
  assert.equal(calls.filter((x) => x.path === "/billing_portal/sessions").at(-1).body.customer, "cus_1");

  assert.equal((await call("POST", "/api/create-checkout", { body: { agreed: true } })).status, 409); // 二重登録防止
});

test("同じイベントの再送は二重処理しない", async () => {
  const payload = JSON.stringify({ id: "evt_dup", type: "invoice.payment_failed", created: Math.floor(Date.now() / 1000) + 5, data: { object: { customer: "cus_1" } } });
  const sig = await signStripe(payload, WHSEC);
  const first = await call("POST", "/api/webhook", { raw: payload, headers: { "stripe-signature": sig } });
  assert.equal(first.data.result, "past_due");
  assert.equal((await call("GET", "/api/me")).data.premium, false); // 支払い失敗で停止
  const second = await call("POST", "/api/webhook", { raw: payload, headers: { "stripe-signature": sig } });
  assert.equal(second.data.duplicate, true);
});

test("カード更新で復帰 → 期間末解約予約 → 古いイベントは無視 → 解約確定", async () => {
  const base = Math.floor(Date.now() / 1000) + 10;
  const sub = { id: "sub_1", customer: "cus_1", status: "active", cancel_at_period_end: false, current_period_end: base + 999, metadata: {} };
  assert.equal((await sendEvent("customer.subscription.updated", sub, base)).data.result, "updated");
  assert.equal((await call("GET", "/api/me")).data.premium, true);

  await sendEvent("customer.subscription.updated", { ...sub, cancel_at_period_end: true }, base + 1);
  let me = (await call("GET", "/api/me")).data;
  assert.equal(me.premium, true); assert.equal(me.cancelAtPeriodEnd, true);

  await sendEvent("customer.subscription.deleted", { ...sub, status: "canceled" }, base + 3);
  me = (await call("GET", "/api/me")).data;
  assert.equal(me.premium, false); assert.equal(me.plan, "canceled");

  // 遅れて届いた古い「active」イベントで復活しない
  await sendEvent("customer.subscription.updated", sub, base + 2);
  assert.equal((await call("GET", "/api/me")).data.plan, "canceled");
  assert.equal((await call("GET", "/api/content")).status, 402);
});

test("再登録時は既存のStripe顧客を再利用", async () => {
  await call("POST", "/api/create-checkout", { body: { agreed: true } });
  const c = calls.filter((x) => x.path === "/checkout/sessions").at(-1);
  assert.equal(c.body.customer, "cus_1"); assert.equal(c.body.customer_email, undefined);
});

test("ログアウトでセッション無効化", async () => {
  const r = await call("POST", "/api/auth/logout");
  assert.match(r.res.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await call("GET", "/api/me")).data.loggedIn, false); // 古いCookieのままでも無効
});
