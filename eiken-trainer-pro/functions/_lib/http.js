// 共通ユーティリティ：JSON応答・時刻・乱数・ハッシュ・Origin検証

export const now = () => Math.floor(Date.now() / 1000);

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function error(status, code, message) {
  return json({ error: code, message }, status);
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 状態を変更する POST が自サイトから送られたものか確認する（CSRF対策）
export function sameOrigin(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new URL(env.APP_URL).origin;
  return origin === allowed || origin === new URL(request.url).origin;
}

export function appUrl(env, path = "/") {
  return new URL(path, env.APP_URL).toString();
}
