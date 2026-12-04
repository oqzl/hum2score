/**
 * pitch.js の受け入れテスト（合成信号）
 *   T5 : 440Hz サイン波が全フレーム A4 近辺 / ドレミの音名列が一致
 *   追加: 基準ピッチ A4 を変えたときの音名とセント誤差
 * 実行: node tests/pitch.test.mjs
 */
import { detectPitch, freqToNote, framesToNotes } from '../js/pitch.js';

const SR = 22050;
let failed = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

function sine(freq, sec) {
  const buf = new Float32Array(Math.floor(sec * SR));
  for (let i = 0; i < buf.length; i++) buf[i] = Math.sin(2 * Math.PI * freq * i / SR);
  return buf;
}

const midiToFreq = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);

/** 全有声フレームの音名・セントの要約 */
function summarize(freq, refA4) {
  const frames = detectPitch(sine(freq, 1.0));
  const notes = framesToNotes(frames, refA4).filter(n => n.midi !== null);
  const names = new Set(notes.map(n => n.name));
  const cents = notes.map(n => n.cents);
  return {
    total: frames.length,
    voiced: notes.length,
    names: [...names],
    centsMean: cents.reduce((a, b) => a + b, 0) / cents.length,
    centsMin: Math.min(...cents),
    centsMax: Math.max(...cents),
  };
}

// ── T5 既存: 440Hz ──────────────────────────────
{
  const frames = detectPitch(sine(440, 2.0));
  const voiced = frames.filter(f => f.freq !== null);
  const notes = framesToNotes(voiced, 440);
  const nearA4 = notes.filter(n => n.midi >= 68 && n.midi <= 70).length;
  const mean = voiced.reduce((a, f) => a + f.freq, 0) / voiced.length;
  check('440Hz: 全フレームが有声', voiced.length === frames.length, `${voiced.length}/${frames.length}`);
  check('440Hz: 全フレームが A4 近辺(±1半音)', nearA4 === voiced.length, `${nearA4}/${voiced.length}`);
  check('440Hz: 推定周波数の平均が 440Hz ±1Hz', Math.abs(mean - 440) <= 1, `平均 ${mean.toFixed(2)}Hz`);
}

