/**
 * notes.js
 * 責務：平滑化と音符化
 * 入力 → 出力：フレーム列 → 音符列 { midi, startSec, durSec }
 *
 * 処理（tech.md 準拠）：
 *   - MIDI 化 + 中央値フィルタ（サイズ5）
 *   - 80ms 未満の音は長い方の隣へ吸収
 *   - 同じ音に挟まれた 90ms 以下の無声は瞬断として埋める
 */

// TODO: T6 で平滑化実装
export function smoothPitch(frames) {
  return [];
}

// TODO: T7 で音符化実装
export function notesFromFrames(frames) {
  return [];
}
