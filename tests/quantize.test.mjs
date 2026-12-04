/**
 * quantize.js（T8 量子化）のテスト
 *
 * 中心は「参照実装 reference/hum2score.py の quantize に同じ区間(segments)を渡した結果と、
 * quantize.js の出力が一致する」こと。参照の出力は tests/fixtures/quantize-reference.json（ゴールデン）に
 * 入力と一緒に入れてあり、このテストは Node だけで動く。
 * 手書きの 38 ケース（かえるのうた、位相、±1 の揺れ、休符、末尾の無音、重なり、丸めなど）と、
 * 乱数の 250 ケースを使う。
 *
 * 実行: node tests/quantize.test.mjs
 *       node tests/quantize.test.mjs --live   参照実装を今実行し直して、ゴールデンが古くないことも確かめる(uv と Python が要る)
 */
import { quantize, quantizeSegments } from '../js/quantize.js';
import { generateLilypond } from '../js/lilypond.js';
import { generateMIDI } from '../js/midi.js';
import { detectPitch } from '../js/pitch.js';
import { smoothPitch, notesFromFrames } from '../js/notes.js';
import { parseMidi } from './midi-util.mjs';
import { buildInputs, HAND_CASE_COUNT } from './quantize-cases.mjs';
import { GOLDEN_PATH, runReference } from './quantize-fixture.mjs';
import { readFileSync } from 'node:fs';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}
const J = (x) => JSON.stringify(x);
const fmt = (notes) => notes.map(n => `${n.note === -1 ? 'r' : n.note}[${n.start_u}+${n.dur_u}]`).join(' ') || '(空)';

const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8'));

// ── A. ゴールデンの整合 ─────────────────────────────
{
  const inputs = buildInputs();
  const same = inputs.length === golden.length &&
    inputs.every((c, i) => J({ name: c.name, bpm: c.bpm, segments: c.segments }) === J({ name: golden[i].name, bpm: golden[i].bpm, segments: golden[i].segments }));
  check(`ゴールデンの入力が、入力ケース(quantize-cases.mjs)と一致している(${golden.length} ケース)`, same,
    same ? '' : 'ゴールデンが古い: node tests/quantize-fixture.mjs で作り直してください');
}
if (process.argv.includes('--live')) {
  const expected = runReference(golden.map(({ name, bpm, segments }) => ({ name, bpm, segments })));
  const stale = golden.filter((c, i) => J(c.expected) !== J(expected[i]));
  check('--live: 参照実装を今実行した結果が、ゴールデンの期待値と一致している', stale.length === 0,
    stale.length ? `${stale.length} ケースが食い違い: ${stale.slice(0, 3).map(c => c.name).join(' | ')}` : `${golden.length} ケース`);
}

// ── B. 手書きケース: 参照の quantize と同じ出力になる ──────────
for (const c of golden.slice(0, HAND_CASE_COUNT)) {
  const got = quantizeSegments(c.segments, c.bpm);
  const ok = J(got) === J(c.expected);
  check(c.name, ok, ok ? `→ ${fmt(got)}` : `参照 ${fmt(c.expected)} / quantize.js ${fmt(got)}`);
}

// ── C. 乱数ケース ───────────────────────────────────
{
  const rand = golden.slice(HAND_CASE_COUNT);
  const ng = rand.filter(c => J(quantizeSegments(c.segments, c.bpm)) !== J(c.expected));
  check(`乱数 ${rand.length} ケース(bpm 50〜200、休符・重なり・隙間・長さ 0 を含む)が参照と一致`, ng.length === 0,
    ng.length ? `${ng.length} 件不一致: ${ng.slice(0, 3).map(c => c.name).join(' | ')}` : '');
}

