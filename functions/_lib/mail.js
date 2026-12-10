// ログイン用リンクのメール送信（Resend の HTTP API）

import { HttpError } from "./http.js";

export async function sendLoginEmail(env, to, link) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) {
    throw new Error("環境変数 RESEND_API_KEY / MAIL_FROM が設定されていません");
  }
  const text = [
    "Signal Converter へのログイン用リンクです。",
    "",
    link,
    "",
    "このリンクの有効期限は15分で、一度だけ使えます。",
    "心当たりがない場合は、このメールを破棄してください。",
    "",
    "Connecting Dots Publishing",
  ].join("\n");

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [to],
      subject: "【Signal Converter】ログイン用リンク",
      text,
    }),
  });
  if (!res.ok) {
    console.error("Resend error", res.status, await res.text());
    throw new HttpError(502, "メールを送信できませんでした。時間をおいてお試しください");
  }
}
