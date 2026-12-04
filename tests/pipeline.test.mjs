/**
 * pipeline.js（T13 変換の一本道）のテスト。録音の代わりに合成サイン波を流す。
 * 合成信号 → ピッチ検出 → 音符化 → 量子化 → .ly / MIDI
 * 実行: node tests/pipeline.test.mjs
 */
import { detectPitch } from '../js/pitch.js';
import { smoothPitch } from '../js/notes.js';
import { toNoteList, buildScoreData, buildFromNotesJson, isValidBpm, ConversionError, BPM_MIN, BPM_MAX } from '../js/pipeline.js';
import { parseMidi } from './midi-util.mjs';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}
const J = (x) => JSON.stringify(x);
const fmt = (notes) => notes.map(n => `${n.note === -1 ? 'r' : n.note}[${n.start_u}+${n.dur_u}]`).join(' ');
const body = (ly) => ly.match(/\\time 4\/4\n([\s\S]*?)\n  \}\n  \\layout/)[1].trim().replace(/\s+/g, ' ');

const SR = 22050;
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** [[midi または null(無音), 秒], ...] → 22050Hz のサイン波 */
function synth(parts) {
  const buf = new Float32Array(parts.reduce((s, p) => s + Math.round(p[1] * SR), 0));
  let pos = 0;
  for (const [m, sec] of parts) {
    const n = Math.round(sec * SR);
    if (m !== null) for (let i = 0; i < n; i++) buf[pos + i] = Math.sin(2 * Math.PI * hz(m) * (pos + i) / SR);
    pos += n;
  }
  return buf;
}

