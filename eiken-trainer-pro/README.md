# 英検 合格トレーナー（課金版）

英検準1級・1級の学習Webアプリに、**Stripe Checkout（月額サブスク）** と **Cloudflare Pages Functions** による課金システムを組み込んだ版です。
無料の静的版は `../eiken-trainer/`（GitHub Pages）にそのまま残っています。

| | 無料版 | 有料プラン（月額500円・税込） |
|---|---|---|
| 試験ガイド・ライティング・二次試験 | ✓ | ✓ |
| 単語カード | 各級20語 | 全語彙（サーバーから配信） |
| 語彙クイズ | 1日3回 | 無制限 |
| 学習記録 | この端末のみ | アカウントに保存・端末間同期 |

## 構成

```
eiken-trainer-pro/
├─ public/                      静的ファイル（Cloudflare Pages の出力ディレクトリ）
│  ├─ index.html                アプリ本体（ログイン・課金UI、機能制限の切り替え）
│  ├─ tokushoho.html            特定商取引法に基づく表記
│  ├─ terms.html                利用規約
│  └─ sw.js                     オフラインキャッシュ（/api/* は対象外）
├─ functions/
│  ├─ _lib/                     共通処理（ルーティング対象外）
│  │  ├─ stripe.js              Stripe REST 呼び出し・Webhook 署名検証（SDK不使用）
│  │  ├─ session.js             HttpOnly Cookie セッション
│  │  ├─ db.js                  D1 クエリ
│  │  ├─ http.js                共通ユーティリティ
│  │  └─ content.js             有料コンテンツ（全語彙）
│  └─ api/
│     ├─ create-checkout.js     POST 決済セッション作成 → 決済URL
│     ├─ webhook.js             POST Stripe Webhook 受信（署名検証 → D1 更新）
│     ├─ portal.js              POST カスタマーポータルURL発行
│     ├─ me.js                  GET  ログイン・課金状態
│     ├─ content.js             GET  有料コンテンツ（有料会員のみ）
│     ├─ history.js             GET/POST 学習記録の同期（有料会員のみ）
│     └─ auth/                  メールリンクログイン（request / verify / logout）
├─ migrations/0001_init.sql     D1 スキーマ
├─ test/                        結合テストとローカル確認用サーバー
└─ wrangler.toml
```

### 処理の流れ

1. メールアドレスを入力 → ログインリンクが届く → 確認ボタンでログイン（Cookie発行）
2. 「有料プランに登録」→ 最終確認画面（価格・自動更新・解約方法）で同意 → `create-checkout` → Stripe の決済画面
3. 決済完了 → Stripe が `webhook` に通知 → 署名検証 → ユーザーを `active` に更新
4. 画面は `/api/me` で状態を確認し、有料会員なら `/api/content` から全語彙を読み込む
5. 解約・カード変更は `portal` から。解約確定（期間末）で `customer.subscription.deleted` → `canceled`

### 受信する Webhook イベント

| イベント | 処理 |
|---|---|
| `checkout.session.completed` | 初回決済完了 → `active` |
| `customer.subscription.updated` | 状態の変化（更新・期間末解約予約・支払い遅延からの復帰） |
| `customer.subscription.deleted` | 解約確定 → `canceled` |
| `invoice.payment_failed` | 支払い失敗 → `past_due`（有料機能を停止し、カード更新を案内） |

同じイベントの再送は `stripe_events` テーブルで二重処理を防ぎ、届く順番が前後したイベントは `status_event_at` で古いものを無視します。

### 環境変数（すべて `context.env` から参照）

| 名前 | 種類 | 内容 |
|---|---|---|
| `STRIPE_SECRET_KEY` | シークレット | Stripe のシークレットキー（`sk_test_…` / `sk_live_…`） |
| `STRIPE_WEBHOOK_SECRET` | シークレット | Webhook の署名シークレット（`whsec_…`） |
| `STRIPE_PRICE_ID` | シークレット | 月額500円の価格ID（`price_…`） |
| `RESEND_API_KEY` | シークレット | ログインメール送信用（Resend） |
| `APP_URL` | 変数（wrangler.toml） | 公開URL（例：`https://eiken-trainer.pages.dev`） |
| `MAIL_FROM` | 変数（wrangler.toml） | 送信元（例：`英検トレーナー <no-reply@your-domain.jp>`） |
| `DB` | D1 バインディング | wrangler.toml の `[[d1_databases]]` |

---

## 公開までの手順

最初は必ず **Stripe のテストモード** で通しの確認をしてから、本番キーに切り替えてください。

### 1. Stripe の設定（テストモード）

1. ダッシュボード右上を「テスト環境」に切り替える
2. **商品カタログ → 商品を追加**
   - 名前：`英検トレーナー 有料プラン`
   - 価格：`500` 円・**継続**・**月次**、税の扱いは「税込」
   - 作成後に表示される価格ID（`price_…`）を控える
