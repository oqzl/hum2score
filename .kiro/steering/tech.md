# Hum2Score Lite — 技術構成と規約

## 構成

- 単一ページの静的 Web アプリ（HTML/CSS/JS、ビルド工程なし or 最小）。全処理ブラウザ内
- 外部ライブラリは LilyPond WASM（@sightread/lilypond-wasm）のみ。それ以外は標準 Web API で書く
- モジュール分割：recorder / pitch / notes / quantize / lilypond / midi / player / pipeline（変換の一本道。純粋関数）/ debug（デバッグ表示の整形。純粋関数。観測だけで変換には影響しない）/ main（UI 配線）。いずれも `js/` に置く（index.html と style.css はルート。index.html が `js/main.js` を読み込む）
  - 変換の中核（pitch 以降）は DOM に触らない純粋関数にし、単体テスト可能にする

## 変換パイプライン（試作 hum2score の実績値が正本）

1. 録音：getUserMedia + AudioContext。解析用に 22050Hz モノラルへリサンプル
2. f0 抽出：フレーム長 2048、ホップ 256（≒11.6ms）。自己相関ベース、対象域 C2–C7（65.4–2093Hz）。無声判定つき
3. 平滑化：MIDI ノート化して中央値フィルタ（サイズ5）
4. 音符化：80ms 未満の音は長い方の隣へ吸収。同じ音に挟まれた 90ms 以下の無声は瞬断として埋める
5. 量子化：16分音符グリッド（4/4）。先頭の位相は最初の音の開始に合わせる。末尾の休符は落とす。BPM は手動指定（既定120、自動推定はしない）
6. 記譜：LilyPond `\version "2.26.0"`、`\relative c'` 表記、原則シャープ表記、小節境界ではタイで分割。最後の小節は残りを休符で埋める（試作 to_lilypond と同じ）

## データ形式

- 中間形式は notes.json：{ bpm, notes: [{ note, start_u, dur_u }] }（start_u・dur_u は16分単位、note は MIDI ノート番号）
- **休符は note: -1 の項目で表す**（例：`{ "note": -1, "start_u": 4, "dur_u": 4 }`）。-1 以外の負の値は不正で、生成側は例外にする。項目は start_u の昇順で重ならない
  - quantize は音符の間の休符を -1 の項目として出し、末尾の休符は出さない（先頭の休符は位相合わせで 0 から始まるため出ない）
  - .ly 生成は -1 の項目を休符（`r`）として書く。MIDI 生成は -1 の項目を読み飛ばす（時間だけ進める）
  - 音符が 1 つも無い（休符だけの）notes は不正で、生成側は例外にする
- .ly / MIDI / 再生はすべて notes.json から生成する。生成側を直すときは中間形式を変えない

## LilyPond WASM の使い方（検証済み）

- パッケージ：@sightread/lilypond-wasm。createReusableCompiler で再利用し、毎回新規生成しない（描画が数倍遅くなる）
- SharedArrayBuffer / cross-origin isolation は不要
- 初回ロードは重い（エンジン約30MB、preload 約1.1秒＋描画は温かい状態で約1.5〜3.5秒）。描画中は進捗表示を出す

## テスト

- 合成信号での往復テストを正とする：既知の旋律（サイン波合成）→音名列と音価列が期待と一致すること
- 純粋関数（音符化・量子化・.ly生成・MIDI生成）は入出力の固定ケースでテストする
- 実録音は崩れ方の確認用で、合否判定に使わない