// ── D. 出力が tech.md の notes.json の定義を満たす(全 288 ケース) ──
{
  const outs = golden.map(c => ({ name: c.name, out: quantizeSegments(c.segments, c.bpm) }));
  const bad = (pred) => outs.filter(({ out }) => !pred(out)).map(o => o.name);
  const report = (label, names) => check(`出力の性質: ${label}`, names.length === 0, names.length ? `${names.length} 件違反: ${names.slice(0, 2).join(' | ')}` : `${outs.length} ケース`);

  report('note は 0 以上の整数か、休符の -1', bad(o => o.every(n => Number.isInteger(n.note) && (n.note >= 0 || n.note === -1))));
  report('start_u は 0 以上、dur_u は 1 以上の整数', bad(o => o.every(n => Number.isInteger(n.start_u) && n.start_u >= 0 && Number.isInteger(n.dur_u) && n.dur_u >= 1)));
  report('開始の昇順で、前の音と重ならない', bad(o => o.every((n, i) => i === 0 || n.start_u >= o[i - 1].start_u + o[i - 1].dur_u)));
  report('末尾の休符を含まない', bad(o => o.length === 0 || o[o.length - 1].note !== -1));
  report('先頭の位相が合っている(最初の項目が start_u = 0 の音)', bad(o => o.length === 0 || (o[0].start_u === 0 && o[0].note !== -1)));
}

// ── E. 参照を見ずに、処理の定義から手で導いた期待値 ──────────
function expectSegs(name, bpm, rows, expected) {
  const got = quantizeSegments(rows.map(([note, start, end]) => ({ note, start, end })), bpm);
  const want = expected.map(([note, start_u, dur_u]) => ({ note, start_u, dur_u }));
  check(`手計算: ${name}`, J(got) === J(want), J(got) === J(want) ? `→ ${fmt(got)}` : `期待 ${fmt(want)} / 結果 ${fmt(got)}`);
}
expectSegs('かえるのうた(拍ちょうど)', 120,
  [[60, 0, 0.5], [62, 0.5, 1.0], [64, 1.0, 1.5], [65, 1.5, 2.0], [64, 2.0, 2.5], [62, 2.5, 3.0], [60, 3.0, 4.0]],
  [[60, 0, 4], [62, 4, 4], [64, 8, 4], [65, 12, 4], [64, 16, 4], [62, 20, 4], [60, 24, 8]]);
expectSegs('位相合わせ: 最初の音が 0.3 秒(2.4 → 2 ユニット)から → 先頭を 0 にずらす', 120,
  [[60, 0.3, 0.8], [62, 0.8, 1.3], [64, 1.3, 1.8]], [[60, 0, 4], [62, 4, 4], [64, 8, 4]]);
expectSegs('位相合わせ: 先頭の無音は捨てる', 120,
  [[-1, 0, 0.25], [60, 0.25, 0.75], [62, 0.75, 1.25]], [[60, 0, 4], [62, 4, 4]]);
expectSegs('±1 の揺れ: 長さ 3 と 5 の境界を +1 して 4 と 4', 120,
  [[60, 0, 0.4], [62, 0.4, 1.0]], [[60, 0, 4], [62, 4, 4]]);
expectSegs('±1 の揺れ: 長さ 5 と 3 の境界を -1 して 4 と 4', 120,
  [[60, 0, 0.6], [62, 0.6, 1.0]], [[60, 0, 4], [62, 4, 4]]);
expectSegs('休符は note: -1 の項目で出る', 120,
  [[60, 0, 0.5], [-1, 0.5, 1.0], [62, 1.0, 1.5]], [[60, 0, 4], [-1, 4, 4], [62, 8, 4]]);
expectSegs('末尾の長い無音は出さない', 120,
  [[60, 0, 0.5], [62, 0.5, 1.0], [-1, 1.0, 6.0]], [[60, 0, 4], [62, 4, 4]]);
expectSegs('同じ音が続くと 1 つに結合する', 120,
  [[60, 0, 0.5], [60, 0.5, 1.0], [62, 1.0, 1.5]], [[60, 0, 8], [62, 8, 4]]);
expectSegs('前の区間に完全に含まれる区間は捨てる', 120,
  [[60, 0, 1.0], [62, 0.2, 0.4], [64, 1.0, 1.5]], [[60, 0, 8], [64, 8, 4]]);
expectSegs('テンポ 60(1 ユニット = 0.25 秒)', 60,
  [[60, 0, 1.0], [62, 1.0, 2.0]], [[60, 0, 4], [62, 4, 4]]);
expectSegs('空の入力は空', 120, [], []);
expectSegs('休符だけの入力は空', 120, [[-1, 0, 2.0]], []);

