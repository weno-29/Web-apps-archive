# Signal Converter 課金システム 設定手順

Signal Converter の PRO プラン（月額500円）を、Cloudflare Pages と Stripe で動かすための設定手順です。
コードは揃っているので、ここに書いた **管理画面での設定** を行えば動きます。
まず Stripe の **テストモード** で一通り確認し、問題がなければ本番に切り替えてください。

## 全体像

```
ブラウザ ──▶ Cloudflare Pages（静的ファイル + functions/api/*）
               ├─ D1  … ユーザー・契約・ログイン用トークン（schema.sql）
               ├─ KV  … PRO 機能のスクリプト（契約者にだけ配信）
               ├─ Stripe … 決済・サブスク・カスタマーポータル
               └─ Resend … ログイン用リンクのメール送信
```

| API | 役割 |
|---|---|
| `POST /api/create-checkout` | Stripe Checkout Session を作成し、決済画面の URL を返す |
| `POST /api/webhook` | Stripe のイベントを署名検証して受け取り、契約ステータスを更新 |
| `POST /api/portal` | カスタマーポータル（解約・カード変更）の URL を発行 |
| `GET  /api/me` | ログイン状態と契約状態（画面の出し分け用） |
| `POST /api/login` / `GET・POST /api/verify` | メールのログイン用リンク |
| `POST /api/logout` | ログアウト |
| `GET  /api/premium` | 契約者にだけ PRO 機能のスクリプトを配信 |

---

## 1. Cloudflare Pages に接続する

1. Cloudflare ダッシュボード →「Workers & Pages」→「作成」→「Pages」→「Git に接続」
2. リポジトリ `weno-29/Web-apps-archive` を選ぶ
3. ビルド設定
   - フレームワーク プリセット：**なし**
   - ビルドコマンド：**空欄**
   - ビルド出力ディレクトリ：**`/`**（空欄でも可）
4. 「保存してデプロイ」。`https://<プロジェクト名>.pages.dev` が発行されます

## 2. D1（データベース）を作る

1. 「ストレージとデータベース」→「D1」→「データベースを作成」→ 名前 `signal-converter-billing`
2. 作成したDBの「コンソール」タブに `schema.sql` の中身を貼り付けて実行

## 3. KV に PRO 機能のスクリプトを入れる

PRO 機能のコード（`signal-converter-pro.js`）は公開リポジトリには含めていません。別途お渡ししたファイルを使います。

1. 「ストレージとデータベース」→「KV」→「作成」→ 名前 `signal-converter-premium`
2. 作成した名前空間で「エントリを追加」
   - キー：`signal-converter-pro.js`
   - 値：`signal-converter-pro.js` の中身をすべて貼り付け

コマンドで入れる場合：
```sh
npx wrangler kv key put signal-converter-pro.js --path=signal-converter-pro.js --namespace-id=<KVのID> --remote
```

## 4. バインディングを設定する

Pages プロジェクト →「設定」→「バインディング」→「追加」

| 種類 | 変数名 | 対象 |
|---|---|---|
| D1 データベース | `DB` | signal-converter-billing |
| KV 名前空間 | `PREMIUM_KV` | signal-converter-premium |

## 5. Stripe を設定する（テストモード）

Stripe ダッシュボード右上の「テストモード」をオンにしてから行います。

1. **商品**：「商品カタログ」→「商品を追加」
   - 名前：Signal Converter PRO
   - 料金：500円・**継続**・月次
   - 作成後に表示される **Price ID（`price_…`）** を控える
2. **カスタマーポータル**：「設定」→「Billing」→「カスタマーポータル」
   - 「サブスクリプションのキャンセル」を有効（**請求期間の終了時にキャンセル** を選択）
   - 「支払い方法の更新」「請求書履歴」を有効にして保存
