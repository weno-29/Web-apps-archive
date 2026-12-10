# Web Apps Archive

Weno-29 のウェブアプリ置き場です。各フォルダが独立した静的アプリになっています。

| アプリ | 内容 |
|---|---|
| [automix-studio](./automix-studio/) | Logic Pro等のステムをブラウザ内だけで自動ミックスし、mixed_master.wav / .mp3 / processed_stems.zip / mix_report.md を書き出す（ファイルは送信されない） |
| [weno-automix](./weno-automix/) | demo音源を参照して、各stemのミックス推奨設定（役割・音量・EQ・コンプ・パン）とLogic Pro用メモを生成する |
| [signal-converter](./signal-converter/) | 文書・音声・動画・画像・データの拡張子変換。DOCX/MD→PDFは見出し・表・改行を保持。変換はすべてブラウザ内で完結（アップロードなし） |
| [eiken-trainer](./eiken-trainer/) | 英検準1級・1級の試験ガイド、単語カード、語彙クイズ、ライティング語数カウンター、二次試験対策（PWA・オフライン対応） |
| [motion-studio](./motion-studio/) | 画像・動画にカメラモーション・フィルター・パーティクルをかけて短い映像として書き出す |

## Pro プラン（課金）

Motion Studio の一部機能は Pro プラン（月額500円）向けです。Cloudflare Pages ＋ Stripe で動きます。設定は [SETUP-BILLING.md](./SETUP-BILLING.md) を参照してください。GitHub Pages など課金バックエンドのない公開先では、全機能が無料で動きます。

GitHub Pages を有効にすると `https://weno-29.github.io/Web-apps-archive/<フォルダ名>/` で公開されます。
