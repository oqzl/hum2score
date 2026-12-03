/**
 * recorder.js
 * 責務：マイク録音と 22050Hz モノラルへのリサンプル
 * 入力 → 出力：マイク → Float32Array (22050Hz)
 */

const MAX_DURATION_SEC = 15;

let mediaRecorder = null;
let audioChunks = [];
let timerIntervalId = null;
let autoStopTimeoutId = null;

/**
 * 録音を開始する
 * @param {function} onTick - 毎秒呼ばれる ({ elapsed: number }) コールバック
 * @param {function} onAutoStop - 15秒で自動停止したときのコールバック
 * @returns {Promise<void>}
 * @throws {Error} セキュアコンテキストでない、または getUserMedia 利用不可
 */
export async function start(onTick, onAutoStop) {
  // セキュアコンテキストチェック
  if (!window.isSecureContext) {
    throw new Error('INSECURE_CONTEXT');
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('INSECURE_CONTEXT');
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });

  audioChunks = [];
  mediaRecorder = new MediaRecorder(stream);

  mediaRecorder.addEventListener('dataavailable', (e) => {
    if (e.data.size > 0) audioChunks.push(e.data);
  });

  mediaRecorder.start();

  // 経過秒数タイマー
  const startTime = Date.now();
  timerIntervalId = setInterval(() => {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    if (onTick) onTick({ elapsed });
  }, 500);

  // 15秒自動停止
  autoStopTimeoutId = setTimeout(async () => {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      if (onAutoStop) onAutoStop();
    }
  }, MAX_DURATION_SEC * 1000);
}

/**
 * 録音を停止し AudioBuffer を返す
 * @returns {Promise<AudioBuffer>}
 */
export function stop() {
  return new Promise((resolve, reject) => {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') {
      reject(new Error('録音が開始されていません'));
      return;
    }

    clearInterval(timerIntervalId);
    clearTimeout(autoStopTimeoutId);
    timerIntervalId = null;
    autoStopTimeoutId = null;

    mediaRecorder.addEventListener('stop', async () => {
      // マイクを解放
      mediaRecorder.stream.getTracks().forEach(t => t.stop());

      try {
        const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType });
        const arrayBuffer = await blob.arrayBuffer();
        const audioCtx = new AudioContext();
        const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
        await audioCtx.close();
        resolve(audioBuffer);
      } catch (err) {
        reject(err);
      }
    }, { once: true });

    mediaRecorder.stop();
  });
}

/**
 * AudioBuffer を 22050Hz モノラル Float32Array にリサンプルする
 * @param {AudioBuffer} audioBuffer
 * @returns {Promise<Float32Array>}
 */
export async function resample(audioBuffer) {
  const targetSampleRate = 22050;
  const duration = audioBuffer.duration;
  const targetLength = Math.ceil(duration * targetSampleRate);

  const offlineCtx = new OfflineAudioContext(1, targetLength, targetSampleRate);

  const source = offlineCtx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(offlineCtx.destination);
  source.start();

  const rendered = await offlineCtx.startRendering();
  return rendered.getChannelData(0);
}

/**
 * AudioBuffer をそのまま再生する（録音確認用）
 * @param {AudioBuffer} audioBuffer
 * @returns {Promise<void>} 再生終了で resolve
 */
export function playBack(audioBuffer) {
  return new Promise((resolve) => {
    const audioCtx = new AudioContext();
    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(audioCtx.destination);
    source.addEventListener('ended', () => {
      audioCtx.close();
      resolve();
    }, { once: true });
    source.start();
  });
}
