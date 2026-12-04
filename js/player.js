/**
 * player.js
 * 責務：MIDI 再生
 * 入力 → 出力：MIDI バイト列（Uint8Array）→ html-midi-player で再生
 *
 * html-midi-player は index.html で CDN ロード済み。
 * <midi-player id="midi-player"> 要素に Blob URL をセットし、読み込み('load' イベント)を待ってから再生する。
 * src をセットした直後に start() を呼んでも、読み込み前なので何も起きない（前の曲が鳴ることもある）。
 */

let currentBlobUrl = null;

/** 読み込みを待つ上限。音色(soundfont)を初めてネットから読むときに時間がかかる */
const LOAD_TIMEOUT_MS = 30000;
/** start() から 'start' イベントまでを待つ上限 */
const START_TIMEOUT_MS = 5000;

/** 再生が始まらなかった理由。code で画面の文言を選ぶ。detail はコンソール・デバッグ用 */
export class PlaybackError extends Error {
  /**
   * @param {'NO_LIBRARY'|'LOAD_FAILED'|'TIMEOUT'|'BLOCKED'|'OTHER'} code
   * @param {string} detail
   */
  constructor(code, detail) {
    super(detail);
    this.name = 'PlaybackError';
    this.code = code;
  }
}

/**
 * 音を出す準備。ボタンを押したその場で(await より前に)呼ぶ。
 * ブラウザは、利用者の操作の直後でないと音声の再生を始めさせないため（iPhone など）。
 */
export function unlockAudio() {
  try {
    const ctx = window.Tone && window.Tone.context;
    if (ctx && ctx.state !== 'running') ctx.resume();
  } catch (err) {
    console.warn('音声の準備に失敗:', err);
  }
}

/** プレイヤーの内部の状態表示（読み込み失敗時に 'error' が付く） */
function hasLoadError(playerEl) {
  const panel = playerEl.controlPanel;
  return !!(panel && panel.classList && panel.classList.contains('error'));
}

/** イベントか失敗のどちらかを待つ。失敗は 100ms ごとに確かめる */
function waitFor(playerEl, eventName, timeoutMs, failCheck) {
  return new Promise((resolve, reject) => {
    let poll = null;
    let timer = null;
    const done = (fn, v) => {
      clearInterval(poll);
      clearTimeout(timer);
      playerEl.removeEventListener(eventName, onEvent);
      fn(v);
    };
    const onEvent = () => done(resolve);
    playerEl.addEventListener(eventName, onEvent);
    poll = setInterval(() => {
      const failure = failCheck && failCheck();
      if (failure) done(reject, failure);
    }, 100);
    timer = setTimeout(() => done(reject, new PlaybackError('TIMEOUT', `'${eventName}' が ${timeoutMs}ms 以内に来ませんでした`)), timeoutMs);
  });
}

/**
 * MIDI バイト列を html-midi-player にセットし、読み込みを待って再生を始める。
 * プレイヤーも表示する。再生が始まったら resolve、始まらなければ PlaybackError で reject。
 * @param {Uint8Array} midiBytes - MIDI ファイルのバイト列
 * @param {{onStop?: function}} [opts] onStop は、再生が止まったとき（最後まで鳴った・停止を押した）に 1 回呼ばれる
 * @returns {Promise<void>}
 */
export async function playMidi(midiBytes, { onStop } = {}) {
  const playerEl = document.getElementById('midi-player');
  const containerEl = document.getElementById('player-container');
  if (!playerEl) throw new PlaybackError('OTHER', 'midi-player 要素が見つかりません');
  if (!window.customElements || !customElements.get('midi-player')) {
    throw new PlaybackError('NO_LIBRARY', 'html-midi-player が読み込まれていません（CDN に届かない可能性）');
  }

  // 前の Blob URL を解放
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
  }
  const blob = new Blob([midiBytes], { type: 'audio/midi' });
  currentBlobUrl = URL.createObjectURL(blob);

  containerEl.hidden = false;
  const loaded = waitFor(playerEl, 'load', LOAD_TIMEOUT_MS, () =>
    hasLoadError(playerEl) ? new PlaybackError('LOAD_FAILED', `プレイヤーが読み込みに失敗: ${playerEl.controlPanel.title || '(理由なし)'}`) : null);
  playerEl.src = currentBlobUrl; // 読み込みが始まる。終わると 'load'
  await loaded;

  const started = waitFor(playerEl, 'start', START_TIMEOUT_MS, null);
  playerEl.start();
  await started;

  // 'start' は音声が止められていても来るので、音声の状態も確かめる
  const ctx = window.Tone && window.Tone.context;
  if (ctx && ctx.state !== 'running') {
    playerEl.stop();
    throw new PlaybackError('BLOCKED', `AudioContext の状態が ${ctx.state} のまま`);
  }
  if (onStop) playerEl.addEventListener('stop', () => onStop(), { once: true });
}
