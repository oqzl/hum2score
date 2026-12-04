/**
 * notes.js notesFromFrames（T7）の固定ケーステスト
 * 実行: node tests/notes.test.mjs
 *
 * フレーム列は「[midi または null, フレーム数]」の並びで書く。
 * 特記がなければ 1 フレーム = 10ms（数えやすくするため）。
 */
import { smoothPitch, notesFromFrames } from '../js/notes.js';
import { detectPitch } from '../js/pitch.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

/** [[midi|null, 個数], ...] → フレーム列 */
function framesOf(runs, hop = 0.01) {
  const out = [];
  for (const [midi, n] of runs) for (let k = 0; k < n; k++) out.push({ time: out.length * hop, midi });
  return out;
}

const r3 = (x) => Math.round(x * 1000) / 1000;
/** 音符列を比較しやすい形（[midi, 開始秒, 長さ秒]）にする */
const brief = (notes) => notes.map(n => [n.midi, r3(n.startSec), r3(n.durSec)]);
const show = (a) => JSON.stringify(a);

function expectNotes(name, runs, expected, hop) {
  const got = brief(notesFromFrames(framesOf(runs, hop)));
  check(name, show(got) === show(expected), `期待 ${show(expected)} / 結果 ${show(got)}`);
}

// ── 基本 ─────────────────────────────────────────
expectNotes('1 つの音がそのまま 1 音符になる', [[60, 30]], [[60, 0, 0.3]]);
expectNotes('音の切り替わりで音符が分かれる', [[60, 30], [62, 30], [64, 30]],
  [[60, 0, 0.3], [62, 0.3, 0.3], [64, 0.6, 0.3]]);
expectNotes('先頭・末尾の無声は音符にならない(開始は最初の音から)',
  [[null, 5], [60, 20], [null, 5]], [[60, 0.05, 0.2]]);
expectNotes('長い無声(>90ms)は休符として残り、音符は 2 つに分かれる',
  [[60, 20], [null, 20], [60, 20]], [[60, 0, 0.2], [60, 0.4, 0.2]]);

// ── 隙間埋め（同じ音に挟まれた 90ms 以下の無声）──────
expectNotes('同じ音に挟まれた 50ms の無声は埋めて 1 音符',
  [[60, 20], [null, 5], [60, 20]], [[60, 0, 0.45]]);
expectNotes('境界: ちょうど 90ms の無声は埋める',
  [[60, 20], [null, 9], [60, 20]], [[60, 0, 0.49]]);
expectNotes('境界: 100ms の無声は埋めない',
  [[60, 20], [null, 10], [60, 20]], [[60, 0, 0.2], [60, 0.3, 0.2]]);
expectNotes('違う音に挟まれた短い無声は埋めない',
  [[60, 20], [null, 3], [62, 20]], [[60, 0, 0.2], [62, 0.23, 0.2]]);
expectNotes('無声が複数回あっても、それぞれ埋める(15+4+15+4+15 = 53 フレーム)',
  [[60, 15], [null, 4], [60, 15], [null, 4], [60, 15]], [[60, 0, 0.53]]);

// ── 最小音符 80ms の吸収 ─────────────────────────
expectNotes('境界: ちょうど 80ms の音は残る',
  [[60, 20], [62, 8], [64, 20]], [[60, 0, 0.2], [62, 0.2, 0.08], [64, 0.28, 0.2]]);
expectNotes('70ms の音は、隣が同じ長さなら前側へ吸収される',
  [[60, 20], [62, 7], [64, 20]], [[60, 0, 0.27], [64, 0.27, 0.2]]);
expectNotes('70ms の音は、長い方(後ろ)の隣へ吸収される',
  [[60, 20], [62, 7], [64, 30]], [[60, 0, 0.2], [64, 0.2, 0.37]]);
expectNotes('70ms の音は、長い方(前)の隣へ吸収される',
  [[60, 30], [62, 7], [64, 20]], [[60, 0, 0.37], [64, 0.37, 0.2]]);
expectNotes('同じ音に挟まれた短い音は吸収されて 1 音符になる',
  [[60, 20], [62, 5], [60, 20]], [[60, 0, 0.45]]);
expectNotes('無声のほうが長い隣なら、短い音は消える',
  [[60, 20], [null, 30], [62, 5], [null, 30]], [[60, 0, 0.2]]);
expectNotes('孤立した短い音は消える', [[60, 5]], []);
expectNotes('先頭の短い音は次の音へ吸収される', [[62, 5], [60, 30]], [[60, 0, 0.35]]);

// ── 隙間埋めと吸収の組み合わせ ────────────────────
expectNotes('瞬断で分かれた短い 2 つの音(各 60ms)は、埋めてから 1 音符になり消えない',
  [[60, 6], [null, 4], [60, 6]], [[60, 0, 0.16]]);
expectNotes('吸収したあとにできた隙間も埋める',
  [[60, 20], [62, 5], [null, 4], [60, 20]], [[60, 0, 0.49]]);

