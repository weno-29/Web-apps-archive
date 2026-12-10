// 課金 API の結合テスト（Cloudflare なしで実行可能）
//   node tests/billing.test.mjs
// D1 を Node 内蔵の SQLite で、Stripe と Resend を模擬 fetch で置き換えて、
// ログイン → 決済 → Webhook → PRO 配信 → 解約 の一連の流れを検証する。

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";

import * as login from "../functions/api/login.js";
import * as verify from "../functions/api/verify.js";
import * as me from "../functions/api/me.js";
import * as checkout from "../functions/api/create-checkout.js";
import * as webhook from "../functions/api/webhook.js";
import * as portal from "../functions/api/portal.js";
import * as premium from "../functions/api/premium.js";
import * as logout from "../functions/api/logout.js";
import { encodeForm } from "../functions/_lib/stripe.js";

/* ---------- D1 互換の薄いラッパー ---------- */
function makeD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async first() { return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...args) }; },
        async run() { const r = sqlite.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
      };
      return stmt;
    },
    sqlite,
  };
}

/* ---------- Stripe / Resend の模擬 ---------- */
const PRICE = "price_test_pro";
const WHSEC = "whsec_test_secret_123";
const sent = [];
const stripeCalls = [];
const subs = {};

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "api.resend.com") {
    sent.push(JSON.parse(init.body));
    return Response.json({ id: "email_1" });
  }
  if (u.hostname === "api.stripe.com") {
    const body = new URLSearchParams(init.body || "");
    stripeCalls.push({ method: init.method, path: u.pathname, body, headers: init.headers });
    if (u.pathname === "/v1/customers") return Response.json({ id: "cus_1" });
    if (u.pathname === "/v1/checkout/sessions") return Response.json({ id: "cs_1", url: "https://checkout.stripe.com/c/cs_1" });
    if (u.pathname === "/v1/billing_portal/sessions") return Response.json({ url: "https://billing.stripe.com/p/1" });
    const m = u.pathname.match(/^\/v1\/subscriptions\/(.+)$/);
    if (m && subs[m[1]]) return Response.json(subs[m[1]]);
    return Response.json({ error: { message: "not found" } }, { status: 404 });
  }
  throw new Error("unexpected fetch " + url);
};

const env = {
  DB: makeD1(),
  PREMIUM_KV: { get: async (k) => (k === "signal-converter-pro.js" ? "window.SCPro={};" : null) },
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: WHSEC,
  STRIPE_PRICE_ID: PRICE,
  SESSION_SECRET: "s".repeat(40),
  RESEND_API_KEY: "re_x",
  MAIL_FROM: "Signal Converter <login@example.com>",
};

const ORIGIN = "https://sc.example.pages.dev";
let cookie = "";
function req(path, { method = "GET", body, headers = {}, form } = {}) {
  const h = { Origin: ORIGIN, ...headers };
  if (cookie) h.Cookie = cookie;
  let b;
  if (form) { b = new URLSearchParams(form); h["Content-Type"] = "application/x-www-form-urlencoded"; }
  else if (body !== undefined) { b = typeof body === "string" ? body : JSON.stringify(body); h["Content-Type"] ??= "application/json"; }
  return { request: new Request(ORIGIN + path, { method, headers: h, body: b }), env };
}
const call = (fn, path, opts) => fn(req(path, opts));
const jsonOf = async (res) => [res.status, await res.json()];

function signed(event, t = Math.floor(Date.now() / 1000), secret = WHSEC) {
  const payload = JSON.stringify(event);
  const sig = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  return { body: payload, headers: { "Stripe-Signature": `t=${t},v1=${sig}`, "Content-Type": "application/json" } };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("  ✓ " + name);
}

/* ---------- テスト本体 ---------- */
console.log("課金 API テスト");

await test("フォームエンコードが Stripe の入れ子形式になる", () => {
  const s = encodeForm({ line_items: [{ price: "p", quantity: 1 }], custom_text: { submit: { message: "x" } } }).toString();
  assert.equal(s, "line_items%5B0%5D%5Bprice%5D=p&line_items%5B0%5D%5Bquantity%5D=1&custom_text%5Bsubmit%5D%5Bmessage%5D=x");
});

await test("未ログインでは /api/me が loggedIn:false", async () => {
  const [st, d] = await jsonOf(await call(me.onRequestGet, "/api/me"));
  assert.equal(st, 200); assert.equal(d.loggedIn, false);
});

await test("未ログインでは決済セッションを作れない (401)", async () => {
  const [st] = await jsonOf(await call(checkout.onRequestPost, "/api/create-checkout", { method: "POST" }));
  assert.equal(st, 401);
});

await test("他サイトからの POST は拒否 (403)", async () => {
  const [st] = await jsonOf(await call(login.onRequestPost, "/api/login", { method: "POST", body: { email: "a@b.cd" }, headers: { Origin: "https://evil.example" } }));
  assert.equal(st, 403);
});

