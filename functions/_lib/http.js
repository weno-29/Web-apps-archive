// 共通のレスポンス・エラー処理

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

// ハンドラを包み、HttpError はそのステータスで、それ以外は 500 で返す
export function handle(fn) {
  return async (context) => {
    try {
      return await fn(context);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "サーバーでエラーが発生しました" }, 500);
    }
  };
}

// 別サイトからの POST を拒否する（Cookie の SameSite=Lax と二重の防御）
export function assertSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new HttpError(403, "許可されていない送信元です");
  }
}

export function requireEnv(env, ...names) {
  for (const n of names) {
    if (!env[n]) throw new Error(`環境変数 ${n} が設定されていません`);
  }
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "リクエストの形式が正しくありません");
  }
}
