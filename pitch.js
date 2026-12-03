/**
 * pitch.js
 * 責務：f0 抽出（自己相関ベース）
 * 入力 → 出力：Float32Array(22050Hz) → フレーム列 { time, freq } (freq は null = 無声)
 *
 * 設定値（tech.md 準拠）：
 *   フレーム長 2048、ホップ 256（≒11.6ms）
 *   対象域 C2–C7（65.4–2093Hz）
 */

// TODO: T5 で実装する
export function detectPitch(samples) {
  return [];
}