3. **Webhook**：「開発者」→「Webhook」→「エンドポイントを追加」
   - URL：`https://<プロジェクト名>.pages.dev/api/webhook`
   - イベント：次の3つだけを選択
     - `checkout.session.completed`
     - `customer.subscription.updated`
     - `customer.subscription.deleted`
   - 作成後の **署名シークレット（`whsec_…`）** を控える

> 同じ Stripe アカウントで書籍の単発販売をしていても、このアプリは `STRIPE_PRICE_ID` を含む契約以外を無視するので影響しません。

## 6. Resend（ログイン用メール）を設定する

1. https://resend.com でアカウントを作り、API キーを発行
2. 送信元の設定
   - **テスト中**：送信元 `onboarding@resend.dev` のままでも、**Resend に登録した自分のメールアドレス宛て** には届きます
   - **一般公開前**：独自ドメインを Resend で認証し、`login@<あなたのドメイン>` などから送る必要があります（`pages.dev` のドメインでは認証できません）

## 7. 環境変数を登録する

Pages プロジェクト →「設定」→「変数とシークレット」に、種類 **シークレット** で登録します。
コードからはすべて `context.env` 経由で参照します。

| 変数名 | 値 |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe のシークレットキー（テスト中は `sk_test_…`） |
| `STRIPE_WEBHOOK_SECRET` | 手順5で控えた `whsec_…` |
| `STRIPE_PRICE_ID` | 手順5で控えた `price_…` |
| `SESSION_SECRET` | 32文字以上のランダムな文字列（例：`openssl rand -base64 48` の出力） |
| `RESEND_API_KEY` | Resend の API キー |
| `MAIL_FROM` | 例：`Signal Converter <onboarding@resend.dev>` |

登録後、「デプロイ」から **再デプロイ** すると反映されます。

## 8. 動作確認（テストモード）

1. `https://<プロジェクト名>.pages.dev/signal-converter/` を開き、「ログイン」→ メールのリンクからログイン
2. 「PROにする」→ 申込内容を確認してチェック → 決済画面へ
3. テストカード `4242 4242 4242 4242`（有効期限は未来の日付、CVC は任意の3桁）で決済
4. Signal Converter に戻り、アカウント欄が「★ PRO」になり、MP3 や PDF の出力ができることを確認
5. 「プラン管理」→ 解約 →「解約予約済み」と表示されることを確認
6. Stripe の Webhook 画面で、イベントがすべて `200` で届いていることを確認

## 9. 本番公開の前に

- [ ] `legal/tokushoho.html` の【要記入】【要確認】（販売事業者の本名、メールアドレス、最終更新日）を埋める
- [ ] Resend で独自ドメインを認証し、`MAIL_FROM` を変更
- [ ] Stripe を本番モードに切り替え、本番の商品・Webhook を作り直して、`STRIPE_SECRET_KEY`（`sk_live_…`）・`STRIPE_WEBHOOK_SECRET`・`STRIPE_PRICE_ID` を本番の値に差し替え
- [ ] 本番モードのカスタマーポータル設定（手順5-2）も行う
- [ ] GitHub Pages 版（`weno-29.github.io/Web-apps-archive/`）は課金機能が動かないため、無効にするか、トップページから Cloudflare 版へ案内する

## 料金を変えるとき

Stripe で新しい Price を作って `STRIPE_PRICE_ID` を差し替え、表記している次の箇所もそろえてください。

- `functions/_lib/plan.js`（決済画面に出す申込内容）
- `pricing/index.html`（料金・申込内容の確認）
- `legal/tokushoho.html`（販売価格）
- `shared/billing.js`（「PROプランの機能です」ダイアログ内の金額）

## テスト

Cloudflare なしで API の動きを確かめられます（Node.js 22.5 以上）。

```sh
node tests/billing.test.mjs
```

ログイン → 決済 → Webhook（署名検証・二重処理防止・順不同）→ PRO 配信 → 解約予約 → 支払失敗 → 契約終了、
書籍販売など無関係なイベントの無視、までの27項目を確認します。