// 無音 0.3s → ド レ ミ ファ(各 0.5 秒 = 120 BPM の 4 分音符)→ 無音 1.0s
const signal = synth([[null, 0.3], [60, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [null, 1.0]]);
const endSec = signal.length / SR;
const pitchFrames = detectPitch(signal);
const framesCopy = J(pitchFrames);

// ── 一本道: 合成サイン波 → .ly / MIDI ──
const noteList = toNoteList(pitchFrames, 440);
const data = buildScoreData(noteList, 120, endSec);
const want120 = [[60, 0, 4], [62, 4, 4], [64, 8, 4], [65, 12, 4]].map(([note, start_u, dur_u]) => ({ note, start_u, dur_u }));
check('一本道: ド レ ミ ファ の 4 分音符 4 つ(位相合わせ済み、末尾の無音は出ない)', J(data.notesJson.notes) === J(want120), fmt(data.notesJson.notes));
check('一本道: .ly は c4 d4 e4 f4 | で、最後の小節の残りは休符で埋まる', body(data.ly) === 'c4 d4 e4 f4 |', body(data.ly));
check('一本道: .ly の \\version と \\tempo', data.ly.includes('\\version "2.26.0"') && data.ly.includes('\\tempo 4 = 120'));
{
  const m = parseMidi(data.midiBytes);
  const u = m.division / 4;
  const got = m.notes.map(n => [n.note, n.on / u, n.off / u]);
  check('一本道: MIDI は notes.json と同じ 4 音で、テンポは 120 BPM', J(got) === J([[60, 0, 4], [62, 4, 8], [64, 8, 12], [65, 12, 16]]) && m.tempo === 500000, `${J(got)} tempo ${m.tempo}`);
}
check('一本道: ピッチ検出の結果(pitchFrames)を変更しない', J(pitchFrames) === framesCopy);

// ── endSec の効果: 渡さないと、最後の音の長さの調整が効かない(T8 の報告) ──
{
  const withoutEnd = buildScoreData(noteList, 120, 0); // 最後の音の終わりより前の endSec は無視される = 末尾の休符なし
  check('endSec: 解析した音声の長さを渡すと、最後の音が 4 ユニットに整う', J(data.notesJson.notes.at(-1)) === J({ note: 65, start_u: 12, dur_u: 4 }));
  check('endSec: 渡さない(末尾の休符なし)と、最後の音が 5 ユニットのまま残る', J(withoutEnd.notesJson.notes.at(-1)) === J({ note: 65, start_u: 12, dur_u: 5 }), fmt(withoutEnd.notesJson.notes));
}

// ── BPM を変えると、保持している音符列から音価だけが変わる ──
{
  const listCopy = J(noteList);
  const d60 = buildScoreData(noteList, 60, endSec);
  const d240 = buildScoreData(noteList, 240, endSec);
  check('BPM 60: 同じ音符列から、音高はそのままで音価だけ半分(2 ユニット)になる',
    J(d60.notesJson.notes.map(n => n.note)) === J([60, 62, 64, 65]) && d60.notesJson.notes.every(n => n.dur_u === 2) && d60.notesJson.bpm === 60, fmt(d60.notesJson.notes));
  check('BPM 60: .ly は c8 d8 e8 f8 r2 |(テンポも 60)', body(d60.ly) === 'c8 d8 e8 f8 r2 |' && d60.ly.includes('\\tempo 4 = 60'), body(d60.ly));
  const total240 = d240.notesJson.notes.reduce((s, n) => s + n.dur_u, 0);
  // 240 BPM では 1 ユニットが 62.5ms。検出の誤差(音の終わりが +45ms ほど遅れる)が約 0.7 ユニットになるので、
  // 8 ユニットちょうどにはならず、±2 の幅で見る(実測は 8 8 8 10)
  check('BPM 240: 音高はそのままで、音価が 2 倍(8 ユニット ±2)になる',
    J(d240.notesJson.notes.map(n => n.note)) === J([60, 62, 64, 65]) && d240.notesJson.notes.every(n => n.dur_u >= 6 && n.dur_u <= 10) && total240 >= 30 && total240 <= 36,
    fmt(d240.notesJson.notes));
  check('BPM を変えても音符列(noteList)は変更されない', J(noteList) === listCopy);
}

// ── 基準ピッチ A4 を変えると、再録音(再解析)なしで換算し直せる ──
{
  const list415 = toNoteList(pitchFrames, 415);
  const d415 = buildScoreData(list415, 120, endSec);
  check('基準 415: 同じ pitchFrames から、半音高い音(61 62→63 …)に換算し直される',
    J(d415.notesJson.notes.map(n => n.note)) === J([61, 63, 65, 66]), fmt(d415.notesJson.notes));
  check('基準 415: .ly の音名も変わる(シャープ表記)', body(d415.ly) === 'cis4 dis4 f4 fis4 |', body(d415.ly));
  check('基準 415: 換算し直しても pitchFrames は変更されない', J(pitchFrames) === framesCopy);
  const back = buildScoreData(toNoteList(pitchFrames, 440), 120, endSec);
  check('基準を 440 に戻すと、元の結果に戻る', J(back.notesJson) === J(data.notesJson));
}

// ── サンプル旋律(量子化済みの notes.json)から .ly / MIDI ──
{
  const sample = { bpm: 90, notes: [[60, 0, 4], [62, 4, 4], [64, 8, 4], [65, 12, 4], [64, 16, 4], [62, 20, 4], [60, 24, 8]].map(([note, start_u, dur_u]) => ({ note, start_u, dur_u })) };
  const s = buildFromNotesJson(sample);
  const m = parseMidi(s.midiBytes);
  check('サンプル旋律: .ly(c4 d4 e4 f4 | e4 d4 c2 |、テンポ 90)と MIDI(7 音)ができる',
    body(s.ly) === 'c4 d4 e4 f4 | e4 d4 c2 |' && s.ly.includes('\\tempo 4 = 90') && m.notes.length === 7 && m.tempo === Math.round(60000000 / 90));
}

// ── trace(デバッグ表示のための観測)は、結果に影響しない ──
{
  const plain = toNoteList(pitchFrames, 440);
  const trace = {};
  const traced = toNoteList(pitchFrames, 440, trace);
  check('trace: 渡しても渡さなくても、音符列は完全に同じ', J(traced) === J(plain));
  check('trace: trace.smoothedFrames は、独立に呼んだ smoothPitch の結果と同じ', J(trace.smoothedFrames) === J(smoothPitch(pitchFrames, 440)));
  check('trace: trace.noteList は、戻り値と同じ音符列', J(trace.noteList) === J(traced));
  check('trace: 入力(pitchFrames)を変更しない', J(pitchFrames) === framesCopy);

  // 基準ピッチを変えたときも、同じ(trace の有無で結果が変わらない)
  const t415 = {};
  check('trace: 基準 415 でも、渡しても渡さなくても同じ', J(toNoteList(pitchFrames, 415, t415)) === J(toNoteList(pitchFrames, 415)) && J(t415.smoothedFrames) === J(smoothPitch(pitchFrames, 415)));

  // 後段(量子化・.ly・MIDI)の結果も、trace を通した音符列で変わらない
  const viaTrace = buildScoreData(traced, 120, endSec);
  check('trace: trace を通した音符列から作った notes.json・.ly・MIDI は、通さないときと同じ',
    J(viaTrace.notesJson) === J(data.notesJson) && viaTrace.ly === data.ly && J(Array.from(viaTrace.midiBytes)) === J(Array.from(data.midiBytes)));

  // 音が検出できないとき: 例外は trace の有無で同じ。trace には、例外の前までの値が残る
  const silent = detectPitch(synth([[null, 2.0]]));
  const catchOf = (fn) => { try { fn(); return null; } catch (e) { return e; } };
  const eNo = catchOf(() => toNoteList(silent, 440));
  const tr = {};
  const eYes = catchOf(() => toNoteList(silent, 440, tr));
  check('trace: 音が検出できないときの例外は、渡しても渡さなくても同じ(ConversionError と同じ文言)',
    eNo instanceof ConversionError && eYes instanceof ConversionError && eNo.message === eYes.message);
  check('trace: そのとき trace には、平滑化の結果(全部無声)と空の音符列が残る', tr.smoothedFrames.length === silent.length && tr.smoothedFrames.every(f => f.midi === null) && tr.noteList.length === 0);
}

// ── 失敗は、画面に出せる理由つきの例外にする ──
{
  const throwsConv = (fn, re) => { try { fn(); return null; } catch (e) { return e instanceof ConversionError && re.test(e.message) ? true : `${e.name}: ${e.message}`; } };
  const silent = detectPitch(synth([[null, 3.0]]));
  const r1 = throwsConv(() => toNoteList(silent, 440), /音の高さを検出できませんでした/);
  check('失敗: 無音の録音は ConversionError(理由つき)', r1 === true, r1 === true ? '' : String(r1));

  for (const bad of [39, 241, 120.5, NaN, '120', 0, -120, null]) {
    const r = throwsConv(() => buildScoreData(noteList, bad, endSec), /BPM は 40〜240 の整数/);
    check(`失敗: BPM が ${J(bad)} なら ConversionError`, r === true, r === true ? '' : String(r));
  }
  check('BPM の範囲の端(40 と 240)は使える', isValidBpm(BPM_MIN) && isValidBpm(BPM_MAX) && !isValidBpm(BPM_MIN - 1) && !isValidBpm(BPM_MAX + 1));
  check('BPM の端(40 と 240)で変換できる', buildScoreData(noteList, 40, endSec).notesJson.bpm === 40 && buildScoreData(noteList, 240, endSec).notesJson.bpm === 240);

  let msg = null;
  try { buildScoreData(noteList, 120, NaN); } catch (e) { msg = e.message; }
  check('失敗: endSec が NaN なら例外', msg !== null && /endSec/.test(msg), msg ?? '');
}

// ── 60 秒の録音(マイク録音の最大長)の変換時間。Node 上の実測 ──
{
  // ド レ ミ ファ ミ レ を 0.5 秒ずつ 119 音 + 末尾に無音 0.5 秒 = 60 秒
  const pattern = [60, 62, 64, 65, 64, 62];
  const parts = Array.from({ length: 119 }, (_, i) => [pattern[i % pattern.length], 0.5]);
  parts.push([null, 0.5]);
  const long = synth(parts);
  const t0 = performance.now();
  const frames = detectPitch(long);
  const t1 = performance.now();
  const list = toNoteList(frames, 440);
  const t2 = performance.now();
  const d = buildScoreData(list, 120, long.length / SR);
  const t3 = performance.now();
  const ms = (x) => Math.round(x);
  console.log(`INFO  60 秒(${(long.length / SR).toFixed(1)} 秒)の変換時間(Node): ピッチ検出 ${ms(t1 - t0)}ms / 音符化 ${ms(t2 - t1)}ms / 量子化+.ly+MIDI ${ms(t3 - t2)}ms (量子化 ${ms(d.timings.quantizeMs)} / .ly ${ms(d.timings.lilypondMs)} / MIDI ${ms(d.timings.midiMs)})`);
  const sounding = d.notesJson.notes.filter(n => n.note !== -1);
  check('60 秒の録音: 119 音が、4 ユニットずつの 4 分音符に量子化される(.ly と MIDI も作れる)',
    sounding.length === 119 && sounding.every(n => n.dur_u === 4) && d.ly.length > 0 && d.midiBytes.length > 0, `${sounding.length} 音 ${J(sounding.slice(0, 3))}…`);
  check('60 秒の録音: 検出から .ly・MIDI までが 20 秒以内(退行の目安)', (t3 - t0) < 20000, `${ms(t3 - t0)}ms`);
}

// ── ConversionError の種類(画面の表示言語で理由を選ぶため)。メッセージは変えない ──
{
  const code = (fn) => { try { fn(); return 'no throw'; } catch (e) { return e instanceof ConversionError ? e.code : `other: ${e.message}`; } };
  check('ConversionError: 音が検出できない → NO_PITCH', code(() => toNoteList([{ time: 0.05, freq: null }, { time: 0.06, freq: null }], 440)) === 'NO_PITCH');
  check('ConversionError: BPM 範囲外 → BAD_BPM', code(() => buildScoreData([{ midi: 60, startSec: 0, durSec: 1 }], 10, 1)) === 'BAD_BPM');
  check('ConversionError: code を渡さなければ null', new ConversionError('x').code === null);
}
console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
