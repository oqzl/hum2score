/**
 * notes.js smoothPitch（T6）の固定ケーステスト
 * 実行: node tests/smooth.test.mjs
 */
import { smoothPitch } from '../js/notes.js';
import { detectPitch } from '../js/pitch.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

const midiToFreq = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);

/** MIDI 番号（または null）の列 → フレーム列（time は 0.01 秒刻み） */
const framesOf = (midis, a4 = 440) =>
  midis.map((m, i) => ({ time: i * 0.01, freq: m === null ? null : midiToFreq(m, a4) }));

/** 平滑化して MIDI 列だけ取り出す */
const run = (midis, a4 = 440) => smoothPitch(framesOf(midis, a4), a4).map(f => f.midi);

const show = (a) => JSON.stringify(a);
const same = (a, b) => show(a) === show(b);

// ── 単発の外れ値が消える ─────────────────────────
{
  const input = [60, 60, 60, 72, 60, 60, 60];
  const out = run(input);
  check('単発の外れ値(+12)が消える', same(out, [60, 60, 60, 60, 60, 60, 60]),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [60, 60, 60, 48, 60, 60, 60];
  const out = run(input);
  check('単発の外れ値(-12)が消える', same(out, [60, 60, 60, 60, 60, 60, 60]),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [62, 62, 62, 74, 62, 62, 50, 62, 62, 62];
  const out = run(input);
  check('離れた 2 か所の外れ値がどちらも消える', same(out, Array(10).fill(62)),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [60, 60, 72, 72, 60, 60, 60];
  const out = run(input);
  check('2 フレーム連続の外れ値も消える(窓5の限界内)', same(out, Array(7).fill(60)),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}

// ── 本物の音は消えない ───────────────────────────
{
  const input = [60, 60, 72, 72, 72, 60, 60];
  const out = run(input);
  check('3 フレーム連続は本物の音として残る', same(out, [60, 60, 72, 72, 72, 60, 60]),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [60, 60, 60, 60, 62, 62, 62, 62];
  const out = run(input);
  check('音の切り替わり(段差)が保たれる', same(out, input),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [60, 60, 60, 60, 60, 60];
  check('一定の音はそのまま', same(run(input), input));
}

// ── 両端 ────────────────────────────────────────
{
  const input = [72, 60, 60, 60, 60];
  const out = run(input);
  check('先頭の外れ値が消える', same(out, Array(5).fill(60)), `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [60, 60, 60, 60, 72];
  const out = run(input);
  check('末尾の外れ値が消える', same(out, Array(5).fill(60)), `入力 ${show(input)} → 出力 ${show(out)}`);
}

// ── 無声フレーム ────────────────────────────────
{
  const input = [60, 60, null, 60, 60];
  const out = run(input);
  check('無声フレームは無声のまま(穴埋めしない)', same(out, [60, 60, null, 60, 60]),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [60, 60, 60, null, 72, 60, 60, 60];
  const out = run(input);
  check('無声に隣り合う外れ値も消える', same(out, [60, 60, 60, null, 60, 60, 60, 60]),
    `入力 ${show(input)} → 出力 ${show(out)}`);
}
{
  const input = [null, null, null, null];
  check('全部無声なら全部無声', same(run(input), input));
}

// ── 形・入力の扱い ──────────────────────────────
{
  const frames = framesOf([60, 60, 72, 60, 60]);
  const copy = JSON.parse(JSON.stringify(frames));
  const out = smoothPitch(frames, 440);
  check('入力を変更しない', same(frames, copy));
  check('出力は入力と同じ長さ', out.length === frames.length, `${out.length}/${frames.length}`);
  check('time が保たれる', out.every((f, i) => f.time === frames[i].time));
  check('空配列は空配列', same(smoothPitch([], 440), []));
}

// ── 基準ピッチ ──────────────────────────────────
{
  // 442Hz 基準で作った A4 列(外れ値入り)を基準 442 で処理 → 69 に揃う
  const input = [69, 69, 69, 81, 69, 69, 69];
  const out = run(input, 442);
  check('基準 442 でも外れ値が消えて A4(69) に揃う', same(out, Array(7).fill(69)),
    `出力 ${show(out)}`);
}

// ── 基準ピッチが MIDI ノート番号への換算に使われる ──────
{
  // 415Hz のフレーム列。基準 415 なら A4(69)、基準 440 なら G#4(68)、基準 442 でも G#4
  const frames415 = Array.from({ length: 9 }, (_, i) => ({ time: i * 0.01, freq: 415 }));
  const at = (a4) => [...new Set(smoothPitch(frames415, a4).map(f => f.midi))];
  check('415Hz: 基準 415 → MIDI 69(A4)', same(at(415), [69]), `結果 ${show(at(415))}`);
  check('415Hz: 基準 440 → MIDI 68(G#4)', same(at(440), [68]), `結果 ${show(at(440))}`);
  check('415Hz: 基準 450 → MIDI 68(G#4)', same(at(450), [68]), `結果 ${show(at(450))}`);

  // 基準を省略・不正にすると、440 を黙って仮定せずに例外にする
  const throws = (fn) => { try { fn(); return false; } catch { return true; } };
  check('基準を省略すると例外', throws(() => smoothPitch(frames415)));
  check('基準が 0 以下なら例外', throws(() => smoothPitch(frames415, 0)));
  check('全フレームが無声でも、基準を省略すれば例外', throws(() => smoothPitch([{ time: 0, freq: null }])));
}

// ── 合成信号 → ピッチ検出 → 平滑化(往復) ──────────
{
  // 440Hz 0.6 秒の途中に、窓 1 つ分(2048 サンプル ≒ 93ms)だけ別の周波数(880Hz)を混ぜる。検出される外れ値は 2 フレーム
  // 長さを 2048+256 から短くしたのは、YIN では窓の大半を占める混入は(外れ値でなく)正しく 880Hz と検出されるため(3 フレーム以上になる)
  // これより短いと(1536 サンプル以下)、440Hz と 880Hz に共通の周期で 440Hz と判定され、外れ値が出ない
  const sr = 22050;
  const n = Math.floor(0.6 * sr);
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i++) buf[i] = Math.sin(2 * Math.PI * 440 * i / sr);
  const glitchStart = 6000;
  for (let i = glitchStart; i < glitchStart + 2048; i++) {
    buf[i] = Math.sin(2 * Math.PI * 880 * i / sr);
  }
  const frames = detectPitch(buf);
  const before = frames.filter(f => f.freq !== null).map(f => Math.round(69 + 12 * Math.log2(f.freq / 440)));
  const after = smoothPitch(frames, 440).filter(f => f.midi !== null).map(f => f.midi);
  const offBefore = before.filter(m => m !== 69).length;
  const offAfter = after.filter(m => m !== 69).length;
  check('合成信号: 平滑化前は A4 以外のフレームがある(前提)', offBefore > 0, `${offBefore} フレーム`);
  check('合成信号: 外れ値は 2 フレーム以下(中央値フィルタで消せる長さ。前提)', offBefore <= 2, `${offBefore} フレーム`);
  check('合成信号: 平滑化後は全フレームが A4(69)', offAfter === 0, `A4 以外 ${offBefore} → ${offAfter} フレーム / 全 ${after.length}`);
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
