/**
 * notes.js
 * 責務：平滑化と音符化（DOM に触らない純粋関数）
 * 入力 → 出力：フレーム列 → 音符列 { midi, startSec, durSec }
 *
 * 処理（tech.md 準拠）：
 *   - MIDI 化 + 中央値フィルタ（サイズ5）                   … T6 smoothPitch
 *   - 80ms 未満の音は長い方の隣へ吸収                        … T7 notesFromFrames
 *   - 同じ音に挟まれた 90ms 以下の無声は瞬断として埋める      … T7 notesFromFrames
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
 * @param {number} refA4 - 基準ピッチ A4（Hz）。MIDI ノート番号への換算に使う。必須
 *   （440 を黙って仮定しない。全フレームが無声でも検査する）
 * @returns {Array<{time: number, midi: number|null}>}
 */
export function smoothPitch(frames, refA4) {
  if (!(refA4 > 0)) throw new Error('refA4（基準ピッチ A4）は正の数で指定してください');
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

/** 最小音符長（秒）。これより短い音は隣へ吸収する（tech.md: 80ms） */
export const MIN_NOTE_SEC = 0.08;
/** 瞬断として埋める無声の最大長（秒）。同じ音に挟まれた無声が対象（tech.md: 90ms） */
export const MAX_GAP_SEC = 0.09;

const EPS = 1e-9;
/** pitch.js のホップ（256 サンプル @22050Hz）。フレームが 1 つしかないときの長さ */
const DEFAULT_HOP_SEC = 256 / 22050;

/** フレーム列の時間差から 1 フレームの長さ（秒）を求める */
function estimateHop(frames) {
  if (frames.length < 2) return DEFAULT_HOP_SEC;
  return (frames[frames.length - 1].time - frames[0].time) / (frames.length - 1);
}

/** 隣り合う同じ midi（有声どうし・無声どうし）の区間をつなぐ */
function mergeAdjacent(segs) {
  const out = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (last && last.midi === s.midi) last.len += s.len;
    else out.push({ ...s });
  }
  return out;
}

/**
 * 音符化：平滑化後のフレーム列から音符列を作る。
 *
 * 1. 同じ音が続くフレームを 1 つの区間にまとめる（無声も区間）
 * 2. 同じ音に挟まれた 90ms 以下の無声は瞬断として埋め、前後の音を 1 つにつなぐ
 * 3. 80ms 未満の音は、隣り合う区間のうち長い方へ吸収する（等しければ前側）。
 *    隣が無声なら、その音は無声になる（消える）。隣が無い孤立した短い音も消える
 * 4. 2 と 3 を、変化がなくなるまで繰り返す（吸収でつながった音の隙間も埋められるように）
 *
 * 隙間埋めを吸収より先に行うのは、瞬断で分かれた短い 2 つの音を、
 * 両方とも短すぎるものとして消さないため。
 *
 * 出力は有声の区間だけ。休符は音符の間の時間差として表れる。
 * 同じ高さの音が無声を挟まずに続いた場合は、フレーム列から区別できず 1 つの音になる。
 *
 * @param {Array<{time: number, midi: number|null}>} frames - smoothPitch の出力
 * @param {{hopSec?: number, minNoteSec?: number, maxGapSec?: number}} [opts]
 *   hopSec 省略時は frames の time の間隔から求める
 * @returns {Array<{midi: number, startSec: number, durSec: number}>}
 */
export function notesFromFrames(frames, opts = {}) {
  const { minNoteSec = MIN_NOTE_SEC, maxGapSec = MAX_GAP_SEC } = opts;
  if (frames.length === 0) return [];
  const hop = opts.hopSec ?? estimateHop(frames);
  const dur = (s) => s.len * hop;

  let segs = mergeAdjacent(frames.map((f, i) => ({ midi: f.midi, start: i, len: 1 })));

  for (let changed = true; changed;) {
    changed = false;

    // 瞬断の隙間埋め
    for (let i = 1; i < segs.length - 1; i++) {
      const s = segs[i];
      if (s.midi === null && dur(s) <= maxGapSec + EPS &&
          segs[i - 1].midi !== null && segs[i - 1].midi === segs[i + 1].midi) {
        s.midi = segs[i - 1].midi;
        changed = true;
      }
    }
    if (changed) segs = mergeAdjacent(segs);

    // 最小音符長に満たない音のうち、最も短いもの（同じ長さなら先頭側）を 1 つ吸収する
    let shortIdx = -1;
    segs.forEach((s, i) => {
      if (s.midi !== null && dur(s) < minNoteSec - EPS &&
          (shortIdx === -1 || s.len < segs[shortIdx].len)) shortIdx = i;
    });
    if (shortIdx !== -1) {
      const prev = segs[shortIdx - 1];
      const next = segs[shortIdx + 1];
      let target = null;
      if (prev && next) target = next.len > prev.len ? next : prev;
      else target = prev ?? next ?? null;
      segs[shortIdx].midi = target ? target.midi : null;
      segs = mergeAdjacent(segs);
      changed = true;
    }
  }

  return segs
    .filter(s => s.midi !== null)
    .map(s => ({ midi: s.midi, startSec: frames[s.start].time, durSec: dur(s) }));
}
