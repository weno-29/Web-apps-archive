// テスト用ハーネス：Cloudflare Pages Functions の最小エミュレーション
// - D1 を node:sqlite で再現
// - functions/ のファイルベースルーティングを再現
// - Stripe / Resend への fetch をモック
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(path.join(ROOT, "migrations/0001_init.sql"), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return { prepare: (sql) => stmt(sql), _raw: db };
}

// Stripe / Resend モック
export const calls = [];
export const fakeSubs = {};
export function installFetchMock() {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.stripe.com/v1/")) {
      const p = u.replace("https://api.stripe.com/v1", "");
      const body = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : null;
      calls.push({ api: "stripe", method: init.method, path: p, body, auth: init.headers?.authorization });
      if (p === "/checkout/sessions") return Response.json({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
      if (p === "/billing_portal/sessions") return Response.json({ id: "bps_1", url: "https://billing.stripe.com/p/session/test_1" });
      const m = p.match(/^\/subscriptions\/(.+)$/);
      if (m && fakeSubs[m[1]]) return Response.json(fakeSubs[m[1]]);
      return Response.json({ error: { message: "not mocked: " + p } }, { status: 400 });
    }
    if (u === "https://api.resend.com/emails") {
      calls.push({ api: "resend", body: JSON.parse(init.body) });
      return Response.json({ id: "email_1" });
    }
    return real(url, init);
  };
}

// ファイルベースルーティング
const routes = {
  "/api/create-checkout": "functions/api/create-checkout.js",
  "/api/webhook": "functions/api/webhook.js",
  "/api/portal": "functions/api/portal.js",
  "/api/me": "functions/api/me.js",
  "/api/content": "functions/api/content.js",
  "/api/history": "functions/api/history.js",
  "/api/auth/request": "functions/api/auth/request.js",
  "/api/auth/verify": "functions/api/auth/verify.js",
  "/api/auth/logout": "functions/api/auth/logout.js",
};

export async function dispatch(request, env) {
  const url = new URL(request.url);
  const file = routes[url.pathname];
  if (!file) return null;
  const mod = await import(path.join(ROOT, file));
  const fn = mod[`onRequest${request.method[0]}${request.method.slice(1).toLowerCase()}`] || mod.onRequest;
  if (!fn) return new Response("Method Not Allowed", { status: 405 });
  return fn({ request, env, params: {}, waitUntil() {}, next() {} });
}

// Stripe と同じ方式で Webhook 署名を作る
export async function signStripe(payload, secret, t = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`));
  return `t=${t},v1=${Buffer.from(sig).toString("hex")}`;
}

export { ROOT };
