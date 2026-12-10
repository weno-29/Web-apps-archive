// /api/* 共通処理
// - ログイン中ユーザーを context.data.user に載せる
// - Webhook 以外の POST は Origin を確認（CSRF 対策）
// - 例外を JSON エラーにまとめる

import { readSession } from '../_lib/session.js';
import { getUserById } from '../_lib/db.js';
import { error, appUrl } from '../_lib/util.js';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  context.data = context.data || {};

  try {
    if (request.method === 'POST' && url.pathname !== '/api/webhook') {
      const origin = request.headers.get('Origin');
      const allowed = new URL(appUrl(env, request)).origin;
      if (origin && origin !== allowed && origin !== url.origin) {
        return error(403, '許可されていない送信元です。', 'bad_origin');
      }
    }

    context.data.user = null;
    if (env.DB) {
      const userId = await readSession(env, request);
      if (userId) context.data.user = await getUserById(env, userId);
    }

    return await context.next();
  } catch (err) {
    console.error('[api]', url.pathname, err && err.stack ? err.stack : err);
    return error(500, 'サーバーでエラーが発生しました。時間をおいて再度お試しください。', 'internal');
  }
}
