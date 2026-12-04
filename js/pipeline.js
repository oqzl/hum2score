/**
 * pipeline.js
 * 責務：変換の一本道（ピッチ検出の結果 → 音符化 → 量子化 → .ly / MIDI）。DOM に触らない純粋関数
 *
 * main.js（UI 配線）が、ボタンや入力の変更に応じて、必要な段だけを呼び直す：
 *   録音ごとに 1 回      : pitch.detectPitch(音声)               → pitchFrames（周波数のフレーム列）
 *   基準ピッチ A4 の変更 : toNoteList(pitchFrames, a4)            → noteList（音符列。秒単位）
 *   BPM の変更           : buildScoreData(noteList, bpm, endSec)  → 量子化 → .ly / MIDI（音符列は作り直さない）
 * 描画（LilyPond WASM → SVG）はブラウザ専用なので lilypond.js の renderSVG に任せる。
 */

import { smoothPitch, notesFromFrames, absorbSlides } from './notes.js';
import { quantize } from './quantize.js';
import { generateLilypond } from './lilypond.js';
import { generateMIDI } from './midi.js';

/** BPM 入力の範囲（整数のみ。generateLilypond が整数の BPM だけ受け付けるため）*/
export const BPM_MIN = 40;
export const BPM_MAX = 240;

/** 画面にそのまま出せる理由つきの失敗（音が検出できない、BPM が範囲外 など） */
export class ConversionError extends Error {
  /**
   * @param {string} message - 理由（日本語）
   * @param {string} [code] - 画面の表示言語に合わせて理由を出すための種類（'NO_PITCH' | 'BAD_BPM' | 'NO_NOTES'）
   */
  constructor(message, code = null) {
    super(message);
    this.name = 'ConversionError';
    this.code = code;
  }
}

/** BPM として使える値か（BPM_MIN〜BPM_MAX の整数） */
export function isValidBpm(bpm) {
  return Number.isInteger(bpm) && bpm >= BPM_MIN && bpm <= BPM_MAX;
}

/**
 * ピッチ検出の結果 → 音符列。基準ピッチ A4 で MIDI ノート番号に換算し、平滑化して音符にし、滑り寄せをかける。
 * 録音の再解析はしない（pitchFrames は録音ごとに 1 回だけ作ればよい）。
 *
 * @param {Array<{time: number, freq: number|null}>} pitchFrames - pitch.detectPitch の出力
 * @param {number} refA4 - 基準ピッチ A4（Hz）
 * @param {object} [trace] - デバッグ表示のための観測用。渡すと、途中の値を trace.smoothedFrames（平滑化の後のフレーム列）と
 *   trace.noteList（音符列）に書き込む。結果には影響しない（渡さなくても、渡しても、戻り値と例外は同じ）。
 *   音が検出できずに例外になるときも、書き込みは例外の前に済んでいる
 * @returns {Array<{midi: number, startSec: number, durSec: number}>} 1 つ以上
 * @throws {ConversionError} 音が 1 つも検出できなかったとき
 */
export function toNoteList(pitchFrames, refA4, trace = null) {
  const smoothed = smoothPitch(pitchFrames, refA4);
  if (trace) trace.smoothedFrames = smoothed;
  // 音符化の直後に、半音違いの短い滑り込みを次の長い音へまとめる（滑り寄せ）。デバッグの「4. 音符化の後」はこの後の列
  const noteList = absorbSlides(notesFromFrames(smoothed));
  if (trace) trace.noteList = noteList;
  if (noteList.length === 0) {
    throw new ConversionError('音の高さを検出できませんでした。無音に近い、短すぎる、または雑音が多い録音かもしれません。', 'NO_PITCH');
  }
  return noteList;
}

/**
 * notes.json → .ly と MIDI。サンプル旋律のように、量子化済みの notes.json から作るときに使う。
 *
 * @param {{bpm: number, notes: Array<{note: number, start_u: number, dur_u: number}>}} notesJson
 * @returns {{notesJson: object, ly: string, midiBytes: Uint8Array, timings: {lilypondMs: number, midiMs: number}}}
 */
export function buildFromNotesJson(notesJson) {
  const t0 = performance.now();
  const ly = generateLilypond(notesJson);
  const t1 = performance.now();
  const midiBytes = generateMIDI(notesJson);
  const t2 = performance.now();
  return { notesJson, ly, midiBytes, timings: { lilypondMs: t1 - t0, midiMs: t2 - t1 } };
}

/**
 * 音符列 → 量子化 → notes.json / .ly / MIDI。BPM を変えたときは、保持している音符列でこれだけを呼び直す。
 *
 * @param {Array<{midi: number, startSec: number, durSec: number}>} noteList - toNoteList の出力。変更しない
 * @param {number} bpm - BPM_MIN〜BPM_MAX の整数
 * @param {number} endSec - 解析した音声の長さ（秒）。最後の音の長さの調整に必要（T8: quantize の endSec）
 * @returns {{notesJson: object, ly: string, midiBytes: Uint8Array, timings: {quantizeMs: number, lilypondMs: number, midiMs: number}}}
 * @throws {ConversionError} BPM が範囲外のとき、量子化で音符が残らなかったとき
 */
export function buildScoreData(noteList, bpm, endSec) {
  if (!isValidBpm(bpm)) {
    throw new ConversionError(`BPM は ${BPM_MIN}〜${BPM_MAX} の整数で指定してください（受け取った値: ${bpm}）`, 'BAD_BPM');
  }
  if (!Number.isFinite(endSec)) {
    throw new Error(`endSec（解析した音声の長さ）は有限の数で指定してください（受け取った値: ${endSec}）`);
  }
  const t0 = performance.now();
  const notesJson = quantize(noteList, bpm, { endSec });
  const quantizeMs = performance.now() - t0;
  if (!notesJson.notes.some(n => n.note !== -1)) {
    throw new ConversionError('音符を作れませんでした。録音が短すぎるか、音が途切れすぎている可能性があります。', 'NO_NOTES');
  }
  const built = buildFromNotesJson(notesJson);
  return { ...built, timings: { quantizeMs, ...built.timings } };
}
