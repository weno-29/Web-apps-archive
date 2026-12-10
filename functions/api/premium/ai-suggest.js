// POST /api/premium/ai-suggest  { image: <JPEG base64>, prompt: string }
// Pro 会員専用：運営側の Anthropic API キーで Motion Studio の設定を提案する。
// 汎用の Claude プロキシとして使われないよう、指示文はサーバーで固定し、
// 応答も Motion Studio の設定値だけに絞って返す。

import { isPremium, consumeAiQuota } from '../../_lib/db.js';
import { json, error, requireEnv } from '../../_lib/util.js';

const MOTIONS = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'tilt-up', 'orbit', 'none'];
const FILTERS = ['none', 'cinematic', 'warm', 'cool', 'mono', 'vhs', 'dream'];
const PARTICLES = ['none', 'dust', 'snow', 'rain', 'bokeh'];
const MAX_IMAGE_B64 = 1_500_000; // 約1.1MB

export async function onRequestPost(context) {
  const { request, env } = context;
  requireEnv(env, ['ANTHROPIC_API_KEY']);

  const user = context.data.user;
  if (!user) return error(401, 'ログインが必要です。', 'login_required');
  if (!isPremium(user)) return error(402, 'この機能は Pro プラン専用です。', 'premium_required');

  const body = await request.json().catch(() => ({}));
  const image = typeof body.image === 'string' ? body.image : '';
  const prompt = String(body.prompt || '').slice(0, 500);
  if (!image || image.length > MAX_IMAGE_B64 || !/^[A-Za-z0-9+/=]+$/.test(image)) {
    return error(400, '画像データが正しくありません。', 'bad_image');
  }

  const limit = Number(env.AI_DAILY_LIMIT || 50);
  const quota = await consumeAiQuota(env, user.id, limit);
  if (!quota.allowed) {
    return error(429, `AI提案は1日${limit}回までです。明日またお試しください。`, 'quota_exceeded');
  }

  const instruction =
    `この画像に対してユーザーは次の映像演出を望んでいます：「${prompt || '素材の雰囲気に最も合うモーション'}」\n\n` +
    '以下のJSONのみを返してください（説明文・コードブロック記号は禁止）：\n' +
    `{"motion":"${MOTIONS.join('|')} のいずれか","intensity":1から10の整数,` +
    `"filter":"${FILTERS.join('|')} のいずれか","particles":"${PARTICLES.join('|')} のいずれか",` +
    '"reason":"提案理由を日本語で50字以内"}';

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
      max_tokens: 400,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
          { type: 'text', text: instruction },
        ],
      }],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[ai-suggest] anthropic error', res.status, JSON.stringify(data).slice(0, 500));
    return error(502, 'AI の応答を取得できませんでした。', 'ai_failed');
  }

  const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  let raw;
  try {
    raw = JSON.parse(text.replace(/```json|```/g, '').trim());
  } catch {
    return error(502, 'AI の応答を読み取れませんでした。', 'ai_parse_failed');
  }

  const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);
  const intensity = Math.min(10, Math.max(1, Math.round(Number(raw.intensity) || 4)));
  return json({
    motion: pick(raw.motion, MOTIONS, 'zoom-in'),
    intensity,
    filter: pick(raw.filter, FILTERS, 'none'),
    particles: pick(raw.particles, PARTICLES, 'none'),
    reason: String(raw.reason || '').slice(0, 80),
    remainingToday: Math.max(0, limit - quota.used),
  });
}
