/**
 * pitch.js（YIN）の受け入れテスト：声に近い合成信号
 *   基本波が弱く倍音が強い声のスペクトル、ビブラート ±30 セント、音と音の間のグライド、息の雑音つきの
 *   「かえるのうた」冒頭 7 音（ド レ ミ ファ ミ レ ド）が、正しい音名・順序で検出できること。
 *   有声率を報告し、旧方式（自己相関の最大ピーク。tests/legacy/pitch-acf.mjs）と並べる。
 * 実行: node tests/pitch-voice.test.mjs
 * 旧方式との比較は参考値の表示で、合否は新方式(YIN)だけで判定する。
 */
import { detectPitch, midiToName } from '../js/pitch.js';
import { detectPitch as detectPitchLegacy } from './legacy/pitch-acf.mjs';
import { toNoteList } from '../js/pipeline.js';

const SR = 22050;
let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

/** 再現できる乱数（mulberry32） */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
/** 母音のように、基本波が弱く 2〜3 倍音が強いスペクトル（基本波 0.4 に対して 2 倍音 1.0） */
const VOICE_HARMONICS = [0.4, 1.0, 0.8, 0.5, 0.3, 0.2, 0.1, 0.08, 0.05, 0.03];

/**
 * 旋律を声に近い信号にする。
 * @param {number[]} midis 音の並び（MIDI ノート番号）
 * @param {object} o
 *   noteSec 1 音の長さ / gapSec 音の間の無音 / glideSec 前の音からのグライド時間
 *   vibratoCents ビブラートの振れ幅 / vibratoHz / noise 息の雑音の振幅（信号に対する比）/ gain 全体の音量
 * @returns {{samples: Float32Array, spans: Array<{start:number,end:number}>}} spans は音が鳴っている区間（秒）
 */
function synthVoice(midis, { noteSec = 0.4, gapSec = 0.06, glideSec = 0.05, vibratoCents = 30, vibratoHz = 5.5, noise = 0.03, gain = 0.5, seed = 1 } = {}) {
  const lead = 0.15; // 先頭の無音
  const total = lead + midis.length * (noteSec + gapSec) + 0.1;
  const n = Math.floor(total * SR);
  const out = new Float32Array(n);
  const rand = rng(seed);
  const spans = [];
  midis.forEach((_, i) => {
    const s = lead + i * (noteSec + gapSec);
    spans.push({ start: s, end: s + noteSec });
  });
  const noteAt = (t) => {
    // 鳴っている音の番号（なければ -1）
    for (let i = 0; i < spans.length; i++) if (t >= spans[i].start && t < spans[i].end) return i;
    return -1;
  };
  const phase = new Float64Array(VOICE_HARMONICS.length);
  let drift = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const k = noteAt(t);
    if (k < 0) {
      out[i] = (rand() - 0.5) * 2 * 0.002 * gain; // 無音区間の床雑音
      continue;
    }
    // 対数周波数(MIDI)を、前の音から glideSec かけてなめらかに動かす
    const into = t - spans[k].start;
    let pos = midis[k];
    if (k > 0 && into < glideSec) {
      const u = into / glideSec;
      const e = u * u * (3 - 2 * u);
      pos = midis[k - 1] + (midis[k] - midis[k - 1]) * e;
    }
    drift += (rand() - 0.5) * 0.002 - drift * 0.0005; // ゆっくりした音程のふらつき（数セント）
    pos += (vibratoCents / 100) * Math.sin(2 * Math.PI * vibratoHz * t) + drift;
    const f0 = midiToFreq(pos);
    // 音量の立ち上がり・立ち下がり 25ms
    const env = Math.min(1, into / 0.025, (spans[k].end - t) / 0.025);
    let v = 0;
    for (let h = 0; h < VOICE_HARMONICS.length; h++) {
      phase[h] += 2 * Math.PI * f0 * (h + 1) / SR;
      v += VOICE_HARMONICS[h] * Math.sin(phase[h]);
    }
    v /= 2.2; // おおよそ ±1 に収める
    out[i] = gain * env * (v + noise * (rand() - 0.5) * 2 * 2);
  }
  return { samples: out, spans };
}

