/**
 * lilypond.js
 * 責務：.ly 生成と WASM 描画
 * 入力 → 出力：notes.json → .ly 文字列 → SVG
 *
 * .ly 仕様（tech.md 準拠）：
 *   - \version "2.26.0"
 *   - \relative c' 表記、原則シャープ表記
 *   - 小節境界ではタイで分割
 */

// TODO: T9 で .ly 生成実装
export function generateLilypond(notesJson) {
  return '';
}

// TODO: T12 で WASM 描画実装
export async function renderSVG(lilypondSource, onProgress) {
  return { svg: '', midi: null };
}
