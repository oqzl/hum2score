/**
 * lilypond.js generateLilypond（T9）のスナップショットテスト
 * 本物の lilypond.js モジュールを import して、ケースごとに期待する .ly 文字列と照合する。
 * 実行: node tests/lilypond.test.mjs
 *
 * 本物の LilyPond エンジンで音の高さと長さを確かめるテストは tests/lilypond-engine.test.mjs。
 */
import { generateLilypond } from '../js/lilypond.js';
import { CASES, INVALID, lyOf, seq } from './lilypond-cases.mjs';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

// ── サンプル旋律(かえるのうた): 期待する .ly 全体をそのまま書いたスナップショット ──
{
  const sample = {
    bpm: 120,
    notes: [
      { note: 60, start_u: 0, dur_u: 4 },
      { note: 62, start_u: 4, dur_u: 4 },
      { note: 64, start_u: 8, dur_u: 4 },
      { note: 65, start_u: 12, dur_u: 4 },
      { note: 64, start_u: 16, dur_u: 4 },
      { note: 62, start_u: 20, dur_u: 4 },
      { note: 60, start_u: 24, dur_u: 8 },
    ],
  };
  const expected = [
    '\\version "2.26.0"',
    '\\header {',
    '  title = "Hum2Score"',
    '}',
    '\\score {',
    "  \\new Staff \\relative c' {",
    '    \\tempo 4 = 120',
    '    \\time 4/4',
    '    c4 d4 e4 f4 |',
    '    e4 d4 c2 |',
    '  }',
    '  \\layout { }',
    '  \\midi { }',
    '}',
    '',
  ].join('\n');
  const got = generateLilypond(sample);
  check('サンプル旋律(かえるのうた): .ly 全体が期待文字列と一致', got === expected);
  if (got !== expected) console.log('--- 実際の出力 ---\n' + got + '--- 期待 ---\n' + expected);
}

// ── 休符を note: -1 で表した入力: .ly 全体をそのまま書いたスナップショット ──
{
  const input = {
    bpm: 120,
    notes: [
      { note: 60, start_u: 0, dur_u: 4 },
      { note: -1, start_u: 4, dur_u: 4 },
      { note: 62, start_u: 8, dur_u: 4 },
    ],
  };
  // 音符 3 つで 12 単位。最後の小節の残り 4 単位は休符(r4)で埋まる
  const expected = [
    '\\version "2.26.0"',
    '\\header {',
    '  title = "Hum2Score"',
    '}',
    '\\score {',
    "  \\new Staff \\relative c' {",
    '    \\tempo 4 = 120',
    '    \\time 4/4',
    '    c4 r4 d4 r4 |',
    '  }',
    '  \\layout { }',
    '  \\midi { }',
    '}',
    '',
  ].join('\n');
  const got = generateLilypond(input);
  check('休符(note: -1): [60,0,4] [-1,4,4] [62,8,4] → c4 r4 d4 r4 | (.ly 全体が一致)', got === expected);
  if (got !== expected) console.log('--- 実際の出力 ---\n' + got + '--- 期待 ---\n' + expected);

  // 項目の間の隙間で書いた同じ旋律と、まったく同じ .ly になる
  const gap = { bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: 4 }, { note: 62, start_u: 8, dur_u: 4 }] };
  check('休符(-1)の項目と、隙間で表した同じ旋律は、同じ .ly になる', generateLilypond(gap) === got);
}

// ── ケースごとの照合 ──
for (const c of CASES) {
  const expected = lyOf(c.lines, c.bpm ?? 120);
  let got;
  try {
    got = generateLilypond(c.notes);
  } catch (e) {
    check(c.name, false, `例外: ${e.message}`);
    continue;
  }
  const ok = got === expected;
  check(c.name, ok, ok ? `→ ${c.lines.join(' / ')}` : '');
  if (!ok) console.log('--- 実際の音符部分 ---\n' + got.split('\n').slice(8, -5).join('\n') + '\n--- 期待 ---\n' + c.lines.join('\n'));
}

// ── 生成できない入力は、黙って直さず理由付きで例外 ──
for (const c of INVALID) {
  let message = null;
  try { generateLilypond(c.input); } catch (e) { message = e.message; }
  check(`不正な入力: ${c.name} → 例外`, message !== null && c.message.test(message), message ?? '(例外なし。何かを返してしまった)');
}

// ── 入力を変更しない・同じ入力なら同じ出力 ──
{
  const input = seq([[60, 12], [67, 8], [null, 5], [62, 7]]);
  const copy = JSON.parse(JSON.stringify(input));
  const a = generateLilypond(input);
  const b = generateLilypond(input);
  check('入力を変更しない', JSON.stringify(input) === JSON.stringify(copy));
  check('同じ入力なら同じ出力', a === b);
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
