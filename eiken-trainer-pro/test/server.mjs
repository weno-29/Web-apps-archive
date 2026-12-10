// ローカル確認用サーバー（wrangler が使えない環境向け）： node test/server.mjs
// public/ を配信し、/api/* を functions/ に振り分ける。Stripe/メールはモック。
// POST /__dev/activate?email=… で「決済完了Webhook」を署名付きで擬似送信できる。
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { makeD1, installFetchMock, fakeSubs, dispatch, signStripe, ROOT } from "./harness.mjs";

const PORT = Number(process.env.PORT || 8788);
const env = {
  DB: makeD1(), APP_URL: `http://localhost:${PORT}`, DEV_MODE: "1",
  STRIPE_SECRET_KEY: "sk_test_dev", STRIPE_WEBHOOK_SECRET: "whsec_dev", STRIPE_PRICE_ID: "price_dev",
  MAIL_FROM: "dev <dev@localhost>",
};
installFetchMock();
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, env.APP_URL);
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });

  if (url.pathname === "/__dev/activate") {
    const u = env.DB._raw.prepare("SELECT id FROM users WHERE email = ?").get(url.searchParams.get("email"));
    fakeSubs.sub_dev = { id: "sub_dev", status: "active", cancel_at_period_end: false, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 };
    const payload = JSON.stringify({ id: "evt_" + Date.now(), type: "checkout.session.completed", created: Math.floor(Date.now() / 1000),
      data: { object: { mode: "subscription", client_reference_id: u.id, customer: "cus_dev", subscription: "sub_dev" } } });
    const r = await dispatch(new Request(env.APP_URL + "/api/webhook", { method: "POST", headers: { "stripe-signature": await signStripe(payload, env.STRIPE_WEBHOOK_SECRET) }, body: payload }), env);
    res.writeHead(r.status, { "content-type": "application/json" }); return res.end(await r.text());
  }

  const r = await dispatch(request, env);
  if (r) {
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  const file = path.join(ROOT, "public", url.pathname === "/" ? "index.html" : path.normalize(url.pathname));
  try {
    const data = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }); res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(PORT, () => console.log(`dev server: http://localhost:${PORT}`));
