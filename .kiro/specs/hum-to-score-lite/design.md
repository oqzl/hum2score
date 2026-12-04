# Design — hum-to-score-lite

## 画面（単一ページ、上から順に）

1. タイトルと録音ボタン（録音中は経過秒数と停止ボタン）
2. 録音の再生ボタン、BPM 入力（既定120）
3. 「楽譜にする」ボタンと進捗表示
4. 楽譜 SVG の表示領域
5. 再生ボタン、.ly / MIDI ダウンロードボタン
6. サンプル旋律（かえるのうた）で試すボタン — 常時表示

説明文は画面に常設しない。補足は必要な場面の状態表示だけにする。

## モジュールと責務

（いずれも `js/` に置く。index.html と style.css はルート）

| モジュール | 責務 | 入力 → 出力 |
|---|---|---|
| recorder.js | 録音とリサンプル | マイク → Float32Array(22050Hz) |
| pitch.js | f0 抽出 | 波形 → フレーム列 {time, freq or null} |
| notes.js | 平滑化と音符化 | フレーム列 → 音符列 {midi, startSec, durSec} |
| quantize.js | 量子化 | 音符列＋bpm → notes.json |
| lilypond.js | .ly 生成と WASM 描画 | notes.json → .ly 文字列 → SVG |
| midi.js | MIDI 生成 | notes.json → Uint8Array |
| player.js | 再生 | notes.json → WebAudio 再生 |
| main.js | UI 配線と状態管理 | — |

## 状態管理

- アプリの状態は「未録音／録音あり／変換中／表示中／エラー」の5つだけ
- 録音データとフレーム列は変換後も保持し、BPM 変更時は quantize 以降だけ再実行する

## エラー設計

- マイク不許可：サンプル誘導を表示
- 無音・音程なし：録音を保持したまま再試行を促す
- WASM 読み込み失敗：.ly のダウンロードだけでも使える状態にする（部分的な無効化で全体を守る）