await test("不正なメールアドレスは 400", async () => {
  const [st] = await jsonOf(await call(login.onRequestPost, "/api/login", { method: "POST", body: { email: "not-an-email" } }));
  assert.equal(st, 400);
});

let token;
await test("ログイン用リンクがメールで送られる（トークンはハッシュで保存）", async () => {
  const [st, d] = await jsonOf(await call(login.onRequestPost, "/api/login", { method: "POST", body: { email: "Weno@Example.com", next: "//evil.com" } }));
  assert.equal(st, 200); assert.equal(d.ok, true);
  const mail = sent.at(-1);
  assert.deepEqual(mail.to, ["weno@example.com"]);
  token = mail.text.match(/token=([\w-]+)/)[1];
  const row = env.DB.sqlite.prepare("SELECT * FROM login_tokens").get();
  assert.notEqual(row.token_hash, token);
  assert.equal(row.next_path, "/signal-converter/", "外部URLへの転送は既定のパスに置き換わる");
});

await test("GET /api/verify はトークンを消費せず確認ボタンだけ表示", async () => {
  const res = await call(verify.onRequestGet, `/api/verify?token=${token}`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /method="post"/);
  assert.equal(env.DB.sqlite.prepare("SELECT used_at FROM login_tokens").get().used_at, null);
});

await test("POST /api/verify でログイン完了・Cookie 発行", async () => {
  const res = await call(verify.onRequestPost, "/api/verify", { method: "POST", form: { token } });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("Location"), "/signal-converter/?login=ok");
  const sc = res.headers.get("Set-Cookie");
  assert.match(sc, /HttpOnly; Secure; SameSite=Lax/);
  cookie = sc.split(";")[0];
});

await test("同じリンクは二度使えない", async () => {
  const res = await call(verify.onRequestPost, "/api/verify", { method: "POST", form: { token } });
  assert.equal(res.status, 400);
});

await test("改ざんした Cookie は無効", async () => {
  const saved = cookie;
  cookie = saved.replace(/\.[^.]+$/, ".AAAA");
  const [, d] = await jsonOf(await call(me.onRequestGet, "/api/me"));
  assert.equal(d.loggedIn, false);
  cookie = saved;
});

await test("ログイン後 /api/me は FREE", async () => {
  const [, d] = await jsonOf(await call(me.onRequestGet, "/api/me"));
  assert.equal(d.loggedIn, true); assert.equal(d.email, "weno@example.com"); assert.equal(d.pro, false);
});

await test("FREE では PRO 機能を取得できない (402)", async () => {
  const [st] = await jsonOf(await call(premium.onRequestGet, "/api/premium"));
  assert.equal(st, 402);
});

await test("決済セッション作成：顧客を作り、価格・特商法の文言・ユーザーIDを渡す", async () => {
  const [st, d] = await jsonOf(await call(checkout.onRequestPost, "/api/create-checkout", { method: "POST" }));
  assert.equal(st, 200); assert.equal(d.url, "https://checkout.stripe.com/c/cs_1");
  const cust = stripeCalls.find((c) => c.path === "/v1/customers");
  assert.equal(cust.headers["Idempotency-Key"].startsWith("customer-"), true);
  const cs = stripeCalls.find((c) => c.path === "/v1/checkout/sessions").body;
  assert.equal(cs.get("mode"), "subscription");
  assert.equal(cs.get("customer"), "cus_1");
  assert.equal(cs.get("line_items[0][price]"), PRICE);
  assert.match(cs.get("custom_text[submit][message]"), /解約/);
  assert.match(cs.get("success_url"), /^https:\/\/sc\.example\.pages\.dev\//);
  const user = env.DB.sqlite.prepare("SELECT * FROM users").get();
  assert.equal(user.stripe_customer_id, "cus_1");
  assert.equal(cs.get("client_reference_id"), user.id);
});

await test("署名が不正な Webhook は 400 で拒否", async () => {
  const ev = { id: "evt_bad", type: "checkout.session.completed", data: { object: {} } };
  const s = signed(ev, undefined, "whsec_wrong");
  const [st] = await jsonOf(await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...s }));
  assert.equal(st, 400);
});

await test("古いタイムスタンプの Webhook は 400（リプレイ防止）", async () => {
  const ev = { id: "evt_old", type: "checkout.session.completed", data: { object: {} } };
  const s = signed(ev, Math.floor(Date.now() / 1000) - 3600);
  const [st] = await jsonOf(await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...s }));
  assert.equal(st, 400);
});

const userId = () => env.DB.sqlite.prepare("SELECT id FROM users").get().id;
const sub = (over = {}) => ({
  id: "sub_1", status: "active", customer: "cus_1", cancel_at_period_end: false,
  metadata: { user_id: userId() },
  items: { data: [{ price: { id: PRICE }, current_period_end: 1999999999 }] },
  ...over,
});

