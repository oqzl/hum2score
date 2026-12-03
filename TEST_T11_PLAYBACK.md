# T11 再生機能テスト手順

## 実装内容

- **player.js**: MIDI バイト列を html-midi-player にセットして再生する `playMidi(midiBytes)` 関数
- **index.html**: html-midi-player の CDN スクリプトと `<midi-player>` 要素を追加
- **main.js**: 「再生」ボタンで `player.playMidi(currentMidiBytes)` を呼ぶ

## 受け入れ条件

「サンプル旋律が正しい音高・長さで鳴る」

## 手動確認手順

1. サーバ起動:
   ```bash
   cd /Users/oqzl/git/hum2score
   python3 -m http.server 8080
   ```

2. ブラウザで `http://localhost:8080/` を開く

3. 「サンプル旋律（かえるのうた）で試す」ボタンをクリック

4. 楽譜が表示されたら「再生」ボタンをクリック

5. 以下を確認:
   - [ ] セクション4 に `<midi-player>` コンポーネントが表示される
   - [ ] 再生ボタンを押すと MIDI が自動再生される
   - [ ] 7 音（ド・レ・ミ・ファ・ミ・レ・ド）が正しい音高で鳴る
   - [ ] 最初の 6 音が四分音符、最後の音が二分音符の長さで鳴る
   - [ ] テンポが 120 BPM 相当（四分音符 = 0.5 秒）
   - [ ] ブラウザコンソールにエラーが出ていない

6. 合格条件: 上記 6 項目すべてが Yes

## トラブルシューティング

### 再生ボタンが押せない（disabled のまま）

- サンプルボタンを押したか確認
- コンソールで `window.currentMidiBytes` を確認（Uint8Array が入っているべき）

### MIDI プレイヤーが表示されない

- コンソールで `document.getElementById('midi-player')` が null でないか確認
- html-midi-player の CDN スクリプトが読み込まれているか確認（Network タブ）

### 音が鳴らない

- ブラウザの音量がミュートでないか確認
- html-midi-player の soundfont が読み込まれているか（Network タブで magentadata へのリクエスト確認）
- コンソールに Web Audio API エラーが出ていないか確認

### 音高が正しくない

- コンソールで `window.SAMPLE_NOTES` を確認 → [60,62,64,65,64,62,60] = C4,D4,E4,F4,E4,D4,C4
- WASM が生成した MIDI の中身確認（開発者ツール → Application → Blob URL）

## 期待される再生内容

- 音列: C4(ド)→ D4(レ)→ E4(ミ)→ F4(ファ)→ E4(ミ)→ D4(レ)→ C4(ド)
- リズム: ♩♩♩♩♩♩𝅗𝅥 (四分×6 + 二分×1)
- 長さ: 約 3.5 秒（120 BPM で 7 拍分）
