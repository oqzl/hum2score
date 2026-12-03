# バグ修正確認: 2回目以降の録音で停止ボタンが押せる

## 原因

**`btnStop.disabled` が停止完了時に `false` に戻されていなかった**

停止ボタンをクリックすると `btnStop.disabled = true` になりますが、`onRecordingComplete()` で `hidden = true` にするだけで `disabled` を `false` に戻していませんでした。そのため、次回録音時に `hidden = false` になっても `disabled = true` のまま残り、押せなくなっていました。

## 修正内容

`onRecordingComplete()` に以下を追加:

```javascript
btnStop.disabled = false;  // 次回録音のために戻す
```

停止エラー時にも同様に戻すよう `catch` ブロックに追加。

## 状態遷移表（修正後）

| 状態 | btnRecord | btnStop | 説明 |
|------|-----------|---------|------|
| ① 未録音 | enabled, visible | disabled*, hidden | *初期は disabled でも問題ないが hidden で見えない |
| ② 録音開始 | disabled, hidden | enabled, visible | 録音中、停止ボタンが押せる |
| ③ 停止クリック | hidden | disabled, visible | 停止処理中（短時間） |
| ④ 停止完了 | enabled, visible | **enabled**, hidden | **次回録音用に enabled に戻す** |

## 手動確認手順

```bash
cd /Users/oqzl/git/hum2score
python3 -m http.server 8080
```

`http://localhost:8080/` を開いて以下を実行:

### 再現テスト: 録音→停止→録音→停止（2周）

1. 「録音を開始」をクリック → マイク許可
2. 以下を確認:
   - [ ] 「録音を開始」が消える
   - [ ] 「停止」ボタンが表示される
   - [ ] 「停止」ボタンが押せる（disabled でない）
   
3. 「停止」をクリック
4. 以下を確認:
   - [ ] 「録音完了」と表示される
   - [ ] 「録音を開始」ボタンが再度表示される
   - [ ] 「停止」ボタンが消える
   
5. **もう一度「録音を開始」をクリック**
6. 以下を確認（★バグ修正確認箇所）:
   - [ ] 「録音を開始」が消える
   - [ ] 「停止」ボタンが表示される
   - [ ] **「停止」ボタンが押せる（disabled でない）** ★ここが修正ポイント
   
7. 「停止」をクリック
8. 以下を確認:
   - [ ] 「録音完了」と表示される
   - [ ] 「録音を開始」ボタンが再度表示される

### 合格条件

上記すべての項目が Yes、特に手順 6 で「停止」ボタンが押せること。

## ブラウザコンソールでの確認

```javascript
// 1回目の録音→停止後
console.log('btnStop.disabled:', document.getElementById('btn-stop').disabled); // false
console.log('btnStop.hidden:', document.getElementById('btn-stop').hidden);     // true

// 2回目の録音開始後
document.getElementById('btn-record').click();
setTimeout(() => {
  console.log('2回目: btnStop.disabled:', document.getElementById('btn-stop').disabled); // false
  console.log('2回目: btnStop.hidden:', document.getElementById('btn-stop').hidden);     // false
}, 100);
```

## 修正前の動作（バグ再現）

- 1回目: 録音→停止 → ✅ 正常
- 2回目: 録音を開始 → 停止ボタンが表示されるが `disabled = true` のまま → ❌ 押せない

## 修正後の動作

- 1回目: 録音→停止 → ✅ 正常、`btnStop.disabled = false` に戻される
- 2回目: 録音を開始 → 停止ボタンが `disabled = false` で表示される → ✅ 押せる
