/**
 * 滑り寄せ（スライド吸収。notes.js の absorbSlides、T20）のテスト
 *   - 吸収が起きる: 短いド → 長いド♯ が 1 音(ド♯)になり、開始が前倒しされる
 *   - 起きない: 両方長い / 全音差 / 休符を挟む / A のほうが長い / B が短い
 *   - しきい値の境目(0.20 秒・0.25 秒・隙間 0.05 秒)、連鎖、入力を変えないこと
 *   - pipeline.toNoteList とデバッグ表示: 「4. 音符化の後」は吸収後、「3. 平滑化の後」は変わらない
 * 実行: node tests/slide.test.mjs
 */
import { absorbSlides, SLIDE } from '../js/notes.js';
import { toNoteList } from '../js/pipeline.js';
import { buildDebugReport } from '../js/debug.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}
const r3 = (x) => Math.round(x * 1000) / 1000;
const show = (notes) => JSON.stringify(notes.map(n => [n.midi, r3(n.startSec), r3(n.durSec)]));
/** [midi, 開始秒, 長さ秒] の並び → 音符列 */
const N = (...xs) => xs.map(([midi, startSec, durSec]) => ({ midi, startSec, durSec }));
const same = (got, exp) => show(got) === show(N(...exp));
const C4 = 60, Cs4 = 61, D4 = 62, Ds4 = 63, E4 = 64;

// ── しきい値（1 か所にまとめた定数） ──
check('しきい値: A ≦ 0.20 秒、B ≧ 0.25 秒、半音 1、隙間 0.05 秒未満', SLIDE.maxSlideSec === 0.20 && SLIDE.minTargetSec === 0.25 && SLIDE.semitones === 1 && SLIDE.maxGapSec === 0.05);

// ── 吸収が起きる ──
{
  const got = absorbSlides(N([C4, 1.0, 0.15], [Cs4, 1.15, 0.40]));
  check('起きる: 短いド(0.15 秒) → 長いド♯(0.40 秒)は 1 音のド♯になり、開始はドの開始(1.0 秒)、長さ 0.55 秒', same(got, [[Cs4, 1.0, 0.55]]), show(got));
  const down = absorbSlides(N([D4, 0, 0.12], [Cs4, 0.12, 0.5]));
  check('起きる: 上からの滑り込み(短いレ → 長いド♯、-1 半音)も吸収', same(down, [[Cs4, 0, 0.62]]), show(down));
  const gap = absorbSlides(N([C4, 0, 0.15], [Cs4, 0.19, 0.4]));
  check('起きる: 間の隙間が 0.04 秒(0.05 秒未満)なら接しているとみなし、隙間も B に含める', same(gap, [[Cs4, 0, 0.59]]), show(gap));
  const mid = absorbSlides(N([E4, 0, 0.5], [C4, 0.5, 0.15], [Cs4, 0.65, 0.4], [E4, 1.05, 0.5]));
  check('起きる: 前後の音は変えない(ミ・ド→ド♯・ミ → ミ・ド♯・ミ)', same(mid, [[E4, 0, 0.5], [Cs4, 0.5, 0.55], [E4, 1.05, 0.5]]), show(mid));
}

// ── 吸収が起きない ──
{
  const both = N([C4, 0, 0.30], [Cs4, 0.30, 0.40]);
  check('起きない: 両方長い(A が 0.30 秒)', same(absorbSlides(both), [[C4, 0, 0.30], [Cs4, 0.30, 0.40]]), show(absorbSlides(both)));
  const whole = N([C4, 0, 0.15], [D4, 0.15, 0.40]);
  check('起きない: 全音差(ド → レ)', same(absorbSlides(whole), [[C4, 0, 0.15], [D4, 0.15, 0.40]]), show(absorbSlides(whole)));
  const same0 = N([Cs4, 0, 0.15], [Cs4, 0.30, 0.40]);
  check('起きない: 同じ音(差 0)', same(absorbSlides(same0), [[Cs4, 0, 0.15], [Cs4, 0.30, 0.40]]));
  const rest = N([C4, 0, 0.15], [Cs4, 0.25, 0.40]);
  check('起きない: 休符を挟む(隙間 0.10 秒)', same(absorbSlides(rest), [[C4, 0, 0.15], [Cs4, 0.25, 0.40]]), show(absorbSlides(rest)));
  // A のほうが長い: A ≦ 0.20 秒と B ≧ 0.25 秒が同時に成り立つと必ず B が長いので、A が長いときは B が短い
  const aLonger = N([C4, 0, 0.18], [Cs4, 0.18, 0.12]);
  check('起きない: A のほうが長い(A 0.18 秒 → B 0.12 秒)', same(absorbSlides(aLonger), [[C4, 0, 0.18], [Cs4, 0.18, 0.12]]), show(absorbSlides(aLonger)));
  const bShort = N([C4, 0, 0.10], [Cs4, 0.10, 0.20]);
  check('起きない: B が A より長くても 0.25 秒未満(0.20 秒)', same(absorbSlides(bShort), [[C4, 0, 0.10], [Cs4, 0.10, 0.20]]));
  const reverse = N([Cs4, 0, 0.40], [C4, 0.40, 0.15]);
  check('起きない: 長い音のあとの短い音(順番が逆)', same(absorbSlides(reverse), [[Cs4, 0, 0.40], [C4, 0.40, 0.15]]));
}

