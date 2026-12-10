// POST /api/logout

import { handle, json, assertSameOrigin } from "../_lib/http.js";
import { clearSessionCookie } from "../_lib/session.js";

export const onRequestPost = handle(async ({ request }) => {
  assertSameOrigin(request);
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
});