// ── F. 入力の検査と、入力を変更しないこと ──────────────────
{
  const throwsWith = (name, fn, re) => {
    let message = null;
    try { fn(); } catch (e) { message = e.message; }
    check(`不正な入力: ${name} → 例外`, message !== null && re.test(message), message ?? '(例外なし)');
  };
  const seg = [{ note: 60, start: 0, end: 0.5 }];
  throwsWith('bpm が 0', () => quantizeSegments(seg, 0), /bpm/);
  throwsWith('bpm が負', () => quantizeSegments(seg, -120), /bpm/);
  throwsWith('bpm が NaN', () => quantizeSegments(seg, NaN), /bpm/);
  throwsWith('bpm が文字列', () => quantizeSegments(seg, '120'), /bpm/);
  throwsWith('start が NaN', () => quantizeSegments([{ note: 60, start: NaN, end: 1 }], 120), /start と end/);
  throwsWith('end が無限大', () => quantizeSegments([{ note: 60, start: 0, end: Infinity }], 120), /start と end/);
  throwsWith('note が -2', () => quantizeSegments([{ note: -2, start: 0, end: 1 }], 120), /1 番目の区間: note/);
  throwsWith('note が小数', () => quantizeSegments([{ note: 60.5, start: 0, end: 1 }], 120), /note/);
  throwsWith('segments が配列でない', () => quantizeSegments(null, 120), /配列/);

  const input = [{ note: 60, start: 0.3, end: 0.8 }, { note: -1, start: 0.8, end: 1.0 }, { note: 62, start: 1.0, end: 1.5 }];
  const copy = J(input);
  quantizeSegments(input, 120);
  check('入力の区間を変更しない', J(input) === copy);
}

