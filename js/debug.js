/**
 * debug.js
 * 責務：デバッグ表示の整形（DOM に触らない純粋関数）
 *
 * 変換パイプラインの各段で何が起きたかを、人が読めるテキストにする。観測だけで、変換の結果には影響しない
 * （ここの関数は、変換で使った値を読んで文字列にするだけで、書き換えない）。
 * 画面（main.js）は、変換のたびに「実際に使われた中間の値」を集め、buildDebugReport() に渡して表示する。
 * テキストは、そのままコピーして報告に貼れる形にしてある。
 */

import { freqToNote } from './pitch.js';

/** 無声(音が検出されなかったフレーム)の表記 */
export const UNVOICED = '無';

const SOLFEGE = ['ド', 'ド#', 'レ', 'レ#', 'ミ', 'ファ', 'ファ#', 'ソ', 'ソ#', 'ラ', 'ラ#', 'シ'];

/** MIDI ノート番号 → 音名(ド4 = C4 = 60)。オクターブ違いを見分けられるよう、番号を付ける。null は無声 */
export function midiLabel(midi) {
  if (midi === null || midi === undefined) return UNVOICED;
  return `${SOLFEGE[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** ピッチ検出の結果(周波数のフレーム列) → 音名の列。基準ピッチ A4 で換算する(平滑化の前の、生の値) */
export function pitchFrameLabels(frames, refA4) {
  return frames.map(f => (f.freq === null ? UNVOICED : midiLabel(freqToNote(f.freq, refA4).midi)));
}

/** 平滑化の後のフレーム列({time, midi}) → 音名の列 */
export function smoothedFrameLabels(frames) {
  return frames.map(f => midiLabel(f.midi));
}

/** 列をランレングス圧縮する: ['ド4','ド4','無'] → [{label:'ド4', count:2}, {label:'無', count:1}] */
export function runLengthEncode(labels) {
  const runs = [];
  for (const label of labels) {
    const last = runs[runs.length - 1];
    if (last && last.label === label) last.count++;
    else runs.push({ label, count: 1 });
  }
  return runs;
}

/** ランレングスを「ド4×42 → レ4×38 → 無×5」の形にする */
export function formatRuns(runs) {
  return runs.map(r => `${r.label}×${r.count}`).join(' → ');
}

/** 隣り合うフレームで音名が変わった回数(無声との行き来も数える) */
export function countTransitions(labels) {
  let n = 0;
  for (let i = 1; i < labels.length; i++) if (labels[i] !== labels[i - 1]) n++;
  return n;
}

/**
 * 波形の音量: 最大(絶対値の最大)、平均(絶対値の平均)、RMS。値は -1〜1 の振幅。
 * @param {Float32Array|number[]} samples
 */
export function audioStats(samples) {
  let peak = 0;
  let sumAbs = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    sumAbs += a;
    sumSq += a * a;
  }
  const n = samples.length || 1;
  return { samples: samples.length, peak, meanAbs: sumAbs / n, rms: Math.sqrt(sumSq / n) };
}

/** 録音(AudioBuffer)の、長さ・サンプルレート・音量。チャンネルが複数あれば先頭のチャンネルで測る */
export function recordingStats(audioBuffer) {
  return {
    durationSec: audioBuffer.duration,
    sampleRate: audioBuffer.sampleRate,
    channels: audioBuffer.numberOfChannels,
    ...audioStats(audioBuffer.getChannelData(0)),
  };
}

/** 音符化の後の音符列 → 1 行ずつの文字列 */
export function formatNoteList(noteList) {
  return noteList.map((n, i) =>
    `${String(i + 1).padStart(2, ' ')}. ${midiLabel(n.midi)}(MIDI ${n.midi})  開始 ${n.startSec.toFixed(3)} 秒  長さ ${n.durSec.toFixed(3)} 秒`);
}

const dbfs = (x) => (x > 0 ? `${(20 * Math.log10(x)).toFixed(1)} dBFS` : '-∞ dBFS');
const amp = (x) => `${x.toFixed(4)}(${dbfs(x)})`;

/** LilyPond のログから、警告・エラーらしい行を取り出す */
/**
 * 録音(チャンネルごとの Float32Array)を 16bit PCM の WAV にする。実音声を手元の解析ツールに回すためのもの。
 * 値は -1〜1 に丸めてから整数にする。チャンネルは交互に並べる(インターリーブ)。
 * @param {Float32Array[]} channels 1 つ以上。長さはそろっていること
 * @param {number} sampleRate
 * @returns {Uint8Array}
 */
export function encodeWav(channels, sampleRate) {
  if (!Array.isArray(channels) || channels.length === 0) throw new Error('チャンネルがありません');
  const frames = channels[0].length;
  if (channels.some(c => c.length !== frames)) throw new Error('チャンネルの長さがそろっていません');
  if (!(sampleRate > 0)) throw new Error('サンプルレートが不正です');
  const nch = channels.length;
  const dataBytes = frames * nch * 2;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  const tag = (off, str) => { for (let i = 0; i < 4; i++) out[off + i] = str.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * nch * 2, true); v.setUint16(32, nch * 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(off, Math.round(x < 0 ? x * 32768 : x * 32767), true);
      off += 2;
    }
  }
  return out;
}

/**
 * 描画の例外を、デバッグ用の記録にする。画面に出す 1 行の理由とは別に、全文を残す。
 * Error 以外が投げられても(文字列、オブジェクトなど)、読める形にする。
 * @param {*} err 投げられた値
 * @param {string} ly 描画しようとした .ly
 * @param {number} elapsedMs 描画を始めてから失敗するまでの時間
 */
export function describeRenderFailure(err, ly, elapsedMs) {
  let message;
  if (err && typeof err.message === 'string' && err.message !== '') {
    message = err.message;
  } else if (typeof err === 'string' && err !== '') {
    message = err;
  } else {
    try { message = JSON.stringify(err); } catch { message = undefined; }
    if (message === undefined || message === '{}') message = String(err);
    if (err && err.name) message = `${err.name}: ${message}`;
  }
  const stack = err && typeof err.stack === 'string' ? err.stack : '';
  return { message, stack, ly, elapsedMs };
}

function problemLines(logs) {
  return (logs ?? []).filter(l => /warning|error|fatal|failed|barcheck/i.test(l));
}

/**
 * デバッグレポート(テキスト)を組み立てる。
 *
 * @param {object} s - 画面が集めた状態
 * @param {Date} s.now
 * @param {{userAgent?: string, secureContext?: boolean}} [s.env]
 * @param {{a4: number|null, bpm: number|null, a4Text: string, bpmText: string}} s.settings - 画面の入力(不正なら a4 / bpm は null)
 * @param {object|null} s.recording - recordingStats() の結果
 * @param {object|null} s.analysis - 解析用音声の audioStats() + { audioSec, sampleRate, resampleMs, detectMs }
 * @param {Array|null} s.pitchFrames - ピッチ検出の結果
 * @param {object|null} s.convert - 最後の変換で実際に使われた値
 *   { source:'recording'|'sample', ok:boolean|null, error?, a4, bpm, endSec, smoothedFrames, noteList, notesJson, ly, logs, renderError }
 * @returns {string}
 */
export function buildDebugReport(s) {
  const L = [];
  const c = s.convert;

  L.push('Hum2Score デバッグレポート');
  L.push(`作成: ${s.now.toISOString()}`);
  if (s.env) {
    L.push(`環境: ${s.env.userAgent ?? '不明'}`);
    L.push(`安全な接続(https か localhost): ${s.env.secureContext ? 'はい' : 'いいえ'}`);
  }
  L.push(`画面の設定: 基準ピッチ A4 = ${s.settings.a4Text} Hz${s.settings.a4 === null ? '(不正な値)' : ''} / BPM = ${s.settings.bpmText}${s.settings.bpm === null ? '(不正な値)' : ''}`);

  // 最後の変換の結果
  if (!c) {
    L.push('最後の変換: まだ実行していません');
  } else if (c.ok === null) {
    L.push('最後の変換: 実行中、または途中で打ち切られました');
  } else if (c.ok === false) {
    L.push(`最後の変換: 失敗 — ${c.error}`);
  } else if (c.renderError) {
    L.push(`最後の変換: .ly と MIDI は成功、描画に失敗 — ${c.renderError}`);
  } else if (c.source === 'sample') {
    L.push(`最後の変換: 成功(入力元: サンプル旋律 / BPM ${c.bpm})`);
  } else {
    L.push(`最後の変換: 成功(入力元: 録音 / 基準 A4 = ${c.a4} Hz / BPM ${c.bpm} / endSec ${c.endSec.toFixed(3)} 秒)`);
  }

  // ── 1. 録音 ──
  L.push('', '=== 1. 録音 ===');
  if (s.recording) {
    const r = s.recording;
    L.push(`長さ: ${r.durationSec.toFixed(3)} 秒`);
    L.push(`サンプルレート: ${r.sampleRate} Hz(チャンネル数 ${r.channels})`);
    L.push(`最大音量: ${amp(r.peak)}`);
    L.push(`平均音量: ${amp(r.meanAbs)} (絶対値の平均)  /  RMS ${amp(r.rms)}`);
  } else {
    L.push('録音はありません。');
  }
  if (s.analysis) {
    const a = s.analysis;
    L.push(`解析用に変換した音声: ${a.sampleRate} Hz モノラル / ${a.audioSec.toFixed(3)} 秒 / 最大 ${amp(a.peak)} / 平均 ${amp(a.meanAbs)} / RMS ${amp(a.rms)}`);
    L.push(`  (リサンプル ${Math.round(a.resampleMs)}ms、ピッチ検出 ${Math.round(a.detectMs)}ms)`);
  }

  // ── 2. ピッチ検出 ──
  L.push('', '=== 2. ピッチ検出(平滑化の前) ===');
  const labelA4 = s.settings.a4 ?? (c && c.a4) ?? null;
  let pitchLabels = null;
  if (!s.pitchFrames) {
    L.push('ピッチ検出の結果はまだありません(録音を解析すると表示されます)。');
  } else {
    const frames = s.pitchFrames;
    const voiced = frames.filter(f => f.freq !== null).length;
    const hop = frames.length > 1 ? (frames[1].time - frames[0].time) * 1000 : null;
    L.push(`全フレーム数: ${frames.length}${hop !== null ? `(1 フレーム ≒ ${hop.toFixed(1)} ms、先頭フレームの時刻 ${frames[0].time.toFixed(3)} 秒)` : ''}`);
    L.push(`有声フレーム: ${voiced} / ${frames.length}(${frames.length ? ((100 * voiced) / frames.length).toFixed(1) : '0.0'}%)`);
    if (labelA4 === null) {
      L.push('音名の並び: 基準ピッチ A4 が不正な値のため、表示できません。');
    } else {
      pitchLabels = pitchFrameLabels(frames, labelA4);
      L.push(`音名の並び(基準 A4 = ${labelA4} Hz。${UNVOICED} = 無声):`);
      L.push(formatRuns(runLengthEncode(pitchLabels)) || '(空)');
      L.push(`切り替わり: ${countTransitions(pitchLabels)} 回`);
    }
  }

  // ── 3. 平滑化の後 ──
  L.push('', '=== 3. 平滑化の後(中央値フィルタ、サイズ 5) ===');
  if (c && c.smoothedFrames) {
    const labels = smoothedFrameLabels(c.smoothedFrames);
    const after = countTransitions(labels);
    L.push(`音名の並び(基準 A4 = ${c.a4} Hz。${UNVOICED} = 無声):`);
    L.push(formatRuns(runLengthEncode(labels)) || '(空)');
    const before = pitchLabels && labelA4 === c.a4 ? countTransitions(pitchLabels) : null;
    L.push(`切り替わり: ${after} 回${before !== null ? `(平滑化の前: ${before} 回)` : ''}`);
  } else if (c && c.source === 'sample') {
    L.push('サンプル旋律は量子化済みの notes.json を使うため、この段はありません。');
  } else {
    L.push('まだ変換していません。「楽譜にする」か「再変換してデバッグ更新」を押すと表示されます。');
  }

  // ── 4. 音符化の後 ──
  L.push('', '=== 4. 音符化の後(音名、開始、長さ) ===');
  if (c && c.noteList) {
    L.push(`音符: ${c.noteList.length} 個`);
    L.push(...(c.noteList.length ? formatNoteList(c.noteList) : ['(音符なし。音が検出できなかったか、短すぎる音だけでした)']));
  } else if (c && c.source === 'sample') {
    L.push('サンプル旋律は量子化済みの notes.json を使うため、この段はありません。');
  } else {
    L.push('まだ変換していません。');
  }

  // ── 5. 量子化の後 ──
  L.push('', '=== 5. 量子化の後(notes.json) ===');
  if (c && c.notesJson) {
    L.push(JSON.stringify(c.notesJson, null, 2));
  } else if (c && c.ok === false) {
    L.push('量子化まで進みませんでした。');
  } else {
    L.push('まだ変換していません。');
  }

  // ── 6. 生成 ──
  L.push('', '=== 6. 生成(.ly と LilyPond のログ) ===');
  if (c && c.ly) {
    L.push('--- .ly の全文 ---', c.ly.replace(/\n$/, ''));
  } else if (c && c.ok === false) {
    L.push('.ly の生成まで進みませんでした。');
  } else {
    L.push('まだ変換していません。');
  }
  if (c && c.ly) {
    L.push('--- LilyPond のログ ---');
    const f1 = c.renderFirstFailure;
    if (f1) {
      L.push(`1 回目の描画は失敗(${Math.round(f1.elapsedMs)} ms)。コンパイラを作り直して再試行した${c.renderError ? 'が、再試行も失敗' : '結果、成功'}`);
      L.push('--- 1 回目の例外のメッセージ全文 ---', f1.message);
      if (f1.stack) L.push('--- 1 回目の例外のスタック ---', f1.stack);
    }
    if (c.renderError) L.push(`描画エラー: ${c.renderError}`);
    const f = c.renderFailure;
    if (f) {
      L.push(`描画にかかった時間(失敗まで): ${Math.round(f.elapsedMs)} ms`);
      L.push('--- 例外のメッセージ全文 ---', f.message);
      if (f.stack) L.push('--- 例外のスタック ---', f.stack);
      L.push('--- 描画しようとした .ly の全文 ---', String(f.ly ?? '').replace(/\n$/, ''));
    }
    if (c.logs === null || c.logs === undefined) {
      if (!c.renderError) L.push('(描画を実行していない、またはまだ終わっていないため、ログはありません)');
    } else {
      const problems = problemLines(c.logs);
      L.push(`警告・エラーらしい行: ${problems.length ? `${problems.length} 件` : 'なし'}`);
      if (problems.length) L.push(...problems.map(p => `  ! ${p}`));
      L.push(...(c.logs.length ? c.logs : ['(ログの出力なし)']));
    }
  }

  return L.join('\n') + '\n';
}
