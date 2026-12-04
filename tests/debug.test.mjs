/**
 * debug.js（デバッグ表示の整形）のテスト
 * 整形の部品（音名、ランレングス、音量）と、サンプル旋律・合成サイン波・失敗・描画エラーのレポートを確かめる。
 * 実行: node tests/debug.test.mjs
 */
import {
  UNVOICED, midiLabel, runLengthEncode, formatRuns, countTransitions, audioStats, recordingStats,
  pitchFrameLabels, smoothedFrameLabels, formatNoteList, buildDebugReport, describeRenderFailure, encodeWav,
} from '../js/debug.js';
import { detectPitch } from '../js/pitch.js';
import { smoothPitch } from '../js/notes.js';
import { toNoteList, buildScoreData, buildFromNotesJson, ConversionError } from '../js/pipeline.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}
const J = (x) => JSON.stringify(x);

// ── 音名 ──
check('音名: 60 = ド4、61 = ド#4、69 = ラ4、72 = ド5、59 = シ3(オクターブ違いを見分けられる)',
  midiLabel(60) === 'ド4' && midiLabel(61) === 'ド#4' && midiLabel(69) === 'ラ4' && midiLabel(72) === 'ド5' && midiLabel(59) === 'シ3');
check('音名: null は「無」(無声)', midiLabel(null) === UNVOICED && UNVOICED === '無');
check('音名: 12 個の音名が順に並ぶ', [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71].map(midiLabel).join(' ') === 'ド4 ド#4 レ4 レ#4 ミ4 ファ4 ファ#4 ソ4 ソ#4 ラ4 ラ#4 シ4');

// ── ランレングス・切り替わり ──
{
  const runs = runLengthEncode(['ド4', 'ド4', 'ド4', '無', '無', 'レ4']);
  check('ランレングス: ド4×3 → 無×2 → レ4×1', formatRuns(runs) === 'ド4×3 → 無×2 → レ4×1', formatRuns(runs));
  check('ランレングス: 空の列は空', J(runLengthEncode([])) === '[]' && formatRuns([]) === '');
  check('ランレングス: 同じ音が離れて出ても、別の区間として数える', formatRuns(runLengthEncode(['ド4', 'レ4', 'ド4'])) === 'ド4×1 → レ4×1 → ド4×1');
  check('切り替わり: 隣り合うフレームで変わった回数(無声との行き来も数える)', countTransitions(['ド4', 'ド4', '無', 'レ4', 'レ4']) === 2 && countTransitions(['ド4', 'レ4', 'ド4']) === 2);
  check('切り替わり: 空・1 フレームは 0 回', countTransitions([]) === 0 && countTransitions(['ド4']) === 0);
}

// ── 音量 ──
{
  const s = audioStats(new Float32Array([0.5, -0.5, 0, 0]));
  check('音量: 最大 0.5、平均(絶対値の平均)0.25、RMS √0.125', s.peak === 0.5 && s.meanAbs === 0.25 && Math.abs(s.rms - Math.sqrt(0.125)) < 1e-9 && s.samples === 4, J(s));
  const z = audioStats(new Float32Array(0));
  check('音量: 空の波形は全部 0(NaN にならない)', z.peak === 0 && z.meanAbs === 0 && z.rms === 0 && z.samples === 0);
  const fake = { duration: 2.5, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => new Float32Array([1, -1, 0.5, -0.5]) };
  const r = recordingStats(fake);
  check('録音の統計: 長さ・サンプルレート・チャンネル数・音量', r.durationSec === 2.5 && r.sampleRate === 48000 && r.channels === 1 && r.peak === 1 && r.meanAbs === 0.75, J(r));
}