3. **設定 → Billing → カスタマーポータル**
   - 「サブスクリプションのキャンセル」を有効にし、「請求期間の終了時にキャンセル」を選ぶ
   - 「支払い方法の更新」「請求書履歴」を有効にする
   - 保存する（保存しないと `portal` API がエラーになります）
4. **開発者 → API キー** からシークレットキー（`sk_test_…`）を控える
5. Webhook は手順4（デプロイ後）で登録します

### 2. Cloudflare D1（データベース）

パソコンで次を実行します（Node.js が必要です）。

```bash
cd eiken-trainer-pro
npx wrangler login
npx wrangler d1 create eiken-trainer-db
```

表示された `database_id` を `wrangler.toml` の `REPLACE_WITH_YOUR_D1_DATABASE_ID` に貼り付け、テーブルを作成します。

```bash
npm run db:migrate:remote
```

> ダッシュボードだけで行う場合：Workers & Pages → D1 → 「データベースを作成」→ コンソールに `migrations/0001_init.sql` の中身を貼り付けて実行。ID は同じく wrangler.toml に記入します。

### 3. Cloudflare Pages プロジェクト

1. Workers & Pages → 作成 → Pages → **Git に接続** → `weno-29/Web-apps-archive` を選ぶ
2. ビルド設定
   - フレームワーク：なし
   - ビルドコマンド：空欄
   - ビルド出力ディレクトリ：`public`
   - **ルートディレクトリ（詳細設定）：`eiken-trainer-pro`** ← 重要
3. デプロイ後に表示される URL（例：`https://eiken-trainer.pages.dev`）を `wrangler.toml` の `APP_URL` に書き、push し直す
4. 設定 → 変数とシークレット → **シークレット**として `STRIPE_SECRET_KEY` `STRIPE_PRICE_ID` `RESEND_API_KEY` を追加（`STRIPE_WEBHOOK_SECRET` は次の手順で取得）

> wrangler.toml があるため、D1 バインディングと `[vars]` はファイル側が優先され、ダッシュボードでは編集できません。シークレットだけダッシュボードで設定します。

### 4. Stripe Webhook の登録

1. Stripe → 開発者 → Webhook → **エンドポイントを追加**
   - URL：`https://（あなたのPagesのURL）/api/webhook`
   - イベント：`checkout.session.completed` `customer.subscription.updated` `customer.subscription.deleted` `invoice.payment_failed`
2. 作成後の「署名シークレット」（`whsec_…`）を、Cloudflare のシークレット `STRIPE_WEBHOOK_SECRET` に設定
3. Cloudflare で再デプロイ（シークレットは次のデプロイから反映されます）

### 5. ログインメール（Resend）

1. https://resend.com でアカウント作成 → API キーを発行 → Cloudflare のシークレット `RESEND_API_KEY` に設定
2. **独自ドメインの認証が必要です。** 認証前は自分のアドレス宛てにしか送れません。ドメインを認証したら、`MAIL_FROM` をそのドメインのアドレスに変更します

### 6. 表記ページの記入

`public/tokushoho.html` と `public/terms.html` の黄色い **【要記入】** をすべて埋めます。

- 販売事業者名は**戸籍上の氏名**が必要です（屋号やペンネームだけでは不可）
- 住所・電話番号は「請求があった場合には遅滞なく開示いたします」として省略する形にしています
- 公開前に消費者庁「通信販売の申込み段階における表示についてのガイドライン」で内容を確認してください

### 7. テストモードでの通し確認

| 確認すること | 方法 |
|---|---|
| ログインできる | 自分のアドレスでリンクを受け取り、ログインする |
| 決済で有料化される | テストカード `4242 4242 4242 4242`（有効期限は未来の日付、CVC は任意の3桁） |
| 解約予約が表示される | 「支払い・解約の管理」→ キャンセル → 戻ると「〇〇まで利用可」と表示 |
| 支払い失敗で停止する | Stripe のテストクロックや失敗用カード `4000 0000 0000 0341` |
| Webhook が届いている | Stripe → Webhook → イベント一覧で `200` 応答になっているか |

### 8. 本番切り替え

Stripe を本番モードにして、手順1・4をもう一度行い（商品・価格・ポータル・Webhook は本番側に別途作成が必要）、Cloudflare のシークレットを本番の値に差し替えて再デプロイします。

---

## 開発

```bash
npm test                 # 結合テスト（署名検証・ログイン・課金・解約・順序逆転・二重送信）
node test/server.mjs     # wrangler なしでのローカル確認（Stripe/メールはモック、http://localhost:8788）
npm run dev              # wrangler での確認（.dev.vars にシークレットを書く。.dev.vars.example 参照）
```

`node test/server.mjs` では、ログインリンクはコンソールに表示されます。`POST /__dev/activate?email=…` で決済完了の Webhook を署名付きで擬似送信できます。

### コンテンツの追加

有料語彙は `functions/_lib/content.js` に追加します（形式：`[単語, 品詞, 意味, 例]`）。
無料分は `public/index.html` の `FREE_VOCAB` です。`TOTAL_WORDS` の数も合わせて更新してください。
