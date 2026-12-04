/**
 * （旧方式。YIN への置き換え前の自己相関ピーク方式。比較テスト専用で、本体からは使わない）pitch.js
 * 責務：f0 抽出（自己相関ベース）
 * 入力 → 出力：Float32Array(22050Hz) → フレーム列 { time, freq } (freq は null = 無声)
 *   time は分析窓の中心の時刻（秒）。先頭フレームは 1024 サンプル ≒ 46ms から始まる
 *
 * 設定値（tech.md 準拠）：
 *   フレーム長 2048、ホップ 256（≒11.6ms）
 *   対象域 C2–C7（65.4–2093Hz）
 */

const SAMPLE_RATE = 22050;
const FRAME_SIZE = 2048;
const HOP_SIZE = 256;
const MIN_FREQ = 65.4;  // C2
const MAX_FREQ = 2093;  // C7

// 周波数 → ラグ範囲
const MIN_LAG = Math.floor(SAMPLE_RATE / MAX_FREQ);
const MAX_LAG = Math.ceil(SAMPLE_RATE / MIN_FREQ);

/**
 * 自己相関関数（Autocorrelation）
 * @param {Float32Array} frame - 分析フレーム
 * @param {number} lag - ラグ（遅延サンプル数）
 * @returns {number} 自己相関値
 */
function autocorrelation(frame, lag) {
  let sum = 0;
  const len = frame.length - lag;
  for (let i = 0; i < len; i++) {
    sum += frame[i] * frame[i + lag];
  }
  return sum;
}

/**
 * 自己相関のピーク位置を放物線補間で小数サンプルまで求める。
 * 重なり長で正規化した値を使い、ラグが長いほど和が小さくなる偏りを除く。
 * @param {Float32Array} frame
 * @param {number} lag - 整数ラグ（自己相関が最大の位置）
 * @returns {number} 補間後のラグ（ピークでなければ lag のまま）
 */
function refineLag(frame, lag) {
  const n = frame.length;
  const v = (l) => autocorrelation(frame, l) / (n - l);
  const a = v(lag - 1);
  const b = v(lag);
  const c = v(lag + 1);
  const denom = a - 2 * b + c;
  if (denom >= 0) return lag;
  const delta = 0.5 * (a - c) / denom;
  if (Math.abs(delta) > 1) return lag;
  return lag + delta;
}

/**
 * 1フレームの基本周波数を推定
 * @param {Float32Array} frame - 分析フレーム
 * @returns {number|null} 推定周波数（Hz）、無声なら null
 */
function estimateF0(frame) {
  // エネルギーチェック（無声判定）
  let energy = 0;
  for (let i = 0; i < frame.length; i++) {
    energy += frame[i] * frame[i];
  }
  energy /= frame.length;
  
  // エネルギー閾値（調整可能）
  const ENERGY_THRESHOLD = 0.001;
  if (energy < ENERGY_THRESHOLD) {
    return null;
  }

  // 自己相関を計算
  const r0 = autocorrelation(frame, 0);
  if (r0 === 0) return null;

  let maxCorr = -Infinity;
  let bestLag = 0;

  for (let lag = MIN_LAG; lag <= MAX_LAG; lag++) {
    const corr = autocorrelation(frame, lag) / r0; // 正規化
    if (corr > maxCorr) {
      maxCorr = corr;
      bestLag = lag;
    }
  }

  // 相関閾値（調整可能）
  const CORR_THRESHOLD = 0.3;
  if (maxCorr < CORR_THRESHOLD) {
    return null;
  }

  // 周波数計算（ラグは小数精度に補間する）
  const freq = SAMPLE_RATE / refineLag(frame, bestLag);
  
  // 範囲外は無効
  if (freq < MIN_FREQ || freq > MAX_FREQ) {
    return null;
  }

  return freq;
}

/**
 * ピッチ検出（メイン関数）
 * @param {Float32Array} samples - 22050Hz モノラル音声
 * @returns {Array<{time: number, freq: number|null}>} フレーム列
 */
export function detectPitch(samples) {
  const frames = [];
  const numFrames = Math.floor((samples.length - FRAME_SIZE) / HOP_SIZE) + 1;

  for (let i = 0; i < numFrames; i++) {
    const start = i * HOP_SIZE;
    const end = start + FRAME_SIZE;
    
    if (end > samples.length) break;
    
    const frame = samples.slice(start, end);
    const freq = estimateF0(frame);
    // 時刻は窓の中心。窓の先頭にすると、窓が次の音にかかった時点で切り替わりが検出され、
    // 音の開始が窓の半分(約 46ms)以上早く出てしまう。
    const time = (start + FRAME_SIZE / 2) / SAMPLE_RATE;
    
    frames.push({ time, freq });
  }

  return frames;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * MIDI ノート番号 → 音名（シャープ表記、C4 = 60）
 * @param {number} midi
 * @returns {string}
 */
export function midiToName(midi) {
  return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

/**
 * 周波数 → 最も近い音名とセント誤差。基準ピッチ A4 を引数で受け取る。
 * 既定値は持たない（440 を黙って仮定せず、呼び出し側が画面の値を渡す）。
 * @param {number} freq - 周波数（Hz）
 * @param {number} refA4 - A4 の基準周波数（Hz）。必須
 * @returns {{midi: number, name: string, cents: number}}
 *   cents は最も近い音からのずれ（-50 〜 +50）
 */
export function freqToNote(freq, refA4) {
  if (!(freq > 0) || !(refA4 > 0)) {
    throw new Error('freq と refA4 は正の数で指定してください');
  }
  const exact = 69 + 12 * Math.log2(freq / refA4);
  const midi = Math.round(exact);
  return { midi, name: midiToName(midi), cents: (exact - midi) * 100 };
}

/**
 * フレーム列 → 音名つきフレーム列。基準ピッチだけ変えて再計算できる純粋関数。
 * @param {Array<{time: number, freq: number|null}>} frames
 * @param {number} refA4 - A4 の基準周波数（Hz）。必須（全フレームが無声でも検査する）
 * @returns {Array<{time: number, midi: number|null, name: string|null, cents: number|null}>}
 */
export function framesToNotes(frames, refA4) {
  if (!(refA4 > 0)) throw new Error('refA4（基準ピッチ A4）は正の数で指定してください');
  return frames.map(({ time, freq }) => {
    if (freq === null) return { time, midi: null, name: null, cents: null };
    return { time, ...freqToNote(freq, refA4) };
  });
}