// ── ピッチ検出の音名(基準ピッチで換算) ──
{
  const f = (freq) => [{ time: 0, freq }];
  check('ピッチ検出の音名: 440Hz は基準 440 でラ4、基準 415 では、半音高いラ#4', pitchFrameLabels(f(440), 440)[0] === 'ラ4' && pitchFrameLabels(f(440), 415)[0] === 'ラ#4');
  check('ピッチ検出の音名: 415Hz は、基準 415 でラ4、基準 440 でソ#4', pitchFrameLabels(f(415), 415)[0] === 'ラ4' && pitchFrameLabels(f(415), 440)[0] === 'ソ#4');
  check('ピッチ検出の音名: null(無声)は「無」', pitchFrameLabels(f(null), 440)[0] === '無');
  check('平滑化後の音名: midi の列から', J(smoothedFrameLabels([{ time: 0, midi: 60 }, { time: 0, midi: null }])) === J(['ド4', '無']));
}

// ── 音符の一覧 ──
{
  const lines = formatNoteList([{ midi: 62, startSec: 0.5, durSec: 0.25 }]);
  check('音符の一覧: 音名・MIDI 番号・開始秒・長さ秒', lines.length === 1 && lines[0].includes('レ4(MIDI 62)') && lines[0].includes('開始 0.500 秒') && lines[0].includes('長さ 0.250 秒'), lines[0]);
}

// ── レポート: 合成サイン波(録音の代わり)の一本道 ──
const SR = 22050;
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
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
const section = (text, n) => {
  const m = text.match(new RegExp(`=== ${n}\\. [^\\n]*\\n([\\s\\S]*?)(?=\\n=== \\d\\.|$)`));
  return m ? m[1] : null;
};