// ── 空・無声のみ ─────────────────────────────────
check('空配列は空配列', show(notesFromFrames([])) === '[]');
expectNotes('全部無声なら音符なし', [[null, 30]], []);

// ── 実際のフレーム間隔(256/22050 ≒ 11.6ms)での境界 ──
{
  const hop = 256 / 22050;
  // 無声 7 フレーム = 81.3ms → 埋める / 8 フレーム = 92.9ms → 埋めない
  const a = brief(notesFromFrames(framesOf([[60, 20], [null, 7], [60, 20]], hop)));
  const b = brief(notesFromFrames(framesOf([[60, 20], [null, 8], [60, 20]], hop)));
  check('実ホップ: 無声 7 フレーム(81ms)は埋める', a.length === 1, show(a));
  check('実ホップ: 無声 8 フレーム(93ms)は埋めない', b.length === 2, show(b));
  // 音 6 フレーム = 69.7ms → 吸収 / 7 フレーム = 81.3ms → 残る
  const c = brief(notesFromFrames(framesOf([[60, 20], [62, 6], [64, 20]], hop)));
  const d = brief(notesFromFrames(framesOf([[60, 20], [62, 7], [64, 20]], hop)));
  check('実ホップ: 音 6 フレーム(70ms)は吸収される', c.length === 2, show(c));
  check('実ホップ: 音 7 フレーム(81ms)は残る', d.length === 3, show(d));
}

// ── 入力を変更しない ─────────────────────────────
{
  const frames = framesOf([[60, 20], [null, 5], [60, 20], [62, 4]]);
  const copy = JSON.parse(JSON.stringify(frames));
  notesFromFrames(frames);
  check('入力を変更しない', show(frames) === show(copy));
}

// ── 往復: 周波数フレーム → 平滑化 → 音符化 ───────────
{
  // ド(0.3s) 、レ(0.3s、途中に外れ値 1 フレーム)、ミ(0.3s、途中に 50ms の無声)
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const runs = [[60, 30], [62, 10], [72, 1], [62, 19], [64, 10], [null, 5], [64, 15]];
  const frames = framesOf(runs).map(f => ({ time: f.time, freq: f.midi === null ? null : hz(f.midi) }));
  const got = brief(notesFromFrames(smoothPitch(frames, 440)));
  const expected = [[60, 0, 0.3], [62, 0.3, 0.3], [64, 0.6, 0.3]];
  check('周波数フレーム(外れ値・瞬断入り) → ド レ ミ の 3 音符', show(got) === show(expected),
    `期待 ${show(expected)} / 結果 ${show(got)}`);
}

// ── 往復: 合成サイン波 → ピッチ検出 → 平滑化 → 音符化 ──
{
  const sr = 22050;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  // [midi|null, 秒]: 無音 0.2s → ド 0.4s → レ 0.4s → ミ 0.2s + 無音 50ms + ミ 0.2s
  // 真の開始は 0.2 / 0.6 / 1.0 秒、真の長さは 0.4 / 0.4 / 0.45 秒
  const parts = [[null, 0.2], [60, 0.4], [62, 0.4], [64, 0.2], [null, 0.05], [64, 0.2]];
  const trueStart = [0.2, 0.6, 1.0];
  const trueDur = [0.4, 0.4, 0.45];
  const total = parts.reduce((s, p) => s + Math.round(p[1] * sr), 0);
  const buf = new Float32Array(total);
  let pos = 0;
  for (const [m, sec] of parts) {
    const n = Math.round(sec * sr);
    if (m !== null) for (let i = 0; i < n; i++) buf[pos + i] = Math.sin(2 * Math.PI * hz(m) * (pos + i) / sr);
    pos += n;
  }
  const notes = notesFromFrames(smoothPitch(detectPitch(buf), 440));
  const names = notes.map(n => n.midi);
  check('合成サイン波: 音の並びが ド レ ミ', show(names) === show([60, 62, 64]), `結果 ${show(brief(notes))}`);
  const e = notes[2];
  check('合成サイン波: ミは 50ms の無音を埋めて 1 音符(約 0.45s ±60ms)',
    !!e && Math.abs(e.durSec - 0.45) <= 0.06, e ? `dur ${r3(e.durSec)}s` : '音符なし');
  check('合成サイン波: 各音の長さが真値(0.4 / 0.4 / 0.45s)から ±60ms 以内',
    notes.length === 3 && trueDur.every((d, i) => Math.abs(notes[i].durSec - d) <= 0.06),
    show(notes.map(n => r3(n.durSec))));
  // 開始時刻は pitch.js のフレーム時刻(窓の中心)から決まる。
  // 窓の先頭を時刻にしていた頃は -72 / -31 / -60ms だったのが、中心にして -26 / +15 / -13ms になった。
  const offsets = notes.map((n, i) => r3(n.startSec - trueStart[i]));
  check('合成サイン波: 各音の開始が真値から ±40ms 以内',
    notes.length === 3 && offsets.every(o => Math.abs(o) <= 0.04),
    `真値との差(秒) ${show(offsets)}`);
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
