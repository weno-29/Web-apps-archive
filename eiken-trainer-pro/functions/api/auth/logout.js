// POST /api/auth/logout
import { json, error, sameOrigin } from "../../_lib/http.js";
import { destroySession } from "../../_lib/session.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request, env)) return error(403, "bad_origin", "不正なリクエスト元です。");
  const cookie = await destroySession(request, env);
  return json({ loggedOut: true }, 200, { "set-cookie": cookie });
}