// ── T5 既存: ドレミファソラシド ──────────────────
{
  const scale = [60, 62, 64, 65, 67, 69, 71, 72];
  const noteSec = 0.3;
  const parts = scale.map(m => sine(midiToFreq(m), noteSec));
  const all = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let off = 0;
  for (const p of parts) { all.set(p, off); off += p.length; }

  const notes = framesToNotes(detectPitch(all), 440);
  const detected = scale.map((_, i) => {
    const seg = notes.filter(n => n.midi !== null &&
      n.time >= i * noteSec + noteSec * 0.25 && n.time < i * noteSec + noteSec * 0.75);
    const count = new Map();
    for (const n of seg) count.set(n.name, (count.get(n.name) || 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '?';
  });
  const expected = scale.map(m => freqToNote(midiToFreq(m), 440).name);
  check('ドレミ: 音名列が一致', detected.join(' ') === expected.join(' '),
    `期待 ${expected.join(' ')} / 検出 ${detected.join(' ')}`);
}

// ── +30 セントずらし(基準 440 のまま、半音の半分未満のずれ)──
{
  const shift = Math.pow(2, 30 / 1200); // +30 セントの周波数比

  const s = summarize(440 * shift, 440);
  check('A4 を +30 セントずらしても A4', s.names.length === 1 && s.names[0] === 'A4', `音名 ${s.names.join(',')}`);
  check('A4 を +30 セントずらすと +30 セント前後(許容 ±3)', Math.abs(s.centsMean - 30) <= 3,
    `平均 ${s.centsMean.toFixed(2)} (範囲 ${s.centsMin.toFixed(2)}〜${s.centsMax.toFixed(2)}) 有声 ${s.voiced}/${s.total}`);

  // ドレミファソラシド全体を +30 セントずらしても、音名列は変わらない
  const scale = [60, 62, 64, 65, 67, 69, 71, 72];
  const noteSec = 0.3;
  const parts = scale.map(m => sine(midiToFreq(m) * shift, noteSec));
  const all = new Float32Array(parts.reduce((t, p) => t + p.length, 0));
  let off = 0;
  for (const p of parts) { all.set(p, off); off += p.length; }
  const notes = framesToNotes(detectPitch(all), 440);
  const detected = scale.map((_, i) => {
    // 窓の中心時刻になったので、各音の中ほど(25%〜75%)の有声フレームで判定する
    const seg = notes.filter(n => n.midi !== null &&
      n.time >= i * noteSec + noteSec * 0.25 && n.time < i * noteSec + noteSec * 0.75);
    const count = new Map();
    for (const n of seg) count.set(n.name, (count.get(n.name) || 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '?';
  });
  const expected = scale.map(m => freqToNote(midiToFreq(m), 440).name);
  check('ドレミ全体を +30 セントずらしても音名列が一致', detected.join(' ') === expected.join(' '),
    `期待 ${expected.join(' ')} / 検出 ${detected.join(' ')}`);
  // 音の境界では窓に 2 つの音が混ざり、セントが散らばる(-50〜+46)のは自然なので、
  // 各音の中ほど(25%〜75%)の有声フレームだけで平均する
  const inner = notes.filter(n => n.midi !== null &&
    (n.time % noteSec) >= noteSec * 0.25 && (n.time % noteSec) < noteSec * 0.75);
  const meanCents = inner.reduce((t, n) => t + n.cents, 0) / inner.length;
  check('ドレミ全体の +30 セントずらしが、各音の中ほどで平均 +30 セント前後(許容 ±3)',
    Math.abs(meanCents - 30) <= 3, `平均 ${meanCents.toFixed(2)} (${inner.length} フレーム)`);
}

// ── 追加: 基準ピッチ ────────────────────────────
{
  // 理論値: 442Hz は 440 基準で +7.85 セント
  const theory = 1200 * Math.log2(442 / 440);

  const a = summarize(442, 440);
  check('442Hz / 基準440: A4', a.names.length === 1 && a.names[0] === 'A4',
    `音名 ${a.names.join(',')}`);
  check('442Hz / 基準440: +8セント前後(理論 +7.85, 許容 ±3)', Math.abs(a.centsMean - theory) <= 3,
    `平均 ${a.centsMean.toFixed(2)} (範囲 ${a.centsMin.toFixed(2)}〜${a.centsMax.toFixed(2)}) 有声 ${a.voiced}/${a.total}`);

  const b = summarize(442, 442);
  check('442Hz / 基準442: A4', b.names.length === 1 && b.names[0] === 'A4',
    `音名 ${b.names.join(',')}`);
  check('442Hz / 基準442: 0セント前後(許容 ±3)', Math.abs(b.centsMean) <= 3,
    `平均 ${b.centsMean.toFixed(2)} (範囲 ${b.centsMin.toFixed(2)}〜${b.centsMax.toFixed(2)}) 有声 ${b.voiced}/${b.total}`);

  const c = summarize(415, 415);
  check('415Hz / 基準415: A4', c.names.length === 1 && c.names[0] === 'A4',
    `音名 ${c.names.join(',')}`);
  check('415Hz / 基準415: 0セント前後(許容 ±3)', Math.abs(c.centsMean) <= 3,
    `平均 ${c.centsMean.toFixed(2)} (範囲 ${c.centsMin.toFixed(2)}〜${c.centsMax.toFixed(2)}) 有声 ${c.voiced}/${c.total}`);

  // 参考: 同じ 415Hz を基準 440 で見ると A4 ではない
  const d = summarize(415, 440);
  check('415Hz / 基準440: A4 ではない(参考)', !d.names.includes('A4'), `音名 ${d.names.join(',')}`);

  // 純粋関数の確認
  const n = freqToNote(442, 440);
  check('freqToNote(442, 440) が A4 / +7.85 セント', n.name === 'A4' && Math.abs(n.cents - theory) < 0.01,
    `${n.name} ${n.cents.toFixed(3)}`);
  let threw = false;
  try { freqToNote(440, 0); } catch { threw = true; }
  check('freqToNote: 基準が 0 以下なら例外', threw);
  const throwsOf = (fn) => { try { fn(); return false; } catch { return true; } };
  check('freqToNote: 基準を省略すると例外(440 を黙って仮定しない)', throwsOf(() => freqToNote(440)));
  check('framesToNotes: 基準を省略すると例外', throwsOf(() => framesToNotes([{ time: 0, freq: 440 }])));
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
