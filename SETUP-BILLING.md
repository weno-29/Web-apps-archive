# 課金システム セットアップ手順

Stripe Checkout ＋ Cloudflare Pages Functions ＋ D1 による月額サブスクリプション（Pro プラン・月額500円）の設定手順です。
**まず Stripe のテストモードで全体を通し、動作を確かめてから本番に切り替えてください。**

---

## 全体像

```
ブラウザ ── /account/ ログイン（メールのリンク）
   │            └─ POST /api/auth/request → Resend がメール送信
   │            └─ GET  /api/auth/verify  → セッション Cookie 発行
   │
   ├─ POST /api/create-checkout → Stripe Checkout へ移動 → 支払い
   │                                   │
   │                Stripe ── POST /api/webhook（署名検証）→ D1 の users を更新
   │
   ├─ GET  /api/me     → 課金ステータス → 画面の制限／解放を切り替え
   ├─ POST /api/portal → Stripe カスタマーポータル（解約・カード変更）
   └─ POST /api/premium/ai-suggest → Pro のみ。サーバー側で課金状態を確認
```

| ファイル | 役割 |
|---|---|
| `functions/api/create-checkout.js` | 決済セッション作成 |
| `functions/api/webhook.js` | Webhook 受信・署名検証・ステータス更新 |
| `functions/api/portal.js` | カスタマーポータル URL 発行 |
| `functions/api/me.js` | ログイン状態・課金ステータス取得 |
| `functions/api/auth/*` | メールリンクによるログイン／ログアウト |
| `functions/api/premium/ai-suggest.js` | Pro 専用 AI 提案（運営側の API キーで実行） |
| `functions/api/_middleware.js` | ログインユーザーの特定・CSRF 対策・エラー処理 |
| `functions/_lib/*` | Stripe 呼び出し、署名検証、セッション、D1 アクセス |
| `migrations/0001_init.sql` | D1 のテーブル定義 |
| `js/billing.js` | フロント共通の課金モジュール |
| `account/` `tokushoho/` `privacy/` | アカウント、特商法表記、プライバシーポリシー |

Stripe SDK は使わず `fetch` で REST API を直接呼んでいます。ビルド工程は不要です。

---

## 1. Stripe の設定（テストモード）

1. **商品と価格を作る**
   「商品カタログ」→「商品を追加」
   - 名前：`Web Apps Archive Pro`
   - 価格：`500`、通貨 `JPY`、「継続」「毎月」
   - 税：税込（内税）で設定
   - 保存後に表示される価格 ID（`price_...`）を控える → `STRIPE_PRICE_ID`

2. **カスタマーポータルを有効にする**
   「設定」→「Billing」→「カスタマーポータル」
   - 「サブスクリプションのキャンセル」をオン（**期間終了時にキャンセル** を選択）
   - 「支払い方法の更新」をオン
   - 保存する（保存しないと `/api/portal` がエラーになります）

3. **API キーを控える**
   「開発者」→「API キー」→ シークレットキー（`sk_test_...`）→ `STRIPE_SECRET_KEY`

4. **Webhook は手順 3 のあと**（サイトの URL が決まってから）登録します。

## 2. Resend の設定（ログインメール送信）

1. https://resend.com に登録します（無料枠：月3,000通）。
2. **送信元ドメインを認証します。** 独自ドメインの DNS に、Resend が表示するレコードを追加します。
   - 独自ドメインがない場合は、`onboarding@resend.dev` からの送信となり、**自分のアドレス宛てにしか届きません**。テストには使えますが、一般公開には独自ドメインが必要です。
3. API キーを作成 → `RESEND_API_KEY`
4. 送信元を決める（例：`Web Apps Archive <login@あなたのドメイン>`）→ `MAIL_FROM`

## 3. Cloudflare Pages の設定

1. **プロジェクトを作る**
   「Workers & Pages」→「作成」→「Pages」→「Git に接続」→ `weno-29/Web-apps-archive`
   - フレームワーク：なし
   - ビルドコマンド：空欄
   - ビルド出力ディレクトリ：`/`
   - 本番ブランチ：`main`（マージ前に試す場合は `feature/billing` のプレビュー URL を使用）

2. **D1 データベースを作る**
   「Workers & Pages」→「D1」→「データベースを作成」→ 名前 `web-apps-archive`
   - 作成後「コンソール」を開き、`migrations/0001_init.sql` の中身を貼り付けて実行する