/** 有声率：全体と、音が鳴っている区間のフレームだけ。無音区間は、窓(2048 サンプル)が音に少しもかからないフレームだけを数える */
function voicedRates(frames, spans) {
  const half = 1024 / SR;
  const inNote = frames.filter(f => spans.some(s => f.time >= s.start && f.time < s.end));
  const silent = frames.filter(f => !spans.some(s => f.time + half > s.start && f.time - half < s.end));
  return {
    all: frames.filter(f => f.freq !== null).length / frames.length,
    inNote: inNote.filter(f => f.freq !== null).length / inNote.length,
    outsideVoiced: silent.filter(f => f.freq !== null).length,
    outside: silent.length,
  };
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const names = (frames) => {
  try { return toNoteList(frames, 440).map(n => midiToName(n.midi)); } catch (e) { return [`(例外: ${e.message.slice(0, 20)})`]; }
};

// かえるのうた 冒頭 7 音
const FROG_C4 = [60, 62, 64, 65, 64, 62, 60];
const expectNames = (base) => FROG_C4.map(m => midiToName(m + base));

const cases = [
  { label: '女声域 C4 基準・ビブラート±30c・グライド・息雑音3%', base: 0, opts: {} },
  { label: '男声域 C3 基準（1 オクターブ下）', base: -12, opts: { seed: 2 } },
  { label: '音量 gain 0.1', base: 0, opts: { gain: 0.1, seed: 6 } },
  { label: '小さい音量（gain 0.02）', base: 0, opts: { gain: 0.02, seed: 3 } },
  { label: '息雑音 10%', base: 0, opts: { noise: 0.1, seed: 4 } },
  { label: 'ビブラート±30c が速い（7Hz）・グライド長め（60ms）', base: 0, opts: { vibratoHz: 7, glideSec: 0.06, seed: 5 } },
];

console.log('\n方式          有声率(全体 / 音の区間)   音名列');
const summary = [];
for (const c of cases) {
  const { samples, spans } = synthVoice(FROG_C4.map(m => m + c.base), c.opts);
  const yin = detectPitch(samples);
  const old = detectPitchLegacy(samples);
  const ry = voicedRates(yin, spans);
  const ro = voicedRates(old, spans);
  const ny = names(yin);
  const no = names(old);
  const rms = Math.sqrt(samples.reduce((a, x) => a + x * x, 0) / samples.length);
  console.log(`\n■ ${c.label}（全体の RMS ${rms.toFixed(4)}）`);
  console.log(`  YIN : ${pct(ry.all)} / ${pct(ry.inNote)}   ${ny.join(' ')}`);
  console.log(`  旧  : ${pct(ro.all)} / ${pct(ro.inNote)}   ${no.join(' ')}`);
  summary.push({ label: c.label, ry, ro });
  check(`${c.label}: 7 音が正しい音名・順序で検出される`, ny.join(' ') === expectNames(c.base).join(' '), `期待 ${expectNames(c.base).join(' ')} / 実際 ${ny.join(' ')}`);
  check(`${c.label}: 音が鳴っている区間の有声率が 90% 以上`, ry.inNote >= 0.9, pct(ry.inNote));
  check(`${c.label}: 無音区間の誤検出が 5% 以下`, ry.outsideVoiced / ry.outside <= 0.05, `${ry.outsideVoiced}/${ry.outside}`);
}

// ── 有声率の比較（平均） ──
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
console.log(`\n有声率(音の区間)の平均: YIN ${pct(avg(summary.map(s => s.ry.inNote)))} / 旧方式 ${pct(avg(summary.map(s => s.ro.inNote)))}`);
console.log(`有声率(全体)の平均    : YIN ${pct(avg(summary.map(s => s.ry.all)))} / 旧方式 ${pct(avg(summary.map(s => s.ro.all)))}`);

// ── 周期的でない信号は無声になる ──
{
  const rand = rng(9);
  const noise = new Float32Array(SR * 1.5);
  for (let i = 0; i < noise.length; i++) noise[i] = (rand() - 0.5) * 0.6;
  const frames = detectPitch(noise);
  const voiced = frames.filter(f => f.freq !== null).length / frames.length;
  check('白色雑音（音量は大きい）は、ほぼ無声', voiced <= 0.05, `有声 ${pct(voiced)}`);
  const quiet = new Float32Array(SR);
  const f = detectPitch(quiet);
  check('完全な無音は、全フレーム無声', f.every(x => x.freq === null));
}

// ── 音量が違っても同じ音名になる（固定のエネルギー閾値に依存しない） ──
{
  const a = names(detectPitch(synthVoice(FROG_C4, { gain: 0.5, seed: 7 }).samples)).join(' ');
  const b = names(detectPitch(synthVoice(FROG_C4, { gain: 0.01, seed: 7 }).samples)).join(' ');
  check('音量 1/50 でも同じ音名列', a === b && a === expectNames(0).join(' '), `大 ${a} / 小 ${b}`);
}

if (failed > 0) {
  console.log(`\n${failed} 件失敗`);
  process.exit(1);
}
console.log('\n全テスト合格');
