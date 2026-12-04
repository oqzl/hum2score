/**
 * recorder.js
 * 責務：マイク録音と 22050Hz モノラルへのリサンプル
 * 入力 → 出力：マイク → Float32Array (22050Hz)
 */

/** マイク録音の最大長（秒）。この長さで自動停止する。サンプル旋律の読み込みには関係しない */
export const MAX_DURATION_SEC = 60;

/** 解析用にリサンプルするサンプルレート(Hz)。解析した音声の長さ(秒) = サンプル数 / この値 */
export const ANALYSIS_SAMPLE_RATE = 22050;

/** 解析用の音声にかける低域通過フィルタの遮断周波数(Hz)。resample() で使う */
export const ANALYSIS_LOWPASS_HZ = 1200;

let mediaRecorder = null;
let audioChunks = [];
/** 録音中の波形表示用。マイク → AnalyserNode（スピーカーにはつながない）。録音を止めたら閉じる */
let monitorCtx = null;
let analyser = null;
let timerIntervalId = null;
let autoStopTimeoutId = null;

/**
 * 録音を開始する
 * @param {function} onTick - 毎秒呼ばれる ({ elapsed: number }) コールバック
 * @param {function} onAutoStop - 上限（MAX_DURATION_SEC 秒）で自動停止したときのコールバック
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

  // 波形表示用の AudioContext は、ボタンを押した直後(await の前)に作る。
  // 後で作ると、ブラウザ(iPhone など)が「利用者の操作の直後ではない」として止めたままにすることがある
  closeMonitor();
  try {
    monitorCtx = new AudioContext();
  } catch (err) {
    console.warn('波形表示用の AudioContext を作れませんでした:', err);
    monitorCtx = null;
  }

  let stream;
  try {
    // ブラウザの音声処理を切る。エコー除去・雑音除去・自動音量は通話向けで、
    // 伸ばした声を「雑音」として削ったり音量を揺らしたりして、ピッチ検出の邪魔になる
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    });
  } catch (err) {
    closeMonitor();
    throw err;
  }

  // 波形表示（観測だけ。録音データには影響しない）。失敗しても録音は続ける
  if (monitorCtx) {
    try {
      // 待たない（resume が終わらない環境でも、録音の開始を止めない）
      if (monitorCtx.state !== 'running') monitorCtx.resume().catch(() => {});
      const source = monitorCtx.createMediaStreamSource(stream);
      analyser = monitorCtx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
    } catch (err) {
      console.warn('波形表示を準備できませんでした:', err);
      closeMonitor();
    }
  }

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

  // 上限で自動停止
  autoStopTimeoutId = setTimeout(async () => {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      if (onAutoStop) onAutoStop();
    }
  }, MAX_DURATION_SEC * 1000);
}

/**
 * 録音中のマイク入力の AnalyserNode。録音していないとき・用意できなかったときは null
 * @returns {AnalyserNode|null}
 */
export function getAnalyser() {
  return analyser;
}

/** 波形表示用の AudioContext を閉じる */
function closeMonitor() {
  analyser = null;
  if (monitorCtx) {
    monitorCtx.close().catch(() => {});
    monitorCtx = null;
  }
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
 * 音声ファイル（WAV など）の中身を AudioBuffer にする。サンプル旋律の読み込みに使う
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<AudioBuffer>}
 */
export async function decodeAudioFile(arrayBuffer) {
  const audioCtx = new AudioContext();
  try {
    return await audioCtx.decodeAudioData(arrayBuffer);
  } finally {
    await audioCtx.close().catch(() => {});
  }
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
      closeMonitor();
      reject(new Error('録音が開始されていません'));
      return;
    }

    closeMonitor();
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
  // 解析用だけに低域通過フィルタをかける（録音の再生と WAV の保存には影響しない）。
  // ピッチ検出の上限（pitch.js の MAX_FREQ、約 1050Hz）より上にある吸気音・歯擦音（1.5kHz〜）を弱め、
  // 音符と誤認しにくくする。Q は Butterworth（通過域が平ら）になる値。Web Audio の lowpass の Q は dB で指定する
  const lowpass = offlineCtx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = ANALYSIS_LOWPASS_HZ;
  lowpass.Q.value = 20 * Math.log10(Math.SQRT1_2); // ≒ -3.01 dB（Q = 1/√2）
  source.connect(lowpass);
  lowpass.connect(offlineCtx.destination);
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