await test("checkout.session.completed で PRO になる", async () => {
  subs.sub_1 = sub();
  const ev = { id: "evt_1", type: "checkout.session.completed", data: { object: { mode: "subscription", subscription: "sub_1", client_reference_id: userId() } } };
  const [st, d] = await jsonOf(await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...signed(ev) }));
  assert.equal(st, 200); assert.equal(d.result, "synced:active");
  const [, m] = await jsonOf(await call(me.onRequestGet, "/api/me"));
  assert.equal(m.pro, true); assert.equal(m.subscription.currentPeriodEnd, 1999999999);
});

await test("同じイベントの再送は二重に処理しない", async () => {
  const ev = { id: "evt_1", type: "checkout.session.completed", data: { object: { mode: "subscription", subscription: "sub_1" } } };
  const [, d] = await jsonOf(await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...signed(ev) }));
  assert.equal(d.duplicate, true);
});

await test("PRO なら PRO 機能のスクリプトが配信される", async () => {
  const res = await call(premium.onRequestGet, "/api/premium");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type"), /javascript/);
  assert.equal(await res.text(), "window.SCPro={};");
});

await test("契約中に再度申し込もうとすると 409", async () => {
  const [st] = await jsonOf(await call(checkout.onRequestPost, "/api/create-checkout", { method: "POST" }));
  assert.equal(st, 409);
});

await test("カスタマーポータルの URL を発行できる", async () => {
  const [st, d] = await jsonOf(await call(portal.onRequestPost, "/api/portal", { method: "POST" }));
  assert.equal(st, 200); assert.equal(d.url, "https://billing.stripe.com/p/1");
  assert.equal(stripeCalls.at(-1).body.get("customer"), "cus_1");
});

await test("解約予約（subscription.updated）が反映され、期間末までは PRO のまま", async () => {
  subs.sub_1 = sub({ cancel_at_period_end: true });
  const ev = { id: "evt_2", type: "customer.subscription.updated", data: { object: { id: "sub_1" } } };
  await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...signed(ev) });
  const [, m] = await jsonOf(await call(me.onRequestGet, "/api/me"));
  assert.equal(m.pro, true); assert.equal(m.subscription.cancelAtPeriodEnd, true);
});

await test("支払失敗（past_due）の間は猶予として PRO のまま", async () => {
  subs.sub_1 = sub({ status: "past_due" });
  const ev = { id: "evt_3", type: "customer.subscription.updated", data: { object: { id: "sub_1" } } };
  await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...signed(ev) });
  const [, m] = await jsonOf(await call(me.onRequestGet, "/api/me"));
  assert.equal(m.pro, true); assert.equal(m.subscription.status, "past_due");
});

await test("subscription.deleted で FREE に戻り、PRO 機能は 402", async () => {
  subs.sub_1 = sub({ status: "canceled" });
  const ev = { id: "evt_4", type: "customer.subscription.deleted", data: { object: { id: "sub_1" } } };
  const [, d] = await jsonOf(await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...signed(ev) }));
  assert.equal(d.result, "synced:canceled");
  const [, m] = await jsonOf(await call(me.onRequestGet, "/api/me"));
  assert.equal(m.pro, false); assert.equal(m.subscription.status, "canceled");
  const [st] = await jsonOf(await call(premium.onRequestGet, "/api/premium"));
  assert.equal(st, 402);
});

await test("書籍の単発販売（mode: payment）の決済完了は無視", async () => {
  const ev = { id: "evt_5", type: "checkout.session.completed", data: { object: { mode: "payment", payment_link: "plink_1" } } };
  const [st, d] = await jsonOf(await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...signed(ev) }));
  assert.equal(st, 200); assert.equal(d.result, "ignored");
});

await test("別商品のサブスクは無視", async () => {
  subs.sub_other = { id: "sub_other", status: "active", customer: "cus_9", metadata: {}, items: { data: [{ price: { id: "price_other" } }] } };
  const ev = { id: "evt_6", type: "customer.subscription.updated", data: { object: { id: "sub_other" } } };
  const [, d] = await jsonOf(await call(webhook.onRequestPost, "/api/webhook", { method: "POST", ...signed(ev) }));
  assert.equal(d.result, "ignored:other-product");
});

await test("ログアウトで Cookie が消える", async () => {
  const res = await call(logout.onRequestPost, "/api/logout", { method: "POST" });
  assert.match(res.headers.get("Set-Cookie"), /Max-Age=0/);
});

await test("1時間に6通目以降のログインメールは送らない（応答は同じ）", async () => {
  cookie = "";
  const before = sent.length;
  for (let i = 0; i < 7; i++) {
    const [st] = await jsonOf(await call(login.onRequestPost, "/api/login", { method: "POST", body: { email: "spam@example.com" } }));
    assert.equal(st, 200);
  }
  assert.equal(sent.length - before, 5);
});

console.log(`\n${passed} 件すべて成功`);
