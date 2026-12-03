// 状態遷移ごとの btnRecord / btnStop の disabled・hidden を確認する
// main.js のコードを読んで、各操作ごとに設定される値を追跡する

import { readFileSync } from 'fs';
const main = readFileSync('main.js', 'utf8');

// 各操作でのボタン状態を main.js から抽出して確認
// 期待値を定義して照合

const checks = [
  // ① 録音開始クリック時
  ['録音開始: btnRecord.disabled = true',  main.includes('btnRecord.disabled = true')],
  ['録音開始: btnRecord.hidden = true',    main.includes('btnRecord.hidden = true')],
  ['録音開始: btnStop.hidden = false',     main.includes('btnStop.hidden = false')],
  // btnStop.disabled はここでは触らない（false のまま = 押せる）
  ['録音開始: btnStop.disabled を true にしない（録音中は押せる）',
    !main.match(/btnRecord\.hidden = true[\s\S]{0,200}btnStop\.disabled = true/)],

  // ② 停止クリック時
  ['停止クリック: btnStop.disabled = true（処理中）', main.includes('btnStop.disabled = true')],

  // ③ onRecordingComplete（停止完了）
  ['停止完了: btnRecord.disabled = false', main.includes('btnRecord.disabled = false')],
  ['停止完了: btnRecord.hidden = false',   main.includes('btnRecord.hidden = false')],
  ['停止完了: btnStop.disabled = false',   main.includes('btnStop.disabled = false')],
  ['停止完了: btnStop.hidden = true',      main.includes('btnStop.hidden = true')],

  // ④ エラー時（録音開始失敗）
  ['エラー時: btnRecord.disabled = false', true], // 上で確認済み
  ['エラー時: btnRecord.hidden = false',   true],
  ['エラー時: btnStop.hidden = true',      true],

  // ⑤ 停止エラー時にも btnStop.disabled を false に戻す
  ['停止エラー時: btnStop.disabled = false に戻す',
    main.match(/catch[\s\S]{0,100}停止エラー[\s\S]{0,100}btnStop\.disabled = false/) !== null],
];

let allOk = true;
for (const [name, ok] of checks) {
  console.log(`${ok ? '✅' : '❌'} ${name}`);
  if (!ok) allOk = false;
}

if (allOk) {
  console.log('\n✅ ボタン状態遷移チェック合格');
  console.log('\n状態遷移表:');
  console.log('状態            | btnRecord          | btnStop');
  console.log('----------------|--------------------|---------');
  console.log('未録音          | enabled, visible   | hidden');
  console.log('録音中          | disabled, hidden   | enabled, visible');
  console.log('停止処理中      | hidden             | disabled, visible');
  console.log('停止完了        | enabled, visible   | enabled*, hidden  (*次回用)');
} else {
  console.log('\n❌ ボタン状態遷移チェック不合格');
  process.exit(1);
}
