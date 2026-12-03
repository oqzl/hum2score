# Hum2Score Lite（Web版）— Kiro 着手キット

Kiroween 2026 / カテゴリ: Frankenstein。鼻歌を録音すると、楽譜の下書き（SVG）が出る単一ページの Web アプリ。
全処理をブラウザ内で行う（サーバなし、静的ホスティングで公開）。

## 使い方

1. このフォルダの中身を新規リポジトリのルートに置く（/.kiro ごと）
2. Kiro IDE でリポジトリを開き、spec `hum-to-score-lite` を確認する
3. tasks.md のタスクを **1回に1つだけ** 実行する（クレジット節約のため、複数タスクをまとめて回さない）
4. 各タスクの受け入れ条件（テスト）を満たしたら次へ進む

## クレジット運用（無料枠 50/月 前提）

- モデルは Auto を基本にする。難所だけ Sonnet 4.5
- spec 全体の再生成はしない。直すときは該当ファイルだけを対象に小さく頼む
- 細かい文言・スタイル修正は手編集で済ませる（クレジットを使わない）

## 確定している前提

- 描画は @sightread/lilypond-wasm（LilyPond 2.26 系）を再利用コンパイラで使う（検証済み：frog.ly → SVG/MIDI 生成成功、SharedArrayBuffer 不要）
- 変換数値は試作 hum2score の実績値（steering/tech.md が正本）
- 公開は GitHub Pages 等の静的ホスティング。提出URLはそのURLを使う