{
  const signal = synth([[null, 0.3], [60, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [null, 1.0]]);
  const frames = detectPitch(signal);
  const endSec = signal.length / SR;
  const trace = {};
  const noteList = toNoteList(frames, 440, trace);
  const data = buildScoreData(noteList, 120, endSec);
  const snapshot = {
    now: new Date('2026-01-02T03:04:05Z'),
    env: { userAgent: 'TestAgent/1.0', secureContext: true },
    settings: { a4: 440, bpm: 120, a4Text: '440', bpmText: '120' },
    recording: { durationSec: signal.length / SR, sampleRate: 48000, channels: 1, peak: 0.5, meanAbs: 0.3, rms: 0.35, samples: 1 },
    analysis: { ...audioStats(signal), audioSec: endSec, sampleRate: SR, resampleMs: 1.2, detectMs: 98.7 },
    pitchFrames: frames,
    convert: { source: 'recording', ok: true, a4: 440, bpm: 120, endSec, smoothedFrames: trace.smoothedFrames, noteList: trace.noteList, notesJson: data.notesJson, ly: data.ly, logs: ['GNU LilyPond 2.26.0', 'Success: compilation successfully completed'], renderError: null },
  };
  const before = J(snapshot);
  const text = buildDebugReport(snapshot);
  check('レポート: 入力(スナップショット)を変更しない', J(snapshot) === before);
  check('レポート: プレーンテキストで、末尾は改行(コピーして貼れる)', typeof text === 'string' && text.endsWith('\n') && !/<[a-z]+[ >]/i.test(text));
  check('レポート: 1〜6 の見出しが順に並ぶ', [1, 2, 3, 4, 5, 6].every(n => section(text, n) !== null) && text.indexOf('=== 1.') < text.indexOf('=== 2.') && text.indexOf('=== 5.') < text.indexOf('=== 6.'));
  check('レポート: 作成日時・環境・画面の設定・最後の変換が出る',
    text.includes('2026-01-02T03:04:05.000Z') && text.includes('TestAgent/1.0') && text.includes('基準ピッチ A4 = 440 Hz / BPM = 120') && text.includes('最後の変換: 成功(入力元: 録音 / 基準 A4 = 440 Hz / BPM 120'));

  const s1 = section(text, 1);
  check('1 録音: 長さ・サンプルレート・最大音量・平均音量・解析用音声', /長さ: 3\.\d{3} 秒/.test(s1) && s1.includes('48000 Hz') && s1.includes('最大音量: 0.5000(-6.0 dBFS)') && s1.includes('平均音量: 0.3000') && s1.includes('22050 Hz モノラル') && s1.includes('リサンプル 1ms、ピッチ検出 99ms'), s1.split('\n').slice(0, 5).join(' / '));

  const s2 = section(text, 2);
  const voiced = frames.filter(f => f.freq !== null).length;
  const labels = pitchFrameLabels(frames, 440);
  const expectedRuns2 = formatRuns(runLengthEncode(labels));
  check('2 ピッチ検出: 全フレーム数と有声フレームの割合', s2.includes(`全フレーム数: ${frames.length}`) && s2.includes(`有声フレーム: ${voiced} / ${frames.length}(${(100 * voiced / frames.length).toFixed(1)}%)`), s2.split('\n').slice(0, 2).join(' / '));
  check('2 ピッチ検出: 音名の並びがランレングス圧縮で出る(無声は「無」)', s2.includes(expectedRuns2) && /無×\d+/.test(s2) && /ド4×\d+/.test(s2) && /レ4×\d+/.test(s2) && /ミ4×\d+/.test(s2) && /ファ4×\d+/.test(s2), expectedRuns2.slice(0, 120));
  check('2 ピッチ検出: 切り替わり回数', s2.includes(`切り替わり: ${countTransitions(labels)} 回`));

  const s3 = section(text, 3);
  const smoothLabels = smoothedFrameLabels(smoothPitch(frames, 440)); // 独立に計算した平滑化の結果
  check('3 平滑化の後: 音名の並びが、独立に計算した平滑化の結果と一致', s3.includes(formatRuns(runLengthEncode(smoothLabels))), formatRuns(runLengthEncode(smoothLabels)).slice(0, 100));
  check('3 平滑化の後: 切り替わり回数と、平滑化の前の回数', s3.includes(`切り替わり: ${countTransitions(smoothLabels)} 回(平滑化の前: ${countTransitions(labels)} 回)`), s3.split('\n').find(l => l.startsWith('切り替わり')));

  const s4 = section(text, 4);
  check('4 音符化の後: 音符の一覧(ド4 レ4 ミ4 ファ4、開始秒・長さ秒)', s4.includes('音符: 4 個') && ['ド4', 'レ4', 'ミ4', 'ファ4'].every((n, i) => s4.includes(`${i + 1}. ${n}(MIDI ${[60, 62, 64, 65][i]})`)) && /開始 \d\.\d{3} 秒  長さ \d\.\d{3} 秒/.test(s4), s4.split('\n').slice(1, 3).join(' / '));

  const s5 = section(text, 5);
  check('5 量子化の後: notes.json をそのまま(整形した JSON)', s5.trim() === JSON.stringify(data.notesJson, null, 2) && s5.includes('"bpm": 120') && s5.includes('"start_u": 12'));

  const s6 = section(text, 6);
  check('6 生成: .ly の全文(c4 d4 e4 f4 |)', s6.includes(data.ly.replace(/\n$/, '')) && s6.includes('c4 d4 e4 f4 |'));
  check('6 生成: LilyPond のログと、警告・エラーの件数(なし)', s6.includes('GNU LilyPond 2.26.0') && s6.includes('警告・エラーらしい行: なし'));
}

// ── レポート: サンプル旋律 ──
{
  const sample = buildFromNotesJson({ bpm: 90, notes: [[60, 0, 4], [62, 4, 4], [64, 8, 4], [65, 12, 4], [64, 16, 4], [62, 20, 4], [60, 24, 8]].map(([note, start_u, dur_u]) => ({ note, start_u, dur_u })) });
  const text = buildDebugReport({
    now: new Date(0), settings: { a4: 440, bpm: 90, a4Text: '440', bpmText: '90' },
    recording: null, analysis: null, pitchFrames: null,
    convert: { source: 'sample', ok: true, a4: null, bpm: 90, endSec: null, smoothedFrames: null, noteList: null, notesJson: sample.notesJson, ly: sample.ly, logs: ['Success: compilation successfully completed'], renderError: null },
  });
  check('サンプル旋律: 最後の変換が「入力元: サンプル旋律」になる', text.includes('最後の変換: 成功(入力元: サンプル旋律 / BPM 90)'));
  check('サンプル旋律: 録音・ピッチ検出はなし、平滑化・音符化は「この段はありません」', section(text, 1).includes('録音はありません') && section(text, 2).includes('まだありません') && section(text, 3).includes('この段はありません') && section(text, 4).includes('この段はありません'));
  check('サンプル旋律: notes.json(7 音、bpm 90)と .ly の全文が出る', section(text, 5).includes('"bpm": 90') && (section(text, 5).match(/"note"/g) || []).length === 7 && section(text, 6).includes('c4 d4 e4 f4 |') && section(text, 6).includes('\\tempo 4 = 90'));
}

// ── レポート: 失敗(無音の録音) ──
{
  const frames = detectPitch(synth([[null, 2.0]]));
  const trace = {};
  let err = null;
  try { toNoteList(frames, 440, trace); } catch (e) { err = e; }
  const text = buildDebugReport({
    now: new Date(0), settings: { a4: 440, bpm: 120, a4Text: '440', bpmText: '120' },
    recording: { durationSec: 2, sampleRate: 48000, channels: 1, peak: 0, meanAbs: 0, rms: 0, samples: 1 }, analysis: null, pitchFrames: frames,
    convert: { source: 'recording', ok: false, error: err.message, a4: 440, bpm: 120, endSec: 2, smoothedFrames: trace.smoothedFrames, noteList: trace.noteList, notesJson: null, ly: null, logs: null, renderError: null },
  });
  check('失敗: 例外は ConversionError で、trace には例外の前の値(平滑化の結果・空の音符列)が残っている',
    err instanceof ConversionError && trace.smoothedFrames.length === frames.length && trace.noteList.length === 0);
  check('失敗: 最後の変換が「失敗 — 理由」になる', text.includes('最後の変換: 失敗 — 音の高さを検出できませんでした'));
  check('失敗: 有声フレーム 0%、平滑化の後も全部「無」', section(text, 2).includes('有声フレーム: 0 /') && section(text, 2).includes(`無×${frames.length}`) && section(text, 3).includes(`無×${frames.length}`));
  check('失敗: 音符は 0 個で理由を添える。量子化・生成には進まない', section(text, 4).includes('音符: 0 個') && section(text, 4).includes('音符なし') && section(text, 5).includes('量子化まで進みませんでした') && section(text, 6).includes('生成まで進みませんでした'));
  check('失敗: 録音の音量(最大 0)も出る', section(text, 1).includes('最大音量: 0.0000(-∞ dBFS)'));
}

// ── レポート: 描画の失敗・警告のログ ──
{
  const sample = buildFromNotesJson({ bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: 4 }] });
  const base = { now: new Date(0), settings: { a4: 440, bpm: 120, a4Text: '440', bpmText: '120' }, recording: null, analysis: null, pitchFrames: null };
  const warn = buildDebugReport({ ...base, convert: { source: 'sample', ok: true, a4: null, bpm: 120, endSec: null, smoothedFrames: null, noteList: null, notesJson: sample.notesJson, ly: sample.ly, logs: ['programming error: something', 'warning: Barcheck failed at: 3/4', 'Success: compilation successfully completed'], renderError: null } });
  check('ログ: 警告・エラーらしい行を件数と一緒に取り出し、ログ全体も出す', section(warn, 6).includes('警告・エラーらしい行: 2 件') && section(warn, 6).includes('  ! warning: Barcheck failed at: 3/4') && section(warn, 6).includes('Success: compilation successfully completed'));
  const renderErr = buildDebugReport({ ...base, convert: { source: 'sample', ok: true, a4: null, bpm: 120, endSec: null, smoothedFrames: null, noteList: null, notesJson: sample.notesJson, ly: sample.ly, logs: null, renderError: 'TypeError: Failed to fetch' } });
  check('描画の失敗: 「.ly と MIDI は成功、描画に失敗」と理由が出て、.ly は残る', renderErr.includes('最後の変換: .ly と MIDI は成功、描画に失敗 — TypeError: Failed to fetch') && section(renderErr, 6).includes('描画エラー: TypeError: Failed to fetch') && section(renderErr, 6).includes('\\version "2.26.0"'));
  const pending = buildDebugReport({ ...base, convert: { source: 'sample', ok: true, a4: null, bpm: 120, endSec: null, smoothedFrames: null, noteList: null, notesJson: sample.notesJson, ly: sample.ly, logs: null, renderError: null } });
  check('ログ: 描画がまだのときは、その旨を書く', section(pending, 6).includes('描画を実行していない、またはまだ終わっていない'));
}

