/**
 * player.js
 * 責務：MIDI 再生
 * 入力 → 出力：MIDI バイト列（Uint8Array）→ html-midi-player で再生
 *
 * html-midi-player は index.html で CDN ロード済み。
 * <midi-player id="midi-player"> 要素に Blob URL をセットして再生する。
 */

let currentBlobUrl = null;

/**
 * MIDI バイト列を html-midi-player にセットして再生する
 * @param {Uint8Array} midiBytes - MIDI ファイルのバイト列
 */
export function playMidi(midiBytes) {
  const playerEl = document.getElementById('midi-player');
  const containerEl = document.getElementById('player-container');

  if (!playerEl) throw new Error('midi-player 要素が見つかりません');

  // 前の Blob URL を解放
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
  }

  const blob = new Blob([midiBytes], { type: 'audio/midi' });
  currentBlobUrl = URL.createObjectURL(blob);

  playerEl.src = currentBlobUrl;
  containerEl.hidden = false;
  playerEl.start();
}
