# Hum2Score Lite

鼻歌を録音すると楽譜の下書き（SVG）が出る、単一ページの Web アプリ。
全処理をブラウザ内で行う（サーバなし、静的ホスティングで公開）。

## 使い方

1. [公開URL](https://oqzl.github.io/hum2score/) を開く（GitHub Pages）
2. 「録音を開始」ボタンを押してマイクに鼻歌を歌う（最大15秒）
3. 「楽譜にする」ボタンを押すと楽譜（SVG）が表示される
4. BPM を変えると音価だけが再計算される
5. `.ly` ファイルや MIDI ファイルをダウンロードして利用できる

マイクが使えない場合は「サンプル旋律（かえるのうた）で試す」で動作確認できる。

## 技術スタック

- HTML / CSS / JavaScript（バンドルなし、静的ファイルのみ）
- LilyPond WASM（[@sightread/lilypond-wasm](https://github.com/sightread/lilypond-wasm)）: ブラウザ内で楽譜 SVG を描画
- WebAudio API: 録音・リサンプル・再生
- GitHub Pages: 静的ホスティング

## 変換パイプライン

```
マイク録音（22050Hz モノラル）
  → 自己相関 f0 検出（フレーム長2048, ホップ256）
  → MIDI 化 + 中央値フィルタ（サイズ5）
  → 音符化（80ms 吸収, 90ms 隙間埋め）
  → 量子化（16分グリッド, BPM 手動指定）
  → LilyPond .ly 生成
  → WASM で SVG / MIDI 描画
```

## Kiro での開発方法

このプロジェクトは [Kiro IDE](https://kiro.dev) の spec 機能を使って実装した。

1. Kiro IDE でリポジトリを開く
2. `.kiro/specs/hum-to-score-lite/tasks.md` のタスクを **1回に1つだけ** 実行する
3. 各タスクの受け入れ条件を満たしてから次へ進む

spec には要件（`requirements.md`）・設計（`design.md`）・タスク（`tasks.md`）が含まれており、
Kiro がタスク定義を読んで実装を進める。

## ディレクトリ構成

```
hum2score/
├── index.html        # エントリーポイント（公開時もルートに置く）
├── style.css         # スタイル
├── js/               # 画面と変換のモジュール（index.html が js/main.js を読み込む）
│   ├── main.js       # UI 配線と状態管理
│   ├── pipeline.js   # 変換の一本道（音符化 → 量子化 → .ly / MIDI）。純粋関数
│   ├── recorder.js   # 録音・リサンプル
│   ├── pitch.js      # f0 検出（自己相関）
│   ├── notes.js      # 平滑化・音符化
│   ├── quantize.js   # 量子化
│   ├── lilypond.js   # .ly 生成・WASM 描画
│   ├── midi.js       # MIDI 生成
│   ├── player.js     # MIDI 再生（html-midi-player）
│   └── debug.js      # デバッグ表示の整形（画面下部の「デバッグ」。観測だけで、変換には影響しない）
├── vendor/
│   └── lilypond-wasm/ # @sightread/lilypond-wasm（ローカルコピー）
├── tests/            # 単体テストと LilyPond での照合（node tests/<名前>.test.mjs）
├── reference/        # 試作 hum2score.py（量子化・.ly 生成の参照実装）
├── docs/
│   └── archive/      # 初期の手動テスト手順など（現状とは異なる）
├── tools/
│   └── wasm-harness/ # LilyPond WASM の検証用ハーネス（手元用）
└── .kiro/
    ├── specs/hum-to-score-lite/   # 要件・設計・タスク定義
    └── steering/                  # 技術規約
```

## 実装の進捗

| タスク | 内容 | 状態 |
|--------|------|------|
| T1 | プロジェクト土台 | ✅ |
| T2 | サンプル旋律データ | 🔲 |
| T3 | 録音 | 🔲 |
| T4 | マイク不許可時の処理 | 🔲 |
| T5 | ピッチ検出 | 🔲 |
| T6 | 平滑化 | 🔲 |
| T7 | 音符化 | 🔲 |
| T8 | 量子化 | 🔲 |
| T9 | .ly 生成 | 🔲 |
| T10 | MIDI 生成 | 🔲 |
| T11 | 再生 | 🔲 |
| T12 | LilyPond WASM 組み込み | 🔲 |
| T13 | 本配線 | 🔲 |
| T14 | 出力と失敗時の処理 | 🔲 |
| T15 | テスト hooks | 🔲 |
| T16 | README と公開 | 🔲 |