3. **D1 をバインドする**
   Pages プロジェクト →「設定」→「バインディング」→「追加」→「D1 データベース」
   - 変数名：`DB`（大文字・この名前で固定）
   - データベース：手順 2 で作ったもの
   - 本番とプレビューの両方に設定する

4. **環境変数を設定する**
   Pages プロジェクト →「設定」→「変数とシークレット」。秘密の値は必ず「暗号化（シークレット）」にします。

   | 名前 | 値 | 種類 |
   |---|---|---|
   | `STRIPE_SECRET_KEY` | `sk_test_...` | シークレット |
   | `STRIPE_WEBHOOK_SECRET` | `whsec_...`（手順 4 で取得） | シークレット |
   | `STRIPE_PRICE_ID` | `price_...` | テキスト |
   | `APP_URL` | `https://<プロジェクト名>.pages.dev`（末尾スラッシュなし） | テキスト |
   | `SESSION_SECRET` | ランダムな長い文字列（下記） | シークレット |
   | `RESEND_API_KEY` | `re_...` | シークレット |
   | `MAIL_FROM` | `Web Apps Archive <login@あなたのドメイン>` | テキスト |
   | `ANTHROPIC_API_KEY` | `sk-ant-...`（Pro の AI 提案用） | シークレット |
   | `AI_DAILY_LIMIT` | `50`（省略時 50） | テキスト・任意 |
   | `ANTHROPIC_MODEL` | 省略時 `claude-sonnet-5-5` | テキスト・任意 |

   `SESSION_SECRET` は次のコマンドなどで作れます：`openssl rand -base64 48`
   （これを変えると全員がログアウトされます）

5. 設定後に「デプロイ」→「再デプロイ」します（環境変数は再デプロイで反映されます）。

## 4. Stripe Webhook を登録する

「開発者」→「Webhook」→「エンドポイントを追加」
- URL：`https://<プロジェクト名>.pages.dev/api/webhook`
- 受信するイベント（5つ）：
  - `checkout.session.completed`
  - `customer.subscription.created`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`
  - `invoice.payment_failed`
- 作成後に表示される「署名シークレット」（`whsec_...`）を `STRIPE_WEBHOOK_SECRET` に設定し、再デプロイする

## 5. 特商法表記とプライバシーポリシーを埋める

`tokushoho/index.html` と `privacy/index.html` の「【要記入】」をすべて置き換えてください。
内容が実際の運営と合っているかは、消費者庁「特定商取引法ガイド」などでご確認ください（このファイルは法的助言ではありません）。

## 6. テストモードで動作確認

1. `/account/` でメールアドレスを入力 → 届いたリンクを開く → ログインできる
2. 「Pro プランに申し込む」→ テストカード `4242 4242 4242 4242`（期限は未来の日付、CVC は任意の3桁）で支払う
3. `/account/` に戻り「Pro」と表示される
4. `/motion-studio/` で 1080p・12秒が選べ、API キーなしで AI 提案が動く
5. 「プランの管理を開く」→ 解約 →「利用期限（解約予約済み）」と表示される
6. Stripe の Webhook 画面で、各イベントが `200` で受信されていることを確認する

うまくいかないとき：Cloudflare の「デプロイ」→「Functions」→「リアルタイムログ」に `[webhook]` や `[api]` のログが出ます。

## 7. 本番に切り替える

1. Stripe を本番モードにし、手順 1 と 4 を本番側でもう一度行う（価格 ID・キー・Webhook シークレットは本番用に変わります）
2. Cloudflare の環境変数を本番の値に差し替えて再デプロイ
3. **GitHub Pages を停止する**：リポジトリの Settings → Pages で無効化します。
   GitHub Pages 版は課金バックエンドがないため全機能が無料のまま動き、Pro 機能の制限を回避できてしまいます。

---

## 設計上の注意

- **ブラウザ側の制限は回避できます。** 1080p・長尺書き出しの制限は画面上の制御で、ソースを書き換えれば外せます。確実に守れるのは、サーバー側で課金状態を確認している AI 提案（`/api/premium/*`）だけです。今後 Pro 機能を足すときは、できるだけサーバー側に置いてください。
- **Webhook はどのイベントでも Stripe からサブスクリプションを取り直して保存します。** そのため、イベントの到着順が前後しても最新の状態に揃います。同じイベントの再送は `stripe_events` テーブルで弾きます。
- **Pro 扱いになるのは `active` と `trialing` のときだけです。** 支払い失敗（`past_due`）の間は Pro 機能を止め、アカウントページでカード確認を促します。
- **API キー・Webhook シークレットはすべて `context.env` から読みます。** コードやリポジトリに秘密の値は含まれていません。
