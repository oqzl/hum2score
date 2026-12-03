# LilyPond WASM 検証メモ（着手1日目用）

描画方針（2026-11-25 本人決定）：まず WASM 版を試す。ダメならサーバ側 LilyPond に倒す。
このメモは「どの WASM を・何を・どう判定するか」を着手前に固定するためのもの。

## 候補

### 本命：@sightread/lilypond-wasm（npm パッケージ）

- 公開デモ（Playground）：https://sightread.github.io/lilypond-wasm/
- ブラウザ内で LilyPond を動かし、SVG／PDF／PNG／PostScript／EPS／MIDI を出力できる
- **要求される記法は LilyPond 2.26 構文**（デモページ明記）。生成する .ly の `\version` は 2.26 系に合わせる。古い構文は convert-ly で上げる前提
- 以前の調査で伝えた「2.27 の WASM 化」は誤りで、再利用できるパッケージとして存在するのはこの 2.26 系

### 参考：Hacklily 作者（Jocelyn Stericker）の Emscripten 移植

- デモ：https://beta.hacklily.org/wasm（作者の Mastodon 経由で lilypond-user ML に紹介あり）
- Guile 3 を Emscripten 化し LilyPond 本体を動かす方式。バイトコード化で起動 3.6s → 0.97s、モジュール削減でバンドル約12MB（gzip）まで圧縮し、ヘッドレス Chromium で描画できたという記録あり。性能は「ネイティブにかなり近い」という作者周辺の評価
- ただし再利用可能なパッケージとして配布されているかは未確認。コードは作者の Forgejo（slop.nettek.ca の hacklily）側。本命が落ちた場合の調査先として記録するに留める

## 明日の検証手順

1. Mac のブラウザで Playground に、hum2score が生成する .ly（短い単旋律）をそのまま食わせて描画できるか見る
2. 最小の WKWebView ハーネス（素の iOS アプリ＋同梱したパッケージ）で同じ .ly を描画する
3. 計測する：初回ロード時間、描画1回の所要時間、WKWebView のメモリ使用量、短い曲（8〜16小節）での安定性
4. 確認ポイント：SharedArrayBuffer／cross-origin isolation が必要かどうか（WKWebView のローカル読み込みで満たせない構成だと詰む）

## 判定基準

- 採用：WKWebView でクラッシュせず、短い単旋律の描画が数秒以内に終わる
- 不採用（サーバ側へ）：ロード不可、メモリ超過で落ちる、描画が実用にならない遅さ、のいずれか
- 判定は着手1日の中で終える。引きずらない

## 事前検証の結果（2026-11-25、VM の Node v24 で実施）

検証手順1（パッケージで hum2score の .ly が描けるか）を先行実施した。場所は `~/workspace/kiroween-hum2score/wasm-test/`（test.mjs / test2.mjs、出力 frog-226.svg）。

- 入力：hum2score の実出力 `frog.ly`（かえるのうた7音）。`\version` は 2.24.0 表記のままでも、2.26.0 に読み替えても描画できた
- 結果：SVG（6,970B、実際の楽譜描画）と MIDI（172B）の生成に成功
- 計測：preload 約1.1秒。再利用コンパイラ（createReusableCompiler）の温かい描画は1回目 約3.5秒、2回目 約1.5秒。compile() で毎回コンパイラを新規生成すると1回 約5.7〜7.7秒 → アプリでは再利用コンパイラ前提にする
- 重さ：パッケージ実測 31MB（README 表記は全体38MB・エンジン約30MB）。「約12MB」は Hacklily 移植側の数値で、本命パッケージはもっと重い
- メモリ：Node 上の RSS は preload 後 345MB、描画2回で 667MB まで成長した。iPhone の WKWebView 制限に収まるかは実機確認が必須で、ここが最大の残リスク
- 結論：手順1は通過。着手1日目は手順2〜4（WKWebView ハーネス、実機メモリ、SharedArrayBuffer 要否）に直行できる

## 追加検証（2026-11-25 夕方、VM で実施）

手順4（SharedArrayBuffer 要否）をバイナリ実測で先に潰した。

- ハーネスを用意した：`~/workspace/kiroween-hum2score/wasm-harness/`（index.html＋pkg/ にパッケージの src/ と dist/ を同梱、serve.mjs は静的サーバ）。ブラウザで開くと preload→frog.ly の SVG 描画3回までの時間と環境値を表示する。明日は Mac 側でこれを WKWebView に載せるだけで手順2に入れる
- この VM のブラウザはループバック（127.0.0.1）への移動を拒否し、同梱 Chromium も単体起動できないため、Chromium 実走はできなかった。代わりに .wasm 本体を解析した
- **dist/lilypond.wasm のメモリ定義：flags=1（上限あり・共有なし）、初期 4096 ページ＝256MB。共有メモリではない**
- glue（dist/lilypond.mjs、src/worker-body.mjs）にも SharedArrayBuffer／Atomics の参照は無い。コメント上の pthreads は Emscripten のワーカー経由実行を指すもので、このビルドは共有メモリを要求しない
- **結論：SharedArrayBuffer／cross-origin isolation は不要。WKWebView のローカル読み込みでも動く前提で進めてよい**
- 残る最大リスクはメモリ量そのもの：初期メモリだけで 256MB を確保し、Node 実測では描画2回で RSS 667MB まで成長した。WKWebView の上限に収まるかは実機（手順2〜3）でしか判定できない。ここが落ちたらサーバ側に倒す判断は変わらない

## 決まっている前提（再掲）

- アプリ側の出力は .ly 直送。WASM 採用なら端末内で SVG 化して表示する
- サーバ側に倒す場合、描画 API は Docker 前提（LilyPond 既製イメージ）で、置き場はコンテナホスト（Fly.io 等）。さくらのレンタルサーバでは Docker が使えない
- バージョン表記は描画側に合わせる（WASM なら 2.26 系）
