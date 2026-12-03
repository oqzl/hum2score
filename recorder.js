/**
 * recorder.js
 * 責務：マイク録音と 22050Hz モノラルへのリサンプル
 * 入力 → 出力：マイク → Float32Array (22050Hz)
 */

const MAX_DURATION_SEC = 15;

/** 解析用にリサンプルするサンプルレート(Hz)。解析した音声の長さ(秒) = サンプル数 / この値 */
export const ANALYSIS_SAMPLE_RATE = 22050;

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
  pendingBlob = null; // 新しく録音し直すので、読み込み待ちの前の録音は手放す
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
 * 録音を止めた直後の生データ。デコードに失敗しても捨てず、decodeRecording() で読み直せる。
 * 次の start() か、デコードに成功したときに手放す。
 * @type {Blob|null}
 */
let pendingBlob = null;

/** デコード待ちの録音データがあるか（失敗後の再試行ができるか） */
export function hasPendingRecording() {
  return pendingBlob !== null;
}

/**
 * 保持している録音データを AudioBuffer にする。成功したらデータを手放し、失敗したら保持したままにする。
 * @returns {Promise<AudioBuffer>}
 */
export async function decodeRecording() {
  if (!pendingBlob) throw new Error('読み込む録音データがありません');
  const audioCtx = new AudioContext();
  try {
    const arrayBuffer = await pendingBlob.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    pendingBlob = null;
    return audioBuffer;
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

/**
 * 録音を停止し AudioBuffer を返す。
 * 録音の生データは pendingBlob に残るので、デコードで失敗しても decodeRecording() でやり直せる。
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

    const recorderInUse = mediaRecorder;

    recorderInUse.addEventListener('error', (e) => {
      recorderInUse.stream.getTracks().forEach(t => t.stop());
      reject(e.error || new Error('録音中にエラーが発生しました'));
    }, { once: true });

    recorderInUse.addEventListener('stop', () => {
      // マイクを解放
      recorderInUse.stream.getTracks().forEach(t => t.stop());

      const blob = new Blob(audioChunks, { type: recorderInUse.mimeType });
      if (blob.size === 0) {
        pendingBlob = null;
        reject(new Error('録音データが空でした'));
        return;
      }
      pendingBlob = blob;
      decodeRecording().then(resolve, reject);
    }, { once: true });

    try {
      recorderInUse.stop();
    } catch (err) {
      recorderInUse.stream.getTracks().forEach(t => t.stop());
      reject(err);
    }
  });
}

/**
 * AudioBuffer を 22050Hz モノラル Float32Array にリサンプルする
 * @param {AudioBuffer} audioBuffer
 * @returns {Promise<Float32Array>}
 */
export async function resample(audioBuffer) {
  const targetSampleRate = ANALYSIS_SAMPLE_RATE;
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
