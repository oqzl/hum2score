/**
 * quantize.js
 * 責務：量子化
 * 入力 → 出力：音符列 { midi, startSec, durSec } + bpm → notes.json
 *
 * notes.json 形式：
 *   { bpm: number, notes: [{ note, start_u, dur_u }] }
 *   start_u, dur_u は16分音符単位、note は MIDI ノート番号
 *
 * 処理（tech.md 準拠）：
 *   - 16分音符グリッド（4/4）
 *   - 先頭の位相は最初の音の開始に合わせる
 *   - 末尾の休符は落とす
 */

// TODO: T8 で実装する
export function quantize(notes, bpm) {
  return { bpm, notes: [] };
}
