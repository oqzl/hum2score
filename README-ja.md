# Hum2Score Lite

English: [README.md](README.md)

鼻歌を録音すると楽譜の下書き（SVG）が出る、単一ページの Web アプリ。
変換の全処理をブラウザ内で行う（サーバなし、静的ホスティングで公開）。

## 使い方

1. [公開URL](https://oqzl.github.io/hum2score/) を開く（GitHub Pages）。表示は英語が既定で、右上の「日本語」で切り替えられる
2. 「1. 録音する」の「録音を開始」を押してマイクに鼻歌を歌う（最大60秒）。録音中はマイク入力の波形が出る
3. 「2. 楽譜にする」の「楽譜にする」を押すと、楽譜（SVG）が表示される
4. BPM を変えると音価だけが再計算される。基準ピッチ A4（415〜450 Hz）を変えると音名の判定がやり直される
5. 「3. 再生とダウンロード」で再生したり、`.ly` ファイルや MIDI ファイルをダウンロードしたりできる

マイクが使えない場合は「サンプルを試す（かえるのうた）」（英語表示では「Try the sample melody (Kaeru no Uta)」）で動作確認できる。鼻歌で録った「かえるのうた」の WAV（24秒）をマイクの録音の代わりに読み込み、録音と同じ経路で解析・楽譜表示まで通す。BPM 欄はこの録音のテンポ（80）になり、「録音を再生」でサンプルの音を聞ける。

### 既知の制限

- iOS では楽譜の表示（LilyPond WASM の描画）が動かない（サンプル旋律でも失敗する。デスクトップ Chrome では動く）。iOS でも録音・変換・`.ly` と MIDI のダウンロードは使える
- 再生は CDN（jsDelivr）とサウンドフォント（storage.googleapis.com）に依存する。届かないときは再生だけが使えない

## 技術スタック

- HTML / CSS / JavaScript（バンドルなし、静的ファイルのみ）
- LilyPond WASM（[@sightread/lilypond-wasm](https://github.com/sightread/lilypond-wasm)、`vendor/` にローカルコピー）: ブラウザ内で楽譜 SVG を描画
- [html-midi-player](https://github.com/cifkao/html-midi-player)（Tone.js・Magenta.js とあわせて jsDelivr の CDN から読む）とサウンドフォント SGM+: MIDI の再生
- WebAudio API / MediaRecorder: 録音・リサンプル・録音中の波形
- GitHub Pages: 静的ホスティング

## 変換パイプライン

```
マイク録音（最大60秒）またはサンプルの WAV → 22050Hz モノラルへリサンプル
  → 解析用に 1200Hz の低域通過フィルタ
  → YIN で f0 検出（C2–C6、フレーム長2048、ホップ256）
  → 基準ピッチ A4 で MIDI 化 + 中央値フィルタ（サイズ5）
  → 音符化（80ms 未満は吸収、90ms 以下の隙間は埋める）
  → 滑り寄せ（半音違いの短い滑り込みを、次の長い音にまとめる）
  → 量子化（16分グリッド、先頭の位相合わせ、±1ユニットの揺れ補正、unit/2 未満の隙間は直前の音に繋ぐ、BPM 手動指定）
  → notes.json（休符は note: -1）
  → LilyPond .ly 生成（\relative c'、小節境界はタイ、最後の小節は休符で埋める）
  → WASM で SVG 描画 ／ notes.json から MIDI を作って再生・ダウンロード
```

詳しい規則は `.kiro/steering/tech.md`。量子化と .ly 生成は試作 `reference/hum2score.py` を正としている。

## Kiro での開発方法

このプロジェクトは [Kiro IDE](https://kiro.dev) の spec 機能を使って実装した。

1. Kiro IDE でリポジトリを開く
2. `.kiro/specs/hum-to-score-lite/tasks.md` のタスクを **1回に1つだけ** 実行する
3. 各タスクの受け入れ条件を満たしてから次へ進む

spec には要件（`requirements.md`）・設計（`design.md`）・タスク（`tasks.md`）が含まれており、
Kiro がタスク定義を読んで実装を進める。技術規約とプロダクトの範囲は `.kiro/steering/` にある。

## テスト

- `npm test`: 単体テスト（`tests/*.test.mjs`）、実際の LilyPond WASM での照合、量子化の参照実装との照合（uv と Python が要る。無ければ SKIP と表示される）を 1 コマンドで回す
- ブラウザでの通しテスト（puppeteer-core、リポジトリ外の `/tmp/e2e/` にある手元用）: リポジトリのルートで `python3 -m http.server 8896` を起動し、`UI_LANG=en node /tmp/e2e/<名前>.mjs`（`UI_LANG=ja` も）で実行する

## ディレクトリ構成

```
hum2score/
├── index.html        # エントリーポイント（公開時もルートに置く）
├── style.css         # スタイル（広い画面は 2 カラム、狭い画面は 1 カラム）
├── assets/
│   └── kaeru.wav     # サンプル旋律（鼻歌の「かえるのうた」、24秒、22050Hz モノラル 16bit）
├── js/               # 画面と変換のモジュール（index.html が js/main.js を読み込む）
│   ├── main.js       # UI 配線と状態管理
│   ├── pipeline.js   # 変換の一本道（音符化 → 量子化 → .ly / MIDI）。純粋関数
│   ├── recorder.js   # 録音・リサンプル・録音中の波形
│   ├── pitch.js      # f0 検出（YIN）
│   ├── notes.js      # 平滑化・音符化・滑り寄せ
│   ├── quantize.js   # 量子化（reference/hum2score.py の移植）
│   ├── lilypond.js   # .ly 生成・WASM 描画
│   ├── midi.js       # MIDI 生成
│   ├── player.js     # MIDI 再生（html-midi-player）
│   ├── debug.js      # デバッグ表示の整形と録音の WAV 書き出し（観測だけで、変換には影響しない）
│   └── i18n.js       # 画面の文字列（英語／日本語）
├── vendor/
│   └── lilypond-wasm/ # @sightread/lilypond-wasm（ローカルコピー）
├── tests/            # 単体テストと LilyPond での照合（npm test で全部回る）
│   └── legacy/       # 比較用に残した旧ピッチ検出（自己相関）。本体からは使わない
├── reference/        # 試作 hum2score.py（量子化・.ly 生成の参照実装）
├── docs/
│   └── archive/      # 初期の手動テスト手順など（現状とは異なる。どこからも参照していない）
├── tools/
│   └── wasm-harness/ # LilyPond WASM の検証用ハーネス（手元用。pkg は vendor へのリンクで .gitignore 済み）
└── .kiro/
    ├── specs/hum-to-score-lite/   # 要件・設計・タスク定義
    └── steering/                  # 技術規約・プロダクトの範囲
```

## 実装の進捗

| タスク | 内容 | 状態 |
|--------|------|------|
| T1 | プロジェクト土台 | ✅ |
| T2 | サンプル旋律データ（T22 で鼻歌の WAV に置き換え） | ✅ |
| T3 | 録音 | ✅ |
| T4 | マイク不許可時の処理 | ✅ |
| T5 | ピッチ検出（のちに YIN へ置き換え） | ✅ |
| T6 | 平滑化 | ✅ |
| T7 | 音符化 | ✅ |
| T8 | 量子化 | ✅ |
| T9 | .ly 生成 | ✅ |
| T10 | MIDI 生成 | ✅ |
| T11 | 再生（html-midi-player） | ✅ |
| T12 | LilyPond WASM 組み込み | ✅ |
| T13 | 本配線 | ✅ |
| T14 | 出力と失敗時の処理 | ✅ |
| T17 | デバッグ表示 | ✅ |
| T18 | ピッチ検出の YIN 化・録音の WAV ダウンロード | ✅ |
| T19 | UI 修正（波形・再生・言語切り替え・エラー文・楽譜枠・描画の再試行・レスポンシブ） | ✅ |
| T20 | 滑り寄せ（スライド吸収） | ✅ |
| T21 | 前段の改善（検出上限 C6、録音の音声処理オフ、低域通過フィルタ、短い隙間の扱い） | ✅ |
| T22 | サンプル旋律を鼻歌の「かえるのうた」の WAV に置き換え（録音として扱う）、マイク録音の上限を60秒に | ✅ |
| T15 | テスト hooks | 🔲 未着手 |
| T16 | README と公開 | 🟡 README と公開は済み。公開URLでの録音→楽譜表示の通しは未確認、iOS は楽譜表示が動かない |

## ライセンス

MIT（`LICENSE`）