// ── しきい値の境目 ──
{
  check('境目: A がちょうど 0.20 秒なら吸収する', absorbSlides(N([C4, 0, 0.20], [Cs4, 0.20, 0.40])).length === 1);
  check('境目: A が 0.21 秒なら吸収しない', absorbSlides(N([C4, 0, 0.21], [Cs4, 0.21, 0.40])).length === 2);
  check('境目: B がちょうど 0.25 秒なら吸収する', absorbSlides(N([C4, 0, 0.15], [Cs4, 0.15, 0.25])).length === 1);
  check('境目: B が 0.24 秒なら吸収しない', absorbSlides(N([C4, 0, 0.15], [Cs4, 0.15, 0.24])).length === 2);
  check('境目: 隙間 0.049 秒なら吸収する', absorbSlides(N([C4, 0, 0.15], [Cs4, 0.199, 0.40])).length === 1);
  check('境目: 隙間 0.05 秒なら吸収しない(「未満」)', absorbSlides(N([C4, 0, 0.15], [Cs4, 0.20, 0.40])).length === 2);
  // 実際の音符化の出力は、ホップ(256/22050 秒)の倍数の誤差を含む
  const hop = 256 / 22050;
  const real = absorbSlides(N([C4, 1024 / 22050, 13 * hop], [Cs4, 1024 / 22050 + 13 * hop, 30 * hop]));
  check('フレームの刻み(0.151 秒 → 0.348 秒)でも吸収する', real.length === 1 && real[0].midi === Cs4, show(real));
}

// ── 左から右へ、連鎖 ──
{
  const chain = absorbSlides(N([C4, 0, 0.15], [Cs4, 0.15, 0.40], [D4, 0.55, 0.15], [Ds4, 0.70, 0.40]));
  check('連鎖: 吸収のあとも判定を続ける(ド→ド♯、レ→レ♯ の 2 組とも吸収)', same(chain, [[Cs4, 0, 0.55], [Ds4, 0.55, 0.55]]), show(chain));
  const two = absorbSlides(N([C4, 0, 0.10], [Cs4, 0.10, 0.15], [D4, 0.25, 0.40]));
  check('連鎖: 短い 2 音が続くと、B の条件を満たす組(ド♯→レ)だけを吸収する(左から右へ 1 回)', same(two, [[C4, 0, 0.10], [D4, 0.10, 0.55]]), show(two));
  const input = N([C4, 0, 0.15], [Cs4, 0.15, 0.40]);
  const copy = JSON.stringify(input);
  absorbSlides(input);
  check('入力の配列と音符は変更しない', JSON.stringify(input) === copy);
  check('空の音符列は空のまま', absorbSlides([]).length === 0);
}

// ── パイプラインとデバッグ表示 ──
{
  // 平滑化の後でも残る長さで、ド4 を 0.15 秒 → ド♯4 を 0.5 秒（フレームの周波数で作る）
  const hop = 256 / 22050;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const frames = [];
  let t = 1024 / 22050;
  const push = (m, n) => { for (let i = 0; i < n; i++) { frames.push({ time: t, freq: m === null ? null : hz(m) }); t += hop; } };
  push(null, 10); push(C4, 13); push(Cs4, 43); push(null, 10);
  const trace = {};
  const list = toNoteList(frames, 440, trace);
  check('toNoteList: 吸収後の 1 音(ド♯4)を返す', list.length === 1 && list[0].midi === Cs4, show(list));
  check('toNoteList: trace.noteList(デバッグの 4)も吸収後', trace.noteList === list);
  const smoothedMidis = [...new Set(trace.smoothedFrames.filter(f => f.midi !== null).map(f => f.midi))];
  check('toNoteList: trace.smoothedFrames(デバッグの 3)は吸収の前のまま(ド4 とド♯4 の両方がある)', smoothedMidis.includes(C4) && smoothedMidis.includes(Cs4), JSON.stringify(smoothedMidis));
  const text = buildDebugReport({
    now: new Date(0), settings: { a4: 440, bpm: 120, a4Text: '440', bpmText: '120' }, recording: null, analysis: null, pitchFrames: frames,
    convert: { source: 'recording', ok: true, a4: 440, bpm: 120, endSec: t, smoothedFrames: trace.smoothedFrames, noteList: trace.noteList, notesJson: null, ly: null, logs: null, renderError: null },
  });
  const section = (n) => { const m = text.match(new RegExp(`=== ${n}\\. [^\\n]*\\n([\\s\\S]*?)(?=\\n=== \\d\\.|$)`)); return m ? m[1] : ''; };
  check('デバッグ 3. 平滑化の後: ド4 とド#4 の並びがそのまま出る', section(3).includes('ド4×') && section(3).includes('ド#4×'), section(3).split('\n')[1]);
  check('デバッグ 4. 音符化の後: 吸収後の 1 音(ド#4)だけ', section(4).includes('音符: 1 個') && section(4).includes('ド#4(MIDI 61)') && !section(4).includes('ド4(MIDI 60)'), section(4).split('\n').slice(0, 2).join(' / '));
}

if (failed > 0) {
  console.log(`\n${failed} 件失敗`);
  process.exit(1);
}
console.log('\n全テスト合格');
