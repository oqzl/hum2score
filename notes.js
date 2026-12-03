/**
 * notes.js
 * 責務：平滑化と音符化（DOM に触らない純粋関数）
 * 入力 → 出力：フレーム列 → 音符列 { midi, startSec, durSec }
 *
 * 処理（tech.md 準拠）：
 *   - MIDI 化 + 中央値フィルタ（サイズ5）                   … T6（実装済み）
 *   - 80ms 未満の音は長い方の隣へ吸収                        … T7（未実装）
 *   - 同じ音に挟まれた 90ms 以下の無声は瞬断として埋める      … T7（未実装）
 */

import { freqToNote } from './pitch.js';

/** 中央値フィルタの窓サイズ（tech.md: 5） */
export const MEDIAN_WINDOW = 5;

/**
 * 整数配列の中央値。要素数が偶数のときは中央の 2 値のうち prefer に近い方を返す。
 * @param {number[]} values - 1 個以上
 * @param {number} prefer - 偶数個のときに近い方を選ぶ基準値
 * @returns {number}
 */
function median(values, prefer) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n % 2 === 1) return sorted[(n - 1) / 2];
  const lo = sorted[n / 2 - 1];
  const hi = sorted[n / 2];
  return Math.abs(lo - prefer) <= Math.abs(hi - prefer) ? lo : hi;
}

/**
 * 平滑化：周波数を MIDI ノート番号にし、中央値フィルタ（サイズ5）をかける。
 *
 * - 窓は注目フレームの前後 2 フレームずつ。両端では窓が欠けた分だけ狭くなる
 * - 窓の中央値は有声フレームだけで取る。無声フレームは値として数えない
 * - 無声フレーム（freq が null）は無声のまま残す。穴埋めはしない（T7 の担当）
 * - 入力は変更しない。出力は入力と同じ長さ・同じ time
 *
 * @param {Array<{time: number, freq: number|null}>} frames - detectPitch の出力
 * @param {number} [refA4=440] - 基準ピッチ A4（Hz）。MIDI ノート番号への換算に使う
 * @returns {Array<{time: number, midi: number|null}>}
 */
export function smoothPitch(frames, refA4 = 440) {
  const raw = frames.map(f => (f.freq === null ? null : freqToNote(f.freq, refA4).midi));
  const half = (MEDIAN_WINDOW - 1) / 2;

  return frames.map((f, i) => {
    if (raw[i] === null) return { time: f.time, midi: null };

    const around = [];
    for (let j = Math.max(0, i - half); j <= Math.min(raw.length - 1, i + half); j++) {
      if (raw[j] !== null) around.push(raw[j]);
    }
    return { time: f.time, midi: median(around, raw[i]) };
  });
}

/**
 * 音符化（未実装）。T7 で実装する。呼ばれたら失敗させ、空の結果を黙って返さない。
 */
export function notesFromFrames(_frames) {
  throw new Error('notesFromFrames は未実装です（T7）');
}