// ── レポート: 描画の例外の全文を残す ──
{
  const sample = buildFromNotesJson({ bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: 4 }] });
  const base = { now: new Date(0), settings: { a4: 440, bpm: 120, a4Text: '440', bpmText: '120' }, recording: null, analysis: null, pitchFrames: null };
  const multi = new Error('RuntimeError: memory access out of bounds\n    at wasm-function[1234]\n    at compile (lilypond.js:1)');
  const f = describeRenderFailure(multi, sample.ly, 1234.6);
  check('describeRenderFailure: メッセージは改行を含む全文、.ly と時間もそのまま', f.message === multi.message && f.message.includes('wasm-function[1234]') && f.ly === sample.ly && f.elapsedMs === 1234.6 && typeof f.stack === 'string');
  const text = buildDebugReport({ ...base, convert: { source: 'sample', ok: true, a4: null, bpm: 120, endSec: null, smoothedFrames: null, noteList: null, notesJson: sample.notesJson, ly: sample.ly, logs: null, renderError: 'RuntimeError: memory access out of bounds', renderFailure: f } });
  const s6 = section(text, 6);
  check('描画の例外: フェーズ6に 1 行の理由とは別に、メッセージ全文(複数行)が残る', s6.includes('描画エラー: RuntimeError: memory access out of bounds\n') && s6.includes('--- 例外のメッセージ全文 ---\nRuntimeError: memory access out of bounds\n    at wasm-function[1234]\n    at compile (lilypond.js:1)'));
  check('描画の例外: 描画しようとした .ly の全文が残る', s6.includes('--- 描画しようとした .ly の全文 ---\n' + sample.ly.replace(/\n$/, '')));
  check('描画の例外: 失敗までの時間(ms)が残る', s6.includes('描画にかかった時間(失敗まで): 1235 ms'));
  const str = describeRenderFailure('Failed to fetch', 'x', 5);
  check('文字列が投げられても、メッセージ全文になる', str.message === 'Failed to fetch' && str.stack === '');
  const obj = describeRenderFailure({ name: 'abort', code: 7 }, 'x', 5);
  check('Error でない物が投げられても、中身が読める(空にならない)', obj.message.includes('abort') && obj.message.includes('7'));
  const empty = describeRenderFailure(new Error(''), 'x', 5);
  check('メッセージが空の例外でも、空欄にならない', empty.message.length > 0);
  const ok = buildDebugReport({ ...base, convert: { source: 'sample', ok: true, a4: null, bpm: 120, endSec: null, smoothedFrames: null, noteList: null, notesJson: sample.notesJson, ly: sample.ly, logs: ['Success'], renderError: null } });
  check('成功時は例外欄を出さない', !section(ok, 6).includes('例外のメッセージ全文'));
}
// ── 描画の再試行の記録 ──
{
  const sample = buildFromNotesJson({ bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: 4 }] });
  const base = { now: new Date(0), settings: { a4: 440, bpm: 120, a4Text: '440', bpmText: '120' }, recording: null, analysis: null, pitchFrames: null };
  const conv = { source: 'sample', ok: true, a4: null, bpm: 120, endSec: null, smoothedFrames: null, noteList: null, notesJson: sample.notesJson, ly: sample.ly };
  const first = describeRenderFailure(new Error('RuntimeError: unreachable\n    at wasm-function[9]'), sample.ly, 812);
  const okAfter = buildDebugReport({ ...base, convert: { ...conv, logs: ['Success'], renderError: null, renderFirstFailure: first } });
  check('再試行で成功: 1 回目の失敗と全文がフェーズ6に残り、「成功」と書く', section(okAfter, 6).includes('1 回目の描画は失敗(812 ms)。コンパイラを作り直して再試行した結果、成功') && section(okAfter, 6).includes('--- 1 回目の例外のメッセージ全文 ---\nRuntimeError: unreachable\n    at wasm-function[9]'));
  const final = describeRenderFailure(new Error('TypeError: Failed to fetch'), sample.ly, 2000);
  const bothFail = buildDebugReport({ ...base, convert: { ...conv, logs: null, renderError: 'TypeError: Failed to fetch', renderFirstFailure: first, renderFailure: final } });
  check('再試行も失敗: 1 回目と最後の両方の全文、.ly、失敗までの時間が残る', section(bothFail, 6).includes('再試行も失敗') && section(bothFail, 6).includes('1 回目の例外のメッセージ全文') && section(bothFail, 6).includes('--- 例外のメッセージ全文 ---\nTypeError: Failed to fetch') && section(bothFail, 6).includes('描画にかかった時間(失敗まで): 2000 ms') && section(bothFail, 6).includes('--- 描画しようとした .ly の全文 ---'));
}
// ── 録音の WAV 書き出し ──
{
  const ch = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]);
  const wav = encodeWav([ch], 22050);
  const v = new DataView(wav.buffer);
  const str = (o) => String.fromCharCode(...wav.slice(o, o + 4));
  check('WAV: ヘッダ(RIFF/WAVE/fmt/data)とサイズ', str(0) === 'RIFF' && str(8) === 'WAVE' && str(12) === 'fmt ' && str(36) === 'data' && v.getUint32(4, true) === wav.length - 8 && v.getUint32(40, true) === ch.length * 2 && wav.length === 44 + ch.length * 2);
  check('WAV: PCM 16bit・モノラル・サンプルレート・バイトレート', v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 && v.getUint32(24, true) === 22050 && v.getUint32(28, true) === 44100 && v.getUint16(32, true) === 2 && v.getUint16(34, true) === 16);
  const s = (i) => v.getInt16(44 + i * 2, true);
  check('WAV: 値の変換（0, ±0.5, ±1 と、範囲外は ±1 に丸める）', s(0) === 0 && s(1) === 16384 && s(2) === -16384 && s(3) === 32767 && s(4) === -32768 && s(5) === 32767 && s(6) === -32768, [0, 1, 2, 3, 4, 5, 6].map(s).join(','));
  const st = encodeWav([new Float32Array([0.5, 0.25]), new Float32Array([-0.5, -0.25])], 48000);
  const sv = new DataView(st.buffer);
  check('WAV: 2ch は交互に並べる', sv.getUint16(22, true) === 2 && sv.getUint16(32, true) === 4 && sv.getInt16(44, true) === 16384 && sv.getInt16(46, true) === -16384 && sv.getInt16(48, true) === 8192 && sv.getInt16(50, true) === -8192);
  const thrown = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
  check('WAV: 空・長さ不一致・不正なサンプルレートは例外', thrown(() => encodeWav([], 44100)) !== null && thrown(() => encodeWav([new Float32Array(2), new Float32Array(3)], 44100)) !== null && thrown(() => encodeWav([new Float32Array(2)], 0)) !== null);
}
// ── レポート: まだ変換していない・不正な設定 ──
{
  const text = buildDebugReport({ now: new Date(0), settings: { a4: null, bpm: null, a4Text: '99', bpmText: '120.5' }, recording: null, analysis: null, pitchFrames: null, convert: null });
  check('未変換: 最後の変換は「まだ実行していません」、各段は案内を出す', text.includes('最後の変換: まだ実行していません') && section(text, 3).includes('まだ変換していません') && section(text, 5).includes('まだ変換していません') && section(text, 6).includes('まだ変換していません'));
  check('不正な設定: 入力をそのまま示し「不正な値」と書く', text.includes('基準ピッチ A4 = 99 Hz(不正な値)') && text.includes('BPM = 120.5(不正な値)'));
  const frames = [{ time: 0.046, freq: 440 }, { time: 0.058, freq: null }];
  const t2 = buildDebugReport({ now: new Date(0), settings: { a4: null, bpm: 120, a4Text: '', bpmText: '120' }, recording: null, analysis: null, pitchFrames: frames, convert: null });
  check('基準ピッチが不正なときは、音名を出さずに理由を書く(フレーム数は出る)', section(t2, 2).includes('全フレーム数: 2') && section(t2, 2).includes('基準ピッチ A4 が不正な値のため'));
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
