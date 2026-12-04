/**
 * pitch.js
 * 責務：f0 抽出（YIN 方式）
 * 入力 → 出力：Float32Array(22050Hz) → フレーム列 { time, freq } (freq は null = 無声)
 *   time は分析窓の中心の時刻（秒）。先頭フレームは 1024 サンプル ≒ 46ms から始まる
 *
 * 設定値（tech.md 準拠）：
 *   フレーム長 2048、ホップ 256（≒11.6ms）
 *   対象域 C2–C6（65.4–1050Hz）
 *
 * YIN（de Cheveigné & Kawahara, 2002）：
 *   差分関数 d(τ) → 累積平均正規化差分関数 d'(τ) = d(τ)·τ / Σd(1..τ)
 *   d' が閾値を下回る最初の谷を基本周期とする（最大ピークを選ぶ自己相関方式より、
 *   倍音が強い声でオクターブ下に外れにくい）。谷の位置は放物線補間で小数サンプルにする。
 *   有声判定は d' の谷の深さ（信頼度 = 1 − d'）で行う。音量の大小には依存しない。
 */
const SAMPLE_RATE = 22050;
const FRAME_SIZE = 2048;
const HOP_SIZE = 256;
const MIN_FREQ = 65.4;  // C2
// 上限は C6（1046.5Hz）の少し上。以前は C7（2093Hz）だったが、実声（歌詞付きの歌唱）で、フレーズの間の
// 吸気音（1.5〜2.0kHz に集中する息の音）が周期的に見えて音符（MIDI 91 以上）と誤認された。
// 鼻歌・歌の旋律は C6 を超えないので、上限を下げてもふつうの音域は失わない
const MAX_FREQ = 1050;  // C6 の少し上
// 周波数 → ラグ範囲
const MIN_LAG = Math.floor(SAMPLE_RATE / MAX_FREQ);
const MAX_LAG = Math.ceil(SAMPLE_RATE / MIN_FREQ);
/** 差分関数を足し合わせる長さ。τ の最大(+1、谷の補間用)まで窓内に収める（YIN 標準の W = 窓長 − τmax） */
const INTEGRATION_SIZE = FRAME_SIZE - MAX_LAG - 1;
/**
 * 有声とみなす d' の上限（信頼度 = 1 − d' が 0.8 以上）。
 * 論文の既定は 0.1〜0.15。声のビブラートや息混じりで谷が浅くなるため少し緩めてある。
 * 周期的でない音（息・雑音）は d' が 1 付近に張り付くので、この値では有声にならない。
 */
const VOICING_THRESHOLD = 0.2;
/** 完全な無音（デジタルゼロ付近）だけを除く下限 RMS。0 で割る計算を避けるためのもので、有声判定の閾値ではない */
const SILENCE_RMS = 1e-4;
/** d'(τ)。フレームごとに使い回す作業領域 */
const cmnd = new Float64Array(MAX_LAG + 2);
/**
 * 1フレームの基本周波数を推定
 * @param {Float32Array} frame - 分析フレーム（FRAME_SIZE サンプル）
 * @returns {number|null} 推定周波数（Hz）、無声なら null
 */
function estimateF0(frame) {
  let sumSq = 0;
  for (let i = 0; i < frame.length; i++) sumSq += frame[i] * frame[i];
  if (Math.sqrt(sumSq / frame.length) < SILENCE_RMS) return null;
  let running = 0; // d(1..τ) の累積
  const step = (tau) => {
    // 比べる 2 区間 [o, o+W) と [o+τ, o+τ+W) の中央を、窓の中央(= フレームの時刻)にそろえる
    const o = (FRAME_SIZE - INTEGRATION_SIZE - tau) >> 1;
    let d = 0;
    for (let j = o; j < o + INTEGRATION_SIZE; j++) {
      const diff = frame[j] - frame[j + tau];
      d += diff * diff;
    }
    running += d;
    cmnd[tau] = running > 0 ? (d * tau) / running : 1;
  };
  cmnd[0] = 1;
  // 周波数範囲より高い側（τ < MIN_LAG）も累積には含める。谷として採るのは範囲内だけ
  let tau = 1;
  for (; tau <= MAX_LAG; tau++) {
    step(tau);
    if (tau >= MIN_LAG && cmnd[tau] < VOICING_THRESHOLD) break;
  }
  if (tau > MAX_LAG) return null; // 閾値を下回る谷がない = 周期的でない（無声）
  // 谷の底まで下る
  step(tau + 1);
  while (cmnd[tau + 1] < cmnd[tau] && tau + 1 <= MAX_LAG) {
    tau++;
    step(tau + 1);
  }
  if (tau > MAX_LAG) return null;
  // 放物線補間で小数ラグにする
  const a = cmnd[tau - 1];
  const b = cmnd[tau];
  const c = cmnd[tau + 1];
  const denom = a - 2 * b + c;
  let lag = tau;
  if (denom > 0) {
    const delta = 0.5 * (a - c) / denom;
    if (Math.abs(delta) <= 1) lag = tau + delta;
  }
  const freq = SAMPLE_RATE / lag;
  // 範囲外は無効
  if (freq < MIN_FREQ || freq > MAX_FREQ) return null;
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