// ── G. quantize(): notes.js の出力(音だけの音符列)から notes.json を作る入口 ──
{
  // かえるのうた。0.25 秒から始まる(位相合わせで 0 へ)。startSec は前の音の終わりと同じ(連続)
  const frog = [[60, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [64, 0.5], [62, 0.5], [60, 1.0]];
  let t = 0.25;
  const notes = frog.map(([midi, durSec]) => { const n = { midi, startSec: t, durSec }; t += durSec; return n; });
  const r = quantize(notes, 120);
  const want = [[60, 0, 4], [62, 4, 4], [64, 8, 4], [65, 12, 4], [64, 16, 4], [62, 20, 4], [60, 24, 8]].map(([note, start_u, dur_u]) => ({ note, start_u, dur_u }));
  check('quantize(): notes.json の形(bpm と notes)で、位相が合ってかえるのうたになる', r.bpm === 120 && J(r.notes) === J(want), fmt(r.notes));

  // 続いている音の境界に浮動小数点の誤差があっても、余計な休符を作らない
  const noisy = notes.map((n, i) => ({ ...n, startSec: n.startSec + (i % 2 ? 1e-12 : -1e-12) }));
  const rn = quantize(noisy, 120);
  check('quantize(): 境界の浮動小数点の誤差(1e-12 秒)で余計な休符を作らない', J(rn.notes) === J(want), fmt(rn.notes));

  // 音の間の空きは休符の項目(note: -1)になる
  const gap = quantize([{ midi: 60, startSec: 0, durSec: 0.5 }, { midi: 62, startSec: 1.0, durSec: 0.5 }], 120);
  check('quantize(): 音の間の空きが note: -1 の休符の項目になる', J(gap.notes) === J([{ note: 60, start_u: 0, dur_u: 4 }, { note: -1, start_u: 4, dur_u: 4 }, { note: 62, start_u: 8, dur_u: 4 }]), fmt(gap.notes));

  // 先頭の無音は、1 ユニット未満でも最初の音を削らない(参照の quantize を直接使うと削る)
  const lead = quantize([{ midi: 60, startSec: 0.03, durSec: 0.47 }, { midi: 62, startSec: 0.5, durSec: 0.5 }], 120);
  check('quantize(): 先頭に 1 ユニット未満の無音があっても、最初の音は 4 ユニットのまま', J(lead.notes) === J([{ note: 60, start_u: 0, dur_u: 4 }, { note: 62, start_u: 4, dur_u: 4 }]), fmt(lead.notes));

  check('quantize(): 音が無ければ notes は空配列で bpm は返る', J(quantize([], 90)) === J({ bpm: 90, notes: [] }));
  check('quantize(): 入力の音符列を変更しない', (() => { const c = J(notes); quantize(notes, 120); return J(notes) === c; })());

  const throwsOf = (fn) => { try { fn(); return false; } catch { return true; } };
  check('quantize(): bpm が 0 以下なら例外', throwsOf(() => quantize(notes, 0)) && throwsOf(() => quantize(notes, -1)));
  check('quantize(): startSec が NaN なら例外', throwsOf(() => quantize([{ midi: 60, startSec: NaN, durSec: 0.5 }], 120)));
  check('quantize(): midi が -1(休符の値)や負なら例外(音符列に休符を混ぜない)',
    throwsOf(() => quantize([{ midi: -1, startSec: 0, durSec: 0.5 }], 120)) && throwsOf(() => quantize([{ midi: -2, startSec: 0, durSec: 0.5 }], 120)));
  check('quantize(): midi が小数なら例外', throwsOf(() => quantize([{ midi: 60.5, startSec: 0, durSec: 0.5 }], 120)));

  // 末尾の無音(endSec): 最後の音の長さの調整に効く。出力には休符として出ない
  const odd = [{ midi: 60, startSec: 0, durSec: 0.5 }, { midi: 62, startSec: 0.5, durSec: 0.4 }]; // 2 つ目は 4〜7 ユニット(長さ 3)
  const withEnd = quantize(odd, 120, { endSec: 1.4 });
  const noEnd = quantize(odd, 120);
  check('quantize(): endSec があると、最後の奇数長の音から 1 ユニットを末尾の休符へ返す(長さ 3 → 2)。休符は出力しない',
    J(withEnd.notes) === J([{ note: 60, start_u: 0, dur_u: 4 }, { note: 62, start_u: 4, dur_u: 2 }]), fmt(withEnd.notes));
  check('quantize(): endSec が無ければ末尾に休符を補わない(最後の音は長さ 3 のまま)',
    J(noEnd.notes) === J([{ note: 60, start_u: 0, dur_u: 4 }, { note: 62, start_u: 4, dur_u: 3 }]), fmt(noEnd.notes));
  check('quantize(): endSec が最後の音の終わり以前なら無視する', J(quantize(odd, 120, { endSec: 0.5 }).notes) === J(noEnd.notes));
  check('quantize(): endSec が NaN なら例外', throwsOf(() => quantize(odd, 120, { endSec: NaN })));
}

// ── G2. quantize(): 音と音の隙間が unit/2 未満なら休符を作らず、直前の音に繋ぐ(参照実装からの意図的な逸脱) ──
{
  const q = (rows, bpm = 120, opts) => quantize(rows.map(([midi, startSec, durSec]) => ({ midi, startSec, durSec })), bpm, opts).notes;
  const ref = (segs, bpm = 120) => quantizeSegments(segs.map(([note, start, end]) => ({ note, start, end })), bpm); // 参照どおりの扱い(休符の区間あり)
  // BPM 120: unit = 0.125 秒、unit/2 = 0.0625 秒
  const joined = q([[60, 0, 0.5], [62, 0.55, 0.5]]);
  check('隙間 0.05 秒(< unit/2): 休符を作らず、ド 4 → レ 4 に繋ぐ', J(joined) === J([{ note: 60, start_u: 0, dur_u: 4 }, { note: 62, start_u: 4, dur_u: 4 }]), fmt(joined));
  const refJoined = ref([[60, 0, 0.5], [-1, 0.5, 0.55], [62, 0.55, 1.05]]);
  check('(参照の扱い) 同じ入力を休符の区間つきで渡すと、休符が 1 ユニットに繰り上がって次の音が削られる', J(refJoined) !== J(joined) && refJoined.some(n => n.note === -1), fmt(refJoined));
  // 実声で起きた形: 短い隙間のあとの短い音が、参照の扱いでは削られて消える
  const short = q([[60, 0, 0.5], [62, 0.54, 0.1], [64, 0.64, 0.5]]);
  check('隙間 0.04 秒のあとの短い音(0.1 秒)が消えない(ド・レ・ミの 3 音が残る)', J(short.map(n => n.note)) === J([60, 62, 64]), fmt(short));
  const refShort = ref([[60, 0, 0.5], [-1, 0.5, 0.54], [62, 0.54, 0.64], [64, 0.64, 1.14]]);
  check('(参照の扱い) 同じ入力では、短い音(レ)が消える', !refShort.some(n => n.note === 62), fmt(refShort));
  // unit/2 以上の隙間は、今までどおり休符の区間にする
  const kept = q([[60, 0, 0.5], [62, 0.57, 0.5]]);
  check('隙間 0.07 秒(≧ unit/2): 今までどおり休符の区間として扱う(参照と同じ出力)', J(kept) === J(ref([[60, 0, 0.5], [-1, 0.5, 0.57], [62, 0.57, 1.07]])), fmt(kept));
  const atHalf = q([[60, 0, 0.5], [62, 0.5625, 0.5]]);
  check('隙間がちょうど unit/2(0.0625 秒)なら繋がない(「未満」)', J(atHalf) === J(ref([[60, 0, 0.5], [-1, 0.5, 0.5625], [62, 0.5625, 1.0625]])), fmt(atHalf));
  const wide = q([[60, 0, 0.5], [62, 1.0, 0.5]]);
  check('長い隙間(0.5 秒)は休符の項目になる', J(wide) === J([{ note: 60, start_u: 0, dur_u: 4 }, { note: -1, start_u: 4, dur_u: 4 }, { note: 62, start_u: 8, dur_u: 4 }]), fmt(wide));
  // unit/2 は BPM で変わる: BPM 60 なら unit/2 = 0.125 秒
  const slow = q([[60, 0, 1.0], [62, 1.1, 1.0]], 60);
  check('BPM 60(unit/2 = 0.125 秒): 隙間 0.1 秒は繋ぐ', !slow.some(n => n.note === -1) && J(slow.map(n => n.note)) === J([60, 62]), fmt(slow));
  const fast = q([[60, 0, 0.25], [62, 0.3, 0.25]], 240);
  check('BPM 240(unit/2 ≒ 0.031 秒): 隙間 0.05 秒は繋がず、休符の区間にする', J(fast) === J(ref([[60, 0, 0.25], [-1, 0.25, 0.3], [62, 0.3, 0.55]], 240)), fmt(fast));
  // 同じ音どうしが短い隙間で続くと、繋いだ結果 1 音にまとまる(量子化の「連続する同じ音の結合」による)
  const sameNote = q([[60, 0, 0.5], [60, 0.55, 0.5]]);
  check('同じ音が 0.05 秒の隙間で続くと、繋がって 1 音(8 ユニット)になる', J(sameNote) === J([{ note: 60, start_u: 0, dur_u: 8 }]), fmt(sameNote));
  // 末尾の無音(endSec)の扱いは変えない
  const tail = q([[60, 0, 0.5], [62, 0.5, 0.4]], 120, { endSec: 0.92 });
  check('末尾の無音は、短くても今までどおり(endSec の扱いは変えない)', J(tail) === J(quantize([{ midi: 60, startSec: 0, durSec: 0.5 }, { midi: 62, startSec: 0.5, durSec: 0.4 }], 120, { endSec: 0.92 }).notes) && !tail.some(n => n.note === -1), fmt(tail));
  const input = [{ midi: 60, startSec: 0, durSec: 0.5 }, { midi: 62, startSec: 0.55, durSec: 0.5 }];
  const copy = J(input);
  quantize(input, 120);
  check('隙間を繋いでも、入力の音符列は変更しない', J(input) === copy);
}
// ── H. 出力が生成側(.ly / MIDI)にそのまま渡せる ──────────────
{
  let lyOk = 0, lyBad = [], midiOk = 0, midiBad = [], skipped = 0;
  for (const c of golden) {
    const out = quantizeSegments(c.segments, c.bpm);
    if (out.length === 0 || out.every(n => n.note === -1)) { skipped++; continue; } // 音が無い入力は、生成側が例外にする仕様
    const want = out.filter(n => n.note !== -1).map(n => [n.note, n.start_u, n.start_u + n.dur_u]);
    try {
      const { division, notes } = parseMidi(generateMIDI({ bpm: c.bpm, notes: out }));
      const got = notes.map(n => [n.note, n.on / (division / 4), n.off / (division / 4)]);
      if (J(got) === J(want)) midiOk++; else midiBad.push(c.name);
    } catch (e) { midiBad.push(`${c.name}: ${e.message}`); }
    if (!Number.isInteger(c.bpm)) continue; // generateLilypond は整数の bpm だけ受け付ける(画面の BPM 入力は T13 で整数に絞る)
    try { generateLilypond({ bpm: c.bpm, notes: out }); lyOk++; } catch (e) { lyBad.push(`${c.name}: ${e.message}`); }
  }
  check('生成側: 出力を generateMIDI に渡すと、同じ音・位置の MIDI になる', midiBad.length === 0, midiBad.length ? midiBad.slice(0, 2).join(' | ') : `${midiOk} ケース(音のない ${skipped} ケースは除く)`);
  check('生成側: 出力を generateLilypond に渡して例外にならない(整数の bpm)', lyBad.length === 0, lyBad.length ? lyBad.slice(0, 2).join(' | ') : `${lyOk} ケース`);

  // 休符の項目つきで、かえるのうたの途中に休符を入れた旋律が .ly になる
  const r = quantize([{ midi: 60, startSec: 0, durSec: 0.5 }, { midi: 62, startSec: 1.0, durSec: 0.5 }], 120);
  check('生成側: quantize → generateLilypond で c4 r4 d4 r4 |', generateLilypond(r).includes('c4 r4 d4 r4 |'));
}

// ── I. 往復: 合成サイン波 → ピッチ検出 → 平滑化 → 音符化 → 量子化 → .ly ──
{
  const sr = 22050;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  // 無音 0.3s → ド レ ミ ファ(各 0.5 秒 = 120 BPM の 4 分音符)→ 無音 1.0s
  const parts = [[null, 0.3], [60, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [null, 1.0]];
  const buf = new Float32Array(parts.reduce((s, p) => s + Math.round(p[1] * sr), 0));
  let pos = 0;
  for (const [m, sec] of parts) {
    const n = Math.round(sec * sr);
    if (m !== null) for (let i = 0; i < n; i++) buf[pos + i] = Math.sin(2 * Math.PI * hz(m) * (pos + i) / sr);
    pos += n;
  }
  // 録音の終わり(endSec)を渡す。最後の音の後ろの無音が、参照と同じように最後の音の長さの調整に効く
  const r = quantize(notesFromFrames(smoothPitch(detectPitch(buf), 440)), 120, { endSec: buf.length / sr });
  const want = [[60, 0, 4], [62, 4, 4], [64, 8, 4], [65, 12, 4]].map(([note, start_u, dur_u]) => ({ note, start_u, dur_u }));
  check('往復: 合成サイン波(先頭に無音 0.3s、末尾に無音 1s)→ ド レ ミ ファ の 4 分音符 4 つ', J(r.notes) === J(want), fmt(r.notes));
  check('往復: そのまま .ly にすると c4 d4 e4 f4 |', r.notes.length === 4 && generateLilypond(r).includes('c4 d4 e4 f4 |'));
}

// ── J. quantize()(音だけの音符列 + endSec)が、参照の区間列の入力と同じ出力になる ──
{
  // 参照の入力は、休符の区間を持つ。そこから音だけを取り出し、録音の終わりを endSec として渡して、
  // quantize() が休符の区間を補って、参照と同じ出力になるかを見る。
  // 比べられるのは、区間が隙間も重なりもなく並び、長さ 0 の区間が無いケース(フレーム列から作った実際の入力と同じ形)。
  const unitOf = (bpm) => 60 / bpm / 4;
  const comparable = golden.filter(c => {
    const s = c.segments;
    if (s.length === 0 || s.every(x => x.note === -1)) return false;
    if (!s.every((x, i) => x.end > x.start && (i === 0 || x.start === s[i - 1].end))) return false;
    // 先頭の無音が 1 ユニット未満のときの参照の癖(最初の音を削る)は、quantize() が避けているので比べない
    if (s[0].note === -1 && s[0].end / unitOf(c.bpm) <= 0.5) return false;
    return true;
  });
  const bad = [];
  for (const c of comparable) {
    const notes = c.segments.filter(x => x.note !== -1).map(x => ({ midi: x.note, startSec: x.start, durSec: x.end - x.start }));
    const r = quantize(notes, c.bpm, { endSec: c.segments[c.segments.length - 1].end });
    if (r.bpm !== c.bpm || J(r.notes) !== J(c.expected)) bad.push({ name: c.name, got: fmt(r.notes), want: fmt(c.expected) });
  }
  check(`quantize(): 休符を持たない音符列 + endSec が、参照(区間列)と同じ出力になる(比べられる ${comparable.length} / ${golden.length} ケース)`,
    bad.length === 0, bad.length ? `${bad.length} 件不一致: ${bad.slice(0, 2).map(b => `${b.name} 参照 ${b.want} / quantize ${b.got}`).join(' | ')}` : '');
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
